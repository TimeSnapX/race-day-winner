import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as L from '../js/live.js';
import * as E from '../js/engine.js';

const fx = (n) => JSON.parse(readFileSync(new URL('./fixtures/' + n, import.meta.url), 'utf8'));
const NEXT = fx('neds-nextraces.json').data;
const GER = fx('neds-racecard-geraldton-r5.json').data;
const LITH = fx('neds-racecard-lithgow-r2.json').data;
const sum = (id) => NEXT.race_summaries[id];
const GER_ID = '38e96fa1-472f-4a95-861b-1c00e05014fc';
const LITH_ID = '37ea05de-a041-4596-a12f-652b153d7e15';
const AT = 1797146400 * 1000; // 2026-12-13 07:20Z, when fixtures were captured

test('category ids map to racing codes', () => {
  assert.equal(L.CATEGORY_CODES['4a2788f8-e825-4d36-9894-efd4baf1cfae'], 'thoroughbred');
  assert.equal(L.CATEGORY_CODES['9daef0d7-bf3c-4f50-921d-8e818c60fe61'], 'greyhound');
  assert.equal(L.CATEGORY_CODES['161d9be2-e909-4326-8c2c-35ed71fb460b'], 'harness');
});

test('selectRaces keeps upcoming AU/NZ races soonest first and drops jumped/Asian meetings', () => {
  const { races, anzOnly } = L.selectRaces(NEXT, AT, 15);
  assert.equal(anzOnly, true);
  assert.ok(races.length >= 10);
  assert.ok(races.every((r) => ['AUS', 'NZL'].includes(r.venue_country)));
  assert.ok(races.every((r) => r.advertised_start.seconds * 1000 > AT - 60000));
  for (let i = 1; i < races.length; i++) assert.ok(races[i].advertised_start.seconds >= races[i - 1].advertised_start.seconds);
  assert.ok(!races.some((r) => /Nakayama|Sha Tin|Seoul/.test(r.meeting_name)));
});

test('selectRaces falls back to international races when AU/NZ is finished', () => {
  const late = { next_to_go_ids: ['a', 'b'], race_summaries: {
    a: { race_id: 'a', venue_country: 'JPN', meeting_name: 'Hanshin', advertised_start: { seconds: AT / 1000 + 300 } },
    b: { race_id: 'b', venue_country: 'HKG', meeting_name: 'Sha Tin', advertised_start: { seconds: AT / 1000 + 600 } } } };
  const r = L.selectRaces(late, AT);
  assert.equal(r.anzOnly, false);
  assert.deepEqual(r.races.map((x) => x.race_id), ['a', 'b']);
});

test('normalizeRacecard: real horse field with jockeys, trainers, weights, form and fixed odds', () => {
  const r = L.normalizeRacecard(sum(GER_ID), GER);
  assert.equal(r.code, 'thoroughbred');
  assert.equal(r.venue, 'Geraldton'); assert.equal(r.country, 'AUS'); assert.equal(r.raceNumber, 5);
  assert.equal(r.distance, 1600); assert.equal(r.trackCondition, 'Good4');
  assert.ok(r.runners.length >= 10);
  const enc = r.runners.find((x) => x.name === 'Encosta De Money');
  assert.equal(enc.number, 1); assert.equal(enc.barrier, 2); assert.equal(enc.jockey, 'Jason Lyon');
  assert.equal(enc.trainer, 'Kim C Anderson'); assert.equal(enc.weight, 60); assert.equal(enc.form, '571x149433');
  assert.equal(enc.odds, 4.2); // latest fixed-win fluctuation
  assert.equal(enc.openingOdds, 4.8);
  for (let i = 1; i < r.runners.length; i++) assert.ok(r.runners[i].number > r.runners[i - 1].number);
  const active = r.runners.filter((x) => !x.scratched);
  const book = active.reduce((a, x) => a + (x.odds ? 1 / x.odds : 0), 0);
  assert.ok(book > 1.0 && book < 1.5, 'fixed-odds book ' + book);
  assert.equal(r.jumpTime, new Date(sum(GER_ID).advertised_start.seconds * 1000).toISOString());
});

test('normalizeRacecard: greyhound field with a scratching and no weights', () => {
  const r = L.normalizeRacecard(sum(LITH_ID), LITH);
  assert.equal(r.code, 'greyhound');
  const scr = r.runners.find((x) => x.name === 'Woopi Express');
  assert.equal(scr.scratched, true); assert.equal(scr.odds, null);
  assert.ok(r.runners.every((x) => x.weight === null));
  assert.ok(r.runners.filter((x) => !x.scratched).every((x) => x.odds > 1));
  assert.ok(!r.runners.some((x) => /vacant box/i.test(x.name)));
});

test('parseTrackCondition', () => {
  assert.deepEqual(L.parseTrackCondition('Good4'), { condition: 'Good', rating: 4, label: 'Good4' });
  assert.equal(L.parseTrackCondition('Soft 6').condition, 'Soft');
  assert.equal(L.parseTrackCondition('Heavy10').rating, 10);
  assert.equal(L.parseTrackCondition('Synthetic').condition, 'Good');
  assert.equal(L.parseTrackCondition('').condition, 'Good');
});

test('toEngineRace + scoring on a real field: market-anchored top pick, value only when edge > 0', () => {
  const race = L.toEngineRace(L.normalizeRacecard(sum(GER_ID), GER));
  assert.equal(race.live, true); assert.equal(race.raceNo, 5); assert.equal(race.condition, 'Good'); assert.equal(race.rating, 4);
  assert.ok(Number.isFinite(race.jumpAt));
  const s = E.scoreRace(race);
  assert.ok(s.hasOdds);
  const p = E.racePreview(s);
  assert.ok(p.top);
  // Top pick must be one of the 3 market favourites with defaults (accuracy anchor)
  const favs = E.activeRunners(race).slice().sort((a, b) => a.odds - b.odds).slice(0, 3).map((x) => x.no);
  assert.ok(favs.includes(p.top.runner.no), 'top pick ' + p.top.runner.name);
  if (p.value) assert.ok(p.value.edge > 0 && p.value.modelP * p.value.runner.odds > 1);
  near(s.runners.reduce((a, x) => a + x.modelP, 0), 1);
});

test('pure market weights reproduce the stripped market exactly', () => {
  const race = L.toEngineRace(L.normalizeRacecard(sum(GER_ID), GER));
  const s = E.scoreRace(race, { form: 0, barrier: 0, track: 0, classWeight: 0, odds: 1 });
  const active = E.activeRunners(race);
  const book = active.reduce((a, x) => a + 1 / x.odds, 0);
  for (const x of s.runners) near(x.modelP, (1 / x.runner.odds) / book, 1e-9);
  assert.equal(E.racePreview(s).value, null); // nothing beats the bookie margin on market alone
});

test('scratched/unpriced runners do not break the market model', () => {
  const race = L.toEngineRace(L.normalizeRacecard(sum(LITH_ID), LITH));
  const s = E.scoreRace(race);
  assert.ok(s.hasOdds);
  assert.ok(!s.runners.some((x) => x.runner.name === 'Woopi Express'));
  const partial = { code: 'greyhound', distance: 400, condition: 'Good', runners: [{ no: 1, name: 'A', odds: 2, form: '11' }, { no: 2, name: 'B', odds: 3, form: '22' }, { no: 3, name: 'C', odds: null, form: '55' }] };
  const ps = E.scoreRace(partial);
  assert.ok(ps.hasOdds);
  near(ps.runners.reduce((a, x) => a + x.modelP, 0), 1);
});

test('feedAgeText', () => {
  const now = Date.parse('2026-12-13T07:20:00Z');
  assert.equal(L.feedAgeText('2026-12-13T07:19:40Z', now), 'just now');
  assert.equal(L.feedAgeText('2026-12-13T07:16:00Z', now), '4m ago');
  assert.equal(L.feedAgeText('2026-12-13T05:50:00Z', now), '1h 30m ago');
  assert.equal(L.feedAgeText('bad', now), 'unknown');
});

function near(a, b, eps = 1e-6) { assert.ok(Math.abs(a - b) <= eps, a + ' !≈ ' + b); }
