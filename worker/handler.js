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
