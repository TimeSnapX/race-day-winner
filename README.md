# Race Day Winner (v2)

Mobile-first, offline-first PWA for Australian racing — Horses, Greyhounds and Harness.
Replaces the old Google AI Studio applets (Race Day Winner Picker + GallopGenius), which needed a
Gemini API key in `process.env`, had no PWA support, and asked the AI to guess races with no field data.

## Features
- **Next to Jump** strip: soonest-first, live ticking countdowns (amber < 5m, red at jump), code filter, 1-tap into Picks & Odds.
- Quick-paste parser for TAB / Punters / Racing.com style fields, plus a runner editor and per-race jump time.
- Transparent scoring: form, barrier/box, track condition & suitability, class/weight + connections, market odds.
  Model Win %, fair market % (overround stripped), fair odds and value edge (+EV / Overlay) badges.
- Handicapping sliders, Top Pick / Danger / Roughie, Exacta / Trifecta / First 4 box costs with flexi note.
- AUD dutching calculator (from race or custom odds), meet tracker (strike rate, place rate, P&L, ROI).
- "Copy Race Brief for AI" — paste into Grok Bot; no API keys in the browser.
- Example race cards are fictional **demo data** only.

Storage keys are all prefixed `rdw_`. Service worker `race-day-winner-v1` is network-first and never caches cross-origin/API/auth calls.

## Dev
`npm test` (Node 20+, zero dependencies). Serve the folder at `/race-day-winner/`.

Model estimates only — not betting advice. 18+. Gambling Help Online 1800 858 858.
