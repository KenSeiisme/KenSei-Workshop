# Block Drop v3

Six visual launch modes share the same 60 Hz rules: Classic, 40-line Sprint, 120-second Score Attack, Practice, Custom and an embedded Friend match. Only Classic, Sprint and Score Attack have public single-player boards. Friend matches remain private, best of three, under the existing two-room shared capacity.

## Awards and attack

All points multiply by the level **before** the placement. Soft/hard drop retain 1/2 points per cell.

| Clear                           | Base points             | Base attack   |
| ------------------------------- | ----------------------- | ------------- |
| Single / Double / Triple / Four | 100 / 300 / 500 / 800   | 0 / 1 / 2 / 4 |
| T-Spin 0 / 1 / 2 / 3            | 400 / 900 / 1400 / 2000 | 0 / 2 / 5 / 7 |
| Mini 0 / 1 / 2                  | 100 / 250 / 500         | 0 / 0 / 1     |

First clear starts Combo at 0; consecutive clearing placements increment it. A non-clearing placement resets it. Bonus points: 100 × Combo × level. Combo attack: 1 → 1, 2–3 → 2, 4–5 → 3, 6–7 → 4, 8–9 → 5, 10–11 → 6, 12–13 → 7, 14+ → 8.

Four-line and spin clears build B2B. Ordinary clears break it; non-clears retain it. From the second difficult clear, base points multiply by 1.5. Attack bonus rises at chain 2 / 4 / 7 to 1 / 2 / 3. Perfect Clear adds 2,000 × level and 8 attack.

T-Spins require three occupied corners after a successful rotation. Both front corners or the fifth 90-degree SRS kick upgrade to full; three-line Mini is full. The existing fixed 180-degree kick table is unchanged. Rules are independent of effects and sound.

Each side first cancels existing incoming lines. Both sides' remaining attacks enqueue only after the same tick has resolved, without first-player priority. Up to eight pending lines rise after a placement without a clear.

## Controls and feedback

Guideline defaults include arrows, Space, Z / Ctrl, X / Up, A for 180°, C / Shift, Esc and R, plus the numeric keypad. Exact old defaults migrate; customized layouts remain. Bindings accept up to eight unique physical codes per action and reject cross-action collisions. Click an action to add a key; Shift-click to replace its bindings.

Feedback consumes transient solo lock callbacks or confirmed room events. A room event identifies round, side and lock sequence. Multiple locks within one window survive; prediction, refresh and replay do not produce sent-line effects. Reduced/Off keep the true values, without decorative movement. Background reads do not disable Create, Join or Ready; user commands serialize behind reads.

## Versions and release gate

- v3 uses the wrapper in block-drop-v3.js, retaining v2 physics and independent award formulas.
- v2 private saves and already-started rooms keep v2 rules. v1 saves can be exported/deleted from expanded save management, but cannot be continued.
- New local bests and hub local submissions are versioned.
- The compatible migration adds room rules_version and preserves existing response fields. The authenticated Edge includes the version in internal accept requests.
- The migration never activates v3 or deletes scores automatically. The explicit private activate_block_drop_v3 function takes the release lock, switches the current version, deletes only Block Drop v1/v2 public results and nulls their receipts, abandoning their sessions in one transaction.
- Achievements, coins, hub statistics and private saves are retained. Historical Block Drop public boards are unavailable after activation. New-room requests from obsolete clients receive the update response, while already-started v2 rooms can finish.
