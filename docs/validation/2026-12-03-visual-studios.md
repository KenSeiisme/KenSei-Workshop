# Visual studios acceptance — 2026-12-03

## Candidate and compatibility

The release adds Design Studio and Graph Studio, bringing the catalog to 33 tools. Image Studio gains focal crops and up to four output sizes; Data Studio gains charts; PDF Toolkit gains per-document batch stamps. Existing storage, routes and processing libraries remain in use. No database migration, Storage bucket or Edge deployment is required by these changes.

The original checkout was at `03234e3`. Before release, current production `0309baf` was merged, retaining Studio 0.12.0, account authorization and the user manual. The merged build has **136 localized pages, 122 public sitemap URLs and 15 games**. The private Studio account/admin pages stay excluded. The pre-existing four local modifications (quality baseline, tool acceptance script and scanner template/catalog) are excluded from this release.

The legacy preview branch uses a separate history. It was inspected against the original base: application files matched, with only an older Block Drop acceptance note differing. A normal history merge caused broad historical conflicts, so it was aborted. The release uses a separate `workshop-visual-studios` candidate and pull-request preview instead of rewriting preview history.

## Automated functional evidence

| Check                      | Result and evidence                                                                                                                                                                                         |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Design output              | PNG independently read as 1080×1080. Versioned JSON contains layout, original user text and image slots, without data URLs, Blob URLs or file bytes. Missing images block export until explicitly relinked. |
| Workspace                  | A saved design appears among drafts and opens its exact record. The previous text-only draft rendering assumption was corrected.                                                                            |
| Focal crop                 | A red/green synthetic source cropped at its right focus exports the expected green pixels and exact 100×100 dimensions.                                                                                     |
| Multiple sizes             | A simulated failure of the second size retains the first download URL. Retrying only the failed variant succeeds; ZIP contains both distinct dimensions.                                                    |
| Cross-tool transfer        | Actual same-origin BroadcastChannel transfer from Graph Studio opens a Design canvas and imports one image slot. Received content does not alter local recovery until manually saved.                       |
| Graph engine               | AST restrictions reject assignment, property access and nested evaluation. `1/x` has separate path segments. PNG/SVG exports are valid; negative sample coordinates stay numeric in CSV.                    |
| Data charts                | A 120-row table produces all 120 chart points across table pages, preserving source leading zeros. A local DuckDB result with an explicit numeric cast can be charted without text conversion.              |
| PDF                        | Actual output retains two pages, a rotated CropBox and editable AcroForm values. Independent PDF.js extraction finds Chinese header text and `1/4`, `2/4`. Batch ZIP contains two independent PDFs.         |
| Security and compatibility | Seven preset tool types, design drafts and chart/stamp recipe kinds round-trip through existing schema; anonymous and cross-account reads/writes are rejected by isolated database tests.                   |

The same five-tool browser suite passed in **Chromium (Edge), Firefox and WebKit** with English/Traditional Chinese, dark/light theme checks and 320/390/768/1440px layouts. No page errors or media upload requests occurred. Browser configuration uses test fixtures and synthetic local files; this does not claim live Google login or physical-device verification.

Two issues found during acceptance were fixed: PDF.js document cleanup must use its loading task, and select options must not be included in accessible field names. New chart rendering also follows the actual site-theme attribute. The existing advanced image test now explicitly opens the collapsed recipe section.

## Reproduction

```text
python build.py
pnpm format:check
pnpm test:i18n
pnpm test:structure
pnpm test:unit
pnpm test:database
pnpm test:visual-studios
```

Use `python scripts/serve.py 8769` for the browser base. Set `WORKSHOP_BROWSER_ENGINE=firefox` or `webkit` for additional engines. Local artifacts are under `_qa/visual-studios/<engine>/`; suite logs include `_qa/final-visual-*.log` and `_qa/regression-*.log`. Additional regressions cover existing professional studios, tool workflows, handoff recovery, Workspace review and bilingual navigation.

The environment's sandbox could not start the installed Edge profile, so browser checks ran outside the sandbox against a loopback-only preview server. Pinned Black and additional test browsers were installed under ignored `_qa` paths; site production builds still use only Python's standard library. The formatter command was also run directly via its package script to avoid the local pnpm policy-network delay.

## Limits and remaining manual checks

- Graphs are bounded numerical samples and do not establish exact roots, limits or symbolic identities. Strongly oscillating functions may require zooming.
- Images remain in page memory. Reloaded design layouts need explicit source selection; Workspace saves do not retain media.
- PDF headers/footers use the local full font when required; unsupported characters and text that does not fit are reported. Watermarks are rendered text images.
- Android physical drawing handles, file selection, download opening and graph touch gestures remain manual checks. Simulated mobile viewports are not physical Android evidence.
- Real cross-device account saves were not repeated; the account API/schema is unchanged and owner isolation was tested with the existing isolated database fixtures.

Remote preview CI/build and production checks are completed after this local candidate verification; deployment identifiers are recorded in the delivery message and local release evidence.

## Local gates and first preview

- Full local suites: **48/48 unit**, **27/27 isolated database**. Formatting, explicit-message coverage, localized metadata and clean-build structure passed after merging current production.
- Existing browser regressions passed for professional studios stages 1/2, tool workflows, handoff recovery, Workspace match review and bilingual navigation. The new suite additionally exercises canvas dragging, layer locking and undo/redo.
- Candidate `98728ce` built successfully as Vercel deployment `dpl_2kouDtwqxpRRSrpQVy2LuVCCauFz`. The protected Design page returned HTTP 200 through authenticated Vercel access. PR #1 provides the candidate review and CI gate; production is not published before that gate passes.
- Candidate `6e446e3` passed both remote jobs in [Actions run 46950027540](https://github.com/KenSeiisme/KenSei-Workshop/actions/runs/46950027540). Its second Vercel preview returned the expected bilingual pages; Design core, Graph Worker, PDF renderer and shared CSS matched local source text.
- A final delayed-save test caught property-node replacement during a language change. The cache now keeps the same input nodes while saving. Chromium passed the delayed-save/locale check and the complete five-tool flow; the follow-up commit runs the same remote gates again before publication.
