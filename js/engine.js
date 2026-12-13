// Race Day Winner — pure scoring, market, parser, exotics, dutching and tracker maths.
// No DOM access here so every function is unit-testable in Node.

export const CODES = {
  thoroughbred: { label: 'Horses', drawLabel: 'Barrier', riderLabel: 'Jockey', hasWeight: true },
  greyhound: { label: 'Greyhounds', drawLabel: 'Box', riderLabel: 'Trainer', hasWeight: false },
  harness: { label: 'Harness', drawLabel: 'Barrier', riderLabel: 'Driver', hasWeight: false },
};

export const CONDITIONS = ['Firm', 'Good', 'Soft', 'Heavy'];

// Market-anchored defaults: the stripped fixed-odds market is the base (odds = 1 reproduces it exactly),
// and form / draw / track / weight+connections tilt it — so the Top Pick stays accurate and real overlays surface as value.
export const DEFAULT_WEIGHTS = { form: 0.7, barrier: 0.4, track: 0.3, classWeight: 0.35, odds: 1 };

const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
const round = (x, dp = 2) => { const f = 10 ** dp; return Math.round((x + Number.EPSILON) * f) / f; };

// ---------- Form ----------
// Australian form strings read left (oldest) to right (most recent). 0 = 10th or worse,
// x = spell (resets the current campaign). Separators like "-" or spaces are optional.
export function parseForm(form) {
  if (!form) return [];
  const s = String(form).trim().toLowerCase();
  if (!s) return [];
  const parts = /[-–\s,/]/.test(s) ? s.split(/[-–\s,/]+/) : s.split('');
  const out = [];
  for (const p of parts) {
    if (!p) continue;
    if (p === 'x') { out.push('x'); continue; }
    const n = parseInt(p, 10);
    if (Number.isFinite(n)) out.push(n === 0 ? 10 : n);
  }
  return out;
}

const PLACE_POINTS = { 1: 1, 2: 0.72, 3: 0.55, 4: 0.38, 5: 0.26, 6: 0.18, 7: 0.12, 8: 0.08, 9: 0.05 };

export function formScore(form) {
  const runs = parseForm(form);
  const recent = [];
  for (let i = runs.length - 1; i >= 0 && recent.length < 5; i--) {
    if (runs[i] === 'x') { if (recent.length) break; continue; }
    recent.push(runs[i]);
  }
  if (!recent.length) return 0.35; // unraced / first-up: below average but not dead
  const decay = [1, 0.8, 0.62, 0.48, 0.36];
  let num = 0, den = 0;
  recent.forEach((pos, i) => { num += (PLACE_POINTS[pos] ?? 0) * decay[i]; den += decay[i]; });
  return clamp(num / den);
}

// ---------- Barrier / box ----------
export function barrierScore(barrier, fieldSize, distance = 1400, code = 'thoroughbred') {
  const b = Number(barrier);
  if (!Number.isFinite(b) || b < 1) return 0.5;
  const n = Math.max(2, Number(fieldSize) || 8);
  if (code === 'greyhound') {
    const box = { 1: 1, 2: 0.78, 3: 0.62, 4: 0.55, 5: 0.5, 6: 0.48, 7: 0.55, 8: 0.8 };
    return box[Math.min(8, b)] ?? 0.45;
  }
  if (code === 'harness') {
    // 1–5 front row from the pylons; 6+ second row behind the gate.
    return b <= 5 ? clamp(1 - (b - 1) * 0.1) : clamp(0.55 - (b - 6) * 0.06, 0.2);
  }
  const raw = 1 - (Math.min(b, n) - 1) / (n - 1); // 1 = rail, 0 = widest
  // Draw matters most in sprints; fade towards neutral past 2000 m.
  const d = Number(distance) || 1400;
  const influence = clamp((2400 - d) / 1200, 0.25, 1);
  return clamp(0.5 + (raw - 0.5) * influence);
}

// ---------- Track condition & suitability ----------
// pref: the going the runner handles best (Firm/Good/Soft/Heavy/Any). suit: 0–5 distance/track suitability.
export function trackScore(pref, condition, suit = 3) {
  const ci = CONDITIONS.indexOf(condition);
  let going = 0.6;
  if (pref && pref !== 'Any' && ci >= 0) {
    const pi = CONDITIONS.indexOf(pref);
    if (pi >= 0) going = [1, 0.62, 0.32, 0.12][Math.abs(pi - ci)];
  } else if (pref === 'Any') going = 0.78;
  const s = clamp((Number.isFinite(Number(suit)) ? Number(suit) : 3) / 5);
  return clamp(going * 0.55 + s * 0.45);
}

// ---------- Class / weight + connections ----------
export function classWeightScore(runner, fieldAvgWeight, code = 'thoroughbred') {
  const j = clamp(((Number(runner.jockey_rating) || 3) - 1) / 4);
  const t = clamp(((Number(runner.trainer_rating) || 3) - 1) / 4);
  const conn = (j + t) / 2;
  if (!CODES[code]?.hasWeight || !Number(runner.weight) || !fieldAvgWeight) return conn;
  // Each kg under the field average ≈ 0.08 of a score unit (roughly a length in a mile).
  const w = clamp(0.5 + (fieldAvgWeight - Number(runner.weight)) * 0.08);
  return clamp(w * 0.5 + conn * 0.5);
}

// ---------- Market ----------
export function impliedProbabilities(oddsList) {
  const raw = oddsList.map((o) => (Number(o) > 1 ? 1 / Number(o) : 0));
  const book = raw.reduce((a, b) => a + b, 0);
  const fair = raw.map((p) => (book > 0 ? p / book : 0));
  return { raw, fair, overround: book, overroundPct: round((book - 1) * 100, 1) };
}

export const fairOdds = (p) => (p > 0 ? round(1 / p, 2) : Infinity);
export const valueEdge = (modelP, odds) => (Number(odds) > 1 ? modelP * Number(odds) - 1 : -1);

export function edgeBadge(edge) {
  if (edge >= 0.15) return { key: 'overlay', label: 'Overlay +EV' };
  if (edge >= 0.03) return { key: 'value', label: '+EV' };
  if (edge > -0.1) return { key: 'fair', label: 'Fair' };
  return { key: 'under', label: 'Unders' };
}

// ---------- Model ----------
export const activeRunners = (race) => (race?.runners || []).filter((r) => !r.scratched);

export function scoreRace(race, weights = DEFAULT_WEIGHTS) {
  const w = { ...DEFAULT_WEIGHTS, ...weights };
  const runners = activeRunners(race);
  if (!runners.length) return { runners: [], overround: 0, overroundPct: 0 };
  const code = race.code || 'thoroughbred';
  const weightsKg = runners.map((r) => Number(r.weight)).filter((x) => x > 0);
  const avgW = weightsKg.length ? weightsKg.reduce((a, b) => a + b, 0) / weightsKg.length : 0;
  const priced = runners.filter((r) => Number(r.odds) > 1).length;
  const hasOdds = priced >= 2;
  const market = impliedProbabilities(runners.map((r) => r.odds));
  if (hasOdds && priced < runners.length) {
    // Unpriced runners are treated as the field's longest shot so the market term stays defined.
    const minFair = Math.min(...market.fair.filter((p) => p > 0));
    market.fair = market.fair.map((p) => (p > 0 ? p : minFair));
    const t = market.fair.reduce((a, b) => a + b, 0);
    market.fair = market.fair.map((p) => p / t);
  }
  const K = 1.7; // spread of the logistic model
  const rows = runners.map((r, i) => {
    const comps = {
      form: formScore(r.form),
      barrier: barrierScore(r.barrier, runners.length, race.distance, code),
      track: trackScore(r.track_pref, race.condition, r.suit),
      classWeight: classWeightScore(r, avgW, code),
    };
    let logit = 0;
    for (const k of Object.keys(comps)) logit += K * w[k] * (comps[k] - 0.5);
    if (hasOdds && market.fair[i] > 0) logit += w.odds * Math.log(market.fair[i] * runners.length);
    return { runner: r, comps, logit, marketP: hasOdds ? market.fair[i] : null, rawImplied: market.raw[i] || null };
  });
  const mx = Math.max(...rows.map((x) => x.logit));
  const exps = rows.map((x) => Math.exp(x.logit - mx));
  const sum = exps.reduce((a, b) => a + b, 0);
  rows.forEach((x, i) => {
    x.modelP = exps[i] / sum;
    x.fairOdds = fairOdds(x.modelP);
    x.edge = Number(x.runner.odds) > 1 ? valueEdge(x.modelP, x.runner.odds) : null;
    x.badge = x.edge == null ? null : edgeBadge(x.edge);
  });
  rows.sort((a, b) => b.modelP - a.modelP);
  rows.forEach((x, i) => { x.rank = i + 1; });
  return { runners: rows, overround: market.overround, overroundPct: market.overroundPct, hasOdds };
}

export function pickHighlights(scored) {
  const rows = scored.runners || [];
  const top = rows[0] || null;
  const danger = rows[1] || null;
  const roughies = rows.filter((x) => x !== top && x !== danger && Number(x.runner.odds) >= 7 && x.edge != null && x.edge > 0);
  roughies.sort((a, b) => b.edge - a.edge);
  const value = roughies[0] || null;
  const overlays = rows.filter((x) => x.edge != null && x.edge >= 0.03);
  return { top, danger, value, overlays };
}

// ---------- Exotics ----------
export function permutations(n, k) {
  if (k > n || k < 1) return 0;
  let p = 1;
  for (let i = 0; i < k; i++) p *= n - i;
  return p;
}

// Next-to-Jump preview: most likely winner + best positive-edge runner (null when none beats its price).
export function racePreview(scored) {
  const rows = scored.runners || [];
  const top = rows[0] || null;
  const vals = rows.filter((x) => x.edge != null && x.edge > 0).sort((a, b) => b.edge - a.edge);
  return { top, value: vals[0] || null };
}

export function exoticSuggestions(scored, unit = 1) {
  const rows = scored.runners || [];
  const nums = (n) => rows.slice(0, n).map((x) => x.runner.no);
  const mk = (type, legs, size) => {
    if (rows.length < Math.max(legs, size)) return null;
    const combos = permutations(size, legs);
    return { type, runners: nums(size), combos, cost: round(combos * unit, 2), flexiPct: 100 };
  };
  return [mk('Exacta box', 2, 3), mk('Trifecta box', 3, 4), mk('First 4 box', 4, 5)].filter(Boolean);
}

export function flexiPercent(budget, combos) {
  return combos > 0 ? round((budget / combos) * 100, 1) : 0;
}

// ---------- Dutching ----------
export function dutch(totalStake, oddsList) {
  const T = Number(totalStake);
  const odds = oddsList.map(Number).filter((o) => o > 1);
  if (!(T > 0) || !odds.length) return null;
  const inv = odds.map((o) => 1 / o);
  const book = inv.reduce((a, b) => a + b, 0);
  const stakes = inv.map((p) => round((T * p) / book, 2));
  const returns = stakes.map((s, i) => round(s * odds[i], 2));
  const guaranteed = Math.min(...returns);
  const staked = round(stakes.reduce((a, b) => a + b, 0), 2);
  return {
    stakes, returns, staked,
    guaranteedReturn: round(guaranteed, 2),
    netProfit: round(guaranteed - staked, 2),
    bookPct: round(book * 100, 1),
    combinedOdds: round(1 / book, 2),
    profitable: book < 1,
  };
}

// ---------- Tracker ----------
export function betPnl(bet) {
  const s = Number(bet.stake) || 0;
  const o = Number(bet.odds) || 0;
  const po = Number(bet.placeOdds) || 0;
  const type = bet.type || 'win';
  switch (bet.result) {
    case 'won':
      if (type === 'place') return round(s * ((po || o) - 1), 2);
      if (type === 'each-way') return round(s * (o - 1) + s * ((po || 1) - 1), 2);
      return round(s * (o - 1), 2);
    case 'placed':
      if (type === 'place') return round(s * ((po || o) - 1), 2);
      if (type === 'each-way') return round(-s + s * ((po || 1) - 1), 2);
      return round(-s, 2);
    case 'lost':
      return round(type === 'each-way' ? -2 * s : -s, 2);
    default:
      return 0;
  }
}

export const betOutlay = (bet) => (bet.type === 'each-way' ? 2 : 1) * (Number(bet.stake) || 0);

export function trackerStats(bets) {
  const settled = bets.filter((b) => ['won', 'placed', 'lost'].includes(b.result));
  const won = settled.filter((b) => b.result === 'won').length;
  const placed = settled.filter((b) => b.result === 'placed').length;
  const turnover = round(settled.reduce((a, b) => a + betOutlay(b), 0), 2);
  const pnl = round(settled.reduce((a, b) => a + betPnl(b), 0), 2);
  return {
    total: bets.length,
    pending: bets.length - settled.length,
    settled: settled.length,
    won, placed,
    lost: settled.length - won - placed,
    strikeRate: settled.length ? round((won / settled.length) * 100, 1) : 0,
    placeRate: settled.length ? round(((won + placed) / settled.length) * 100, 1) : 0,
    turnover, pnl,
    roi: turnover ? round((pnl / turnover) * 100, 1) : 0,
  };
}

// ---------- Quick-paste parser ----------
const COND_RE = /\b(firm|good|soft|heavy)\s*(\d{1,2})?\b/i;

export function parseHeader(text) {
  const out = {};
  const first = String(text || '').split(/\r?\n/).slice(0, 3).join(' ');
  const dist = first.match(/\b(\d{3,4})\s?m\b/i);
  if (dist) out.distance = Number(dist[1]);
  const cond = first.match(COND_RE);
  if (cond) { out.condition = cond[1][0].toUpperCase() + cond[1].slice(1).toLowerCase(); if (cond[2]) out.rating = Number(cond[2]); }
  const rn = first.match(/\b(?:R|Race\s*)(\d{1,2})\b/i);
  if (rn) out.raceNo = Number(rn[1]);
  return out;
}

export function parseRunnerLine(line) {
  let s = String(line || '').replace(/\t/g, ' ').trim();
  const m = s.match(/^#?\s*(\d{1,2})\s*[.):\-]?\s+(.*)$/);
  if (!m) return null;
  const no = Number(m[1]);
  let rest = m[2];
  const r = { no, name: '', barrier: null, odds: null, form: '', weight: null, jockey: '', trainer: '', scratched: false };
  if (/\b(scr|scratched|scratching)\b/i.test(rest)) r.scratched = true;
  const take = (re, fn) => { const mm = rest.match(re); if (mm) { fn(mm); rest = rest.replace(mm[0], ' '); } return !!mm; };
  take(/\$\s*(\d+(?:\.\d+)?)/, (mm) => { r.odds = Number(mm[1]); });
  if (r.odds == null) take(/(?:^|\s)(?:odds|win)[:\s]*(\d+\.\d{1,2})\b/i, (mm) => { r.odds = Number(mm[1]); });
  take(/\(\s*(?:barrier|bar|b|box)?\s*(\d{1,2})\s*\)/i, (mm) => { r.barrier = Number(mm[1]); })
    || take(/\b(?:barrier|bar|box)\s*:?\s*(\d{1,2})\b/i, (mm) => { r.barrier = Number(mm[1]); })
    || take(/\b[Bb](\d{1,2})\b/, (mm) => { r.barrier = Number(mm[1]); });
  take(/\b(\d{2}(?:\.\d)?)\s?kg\b/i, (mm) => { r.weight = Number(mm[1]); });
  take(/\b(?:J|Jockey|D|Driver)\s*:\s*([A-Za-z'.\- ]+?)(?=\s+(?:T|Trainer)\s*:|\s{2,}|\s*\||$)/i, (mm) => { r.jockey = mm[1].trim(); });
  take(/\b(?:T|Trainer)\s*:\s*([A-Za-z'.&\- ]+?)(?=\s+(?:J|Jockey|D|Driver)\s*:|\s{2,}|\s*\||$)/i, (mm) => { r.trainer = mm[1].trim(); });
  take(/\bform\s*:?\s*([0-9xX][0-9xX\-–]*)/i, (mm) => { r.form = mm[1]; })
    || take(/(?:^|\s)([0-9xX]{1,2}(?:[-–][0-9xX]{1,2}){1,9})(?=\s|$)/, (mm) => { r.form = mm[1]; })
    || take(/(?:^|\s)(?=[0-9xX]*[xX0-9]{3,})([0-9]*[xX][0-9xX]*|[0-9]{3,10})(?=\s|$)/, (mm) => { r.form = mm[1]; });
  r.form = r.form.toLowerCase();
  const name = rest
    .replace(/\b(scr|scratched|scratching)\b/ig, ' ')
    .replace(/[|•·]/g, ' ')
    .replace(/\(\s*\)/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .replace(/[-–,:]+$/, '')
    .trim();
  r.name = titleCase(name);
  if (!r.name) return null;
  return r;
}

export function titleCase(s) {
  if (!s) return '';
  if (s !== s.toUpperCase()) return s;
  return s.toLowerCase().replace(/\b([a-z])/g, (c) => c.toUpperCase()).replace(/'([A-Z])/g, (m, c) => "'" + c.toLowerCase());
}

export function parseRaceText(text) {
  const header = parseHeader(text);
  const runners = [];
  const seen = new Set();
  for (const line of String(text || '').split(/\r?\n/)) {
    const r = parseRunnerLine(line);
    if (!r || seen.has(r.no)) continue;
    seen.add(r.no);
    runners.push(r);
  }
  return { header, runners };
}

// ---------- AI brief ----------
export function raceBrief(race, scored) {
  const code = CODES[race.code || 'thoroughbred'];
  const lines = [];
  lines.push('You are an expert Australian racing analyst. Analyse this ' + code.label.toLowerCase() + ' race and give me: a top pick, a danger, a value roughie, and exotic box suggestions, with short reasoning. Flag any runner whose odds look like an overlay.');
  lines.push('');
  lines.push('RACE: ' + [race.venue, race.raceNo ? 'R' + race.raceNo : '', race.name, race.distance ? race.distance + 'm' : '', race.condition ? 'Track: ' + race.condition + (race.rating ? ' ' + race.rating : '') : ''].filter(Boolean).join(' | '));
  if (race.example) lines.push('NOTE: Example/demo race card, not a live race.');
  if (scored?.hasOdds) lines.push('Market overround: ' + scored.overroundPct + '%');
  lines.push('');
  lines.push('RUNNERS (no. name | ' + code.drawLabel.toLowerCase() + ' | odds | form (oldest→latest) | ' + (code.hasWeight ? 'weight | ' : '') + code.riderLabel.toLowerCase() + ' | trainer | my model win% | fair odds):');
  const byNo = new Map((scored?.runners || []).map((x) => [x.runner.no, x]));
  for (const r of race.runners || []) {
    const x = byNo.get(r.no);
    const parts = [r.no + '. ' + r.name, code.drawLabel + ' ' + (r.barrier ?? '?'), r.odds ? '$' + Number(r.odds).toFixed(2) : 'no odds', 'form ' + (r.form || '-')];
    if (code.hasWeight) parts.push(r.weight ? r.weight + 'kg' : '-');
    parts.push(r.jockey || '-', r.trainer || '-');
    if (r.scratched) parts.push('SCRATCHED');
    else if (x) parts.push((x.modelP * 100).toFixed(1) + '%', '$' + x.fairOdds.toFixed(2));
    lines.push(parts.join(' | '));
  }
  lines.push('');
  lines.push('Please use the latest form, gear changes and scratchings if you can check them, and keep it concise. Gamble responsibly.');
  return lines.join('\n');
}

// ---------- Next to Jump ----------
// Races with a jumpAt (epoch ms) sorted soonest first. Races that jumped more than graceMs ago drop off.
export function nextToJump(races, now = Date.now(), code = 'all', graceMs = 2 * 60 * 1000) {
  return (races || [])
    .filter((r) => Number.isFinite(Number(r.jumpAt)) && Number(r.jumpAt) > 0)
    .filter((r) => code === 'all' || (r.code || 'thoroughbred') === code)
    .filter((r) => Number(r.jumpAt) - now > -graceMs)
    .sort((a, b) => Number(a.jumpAt) - Number(b.jumpAt));
}

export function formatCountdown(ms) {
  if (!Number.isFinite(ms)) return '—';
  if (ms <= 0) return ms > -60000 ? 'Jumping' : 'Jumped';
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  if (h > 0) return h + 'h ' + String(m).padStart(2, '0') + 'm';
  return m + 'm ' + String(sec).padStart(2, '0') + 's';
}

// 'jumped' at/after jump, 'soon' under 5 minutes, else 'later'.
export function countdownState(ms) {
  if (!Number.isFinite(ms)) return 'none';
  if (ms <= 0) return 'jumped';
  if (ms < 5 * 60 * 1000) return 'soon';
  return 'later';
}

// "HH:MM" today (local) → epoch ms; if more than 6 h in the past, assume tomorrow.
export function timeToJumpAt(hhmm, now = Date.now()) {
  const m = String(hhmm || '').match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const d = new Date(now); d.setHours(Number(m[1]), Number(m[2]), 0, 0);
  let t = d.getTime();
  if (t < now - 6 * 3600 * 1000) t += 24 * 3600 * 1000;
  return t;
}
export function jumpAtToTime(ms) {
  if (!Number.isFinite(Number(ms)) || !ms) return '';
  const d = new Date(Number(ms));
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}
