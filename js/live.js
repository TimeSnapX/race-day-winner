// Live feed: normaliser for the Neds/Ladbrokes public racing JSON (used by the GitHub Actions updater)
// and helpers that turn the same-origin data/live-races.json into engine races. No DOM here.

export const CATEGORY_CODES = {
  '4a2788f8-e825-4d36-9894-efd4baf1cfae': 'thoroughbred',
  '9daef0d7-bf3c-4f50-921d-8e818c60fe61': 'greyhound',
  '161d9be2-e909-4326-8c2c-35ed71fb460b': 'harness',
};
export const ANZ = new Set(['AUS', 'NZL', 'NZ']);

export function parseTrackCondition(raw) {
  const s = String(raw || '').trim();
  if (!s) return { condition: 'Good', rating: null, label: '' };
  const m = s.match(/(firm|good|soft|heavy|synthetic|fast|dead|slow)\s*(\d{1,2})?/i);
  if (!m) return { condition: 'Good', rating: null, label: s };
  const w = m[1].toLowerCase();
  const map = { firm: 'Firm', good: 'Good', soft: 'Soft', heavy: 'Heavy', synthetic: 'Good', fast: 'Good', dead: 'Soft', slow: 'Heavy' };
  return { condition: map[w], rating: m[2] ? Number(m[2]) : null, label: s };
}

// Choose upcoming races: AU/NZ first; if fewer than minAnz are left (late night AU) fall back to everything, labelled by country.
export function selectRaces(nextData, now = Date.now(), limit = 15, minAnz = 3, graceSec = 60) {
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
export function normalizeRacecard(summary, card) {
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
export function toEngineRace(r) {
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

export function feedAgeText(fetchedAt, now = Date.now()) {
  const t = Date.parse(fetchedAt);
  if (!Number.isFinite(t)) return 'unknown';
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return m + 'm ago';
  return Math.floor(m / 60) + 'h ' + (m % 60) + 'm ago';
}
