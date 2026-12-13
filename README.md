# Race Day Winner (v2)

Mobile-first, offline-first PWA for Australian racing — Horses, Greyhounds and Harness.
Replaces the old Google AI Studio applets (Race Day Winner Picker + GallopGenius), which needed a
Gemini API key in `process.env`, had no PWA support, and asked the AI to guess races with no field data.

## Features
- **Live Next to Jump** from real AU/NZ races (horses, greyhounds, harness): venue, race no., distance, track, live countdowns, and per-race 🏆 Top Pick / 💎 Best Value (+EV) pills. Refresh Live + 60 s auto-refresh, Retry banner if the feed is unreachable.
- Live data: `scripts/fetch-live-races.mjs` (zero deps) pulls the public Neds racing feed (`nextraces` + `racecard`: runners, barriers, form, jockey/driver, trainer, weight, scratchings, latest fixed-win odds) into `data/live-races.json`; `.github/workflows/update-races.yml` runs it every ~5 min (GitHub cron is best-effort) and commits only on change.
- Market-anchored model: stripped fixed-odds market as the base, tilted by form, barrier/box, track and weight/connections. Model Win %, fair market %, fair odds, value edge badges, sliders, exotics boxes, AUD dutching and meet tracker.
- Optional "+ Add / Paste Race" drawer for any custom field; "Copy Race Brief for AI".

Storage keys are all prefixed `rdw_`. Service worker `race-day-winner-v1` is network-first and never caches cross-origin/API/auth calls.

## Dev
`npm test` (Node 20+, zero dependencies). Serve the folder at `/race-day-winner/`.

Model estimates only — not betting advice. 18+. Gambling Help Online 1800 858 858.
