# Text Toolkit direct editing — 2026-12-04

## Change and cause

The former advanced module intercepted direct-transform buttons and placed the computed result below the editor. In production, the preview began around 1,350px on desktop and 1,737px on a 390px phone viewport. Results existed but were outside the current view.

The tool now has one editable document. Case/space/line operations update it immediately. Literal batch replacements run only on Replace all; the panel then closes while retaining its settings. Statistics, copy, TXT output and named draft saves use the same current value. The original textarea, draft fields, routes and storage format remain in place.

A single editing controller owns changes and a 30-step undo/redo history. Typing uses a 500ms grouping window; paste, clear and composition are atomic. Find/replace fields retain native shortcuts. Loading another draft, explicit handoff/recovery or account replacement resets the document baseline; ordinary workspace refresh does not. Native touch undo events that cannot be cancelled before input use the same history.

The bilingual annotator previously protected textarea attributes together with user content. Opening-tag UI attributes now translate based on the parent context, while textarea/pre/code bodies remain protected. A focused parser regression and browser placeholder check cover both boundaries.

The existing 100,000 UTF-16-unit textarea limit is retained; the visible character count continues to count Unicode code points. Oversized case conversion or literal replacement fails before committing, without truncating text. Growing replacements are size-checked before allocating the expanded result.

## Verification

- Focused browser acceptance passes Chromium (Edge), Firefox and Windows WebKit: direct operations, no-op history, grouped typing, paste, synthetic IME events, touch-undo fallback, clear, redo branching and limit rejection.
- Same-node language/theme switching preserves selection and scroll. The TXT file is read back and compared with the current text; clipboard invocation is tested with a controlled browser fixture.
- Guest draft save/deep-link reopen and a real same-origin BroadcastChannel handoff pass. The imported document starts a fresh history. Existing local recovery, bilingual and account flows are checked separately.
- English/Traditional Chinese, dark/light and 320/390/768/1440px layouts show the main commands and at least six editor lines in a 640px-high viewport, without page overflow. A separate 720×450 viewport checks the layout equivalent of a 1440×900 desktop at 200% zoom; it is a viewport simulation, not a physical browser zoom check.
- Browser fixtures disable analytics and remote account configuration. They create no production account data and observe no content uploads. Viewports are simulated; physical Android soft-keyboard/IME testing and human screen-reader testing remain manual.

All 50 unit suites, format, bilingual coverage and clean structure checks pass. The learning-tool, bilingual and local-recovery browser regressions pass. The optional whole-site verify suite passes its updated Text section, then stops at an older Image Studio assertion that assumes one toast and the previous invalid-dimensions wording; that unrelated expectation is retained rather than changing Image behavior in this task.

A Linux Chromium CI run exposed selection loss when a toolbar button takes focus. It was reproduced locally in the pinned Chromium 151: the correct range was restored during the command, then cleared by the browser after the click. Commands capture the source selection before pointer focus changes (and before keyboard Tab traversal), and return to the original editor before restoring text and selection. The regression uses a focused editor, explicitly clears its selection during mousedown, and verifies the retained selection/scroll snapshot, including no-op operations. Separate checks cover selection after a line-menu command and successful batch replacement. Chromium 151, installed Edge, Firefox and Windows WebKit are checked separately.

## Reproduction and release

```text
python build.py
python scripts/serve.py 8769
pnpm test:text-direct-edit
pnpm test:i18n
pnpm test:structure
pnpm test:unit
```

Set TEST_BASE_URL and optionally WORKSHOP_BROWSER_ENGINE=firefox or webkit. Browser CI includes the new focused regression. The old Preview/Apply expectations in existing text tests are updated to direct editing. A formatting-only change to the latest production structural verifier is included so the existing formatting gate passes.

Preview/production commit identifiers, CI results and the final public-site input → transform → undo → TXT task are recorded in the release PR. No schema, RPC, media storage or dependency change is required.
