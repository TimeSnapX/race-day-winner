import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const fx = (n) => readFileSync(new URL('./fixtures/' + n, import.meta.url), 'utf8');

test('Cloudflare Worker serves normalised AU races with CORS + 15s cache, and 502 on upstream failure', async () => {
  const store = new Map();
  globalThis.caches = { default: { match: async (k) => store.get(k.url), put: async (k, v) => { store.set(k.url, v); } } };
  const realFetch = globalThis.fetch;
  const next = JSON.parse(fx('neds-nextraces.json'));
  // move every race 1h into the future so the fixture is "upcoming" now
  const shift = Math.floor(Date.now() / 1000) - 1797146400;
  for (const r of Object.values(next.data.race_summaries)) r.advertised_start.seconds += shift;
  const cards = { '38e96fa1-472f-4a95-861b-1c00e05014fc': fx('neds-racecard-geraldton-r5.json'), '37ea05de-a041-4596-a12f-652b153d7e15': fx('neds-racecard-lithgow-r2.json') };
  globalThis.fetch = async (u) => {
    const url = String(u);
    if (url.includes('method=nextraces')) return new Response(JSON.stringify(next));
    const id = new URL(url).searchParams.get('id');
    return cards[id] ? new Response(cards[id]) : new Response('{"status":404}', { status: 404 });
  };
  try {
    const worker = (await import('../worker/worker.js?' + Date.now())).default;
    const ctx = { waitUntil: (p) => p };
    const res = await worker.fetch(new Request('https://feed.example/live'), {}, ctx);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('access-control-allow-origin'), '*');
    assert.equal(res.headers.get('cache-control'), 'public, max-age=15');
    const j = await res.json();
    assert.equal(j.region, 'AU/NZ');
    assert.deepEqual(j.races.map((r) => r.venue).sort(), ['Geraldton', 'Lithgow']);
    const ger = j.races.find((r) => r.venue === 'Geraldton');
    assert.ok(ger.runners.find((x) => x.name === 'Encosta De Money').odds === 4.2);
    await new Promise((r) => setTimeout(r, 5));
    const again = await worker.fetch(new Request('https://feed.example/live?t=1'), {}, ctx);
    assert.equal(again.headers.get('x-cache'), 'HIT');
    const pre = await worker.fetch(new Request('https://feed.example/live', { method: 'OPTIONS' }), {}, ctx);
    assert.equal(pre.status, 204); assert.equal(pre.headers.get('access-control-allow-origin'), '*');
    store.clear();
    globalThis.fetch = async () => { throw new Error('down'); };
    const bad = await worker.fetch(new Request('https://feed.example/live'), {}, ctx);
    assert.equal(bad.status, 502); assert.equal(bad.headers.get('access-control-allow-origin'), '*');
    assert.equal((await worker.fetch(new Request('https://feed.example/nope'), {}, ctx)).status, 404);
  } finally { globalThis.fetch = realFetch; delete globalThis.caches; }
});
