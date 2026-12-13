import * as E from './engine.js';
import * as L from './live.js';
import { load, save } from './store.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const aud = (n) => (n < 0 ? '−$' : '$') + Math.abs(Number(n) || 0).toFixed(2);
const pct = (p, dp = 1) => (p * 100).toFixed(dp) + '%';
const odd = (o) => (Number(o) > 1 ? '$' + Number(o).toFixed(2) : '—');
const todayISO = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const clone = (x) => JSON.parse(JSON.stringify(x));

const CODE_ICON = { thoroughbred: '🏇', greyhound: '🐕', harness: '🛞' };

const state = {
  tab: load('tab', 'races'),
  theme: load('theme', 'dark'),
  race: ((r) => (r && !r.example ? r : null))(load('race', null)),
  weights: { ...E.DEFAULT_WEIGHTS, ...load('weights', {}) },
  bets: load('tracker', []),
  dutch: load('dutch', { stake: 100, mode: 'race', picks: [], custom: ['', '', '', ''] }),
  exoUnit: load('exo_unit', 1),
  trackerDate: todayISO(),
  trackerAll: false,
  saved: load('races', []),
  n2jCode: load('n2j_code', 'all'),
};
state.live = { status: 'loading', fetchedAt: null, source: '', region: '', races: [], error: '' };
state.addOpen = false;

function persist() {
  if (state.race && !state.race.example && !state.race.live && (state.race.runners || []).length) {
    state.saved = [clone(state.race), ...state.saved.filter((x) => x.id !== state.race.id)].slice(0, 20);
    save('races', state.saved);
  }
  save('race', state.race); save('weights', state.weights); save('tracker', state.bets);
  save('dutch', state.dutch); save('theme', state.theme); save('tab', state.tab); save('exo_unit', state.exoUnit);
}

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 1800);
}

const scored = () => (state.race ? E.scoreRace(state.race, state.weights) : { runners: [], overround: 0, overroundPct: 0, hasOdds: false });
const codeInfo = () => E.CODES[state.race?.code || 'thoroughbred'];
const blankRace = (code = 'thoroughbred') => ({ id: 'custom-' + Date.now(), example: false, live: false, code, venue: '', raceNo: null, name: '', distance: 1200, condition: 'Good', runners: [] });

// ---------- Theme ----------
function applyTheme() {
  document.documentElement.dataset.theme = state.theme;
  $('#themeBtn').textContent = state.theme === 'dark' ? '☀' : '☾';
  $('meta[name=theme-color]').setAttribute('content', state.theme === 'dark' ? '#0b1210' : '#eef2ec');
}

// ---------- Navigation ----------
function go(tab) {
  state.tab = tab;
  $$('.tab').forEach((s) => { s.hidden = s.dataset.tab !== tab; });
  $$('.bottomnav button').forEach((b) => b.classList.toggle('active', b.dataset.go === tab));
  render();
  window.scrollTo({ top: 0 });
  save('tab', tab);
}


// ---------- Live feed ----------
// Live feed: Cloudflare Worker (race-day-winner-feed) — real AU/NZ races, fields and fixed odds, 15 s edge cache, CORS enabled.
const FEED_URL = 'https://race-day-winner-feed.timesnapx.workers.dev/live';
async function loadLive(manual = false) {
  if (manual) { state.live.status = state.live.races.length ? 'refreshing' : 'loading'; renderLiveBits(); }
  try {
    const res = await fetch(FEED_URL + '?t=' + Date.now(), { cache: 'no-store' });
    if (!res.ok) throw new Error('Live feed HTTP ' + res.status);
    const j = await res.json();
    const races = (j.races || []).map(L.toEngineRace);
    state.live = { status: 'ok', fetchedAt: j.fetchedAt, source: j.source || '', region: j.region || '', races, error: '' };
    if (state.race?.live) {
      const fresh = races.find((x) => x.id === state.race.id);
      if (fresh) state.race = clone(fresh);
    }
    if (!state.race) {
      const first = E.nextToJump(races, Date.now())[0];
      if (first) state.race = clone(first);
    }
    if (manual) toast('Live feed refreshed');
  } catch (e) {
    state.live.status = 'error';
    state.live.error = navigator.onLine === false ? 'You are offline.' : 'Could not reach the live race feed.';
  }
  persist(); render();
}
function renderLiveBits() { if (state.tab === 'races') renderRaces(); if (state.tab === 'picks') renderPicks(); }

function liveBadgeHTML() {
  const lv = state.live;
  if (lv.status === 'loading') return '<div class="livebar"><span class="live-dot pending"></span><span>Loading live AU feed…</span></div>';
  if (lv.status === 'error' && !lv.races.length) return '';
  const ageMin = lv.fetchedAt ? (Date.now() - Date.parse(lv.fetchedAt)) / 60000 : 99;
  const stale = ageMin > 3;
  return '<div class="livebar"><span class="live-dot' + (stale ? ' stale' : '') + '"></span><span><b>Live ' + esc(lv.region === 'AU/NZ' ? 'AU Feed' : 'Feed') + '</b> · Updated <span data-age="' + esc(lv.fetchedAt) + '">' + L.feedAgeText(lv.fetchedAt) + '</span>' + (stale ? ' · delayed' : '') + '</span>' +
    '<button class="btn btn-sm" id="refreshLive" type="button">' + (lv.status === 'refreshing' ? '…' : '↻ Refresh Live') + '</button></div>';
}
function errorBannerHTML() {
  if (state.live.status !== 'error') return '';
  return '<div class="banner err"><b>Live feed unavailable.</b> ' + esc(state.live.error) + (state.live.races.length ? ' Showing the last races loaded.' : '') +
    '<div class="row" style="margin-top:8px"><button class="btn btn-sm btn-primary" id="retryLive" type="button">Retry</button></div></div>';
}

// ---------- Races tab ----------
function raceHeadHTML(r) {
  const tag = r.live ? '<span class="live-tag">Live' + (r.country && r.country !== 'AUS' ? ' · ' + esc(r.country) : '') + '</span>' : '<span class="chip">Your race</span>';
  const chips = [r.raceNo ? 'Race ' + r.raceNo : '', r.distance ? r.distance + 'm' : '', r.trackLabel || (r.condition ? r.condition + (r.rating ? ' ' + r.rating : '') : ''), E.activeRunners(r).length + ' runners'].filter(Boolean);
  if (r.jumpAt) chips.unshift('__CD__');
  return '<div class="race-head"><span class="venue">' + CODE_ICON[r.code || 'thoroughbred'] + ' ' + esc(r.venue || 'Untitled race') + '</span>' + tag + '</div>' +
    (r.name ? '<div class="muted small">' + esc(r.name) + '</div>' : '') +
    '<div class="chips">' + chips.map((c) => c === '__CD__' ? cdPill(r.jumpAt, 'chip') : '<span class="chip">' + esc(c) + '</span>').join('') + '</div>';
}

function cdPill(jumpAt, extra = '') {
  const ms = Number(jumpAt) - Date.now();
  return '<span class="cd ' + extra + ' cd-' + E.countdownState(ms) + '" data-jump="' + Number(jumpAt) + '">⏱ ' + E.formatCountdown(ms) + '</span>';
}

function previewPills(race) {
  const p = E.racePreview(E.scoreRace(race, state.weights));
  if (!p.top) return '';
  const t = p.top;
  let h = '<span class="pp pp-top">🏆 #' + esc(t.runner.no) + ' ' + esc(t.runner.name) + ' <em>(' + odd(t.runner.odds) + ' · ' + pct(t.modelP, 0) + ')</em></span>';
  if (p.value) h += '<span class="pp pp-val">💎 #' + esc(p.value.runner.no) + ' ' + esc(p.value.runner.name) + ' <em>(' + odd(p.value.runner.odds) + ' · +' + (p.value.edge * 100).toFixed(1) + '% edge)</em></span>';
  return '<span class="n2j-pills">' + h + '</span>';
}

function n2jHTML() {
  const pool = [...state.live.races, ...state.saved.filter((x) => x.jumpAt)];
  const list = E.nextToJump(pool, Date.now(), state.n2jCode).slice(0, 12);
  const filters = [['all', 'All'], ['thoroughbred', 'Horses'], ['greyhound', 'Greyhounds'], ['harness', 'Harness']];
  const empty = state.live.status === 'loading' ? 'Loading real races…' : state.live.status === 'error' && !state.live.races.length ? 'No live races loaded — tap Retry.' : 'No upcoming races for this code right now.';
  return '<div class="card n2j"><h2>⏱ Next to Jump <span class="sub">tap → picks &amp; odds</span></h2>' +
    '<div class="n2j-filters" role="tablist" aria-label="Next to Jump code filter">' + filters.map(([k, l]) => '<button type="button" data-n2jcode="' + k + '" class="' + (state.n2jCode === k ? 'active' : '') + '">' + l + '</button>').join('') + '</div>' +
    (list.length ? list.map((r) => '<button type="button" class="n2j-item' + (r.id === state.race?.id ? ' current' : '') + '" data-n2j="' + esc(r.id) + '">' +
      '<span class="n2j-ic">' + CODE_ICON[r.code || 'thoroughbred'] + '</span>' +
      '<span class="n2j-txt"><b>' + esc(r.venue) + ' R' + esc(r.raceNo ?? '?') + '</b><span>' + esc([r.distance ? r.distance + 'm' : '', r.trackLabel || r.condition, r.state || (r.country !== 'AUS' ? r.country : ''), r.live ? '' : 'Yours'].filter(Boolean).join(' · ')) + '</span></span>' +
      cdPill(r.jumpAt) + previewPills(r) + '</button>').join('') : '<div class="empty">' + empty + '</div>') +
    '<p class="small muted" style="margin:6px 0 0">🏆 Top pick = highest model win % · 💎 Best value = biggest positive edge vs fixed odds. Model estimates only.</p></div>';
}

function tickCountdowns() {
  const now = Date.now();
  document.querySelectorAll('[data-jump]').forEach((el) => {
    const ms = Number(el.dataset.jump) - now;
    const st = 'cd-' + E.countdownState(ms);
    el.textContent = '⏱ ' + E.formatCountdown(ms);
    if (!el.classList.contains(st)) { el.classList.remove('cd-later', 'cd-soon', 'cd-jumped', 'cd-none'); el.classList.add(st); }
  });
  document.querySelectorAll('[data-age]').forEach((el) => { el.textContent = L.feedAgeText(el.dataset.age, now); });
}
setInterval(tickCountdowns, 1000);

function renderRaces() {
  const r = state.race; const ci = codeInfo(); const s = scored();
  const runnersHTML = r && (r.runners || []).length ? r.runners.map((x) =>
    '<div class="runner' + (x.scratched ? ' scr' : '') + '">' +
      '<div class="no">' + esc(x.no) + '</div>' +
      '<div><div class="nm">' + esc(x.name) + (x.scratched ? ' <span class="chip">SCR</span>' : '') + '</div>' +
      '<div class="meta">' + ci.drawLabel + ' ' + esc(x.barrier ?? '?') + ' · Form ' + esc(x.form || '—') + (ci.hasWeight && x.weight ? ' · ' + esc(x.weight) + 'kg' : '') + (x.jockey ? ' · ' + esc(x.jockey) : '') + (x.trainer ? ' · T ' + esc(x.trainer) : '') + '</div></div>' +
      '<div class="act"><span class="odds">' + odd(x.odds) + '</span><button class="btn btn-sm" data-edit="' + esc(x.no) + '" aria-label="Edit runner ' + esc(x.no) + '">Edit</button></div>' +
    '</div>').join('') : '<div class="empty">No runners yet — paste a field or add runners.</div>';

  $('#tab-races').innerHTML = liveBadgeHTML() + errorBannerHTML() + n2jHTML() +
    (r ? '<div class="card">' + raceHeadHTML(r) +
      '<div class="row small muted" style="margin-top:10px;justify-content:space-between"><span>Market overround: <b id="ovr">' + (s.hasOdds ? s.overroundPct + '%' : '—') + '</b> (stripped for fair %)</span>' +
      '<button class="btn btn-sm btn-gold" type="button" data-go="picks">Picks →</button></div></div>' +
      '<div class="card"><h2>Runners <span class="sub">' + E.activeRunners(r).length + ' running</span></h2><div id="runnerList">' + runnersHTML + '</div>' +
      '<div class="row" style="margin-top:10px"><button class="btn" id="addRunner" style="flex:1">＋ Add runner</button><button class="btn btn-gold" id="copyBrief" style="flex:1">📋 Copy Race Brief for AI</button></div></div>' : '') +
    '<details class="card drawer"' + (state.addOpen ? ' open' : '') + ' id="addDrawer"><summary>＋ Add / Paste Race</summary>' +
      '<div class="grid2" style="margin-top:10px">' +
        '<label class="f">Code<select id="pCode">' + Object.entries(E.CODES).map(([k, v]) => '<option value="' + k + '">' + v.label + '</option>').join('') + '</select></label>' +
        '<label class="f">Jump time (today)<input id="pJump" type="time"></label></div>' +
      '<textarea id="paste" style="margin-top:8px" placeholder="Doomben R3 1350m Good 4&#10;1. Horse Name (Barrier 4) $3.80 1-2-1-4&#10;2. Another Horse (7) 57kg J: A. Rider T: B. Trainer $5.50 x213&#10;3. Third Horse (2) $12 SCR"></textarea>' +
      '<div class="row" style="margin-top:8px"><button class="btn btn-primary" id="parseBtn" style="flex:1">Parse &amp; load race</button><button class="btn" id="blankBtn">New blank</button></div>' +
      '<p class="small muted" style="margin:8px 0 0">One runner per line: number, name, (barrier), $odds, form (oldest→latest), optional kg, J:/T:. Header line picks up distance, track and race no.</p>' +
    '</details>';
}

// ---------- Runner editor ----------
function openRunner(no) {
  const ci = codeInfo();
  const existing = state.race.runners.find((x) => String(x.no) === String(no));
  const nextNo = Math.max(0, ...state.race.runners.map((x) => Number(x.no) || 0)) + 1;
  const r = existing || { no: nextNo, name: '', barrier: nextNo, odds: '', form: '', weight: '', jockey: '', trainer: '', jockey_rating: 3, trainer_rating: 3, track_pref: 'Any', suit: 3, scratched: false };
  const opt = (v, cur) => '<option value="' + v + '"' + (String(v) === String(cur) ? ' selected' : '') + '>' + v + '</option>';
  $('#runnerForm').innerHTML =
    '<h2 id="runnerDialogTitle">' + (existing ? 'Edit runner' : 'Add runner') + '</h2>' +
    '<div class="grid3"><label class="f">No.<input name="no" type="number" inputmode="numeric" min="1" value="' + esc(r.no) + '" required></label>' +
    '<label class="f">' + ci.drawLabel + '<input name="barrier" type="number" inputmode="numeric" min="1" value="' + esc(r.barrier ?? '') + '"></label>' +
    '<label class="f">Odds $<input name="odds" type="number" inputmode="decimal" step="0.01" min="1.01" value="' + esc(r.odds ?? '') + '"></label></div>' +
    '<label class="f">Name<input name="name" value="' + esc(r.name) + '" required placeholder="Runner name"></label>' +
    '<div class="grid2"><label class="f">Form (oldest→latest)<input name="form" value="' + esc(r.form) + '" placeholder="1-3-2-4"></label>' +
    (ci.hasWeight ? '<label class="f">Weight kg<input name="weight" type="number" inputmode="decimal" step="0.5" value="' + esc(r.weight ?? '') + '"></label>' : '<label class="f">Prefers going<select name="track_pref">' + ['Any', ...E.CONDITIONS].map((c) => opt(c, r.track_pref)).join('') + '</select></label>') + '</div>' +
    '<div class="grid2"><label class="f">' + (state.race.code === 'greyhound' ? 'Kennel / notes' : ci.riderLabel) + '<input name="jockey" value="' + esc(r.jockey) + '"></label>' +
    '<label class="f">Trainer<input name="trainer" value="' + esc(r.trainer) + '"></label></div>' +
    '<div class="grid3"><label class="f">' + (state.race.code === 'greyhound' ? 'Early speed' : ci.riderLabel) + ' rating<select name="jockey_rating">' + [1, 2, 3, 4, 5].map((v) => opt(v, r.jockey_rating)).join('') + '</select></label>' +
    '<label class="f">Trainer rating<select name="trainer_rating">' + [1, 2, 3, 4, 5].map((v) => opt(v, r.trainer_rating)).join('') + '</select></label>' +
    '<label class="f">Dist/track suit<select name="suit">' + [0, 1, 2, 3, 4, 5].map((v) => opt(v, r.suit)).join('') + '</select></label></div>' +
    (ci.hasWeight ? '<label class="f">Prefers going<select name="track_pref">' + ['Any', ...E.CONDITIONS].map((c) => opt(c, r.track_pref)).join('') + '</select></label>' : '') +
    '<label class="row" style="min-height:48px"><input type="checkbox" name="scratched" style="width:24px;min-height:24px"' + (r.scratched ? ' checked' : '') + '> Scratched</label>' +
    '<div class="row-end">' + (existing ? '<button type="button" class="btn btn-danger" data-del="' + esc(r.no) + '">Delete</button>' : '') +
    '<button type="button" class="btn btn-ghost" data-cancel>Cancel</button><button type="submit" class="btn btn-primary">Save</button></div>';
  $('#runnerForm').dataset.orig = existing ? String(existing.no) : '';
  $('#runnerDialog').showModal();
}

function saveRunner(form) {
  const f = new FormData(form);
  const num = (v) => (v === '' || v == null ? null : Number(v));
  const r = {
    no: Number(f.get('no')), name: String(f.get('name') || '').trim(), barrier: num(f.get('barrier')), odds: num(f.get('odds')),
    form: String(f.get('form') || '').trim(), weight: num(f.get('weight')), jockey: String(f.get('jockey') || '').trim(),
    trainer: String(f.get('trainer') || '').trim(), jockey_rating: Number(f.get('jockey_rating') || 3), trainer_rating: Number(f.get('trainer_rating') || 3),
    track_pref: String(f.get('track_pref') || 'Any'), suit: Number(f.get('suit') ?? 3), scratched: f.get('scratched') === 'on',
  };
  if (!r.name || !r.no) { toast('Name and number are required'); return false; }
  const orig = form.dataset.orig;
  const list = state.race.runners.filter((x) => String(x.no) !== orig && String(x.no) !== String(r.no));
  list.push(r); list.sort((a, b) => a.no - b.no);
  state.race.runners = list;
  markEdited(); persist(); render(); toast('Runner saved');
  return true;
}

function markEdited() {
  if (state.race?.live) { state.race.live = false; state.race.id = 'custom-' + Date.now(); state.race.name = 'Edited · ' + (state.race.name || ''); }
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch {
    const ta = document.createElement('textarea'); ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select(); let ok = false; try { ok = document.execCommand('copy'); } catch { ok = false; } ta.remove(); return ok;
  }
}

// ---------- Picks tab ----------
function pickCard(x, label, cls) {
  if (!x) return '<div class="pick ' + cls + '"><div class="lab">' + label + '</div><div class="nm muted">No overlay roughie</div><div class="small muted">Nothing at $7+ rates above its price right now.</div></div>';
  const b = x.badge ? '<span class="badge ' + x.badge.key + '">' + x.badge.label + '</span>' : '';
  return '<div class="pick ' + cls + '"><div class="' + (cls.includes('top') ? 'row' : 'head') + '" style="justify-content:space-between"><span class="lab">' + label + '</span>' + b + '</div>' +
    '<div class="nm">' + esc(x.runner.no) + '. ' + esc(x.runner.name) + '</div>' +
    '<div class="stats">' +
      '<div class="stat"><b>' + pct(x.modelP) + '</b><span>Model win</span></div>' +
      '<div class="stat"><b>' + odd(x.runner.odds) + '</b><span>Price</span></div>' +
      (cls.includes('top') ? '<div class="stat"><b>' + (x.marketP != null ? pct(x.marketP) : '—') + '</b><span>Market</span></div><div class="stat"><b>' + odd(x.fairOdds) + '</b><span>Fair odds</span></div>' : '') +
    '</div>' +
    '<button class="btn btn-sm' + (cls.includes('top') ? ' btn-gold' : '') + '" data-log="' + esc(x.runner.no) + '" style="margin-top:10px;width:100%">＋ ' + (cls.includes('top') ? 'Log to Tracker' : 'Log pick') + '</button></div>';
}

const SLIDERS = [['form', 'Form', 2], ['barrier', 'Barrier', 2], ['track', 'Track cond.', 2], ['classWeight', 'Class/Weight', 2], ['odds', 'Odds value', 1.5]];

function renderPicks() {
  const r = state.race;
  if (!r) { $('#tab-picks').innerHTML = liveBadgeHTML() + errorBannerHTML() + '<div class="card empty">Tap a race on <b>Next to Jump</b> to see real picks &amp; odds.<div class="row" style="justify-content:center;margin-top:10px"><button class="btn btn-primary" data-go="races">Next to Jump</button></div></div>'; return; }
  const s = scored(); const h = E.pickHighlights(s);
  const exo = E.exoticSuggestions(s, state.exoUnit);
  const maxP = Math.max(0.01, ...s.runners.map((x) => Math.max(x.modelP, x.marketP || 0)));
  $('#tab-picks').innerHTML =
    '<div class="card">' + raceHeadHTML(r) + (r.live ? '<div class="row small muted" style="margin-top:10px;justify-content:space-between"><span>Fixed odds · feed updated <span data-age="' + esc(state.live.fetchedAt) + '">' + L.feedAgeText(state.live.fetchedAt) + '</span></span><button class="btn btn-sm" id="refreshOdds" type="button">↻ Refresh Odds</button></div>' : '') + '</div>' +
    (s.runners.length ? '<div class="hero">' + pickCard(h.top, '🏆 Top pick · Win', 'top') +
      '<div class="duo">' + pickCard(h.danger, '⚠️ Danger', 'small-pick') + pickCard(h.value, '💎 Roughie', 'small-pick') + '</div></div>' : '<div class="card empty">Load a race on the Races tab to see picks.</div>') +
    '<div class="card"><h2>Handicapping sliders <span class="sub">live re-rank</span></h2>' +
      SLIDERS.map(([k, label, max]) => '<div class="slider"><label for="w-' + k + '">' + label + '</label><input id="w-' + k + '" type="range" min="0" max="' + max + '" step="0.1" value="' + state.weights[k] + '" data-w="' + k + '"><output id="o-' + k + '">' + Number(state.weights[k]).toFixed(1) + '</output></div>').join('') +
      '<div class="row-end"><button class="btn btn-sm" id="resetW">Reset weights</button></div></div>' +
    '<div class="card"><h2>Model vs market <span class="sub">overround ' + (s.hasOdds ? s.overroundPct + '%' : '—') + ' stripped</span></h2>' +
      '<div class="legend"><span><i style="background:var(--turf)"></i>Model win %</span><span><i style="background:var(--faint)"></i>Fair market %</span></div>' +
      '<div id="rankList">' + s.runners.map((x) =>
        '<div class="rank"><div class="pos' + (x.rank === 1 ? ' p1' : '') + '">' + x.rank + '</div>' +
        '<div><div class="nm">' + esc(x.runner.no) + '. ' + esc(x.runner.name) + '</div>' +
          '<div class="bars"><div class="bar model"><i style="width:' + (x.modelP / maxP * 100).toFixed(1) + '%"></i></div><div class="bar mkt"><i style="width:' + ((x.marketP || 0) / maxP * 100).toFixed(1) + '%"></i></div></div>' +
          '<div class="comps">Model ' + pct(x.modelP) + ' · Mkt ' + (x.marketP != null ? pct(x.marketP) : '—') + ' · Fair ' + odd(x.fairOdds) + '<br>F ' + x.comps.form.toFixed(2) + ' · B ' + x.comps.barrier.toFixed(2) + ' · T ' + x.comps.track.toFixed(2) + ' · C ' + x.comps.classWeight.toFixed(2) + '</div></div>' +
        '<div class="right"><span class="odds">' + odd(x.runner.odds) + '</span>' + (x.badge ? '<span class="badge ' + x.badge.key + '">' + x.badge.label + '</span>' : '') +
          (x.edge != null ? '<span class="small ' + (x.edge >= 0 ? 'pos-num' : 'neg-num') + '">' + (x.edge >= 0 ? '+' : '') + (x.edge * 100).toFixed(0) + '% EV</span>' : '') + '</div></div>').join('') + '</div></div>' +
    '<div class="card"><h2>Exotics <span class="sub">boxed by model rank</span></h2>' +
      '<label class="f" style="margin-bottom:6px">Unit stake per combo (AUD)<input id="exoUnit" type="number" inputmode="decimal" min="0.1" step="0.5" value="' + esc(state.exoUnit) + '"></label>' +
      (exo.length ? exo.map((e) => '<div class="exo"><div><b>' + e.type + '</b><div class="small muted">' + e.runners.join(' · ') + ' — ' + e.combos + ' combos</div></div><div class="odds">' + aud(e.cost) + '</div></div>').join('') : '<div class="empty">Need at least 3 runners.</div>') +
      '<p class="small muted" style="margin:6px 0 0">Flexi: spend less and you get that % of the dividend (e.g. $12 on 24 combos = 50%).</p></div>';
}

// ---------- Dutching tab ----------
function renderDutch() {
  const s = scored(); const d = state.dutch;
  const avail = s.runners.filter((x) => Number(x.runner.odds) > 1);
  if (d.mode === 'race' && (!d.picks || !d.picks.length)) d.picks = avail.slice(0, 2).map((x) => x.runner.no);
  const chosen = d.mode === 'race' ? avail.filter((x) => d.picks.includes(x.runner.no)).map((x) => ({ label: x.runner.no + '. ' + x.runner.name, odds: Number(x.runner.odds) }))
    : d.custom.map((o, i) => ({ label: 'Selection ' + (i + 1), odds: Number(o) })).filter((x) => x.odds > 1);
  const res = E.dutch(d.stake, chosen.map((c) => c.odds));
  $('#tab-dutch').innerHTML =
    '<div class="card"><h2>AUD dutching calculator</h2>' +
      '<label class="f">Total stake (AUD)<input id="dStake" type="number" inputmode="decimal" min="1" step="1" value="' + esc(d.stake) + '"></label>' +
      '<div class="seg" style="margin-top:10px"><button data-dmode="race" class="' + (d.mode === 'race' ? 'active' : '') + '">From race</button><button data-dmode="custom" class="' + (d.mode === 'custom' ? 'active' : '') + '">Custom odds</button></div>' +
    '</div>' +
    (d.mode === 'race' ? '<div class="card"><h2>Pick 1–4 runners <span class="sub">' + (d.picks.length) + '/4</span></h2>' +
      '<div class="row" style="margin-bottom:6px">' + [2, 3, 4].map((n) => '<button class="btn btn-sm" data-topn="' + n + '">Top ' + n + '</button>').join('') + '</div>' +
      (avail.length ? avail.map((x) => '<label class="check"><input type="checkbox" data-dpick="' + esc(x.runner.no) + '"' + (d.picks.includes(x.runner.no) ? ' checked' : '') + '><span><b>' + esc(x.runner.no) + '. ' + esc(x.runner.name) + '</b><br><span class="small muted">Model ' + pct(x.modelP) + '</span></span><span class="odds">' + odd(x.runner.odds) + '</span></label>').join('') : '<div class="empty">Runners need odds to dutch.</div>') + '</div>'
      : '<div class="card"><h2>Custom odds</h2><div class="grid2">' + d.custom.map((o, i) => '<label class="f">Selection ' + (i + 1) + ' odds<input type="number" inputmode="decimal" step="0.01" min="1.01" data-cust="' + i + '" value="' + esc(o) + '" placeholder="$"></label>').join('') + '</div></div>') +
    '<div class="card" id="dutchResult"><h2>Your split</h2>' + (res ?
      '<table class="result-table"><thead><tr><th>Runner</th><th>Odds</th><th>Stake</th><th>Returns</th></tr></thead><tbody>' +
        chosen.map((c, i) => '<tr><td>' + esc(c.label) + '</td><td>' + odd(c.odds) + '</td><td><b>' + aud(res.stakes[i]) + '</b></td><td>' + aud(res.returns[i]) + '</td></tr>').join('') + '</tbody></table>' +
      '<div class="grid2" style="margin-top:12px"><div class="kpi"><span>Guaranteed return</span><b>' + aud(res.guaranteedReturn) + '</b></div><div class="kpi"><span>Net profit</span><b class="' + (res.netProfit >= 0 ? 'pos-num' : 'neg-num') + '">' + aud(res.netProfit) + '</b></div>' +
      '<div class="kpi"><span>Combined odds</span><b>' + odd(res.combinedOdds) + '</b></div><div class="kpi"><span>Book %</span><b>' + res.bookPct + '%</b></div></div>' +
      (res.profitable ? '' : '<p class="small neg-num" style="margin:8px 0 0">Book over 100% — these selections can\'t all win you a profit. Drop a runner or find better prices.</p>')
      : '<div class="empty">Enter a stake and pick at least one runner with odds.</div>') + '</div>';
}

// ---------- Tracker tab ----------
function renderTracker() {
  const list = state.trackerAll ? state.bets : state.bets.filter((b) => b.date === state.trackerDate);
  const st = E.trackerStats(list); const all = E.trackerStats(state.bets);
  const h = E.pickHighlights(scored());
  const pre = state.prefill || (h.top ? { runner: h.top.runner.no + '. ' + h.top.runner.name, odds: h.top.runner.odds } : {});
  $('#tab-tracker').innerHTML =
    '<div class="card"><h2>Meet tracker <span class="sub">' + (state.trackerAll ? 'All time' : esc(state.trackerDate)) + '</span></h2>' +
      '<div class="row" style="margin-bottom:10px"><input id="tDate" type="date" value="' + esc(state.trackerDate) + '" style="flex:1" aria-label="Meet date"><button class="btn btn-sm" id="tAll">' + (state.trackerAll ? 'This day' : 'All time') + '</button></div>' +
      '<div class="kpis"><div class="kpi"><span>Strike rate</span><b>' + st.strikeRate + '%</b></div><div class="kpi"><span>Place rate</span><b>' + st.placeRate + '%</b></div><div class="kpi"><span>P&amp;L</span><b class="' + (st.pnl >= 0 ? 'pos-num' : 'neg-num') + '">' + aud(st.pnl) + '</b></div>' +
      '<div class="kpi"><span>ROI</span><b>' + st.roi + '%</b></div><div class="kpi"><span>Turnover</span><b>' + aud(st.turnover) + '</b></div><div class="kpi"><span>Bets</span><b>' + st.won + '/' + st.settled + (st.pending ? ' <small class="muted">+' + st.pending + '</small>' : '') + '</b></div></div>' +
      '<p class="small muted" style="margin:8px 0 0">All-time: ' + all.settled + ' settled · ' + all.strikeRate + '% strike · ' + aud(all.pnl) + ' P&amp;L</p></div>' +
    '<div class="card"><h2>Log a pick</h2><form id="betForm">' +
      '<div class="grid2"><label class="f">Venue<input name="venue" value="' + esc(pre.venue || state.race?.venue || '') + '"></label><label class="f">Race no.<input name="raceNo" type="number" inputmode="numeric" value="' + esc(pre.raceNo || state.race?.raceNo || '') + '"></label></div>' +
      '<label class="f" style="margin-top:8px">Runner<input name="runner" required value="' + esc(pre.runner || '') + '" placeholder="e.g. 2. Sunshine Express"></label>' +
      '<div class="grid3" style="margin-top:8px"><label class="f">Bet<select name="type"><option value="win">Win</option><option value="place">Place</option><option value="each-way">Each way</option></select></label>' +
      '<label class="f">Stake $<input name="stake" type="number" inputmode="decimal" min="0.5" step="0.5" value="10" required></label>' +
      '<label class="f">Win odds<input name="odds" type="number" inputmode="decimal" step="0.01" min="1.01" value="' + esc(pre.odds || '') + '" required></label></div>' +
      '<label class="f" style="margin-top:8px">Place odds (optional)<input name="placeOdds" type="number" inputmode="decimal" step="0.01" min="1.01" placeholder="e.g. 1.80"></label>' +
      '<button class="btn btn-primary btn-block" type="submit" style="margin-top:10px">＋ Add to ' + esc(state.trackerDate) + '</button></form></div>' +
    '<div class="card"><h2>Picks <span class="sub">' + list.length + '</span></h2><div id="betList">' + (list.length ? list.slice().reverse().map((b) =>
      '<div class="bet"><div class="top"><div><div class="nm">' + esc(b.runner) + '</div><div class="small muted">' + esc([b.venue, b.raceNo ? 'R' + b.raceNo : '', b.type.replace('-', ' '), aud(b.stake) + ' @ ' + odd(b.odds) + (b.placeOdds ? ' / ' + odd(b.placeOdds) : ''), state.trackerAll ? b.date : ''].filter(Boolean).join(' · ')) + '</div></div>' +
      '<div class="odds ' + (E.betPnl(b) > 0 ? 'pos-num' : E.betPnl(b) < 0 ? 'neg-num' : 'muted') + '">' + (b.result === 'pending' ? 'Pending' : aud(E.betPnl(b))) + '</div></div>' +
      '<div class="btns">' + ['won', 'placed', 'lost'].map((res) => '<button data-res="' + res + '" data-bet="' + esc(b.id) + '" class="' + (b.result === res ? 'on-' + res : '') + '">' + res[0].toUpperCase() + res.slice(1) + '</button>').join('') +
      '<button data-delbet="' + esc(b.id) + '" aria-label="Delete pick">🗑</button></div></div>').join('') : '<div class="empty">No picks logged for this day yet.</div>') + '</div></div>';
}

function render() {
  applyTheme();
  ({ races: renderRaces, picks: renderPicks, dutch: renderDutch, tracker: renderTracker })[state.tab]?.();
}

// ---------- Events (delegated) ----------
document.addEventListener('click', async (e) => {
  const t = e.target.closest('button, [data-ex], [data-n2j]');
  if (!t) return;
  if (t.dataset.go) return go(t.dataset.go);
  if (t.dataset.n2jcode) { state.n2jCode = t.dataset.n2jcode; save('n2j_code', state.n2jCode); return render(); }
  if (t.id === 'refreshLive' || t.id === 'retryLive' || t.id === 'refreshOdds') return loadLive(true);
  if (t.dataset.n2j) { const src = state.live.races.find((x) => x.id === t.dataset.n2j) || state.saved.find((x) => x.id === t.dataset.n2j); if (src) { state.race = clone(src); state.dutch.picks = []; persist(); go('picks'); toast(src.venue + ' R' + (src.raceNo ?? '') + ' — picks & odds'); } return; }
  if (t.id === 'themeBtn') { state.theme = state.theme === 'dark' ? 'light' : 'dark'; persist(); return applyTheme(); }
  if (t.id === 'parseBtn') {
    const txt = $('#paste').value; const p = E.parseRaceText(txt);
    if (!p.runners.length) return toast('No runners found — check the format');
    const code = $('#pCode').value || 'thoroughbred';
    state.race = { ...blankRace(code), raceNo: p.header.raceNo || null, distance: p.header.distance || 1200, condition: p.header.condition || 'Good', rating: p.header.rating || null,
      jumpAt: E.timeToJumpAt($('#pJump').value), runners: p.runners.map((r) => ({ ...r, jockey_rating: 3, trainer_rating: 3, track_pref: null, suit: 3 })) };
    const firstLine = txt.split(/\r?\n/)[0] || '';
    if (!/^\s*#?\d{1,2}[.):\s]/.test(firstLine)) { const v = firstLine.replace(/\b(R|Race\s*)\d{1,2}\b.*$/i, '').replace(/\b\d{3,4}\s?m\b.*$/i, '').trim(); if (v) state.race.venue = v.slice(0, 40); }
    state.addOpen = false; state.dutch.picks = []; persist(); render(); return toast('Loaded ' + p.runners.length + ' runners');
  }
  if (t.id === 'blankBtn') { state.race = blankRace($('#pCode').value || 'thoroughbred'); state.race.jumpAt = E.timeToJumpAt($('#pJump').value); state.addOpen = false; persist(); return render(); }
  if (t.id === 'addRunner') { if (!state.race) state.race = blankRace(); return openRunner(null); }
  if (t.dataset.edit) return openRunner(t.dataset.edit);
  if (t.hasAttribute('data-cancel')) return $('#runnerDialog').close();
  if (t.dataset.del) { state.race.runners = state.race.runners.filter((x) => String(x.no) !== t.dataset.del); markEdited(); persist(); $('#runnerDialog').close(); render(); return toast('Runner removed'); }
  if (t.id === 'copyBrief') { const ok = await copyText(E.raceBrief(state.race, scored())); return toast(ok ? 'Race brief copied — paste it to Grok Bot' : 'Copy failed — long-press to copy'); }
  if (t.id === 'resetW') { state.weights = { ...E.DEFAULT_WEIGHTS }; persist(); return render(); }
  if (t.dataset.log) { const x = state.race.runners.find((r) => String(r.no) === t.dataset.log); state.prefill = { runner: x.no + '. ' + x.name, odds: x.odds, venue: state.race.venue, raceNo: state.race.raceNo }; go('tracker'); state.prefill = null; return toast('Pick ready — set stake & add'); }
  if (t.dataset.dmode) { state.dutch.mode = t.dataset.dmode; persist(); return render(); }
  if (t.dataset.topn) { state.dutch.picks = scored().runners.filter((x) => Number(x.runner.odds) > 1).slice(0, Number(t.dataset.topn)).map((x) => x.runner.no); persist(); return render(); }
  if (t.id === 'tAll') { state.trackerAll = !state.trackerAll; return render(); }
  if (t.dataset.res) { const b = state.bets.find((x) => x.id === t.dataset.bet); if (b) b.result = b.result === t.dataset.res ? 'pending' : t.dataset.res; persist(); return render(); }
  if (t.dataset.delbet) { state.bets = state.bets.filter((x) => x.id !== t.dataset.delbet); persist(); render(); return toast('Pick deleted'); }
});

document.addEventListener('input', (e) => {
  const t = e.target;
  if (t.dataset.w) { state.weights[t.dataset.w] = Number(t.value); save('weights', state.weights); const o = $('#o-' + t.dataset.w); if (o) o.textContent = Number(t.value).toFixed(1); scheduleRerank(); return; }
  if (t.id === 'dStake') { state.dutch.stake = Number(t.value); save('dutch', state.dutch); return rerenderKeepFocus(renderDutch, t); }
  if (t.dataset.cust != null) { state.dutch.custom[Number(t.dataset.cust)] = t.value; save('dutch', state.dutch); return rerenderKeepFocus(renderDutch, t); }
  if (t.id === 'exoUnit') { state.exoUnit = Math.max(0.1, Number(t.value) || 1); save('exo_unit', state.exoUnit); return; }
});

document.addEventListener('change', (e) => {
  const t = e.target;
  if (t.id === 'rVenue') { state.race.venue = t.value.trim(); markEdited(); persist(); return render(); }
  if (t.id === 'rNo') { state.race.raceNo = Number(t.value) || null; markEdited(); persist(); return render(); }
  if (t.id === 'rDist') { state.race.distance = Number(t.value) || null; markEdited(); persist(); return render(); }
  if (t.id === 'rJump') { state.race.jumpAt = E.timeToJumpAt(t.value); markEdited(); persist(); return render(); }
  if (t.id === 'rCond') { state.race.condition = t.value; markEdited(); persist(); return render(); }
  if (t.id === 'exoUnit') return render();
  if (t.dataset.dpick) {
    const no = Number(t.dataset.dpick); const p = new Set(state.dutch.picks);
    if (t.checked) { if (p.size >= 4) { t.checked = false; return toast('Max 4 runners'); } p.add(no); } else p.delete(no);
    state.dutch.picks = [...p]; persist(); return render();
  }
  if (t.id === 'tDate') { state.trackerDate = t.value || todayISO(); state.trackerAll = false; return render(); }
});

let rerankRaf = 0;
function scheduleRerank() { cancelAnimationFrame(rerankRaf); rerankRaf = requestAnimationFrame(() => { const y = window.scrollY; const active = document.activeElement?.id; renderPicks(); if (active) document.getElementById(active)?.focus({ preventScroll: true }); window.scrollTo({ top: y }); }); }
function rerenderKeepFocus(fn, el) { const id = el.id; const cust = el.dataset.cust; const pos = el.selectionStart; fn(); const n = id ? document.getElementById(id) : $('[data-cust="' + cust + '"]'); if (n) { n.focus({ preventScroll: true }); try { n.setSelectionRange(pos, pos); } catch {} } }

document.addEventListener('submit', (e) => {
  if (e.target.id === 'runnerForm') { if (e.submitter && e.submitter.type === 'submit') { e.preventDefault(); if (saveRunner(e.target)) $('#runnerDialog').close(); } return; }
  if (e.target.id === 'betForm') {
    e.preventDefault(); const f = new FormData(e.target);
    const bet = { id: 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), date: state.trackerDate, venue: String(f.get('venue') || '').trim(), raceNo: Number(f.get('raceNo')) || null,
      runner: String(f.get('runner') || '').trim(), type: String(f.get('type')), stake: Number(f.get('stake')), odds: Number(f.get('odds')), placeOdds: Number(f.get('placeOdds')) || null, result: 'pending' };
    if (!bet.runner || !(bet.stake > 0) || !(bet.odds > 1)) return toast('Runner, stake and odds required');
    state.bets.push(bet); persist(); render(); toast('Pick logged');
  }
});

// ---------- Install ----------
let deferredPrompt = null;
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredPrompt = e; $('#installBtn').textContent = '⬇ Install App'; });
window.addEventListener('appinstalled', () => { deferredPrompt = null; $('#installBtn').textContent = '✓ Installed'; toast('Installed — find it on your home screen'); });
$('#installBtn').addEventListener('click', async () => {
  if (standalone()) return toast('Already installed');
  if (deferredPrompt) { deferredPrompt.prompt(); try { await deferredPrompt.userChoice; } catch {} deferredPrompt = null; return; }
  $('#installDialog').showModal();
});
if (standalone()) $('#installBtn').textContent = '✓ Installed';

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {}));
}

document.addEventListener('toggle', (e) => { if (e.target.id === 'addDrawer') state.addOpen = e.target.open; }, true);

if (!['races', 'picks', 'dutch', 'tracker'].includes(state.tab)) state.tab = 'races';
go(state.tab);
loadLive();
setInterval(() => { if (document.visibilityState === 'visible') loadLive(); }, 30000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && state.live.fetchedAt && Date.now() - Date.parse(state.live.fetchedAt) > 30000) loadLive(); });
