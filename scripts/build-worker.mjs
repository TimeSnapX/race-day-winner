#!/usr/bin/env node
// Builds worker/worker.js (single-file Cloudflare Worker) from js/live.js + worker/handler.js.
import { readFile, writeFile } from 'node:fs/promises';
const root = new URL('..', import.meta.url);
const live = (await readFile(new URL('js/live.js', root), 'utf8')).replace(/^export /gm, '');
const handler = await readFile(new URL('worker/handler.js', root), 'utf8');
const out = '// race-day-winner-feed — Cloudflare Worker. GENERATED from js/live.js + worker/handler.js (node scripts/build-worker.mjs).\n// Serves real upcoming AU/NZ races, fields and fixed-win odds as JSON with CORS and a 15 s edge cache.\n' + live + '\n' + handler;
await writeFile(new URL('worker/worker.js', root), out);
console.log('built worker/worker.js', out.length, 'bytes');
