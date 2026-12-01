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

## Released — 2026-12-02 (Asia/Kuala_Lumpur)

- Feature commit: 9ac49f9a0cbf6902168ec66987cfef03d660e709; matching preview tree 287defacf3da5b100244c2ba70b48512e38e81ab. Preview CI [46685649024](https://github.com/KenSeiisme/KenSei-Workshop/actions/runs/46685649024) passed both jobs, and Vercel succeeded before production publication.
- The Vercel preview URL requires SSO; its deployment/build and CI were verified. Interactive browser acceptance used the local candidate with the real production backend, then the actual public production URL. Do not label the protected preview as interactively tested.
- Production English/Traditional Chinese routes, eleven exact JS assets and game-next.css matched the tested commit.
- Atomically activated v3: removed **8** public results (5 v1 / 3 v2), cleared **9** receipts and retired **14** old sessions. Old active sessions and old result/receipt counts are zero. Unstarted/finished v2 rooms retire; already-started v2 matches can complete, without starting a new v2 rematch.
- Preservation counts before/after cutoff: **69 private saves, 11 milestone unlocks, 38 hub-ledger rows and 34 hub runs**, unchanged.
- The production browser completed Classic with real keyboard input and received **Verified v3**. Duplicate finish returned the same receipt, another account was denied, and the score appeared in the current leaderboard and public Profile. V2 ranked starts were rejected; the old Block Drop archive was unavailable.
- Temporary users, sessions, owned rooms and their verified test result were deleted. Both test identities were subsequently rejected by Auth. Local credentials were removed. Anonymous Classic leaderboard returns v3 with zero rows.
- Final local checks: formatting, 1,540 explicit message calls with no gaps, 47/47 unit suites, 26/26 database suites, clean build/asset structure, 116 public URLs and 126 localized pages.
- Chromium/Firefox/WebKit workflows passed. Exact-default controls migrate, custom keys remain, and Auto/Reduced/Off preserve the canvas and score. Real v2 restore / Previous rules and valid v1 JSON export were checked.
- Real two-player Ready also passed with Space/Enter inside the board's recovery panel. Real replay and cancellation proof remains seven windows / 13 locks: attack 2, blocked 1, sent 1.
- Local Node 24 stress probe: 200 paired 48-input windows, maximum 3.1 ms; a two-hour tick traversal took 43 ms. Production Edge shutdown logs for version 4 observed up to 388 ms CPU and 11.8 MB memory **per isolate**, not a claimed per-request maximum.
- Desktop and 390px touch-sized WebM recordings and screenshots were reviewed using a synthetic, local-only T-Spin Double / Combo 3 / B2B 4 fixture. These are layout/feedback evidence, not ranked results or a physical phone test.

Android physical controls, device-speaker sound and real-device landscape remain pending manual checks. No physical-device pass is claimed.

Local commands: node scripts/test.mjs unit; node scripts/test.mjs database; python tests/unit/i18n-coverage.py; python tests/unit/localization.py; python scripts/verify-structure.py; node tests/browser/block-drop-v2.cjs; node tests/browser/block-drop-v3.cjs. Set WORKSHOP_BROWSER_ENGINE=firefox or webkit to repeat browser workflows.
