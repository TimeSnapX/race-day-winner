// Isolated storage: every key is prefixed rdw_ so other timesnapx.github.io apps are never touched.
export const PREFIX = 'rdw_';
const mem = new Map();
const ls = () => { try { return globalThis.localStorage || null; } catch { return null; } };
const k = (key) => (key.startsWith(PREFIX) ? key : PREFIX + key);
export function load(key, fallback) {
  try {
    const s = ls();
    const raw = s ? s.getItem(k(key)) : mem.get(k(key));
    return raw == null ? fallback : JSON.parse(raw);
  } catch { return fallback; }
}
export function save(key, value) {
  const raw = JSON.stringify(value);
  try { const s = ls(); if (s) s.setItem(k(key), raw); else mem.set(k(key), raw); } catch { mem.set(k(key), raw); }
}
export function remove(key) { try { const s = ls(); if (s) s.removeItem(k(key)); } catch {} mem.delete(k(key)); }
// Clears only rdw_ keys.
export function clearAppData() {
  const s = ls();
  if (s) { const keys = []; for (let i = 0; i < s.length; i++) { const key = s.key(i); if (key && key.startsWith(PREFIX)) keys.push(key); } keys.forEach((x) => s.removeItem(x)); }
  for (const key of [...mem.keys()]) if (key.startsWith(PREFIX)) mem.delete(key);
}
