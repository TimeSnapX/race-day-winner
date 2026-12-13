import test from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../js/engine.js';
import { EXAMPLE_RACES } from '../js/data.js';
import { load, save, clearAppData, PREFIX } from '../js/store.js';

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, a + ' !≈ ' + b);

// ---------- form ----------
test('parseForm reads dashed, compact, spell and 0 = 10th+', () => {
  assert.deepEqual(E.parseForm('1-3-2-4'), [1, 3, 2, 4]);
  assert.deepEqual(E.parseForm('x2131'), ['x', 2, 1, 3, 1]);
  assert.deepEqual(E.parseForm('90x1'), [9, 10, 'x', 1]);
  assert.deepEqual(E.parseForm(''), []);
});
test('formScore: recent wins beat recent losses; latest run weighted most', () => {
  assert.ok(E.formScore('1-1-1') > E.formScore('5-6-7'));
  assert.ok(E.formScore('9-9-1') > E.formScore('1-9-9'));
  near(E.formScore('1-1-1-1-1'), 1);
  assert.equal(E.formScore(''), 0.35);
  // spell resets: only current campaign counts
  near(E.formScore('9999x1'), 1);
});

// ---------- barrier ----------
test('barrierScore: inside draw better, influence fades over distance', () => {
  assert.ok(E.barrierScore(1, 12, 1200) > E.barrierScore(12, 12, 1200));
  const sprintGap = E.barrierScore(1, 12, 1000) - E.barrierScore(12, 12, 1000);
  const stayGap = E.barrierScore(1, 12, 2400) - E.barrierScore(12, 12, 2400);
  assert.ok(sprintGap > stayGap);
  assert.equal(E.barrierScore(null, 10), 0.5);
});
test('barrierScore: greyhound boxes 1 and 8 favoured, harness front row', () => {
  assert.equal(E.barrierScore(1, 8, 520, 'greyhound'), 1);
  assert.ok(E.barrierScore(8, 8, 520, 'greyhound') > E.barrierScore(5, 8, 520, 'greyhound'));
  assert.ok(E.barrierScore(3, 10, 2138, 'harness') > E.barrierScore(7, 10, 2138, 'harness'));
});

// ---------- track / class ----------
test('trackScore: matching going beats mismatched going', () => {
  assert.ok(E.trackScore('Heavy', 'Heavy', 3) > E.trackScore('Firm', 'Heavy', 3));
  assert.ok(E.trackScore('Good', 'Good', 5) > E.trackScore('Good', 'Good', 1));
  assert.ok(E.trackScore('Any', 'Soft', 3) > E.trackScore('Firm', 'Soft', 3));
});
test('classWeightScore: lighter weight and better connections score higher', () => {
  const base = { jockey_rating: 3, trainer_rating: 3 };
  assert.ok(E.classWeightScore({ ...base, weight: 54 }, 57) > E.classWeightScore({ ...base, weight: 60 }, 57));
  assert.ok(E.classWeightScore({ jockey_rating: 5, trainer_rating: 5, weight: 57 }, 57) > E.classWeightScore({ jockey_rating: 1, trainer_rating: 1, weight: 57 }, 57));
  // greyhounds ignore weight
  near(E.classWeightScore({ ...base, weight: 30 }, 32, 'greyhound'), 0.5);
});

// ---------- market ----------
test('impliedProbabilities strips overround to fair market', () => {
  const m = E.impliedProbabilities([2, 3, 6]); // 0.5 + 0.333 + 0.1667 = 1.0 exactly
  near(m.overround, 1);
  near(m.fair.reduce((a, b) => a + b, 0), 1);
  const m2 = E.impliedProbabilities([1.8, 2.0]); // 0.5556 + 0.5 = 1.0556
  near(m2.overround, 1 / 1.8 + 0.5);
  assert.equal(m2.overroundPct, 5.6);
  near(m2.fair[0], (1 / 1.8) / (1 / 1.8 + 0.5));
  near(m2.fair.reduce((a, b) => a + b, 0), 1);
});
test('fair odds and value edge', () => {
  assert.equal(E.fairOdds(0.25), 4);
  assert.equal(E.fairOdds(0), Infinity);
  near(E.valueEdge(0.25, 5), 0.25);
  near(E.valueEdge(0.25, 4), 0);
  near(E.valueEdge(0.2, 3), -0.4);
  assert.equal(E.edgeBadge(0.2).key, 'overlay');
  assert.equal(E.edgeBadge(0.05).key, 'value');
  assert.equal(E.edgeBadge(0).key, 'fair');
  assert.equal(E.edgeBadge(-0.3).key, 'under');
});

// ---------- scoring engine ----------
test('scoreRace: probabilities sum to 1, sorted, scratchings excluded', () => {
  for (const race of EXAMPLE_RACES) {
    const s = E.scoreRace(race);
    near(s.runners.reduce((a, x) => a + x.modelP, 0), 1, 1e-9);
    for (let i = 1; i < s.runners.length; i++) assert.ok(s.runners[i - 1].modelP >= s.runners[i].modelP);
    assert.equal(s.runners.length, race.runners.filter((r) => !r.scratched).length);
    assert.ok(s.runners.every((x) => x.fairOdds > 1 && Number.isFinite(x.edge)));
  }
  const rw = EXAMPLE_RACES.find((r) => r.id === 'demo-randwick-r7');
  assert.ok(!E.scoreRace(rw).runners.some((x) => x.runner.name === 'Wombat Way'));
});
test('scoreRace: odds weight 0 = pure form model; huge odds weight follows market', () => {
  const race = { code: 'thoroughbred', distance: 1400, condition: 'Good', runners: [
    { no: 1, name: 'Form Star', barrier: 1, odds: 10, form: '1-1-1', weight: 56, jockey_rating: 5, trainer_rating: 5, track_pref: 'Good', suit: 5 },
    { no: 2, name: 'Market Fav', barrier: 10, odds: 1.8, form: '6-7-8', weight: 60, jockey_rating: 2, trainer_rating: 2, track_pref: 'Heavy', suit: 1 },
    { no: 3, name: 'Middle', barrier: 5, odds: 5, form: '3-4-3', weight: 58, jockey_rating: 3, trainer_rating: 3, track_pref: 'Any', suit: 3 },
  ] };
  const noMkt = E.scoreRace(race, { odds: 0 });
  assert.equal(noMkt.runners[0].runner.name, 'Form Star');
  const mktOnly = E.scoreRace(race, { form: 0, barrier: 0, track: 0, classWeight: 0, odds: 1 });
  const fair = E.impliedProbabilities([10, 1.8, 5]).fair;
  near(mktOnly.runners.find((x) => x.runner.no === 2).modelP, fair[1], 1e-9);
  // Form Star is a big overlay under the form model
  assert.equal(noMkt.runners[0].badge.key, 'overlay');
});
test('handicapping sliders change rankings', () => {
  const race = { code: 'thoroughbred', distance: 1000, condition: 'Heavy', runners: [
    { no: 1, name: 'Rail Mudder', barrier: 1, odds: 4, form: '5-5-5', track_pref: 'Heavy', suit: 4 },
    { no: 2, name: 'Wide Formhorse', barrier: 12, odds: 4, form: '1-1-1', track_pref: 'Firm', suit: 2 },
    ...Array.from({ length: 10 }, (_, i) => ({ no: i + 3, name: 'Filler ' + i, barrier: i + 2, odds: 20, form: '7-7-7', track_pref: 'Any', suit: 2 })),
  ] };
  const formHeavy = E.scoreRace(race, { form: 2, barrier: 0, track: 0, classWeight: 0, odds: 0 });
  const trackHeavy = E.scoreRace(race, { form: 0, barrier: 2, track: 2, classWeight: 0, odds: 0 });
  assert.equal(formHeavy.runners[0].runner.name, 'Wide Formhorse');
  assert.equal(trackHeavy.runners[0].runner.name, 'Rail Mudder');
});
test('pickHighlights: top, danger and value roughie at $7+ with positive edge', () => {
  const s = E.scoreRace(EXAMPLE_RACES[0]);
  const h = E.pickHighlights(s);
  assert.equal(h.top, s.runners[0]);
  assert.equal(h.danger, s.runners[1]);
  if (h.value) { assert.ok(h.value.runner.odds >= 7); assert.ok(h.value.edge > 0); }
  assert.deepEqual(E.pickHighlights({ runners: [] }), { top: null, danger: null, value: null, overlays: [] });
});

// ---------- exotics ----------
test('exotic box combos and cost', () => {
  assert.equal(E.permutations(3, 2), 6);
  assert.equal(E.permutations(4, 3), 24);
  assert.equal(E.permutations(5, 4), 120);
  assert.equal(E.permutations(2, 3), 0);
  const ex = E.exoticSuggestions(E.scoreRace(EXAMPLE_RACES[0]), 0.5);
  assert.deepEqual(ex.map((e) => e.type), ['Exacta box', 'Trifecta box', 'First 4 box']);
  assert.deepEqual(ex.map((e) => e.combos), [6, 24, 120]);
  assert.deepEqual(ex.map((e) => e.cost), [3, 12, 60]);
  assert.equal(ex[2].runners.length, 5);
  assert.equal(E.flexiPercent(12, 24), 50);
});

// ---------- dutching ----------
test('dutch: equal returns, exact AUD split, profit when book < 100%', () => {
  const d = E.dutch(100, [3, 4, 6]); // book = .3333+.25+.1667 = .75
  assert.equal(d.bookPct, 75);
  assert.deepEqual(d.stakes, [44.44, 33.33, 22.22]);
  assert.ok(Math.max(...d.returns) - Math.min(...d.returns) <= 0.03);
  assert.equal(d.staked, 99.99);
  assert.equal(d.guaranteedReturn, 133.32);
  assert.equal(d.netProfit, 33.33);
  assert.equal(d.combinedOdds, 1.33);
  assert.ok(d.profitable);
});
test('dutch: single runner and losing book', () => {
  const one = E.dutch(50, [5]);
  assert.deepEqual(one.stakes, [50]);
  assert.equal(one.guaranteedReturn, 250);
  assert.equal(one.netProfit, 200);
  const bad = E.dutch(100, [2, 2.5, 3]);
  assert.ok(!bad.profitable);
  assert.ok(bad.netProfit < 0);
  assert.equal(E.dutch(0, [2]), null);
  assert.equal(E.dutch(100, []), null);
});

// ---------- tracker ----------
test('betPnl for win, place and each-way outcomes', () => {
  assert.equal(E.betPnl({ type: 'win', stake: 10, odds: 4, result: 'won' }), 30);
  assert.equal(E.betPnl({ type: 'win', stake: 10, odds: 4, result: 'placed' }), -10);
  assert.equal(E.betPnl({ type: 'win', stake: 10, odds: 4, result: 'lost' }), -10);
  assert.equal(E.betPnl({ type: 'place', stake: 10, odds: 4, placeOdds: 1.8, result: 'placed' }), 8);
  assert.equal(E.betPnl({ type: 'each-way', stake: 10, odds: 6, placeOdds: 2, result: 'won' }), 60);
  assert.equal(E.betPnl({ type: 'each-way', stake: 10, odds: 6, placeOdds: 2, result: 'placed' }), 0);
  assert.equal(E.betPnl({ type: 'each-way', stake: 10, odds: 6, result: 'lost' }), -20);
  assert.equal(E.betPnl({ type: 'win', stake: 10, odds: 4, result: 'pending' }), 0);
});
test('trackerStats: strike rate, place rate, P&L, ROI; pending excluded', () => {
  const bets = [
    { type: 'win', stake: 10, odds: 4, result: 'won' },
    { type: 'win', stake: 10, odds: 5, result: 'lost' },
    { type: 'win', stake: 10, odds: 3, result: 'placed' },
    { type: 'win', stake: 20, odds: 2.5, result: 'won' },
    { type: 'win', stake: 10, odds: 9, result: 'pending' },
  ];
  const s = E.trackerStats(bets);
  assert.equal(s.total, 5); assert.equal(s.pending, 1); assert.equal(s.settled, 4);
  assert.equal(s.won, 2); assert.equal(s.placed, 1); assert.equal(s.lost, 1);
  assert.equal(s.strikeRate, 50); assert.equal(s.placeRate, 75);
  assert.equal(s.turnover, 50);
  assert.equal(s.pnl, 30 - 10 - 10 + 30);
  assert.equal(s.roi, 80);
  assert.equal(E.trackerStats([]).strikeRate, 0);
});

// ---------- parser ----------
test('parser: spec example line', () => {
  const r = E.parseRunnerLine('1. Horse Name (Barrier 4) $3.80 1-2-1-4');
  assert.deepEqual({ no: r.no, name: r.name, barrier: r.barrier, odds: r.odds, form: r.form }, { no: 1, name: 'Horse Name', barrier: 4, odds: 3.8, form: '1-2-1-4' });
});
test('parser: TAB-style caps line with weight, jockey, trainer and compact form', () => {
  const r = E.parseRunnerLine('3 BELLA VITA (7) 57.5kg J: James Smith T: Chris Jones $5.50 x2131');
  assert.equal(r.name, 'Bella Vita'); assert.equal(r.barrier, 7); assert.equal(r.weight, 57.5);
  assert.equal(r.jockey, 'James Smith'); assert.equal(r.trainer, 'Chris Jones');
  assert.equal(r.odds, 5.5); assert.equal(r.form, 'x2131');
});
test('parser: scratchings, box labels and b-notation', () => {
  assert.equal(E.parseRunnerLine('12. Some Horse SCR').scratched, true);
  const dog = E.parseRunnerLine('5 Fast Dog (Box 2) $4.20 Form: 1123');
  assert.equal(dog.barrier, 2); assert.equal(dog.form, '1123'); assert.equal(dog.name, 'Fast Dog');
  const b = E.parseRunnerLine('4 Night Owl b6 $15 0x45');
  assert.equal(b.barrier, 6); assert.equal(b.name, 'Night Owl'); assert.equal(b.form, '0x45');
  assert.equal(E.parseRunnerLine('Eagle Farm R5 1200m Good 4'), null);
  assert.equal(E.parseRunnerLine(''), null);
});
test('parseRaceText: header + runners, duplicates dropped', () => {
  const txt = 'Doomben R3 1350m Soft 6\n1. Alpha (2) $3.00 1-1\n2. Bravo (5) $4.50 2-3\n2. Bravo dup (5) $4.50\n\nnonsense line\n3. Charlie (1) $8 SCR';
  const p = E.parseRaceText(txt);
  assert.deepEqual(p.header, { distance: 1350, condition: 'Soft', rating: 6, raceNo: 3 });
  assert.equal(p.runners.length, 3);
  assert.equal(p.runners[2].scratched, true);
  const scored = E.scoreRace({ code: 'thoroughbred', distance: 1350, condition: 'Soft', runners: p.runners });
  assert.equal(scored.runners.length, 2);
});

// ---------- example data integrity ----------
test('example cards are clearly demo data with realistic markets', () => {
  assert.ok(EXAMPLE_RACES.length >= 3);
  for (const r of EXAMPLE_RACES) {
    assert.equal(r.example, true);
    assert.match(r.name, /^Demo/);
    const s = E.scoreRace(r);
    assert.ok(s.overround > 1.05 && s.overround < 1.35, r.id + ' overround ' + s.overround);
  }
  for (const v of ['Eagle Farm', 'Randwick', 'Flemington']) assert.ok(EXAMPLE_RACES.some((r) => r.venue === v));
  for (const c of ['thoroughbred', 'greyhound', 'harness']) assert.ok(EXAMPLE_RACES.some((r) => r.code === c));
});

// ---------- AI brief ----------
test('raceBrief contains runners, model % and demo note, no secrets', () => {
  const r = EXAMPLE_RACES[0];
  const b = E.raceBrief(r, E.scoreRace(r));
  assert.match(b, /Eagle Farm/); assert.match(b, /Sunshine Express/); assert.match(b, /Example\/demo/);
  assert.match(b, /\d+\.\d%/);
  assert.doesNotMatch(b, /api[_-]?key/i);
});

// ---------- storage isolation ----------
test('storage only touches rdw_ keys', () => {
  const data = new Map([['pay_ledger_hours', '[1,2]'], ['vk_theme', '"brand"']]);
  globalThis.localStorage = {
    get length() { return data.size; }, key: (i) => [...data.keys()][i] ?? null,
    getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)), removeItem: (k) => data.delete(k),
  };
  save('tracker', [{ a: 1 }]);
  assert.ok(data.has(PREFIX + 'tracker'));
  assert.deepEqual(load('tracker', []), [{ a: 1 }]);
  assert.equal(load('missing', 'fb'), 'fb');
  clearAppData();
  assert.ok(!data.has('rdw_tracker'));
  assert.equal(data.get('pay_ledger_hours'), '[1,2]');
  assert.equal(data.get('vk_theme'), '"brand"');
  delete globalThis.localStorage;
});

// ---------- Next to Jump ----------
test('nextToJump sorts soonest first and filters by code', () => {
  const now = 1_000_000_000_000;
  const races = [
    { id: 'a', code: 'thoroughbred', jumpAt: now + 22 * 60000 },
    { id: 'b', code: 'greyhound', jumpAt: now + 4 * 60000 },
    { id: 'c', code: 'harness', jumpAt: now + 11 * 60000 },
    { id: 'd', code: 'thoroughbred', jumpAt: now + 35 * 60000 },
    { id: 'e', code: 'thoroughbred' },                       // no jump time: excluded
    { id: 'f', code: 'greyhound', jumpAt: now - 10 * 60000 }, // long gone: excluded
    { id: 'g', code: 'harness', jumpAt: now - 30000 },        // just jumped: kept within grace
  ];
  assert.deepEqual(E.nextToJump(races, now).map((r) => r.id), ['g', 'b', 'c', 'a', 'd']);
  assert.deepEqual(E.nextToJump(races, now, 'thoroughbred').map((r) => r.id), ['a', 'd']);
  assert.deepEqual(E.nextToJump(races, now, 'greyhound').map((r) => r.id), ['b']);
  assert.deepEqual(E.nextToJump(races, now, 'harness').map((r) => r.id), ['g', 'c']);
  assert.deepEqual(E.nextToJump([], now), []);
});
test('countdown formatting and states', () => {
  assert.equal(E.formatCountdown(4 * 60000 + 18000), '4m 18s');
  assert.equal(E.formatCountdown(65 * 60000), '1h 05m');
  assert.equal(E.formatCountdown(0), 'Jumping');
  assert.equal(E.formatCountdown(-120000), 'Jumped');
  assert.equal(E.countdownState(10 * 60000), 'later');
  assert.equal(E.countdownState(4 * 60000), 'soon');
  assert.equal(E.countdownState(0), 'jumped');
});
test('demo jump times are staggered +4/+11/+22/+35/+48 min and time helpers round-trip', () => {
  const base = new Date(2026, 11, 13, 12, 0, 0).getTime();
  const j = E.assignDemoJumps(EXAMPLE_RACES, base);
  assert.deepEqual(j.map((r) => (r.jumpAt - base) / 60000), [4, 11, 22, 35, 48]);
  assert.equal(EXAMPLE_RACES[0].jumpAt, undefined); // originals untouched
  const t = E.timeToJumpAt('14:35', base);
  assert.equal(E.jumpAtToTime(t), '14:35');
  assert.ok(t > base);
  assert.ok(E.timeToJumpAt('01:00', base) > base); // early-morning time rolls to tomorrow
  assert.equal(E.timeToJumpAt('bad', base), null);
});
