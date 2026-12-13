#!/usr/bin/env node
// Fetches real upcoming Australian/NZ races + full fields + fixed-win odds and writes data/live-races.json.
// Zero dependencies (Node 20+ global fetch). Run by .github/workflows/update-races.yml every ~5 minutes.
import { writeFile, mkdir, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { selectRaces, normalizeRacecard } from '../js/live.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(ROOT, 'data/live-races.json');
const HOSTS = ['https://api.neds.com.au', 'https://api.ladbrokes.com.au'];
const LIMIT = Number(process.env.RDW_LIMIT || 15);

async function getJSON(path) {
  let lastErr;
  for (const host of HOSTS) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetch(host + path, { headers: { 'User-Agent': 'race-day-winner-feed/2 (+https://timesnapx.github.io/race-day-winner/)', Accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
        if (!res.ok) throw new Error(host + ' HTTP ' + res.status);
        const j = JSON.parse(await res.text());
        if (j.status && j.status !== 200) throw new Error(host + ' status ' + j.status);
        return { data: j.data, host };
      } catch (e) { lastErr = e; await new Promise((r) => setTimeout(r, 800)); }
    }
  }
  throw lastErr;
}

async function main() {
  const now = Date.now();
  const { data: next, host } = await getJSON('/rest/v1/racing/?method=nextraces&count=80');
  const { races: picked, anzOnly } = selectRaces(next, now, LIMIT);
  const races = [];
  const queue = [...picked];
  const worker = async () => {
    while (queue.length) {
      const s = queue.shift();
      try {
        const { data } = await getJSON('/rest/v1/racing/?method=racecard&id=' + encodeURIComponent(s.race_id));
        const r = normalizeRacecard(s, data);
        if (r.runners.length >= 2) races.push(r);
      } catch (e) { console.warn('racecard failed', s.meeting_name, s.race_number, e.message); }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  races.sort((a, b) => Date.parse(a.jumpTime) - Date.parse(b.jumpTime));
  if (!races.length) throw new Error('no races fetched');
  const out = { fetchedAt: new Date(now).toISOString(), source: host.replace('https://', '') + ' public racing feed', region: anzOnly ? 'AU/NZ' : 'International (no AU/NZ races left today)', races };
  await mkdir(dirname(OUT), { recursive: true });
  const body = JSON.stringify(out) + '\n';
  let prev = '';
  try { prev = await readFile(OUT, 'utf8'); } catch {}
  await writeFile(OUT, body);
  console.log('wrote', OUT, races.length, 'races', out.region, prev === body ? '(unchanged)' : '');
  for (const r of races.slice(0, 6)) console.log(' ', r.jumpTime.slice(11, 16) + 'Z', r.country, r.venue, 'R' + r.raceNumber, r.code, r.runners.length + ' runners');
}

main().catch((e) => { console.error('FAILED', e.message); process.exit(1); });
