# Network Test: Brave startup recovery — 2026-12-05

## Evidence and limits

The user reports a 15-second startup failure in their normal desktop Brave window, while Brave private windows and Android work. A fresh isolated instance of the installed Brave 158 starts the production engine, as does Chromium 151. Production serves the runner with SAMEORIGIN and the engine with HTTP 200. The earlier global DENY framing failure is not present in these fresh contexts.

This narrows the remaining report to the existing browser profile; it does not identify a particular extension, Shields setting or stale cache entry. Testing a new profile does not prove that the user's existing profile is repaired. That confirmation remains manual after deployment.

Separately, a stalled optional metadata lookup delays startup by five seconds in the previous code. This is reproducible with intercepted metadata and the actual production runner. All diagnostic attempts block bandwidth transfers; their deliberate measurement failures are not failed engine-startup evidence.

## Changes

- Each explicit Start or Reload engine uses a versioned, unique runner URL. Its .html, clean and trailing-slash routes use no-store while retaining SAMEORIGIN. Global DENY remains in place. This avoids reusing an old runner document/redirect without clearing the user's site data.
- Optional connection metadata runs concurrently with engine loading. Its five-second abort and cancellation remain independent; late replies cannot update a stopped or different run.
- Separate workspace and engine loading states provide stage-specific failures and an inline Reload engine button. English and Traditional Chinese guidance identifies a hard reload and site-specific Brave/extension checks, without asserting that Brave itself is incompatible.
- The 15-second startup deadline ends at the first measurement phase. The separate 120-second measurement deadline starts there, matching the runner's elapsed/sample origin. Failed or incomplete runs remain excluded from history.

## Acceptance

The expanded startup suite checks response headers, no automatic traffic, fresh runner URLs, a pending metadata lookup, blocked frames, bilingual guidance, manual retry, stalled/failed engine imports, late callbacks and a full 120 seconds after slow startup. It also checks the recovery controls at 320px. BROWSER_EXECUTABLE_PATH permits an installed Brave run without changing the standard CI browser.

Run against the local static preview:

```text
python build.py
python scripts/serve.py 8792
node tests/browser/network-startup.cjs
node tests/browser/network-guards.cjs
node tests/browser/network-dashboard.cjs
pnpm test:i18n
pnpm format:check
```

Set TEST_BASE_URL and BROWSER_CHANNEL, or WORKSHOP_BROWSER_ENGINE=firefox/webkit. All network acceptance fixtures use simulated measurements, preserve the 500 MB guard, and block extra result-reporting destinations. They do not run a real full-bandwidth test. Physical Android is not retested in this change; the user's reported Android result is recorded separately above.

Preview CI, deployed headers, commit identifiers and public-site startup results are recorded in the release PR. No database, account settings, dependency or storage-format changes are required.
