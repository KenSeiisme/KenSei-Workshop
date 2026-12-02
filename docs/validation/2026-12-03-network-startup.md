# Network Test startup recovery — 2026-12-03

## Reproduction and cause

Production remained on `Loading engine and optional connection information…` after Start. The browser requested `/tool-scripts/network-runner.html`, followed its 308 clean-URL redirect to `/tool-scripts/network-runner/`, and received HTTP 200 with `X-Frame-Options: DENY`. Chromium refused to load the measurement iframe. No measurement requests were made in this reproduction.

The earlier local preview did not emit the global production security headers, so the existing network tests could not catch this deployment-only failure. The header's behavior is documented by [MDN](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/X-Frame-Options).

## Fix

- Preserve global `DENY`. Allow `SAMEORIGIN` only for the measurement document's `.html`, clean and trailing-slash paths. External sites remain unable to frame it.
- Apply the configured global headers and exact-route overrides in the local preview server. Existing Xiangqi isolation headers remain unchanged.
- Stop an unresponsive startup after 15 seconds, show an actionable English/Traditional Chinese message and enable manual retry. Cancel, page hiding and successful measurement startup clear this deadline. A late response cannot update a later run.
- Add startup recovery to Chromium browser CI. The existing two-minute timeout test now waits until the fake engine actually enters measurement before advancing its clock.

## Local verification

- Full build, formatting, message coverage (1,619 calls, zero missing), localized-page checks and 48/48 unit suites passed.
- `tests/browser/network-startup.cjs` passed Chromium (Edge), Firefox and WebKit: response headers, no automatic traffic, measurement startup, cancellation, blocked frames, stalled imports, late import responses, failed imports and bilingual retry guidance.
- `tests/browser/network-guards.cjs` passed: destination restrictions, no result uploads, 500 MB budget, actual 120-second measurement deadline and the pinned engine's HTTP 429 recovery.
- `tests/browser/network-dashboard.cjs` passed with the actual pinned engine and simulated network samples: charts, units, gauge, 320–1440px layout, IP exclusion, reports and history.

Tests use synthetic responses; no full 500 MB real-network test was required. Preview and production header/startup checks are recorded separately during release. No database or Edge changes are included.

## Preview evidence

Candidate `5f9d5ae` built as Vercel deployment `dpl_EKd1mjjvhPFmDiuF2DEtmkpBeUgc`. Authenticated retrieval of the actual clean runner URL returned HTTP 200, `text/html`, the correct module entry and exactly `X-Frame-Options: SAMEORIGIN`. PR #2 runs the release CI, including the new startup smoke test. The clean-build structural check passed with 33 tools, 15 games and 122 public URLs.

## Reproduction commands

```text
python build.py
python scripts/serve.py 8769
node tests/browser/network-startup.cjs
node tests/browser/network-guards.cjs
node tests/browser/network-dashboard.cjs
```

Set `TEST_BASE_URL` for a deployed version. The startup suite simulates the engine and blocks actual bandwidth traffic. Use `WORKSHOP_BROWSER_ENGINE=firefox` or `webkit` for additional engines.
