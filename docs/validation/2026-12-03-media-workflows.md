# Media workflow acceptance — 2026-12-03

## Scope

Video speed/fades, interval-based voice ducking, Audio Mix editing, windowed subtitle waveforms, private metadata-only editing projects and Audio/Subtitle → Video handoffs. The catalog remains 33 tools and 15 games. No database migration, Edge update, file upload service or new dependency is included. See [usage and constraints](../media-editing-projects.md).

## Local evidence

- Build: 136 localized pages; structure: 122 public URLs. Format and bilingual-message coverage pass.
- All 49 unit suites and 28 isolated database suites pass. After merging the independent Studio authorization update, its additional database suite also passes (29 total). New cases cover rate/cue mappings, fades, ducking, media whitelists, source budgets, oversize preservation, private draft RLS and atomic expected-version updates.
- Chromium (installed Edge) and Firefox export a real 60 fps WebM. Independent decoding checks a three-second result, black pixels at the cut and approximately 880 Hz from a 440 Hz source at 2× speed. Source captions are retimed with speed.
- Actual WAV output verifies approximately −12 dB Music attenuation while Voice remains audible. Preview region looping, keyboard playhead, split/duplicate undo/redo and restored source mappings pass.
- Real in-memory Audio → Video and SRT-only → Video transfers pass. Audio is not auto-inserted; captions create a separate track. Request monitoring finds no media uploads.
- Guest project save/reload/JSON contains no files or Blob URLs. Missing media blocks rendering until explicitly reselected. Two mocked-account browser views verify concurrent conflict copies, lost-ack retry and late-save/account-switch isolation; these are not real Google or cross-device tests.
- Existing Video Studio, professional OCR/Audio output, handoff recovery and authentication regressions pass. OCR output is checked by reading the actual searchable PDFs; existing Audio tests verify MP3, stereo pan, EQ and equal-power crossfade.
- Automated English/Traditional Chinese layouts cover 320, 390, 768 and 1440 px without page overflow. These are simulated viewports, not physical phones.

## Boundaries

The Windows WebKit runtime has no usable native video/audio decoder for the supplied fixture. Its checked path retains layout/project editing, subtitle text/downloads and actionable codec fallback; it does not establish native playback or encoded output support. Chromium and Firefox cover the real media output path separately.

The older optional `fifth-tools.cjs` suite has stale hard-coded category totals (expects 10 Utilities while the catalog has 12). Its PDF preview check also timed out when bypassing that old count. Those unrelated legacy assertions are not changed here; the focused subtitle and professional PDF/OCR suites are recorded separately.

Physical Android playback/listening, a real Google identity switch and two physical devices saving the same account project remain manual checks. No temporary production accounts are created for this front-end release. Browser fixtures and isolated database tests are labeled accordingly.

## Reproduction

```text
python build.py
python scripts/serve.py 8769
pnpm test:media-workflows
pnpm test:i18n
pnpm test:structure
pnpm test:unit
pnpm test:database
```

Preview deployment `dpl_7hWvDp7tmE6TtpmWyDTzdEzrynoY` for integrated candidate `14ff6b3` is READY. Authenticated fetches of English/Traditional Chinese pages and the new media/project/handoff modules return HTTP 200 with the expected content. PR [#3](https://github.com/KenSeiisme/KenSei-Workshop/pull/3) tracks the final release checks and production confirmation.

## Deployed recovery follow-up

The first production walk-through caught an import timing issue after reopening an Audio project: its old mapping button could be pressed before newly selected files had finished decoding. The previous layout survived, but the attempted render reported an unconfirmed mapping. The follow-up disables mapping controls during decoding, guards preview/project actions, retains expected slot metadata until replacement is confirmed, and stops stale import loops between files. A deliberately held decoder now verifies this boundary before releasing the source read and completing the render. The production test also waits for the explicit source-ready state before confirming.
