# Block Drop v3 acceptance — 2026-12-01

Scope: Block Drop scores/attacks, six visual modes, embedded friend stage, controls, per-lock feedback and compatible release. Existing pink/purple themes and bilingual interfaces retained.

## Rules and database

- Unit suites: 47/47 passed. Added actual T/mini pockets, fifth-kick classification, normal/non-clear chain behavior, level-before-lock awards, PC, combo/B2B boundaries and 30/60/120/144 Hz identical replay.
- Database suites: 26/26 passed after correcting the migration's Snake version guard. Added v3 cutoff, unchanged v2 saves/rooms, old-client rejection, ignored forged scores and idempotent finish.
- Added a regression exercising v3 all the way through the versus Edge's internal accept RPC. It confirms multiple lock events from one window and duplicate input does not place twice.
- Compatible production migration applied. games-session 14 and block-versus 4 deployed with JWT verification enabled. Main board remains v2 until final release.
- Before release: v1 has 5 public rows, v2 has 3; no user-owned active Block Drop room observed at baseline. Recheck immediately before cutoff.

## Browsers and real backend

- Chromium, Firefox and WebKit: both existing Block Drop workflow and new visual-mode workflow passed at 320/390/768/1440 widths. Actual Ctrl, 180-degree rotation, hard drop, retained canvas during language switching, private-save restore and PC feedback covered.
- Screenshots inspected for 320px setup and desktop PC effect; stage and mode artwork use native SVG/CSS/canvas. No animation library added.
- Two authorized temporary Auth identities: real private room create/join, shared capacity with Pong, both Ready, hard drop and Hold confirmed by Edge, duplicate batch, private Realtime subscription, second-tab read-only, pause/resume, explicit refresh takeover and concession passed.
- Two actual top-outs awarded exactly two rounds and one private match win.
- A deterministic placement driver using real authenticated Edge requests matched the browser engine's entire round state after every window. Seven windows / 13 lock events: total attack 2, blocked 1, sent 1. Countdown uses server time and heartbeat; test data never enters public scores.
- Found/fixed: internal accept missing rules_version; background polling disabling Ready during a click. Both now have targeted regression coverage.
- All backend measurements use isolated test accounts. Temporary account/room cleanup and production score/receipt counts must be recorded at final release.

## Remaining release checks

Preview CI/Vercel, final production asset hashes, atomic leaderboard cutoff, actual v3 public finish/Profile and cleanup are release gates. Android physical controls, device speakers and real-device landscape remain manual, not reported as passed.

Local commands: node scripts/test.mjs unit; node scripts/test.mjs database; python tests/unit/i18n-coverage.py; python tests/unit/localization.py; python scripts/verify-structure.py; node tests/browser/block-drop-v2.cjs; node tests/browser/block-drop-v3.cjs. Set WORKSHOP_BROWSER_ENGINE=firefox or webkit to repeat browser workflows.
