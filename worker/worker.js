// race-day-winner-feed — Cloudflare Worker. GENERATED from js/live.js + worker/handler.js (node scripts/build-worker.mjs).
// Serves real upcoming AU/NZ races, fields and fixed-win odds as JSON with CORS and a 15 s edge cache.
// Live feed: normaliser for the Neds/Ladbrokes public racing JSON (used by the GitHub Actions updater)
// and helpers that turn the same-origin data/live-races.json into engine races. No DOM here.

const CATEGORY_CODES = {
  '4a2788f8-e825-4d36-9894-efd4baf1cfae': 'thoroughbred',
  '9daef0d7-bf3c-4f50-921d-8e818c60fe61': 'greyhound',
  '161d9be2-e909-4326-8c2c-35ed71fb460b': 'harness',
};
const ANZ = new Set(['AUS', 'NZL', 'NZ']);

function parseTrackCondition(raw) {
  const s = String(raw || '').trim();
  if (!s) return { condition: 'Good', rating: null, label: '' };
  const m = s.match(/(firm|good|soft|heavy|synthetic|fast|dead|slow)\s*(\d{1,2})?/i);
  if (!m) return { condition: 'Good', rating: null, label: s };
  const w = m[1].toLowerCase();
  const map = { firm: 'Firm', good: 'Good', soft: 'Soft', heavy: 'Heavy', synthetic: 'Good', fast: 'Good', dead: 'Soft', slow: 'Heavy' };
  return { condition: map[w], rating: m[2] ? Number(m[2]) : null, label: s };
}

// Choose upcoming races: AU/NZ first; if fewer than minAnz are left (late night AU) fall back to everything, labelled by country.
function selectRaces(nextData, now = Date.now(), limit = 15, minAnz = 3, graceSec = 60) {
  const ids = nextData?.next_to_go_ids || [];
  const sums = nextData?.race_summaries || {};
  const upcoming = ids.map((id) => sums[id]).filter(Boolean)
    .filter((r) => (r.advertised_start?.seconds || 0) * 1000 > now - graceSec * 1000)
    .sort((a, b) => a.advertised_start.seconds - b.advertised_start.seconds);
  const anz = upcoming.filter((r) => ANZ.has(String(r.venue_country || '').toUpperCase()));
  const list = anz.length >= minAnz ? anz : upcoming;
  return { races: list.slice(0, limit), anzOnly: anz.length >= minAnz };
}

const decimal = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 1 ? Math.round(n * 100) / 100 : null;
};

// summary = nextraces race_summaries entry; card = racecard "data" object.
function normalizeRacecard(summary, card) {
  const race = card?.races?.[summary.race_id] || Object.values(card?.races || {})[0] || {};
  const markets = Object.values(card?.markets || {});
  const field = markets.find((m) => /final field/i.test(m.name || '')) || markets.find((m) => (m.entrant_ids || []).length > 2) || { entrant_ids: [] };
  const flucs = card?.price_fluctuations || {};
  const ents = (field.entrant_ids || []).map((id) => card.entrants?.[id]).filter((e) => e && e.name);
  const runners = ents
    .filter((e) => !/^vacant box$/i.test(e.name))
    .map((e) => {
      const fs = e.form_summary || {};
      const fl = flucs[e.id];
      const odds = Array.isArray(fl) && fl.length ? decimal(fl[fl.length - 1]) : null;
      const opening = Array.isArray(fl) && fl.length ? decimal(fl[0]) : null;
      return {
        number: Number(e.number),
        name: e.name,
        barrier: Number(e.barrier) || null,
        odds: e.is_scratched ? null : odds,
        openingOdds: opening,
        form: String(fs.last20Starts || '').toLowerCase(),
        jockey: fs.riderOrDriver || '',
        trainer: fs.trainerName || '',
        weight: Number(fs.handicapWeight) > 0 ? Number(fs.handicapWeight) : null,
        scratched: !!e.is_scratched,
        settling: fs.speedmap?.settling_lengths ?? null,
        comment: (fs.entrantComment || '').slice(0, 280),
      };
    })
    .sort((a, b) => a.number - b.number);
  const info = race.additional_info || summary.race_form || {};
  const tc = parseTrackCondition(info.track_condition?.name || summary.race_form?.track_condition?.name);
  return {
    id: summary.race_id,
    code: CATEGORY_CODES[summary.category_id] || 'thoroughbred',
    venue: summary.venue_name || summary.meeting_name || '',
    state: summary.venue_state || '',
    country: String(summary.venue_country || '').toUpperCase(),
    raceNumber: Number(summary.race_number) || null,
    raceName: summary.race_name || race.name || '',
    jumpTime: new Date((summary.advertised_start?.seconds || 0) * 1000).toISOString(),
    distance: Number(info.distance) || null,
    trackCondition: tc.label || tc.condition,
    weather: info.weather?.name || '',
    runners,
  };
}

// data/live-races.json race → engine race schema.
function toEngineRace(r) {
  const tc = parseTrackCondition(r.trackCondition);
  return {
    id: r.id, live: true, example: false, code: r.code || 'thoroughbred',
    venue: r.venue, state: r.state || '', country: r.country || '', raceNo: r.raceNumber, name: r.raceName || '',
    distance: r.distance, condition: tc.condition, rating: tc.rating, trackLabel: r.trackCondition || '',
    jumpAt: Date.parse(r.jumpTime) || null,
    runners: (r.runners || []).map((x) => ({
      no: x.number, name: x.name, barrier: x.barrier, odds: x.odds, openingOdds: x.openingOdds ?? null, form: x.form || '',
      weight: x.weight, jockey: x.jockey || '', trainer: x.trainer || '', jockey_rating: 3, trainer_rating: 3,
      track_pref: null, suit: 3, scratched: !!x.scratched, comment: x.comment || '',
    })),
  };
}

function feedAgeText(fetchedAt, now = Date.now()) {
  const t = Date.parse(fetchedAt);
  if (!Number.isFinite(t)) return 'unknown';
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return m + 'm ago';
  return Math.floor(m / 60) + 'h ' + (m % 60) + 'm ago';
}

// ---------- Worker ----------
const UPSTREAMS = ['https://api.neds.com.au', 'https://api.ladbrokes.com.au'];
const TTL = 15;
const LIMIT = 15;
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400' };

async function upstream(path) {
  let last;
  for (const host of UPSTREAMS) {
    try {
      const res = await fetch(host + path, { headers: { 'User-Agent': 'race-day-winner-feed/2 (+https://timesnapx.github.io/race-day-winner/)', Accept: 'application/json' }, cf: { cacheTtl: 10, cacheEverything: true } });
      if (!res.ok) throw new Error(host + ' HTTP ' + res.status);
      const j = JSON.parse(await res.text());
      if (j.status && j.status !== 200) throw new Error(host + ' status ' + j.status);
      return { data: j.data, host };
    } catch (e) { last = e; }
  }
  throw last;
}

async function buildFeed() {
  const now = Date.now();
  const { data: next, host } = await upstream('/rest/v1/racing/?method=nextraces&count=80');
  const { races: picked, anzOnly } = selectRaces(next, now, LIMIT);
  const results = await Promise.all(picked.map(async (s) => {
    try { const { data } = await upstream('/rest/v1/racing/?method=racecard&id=' + encodeURIComponent(s.race_id)); const r = normalizeRacecard(s, data); return r.runners.length >= 2 ? r : null; }
    catch { return null; }
  }));
  const races = results.filter(Boolean).sort((a, b) => Date.parse(a.jumpTime) - Date.parse(b.jumpTime));
  if (!races.length) throw new Error('no races available');
  return { fetchedAt: new Date(now).toISOString(), source: host.replace('https://', '') + ' public racing feed via Cloudflare Worker', region: anzOnly ? 'AU/NZ' : 'International (no AU/NZ races left today)', ttl: TTL, races };
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (request.method !== 'GET') return new Response('Method not allowed', { status: 405, headers: CORS });
    if (url.pathname !== '/live' && url.pathname !== '/') return new Response('Not found', { status: 404, headers: CORS });
    const cache = caches.default;
    const key = new Request(url.origin + '/live', { method: 'GET' });
    const hit = await cache.match(key);
    if (hit) { const h = new Response(hit.body, hit); h.headers.set('X-Cache', 'HIT'); return h; }
    try {
      const body = JSON.stringify(await buildFeed());
      const res = new Response(body, { headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=' + TTL, 'X-Cache': 'MISS' } });
      ctx.waitUntil(cache.put(key, res.clone()));
      return res;
    } catch (e) {
      return new Response(JSON.stringify({ error: 'upstream unavailable', detail: String(e && e.message || e) }), { status: 502, headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
    }
  },
};
