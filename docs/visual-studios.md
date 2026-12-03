# Visual studios and document delivery

The catalog contains 33 tools. Design Studio and Graph Studio load only on their own pages. Both language routes use the same editing nodes, data, history and files when the interface language changes.

## Design Studio

Create one square post (1080×1080), story (1080×1920), poster (1080×1440), video cover (1280×720) or custom canvas. The maximum is 8192 pixels per side and 40 megapixels. A scene supports 100 text/image/rectangle/ellipse/line layers and 10 local images, at most 20 MiB and 40 megapixels each, 100 MiB combined including undo resources.

Select a layer from the canvas or layer list. Drag to move; use the bottom-right handle to resize. Numeric properties control position, dimensions and rotation. Arrow keys nudge the selected unlocked layer; Shift increases the step. Escape cancels a gesture. Undo/redo, lock, visibility, alignment and layer order affect the same scene used for PNG/JPG export. JPEG uses white for transparent backgrounds.

Workspace drafts and JSON backups contain versioned layout, text and image-slot names only. Local recovery is separated by identity. Reopening never restores image bytes: select each missing slot and explicitly choose its source again. Export is blocked until visible missing slots are filled. Saving to an account is manual and uses the existing draft ownership/conflict-copy behavior. Files remain in page memory; they are not uploaded or embedded in backups.

## Image Studio

Existing recipes default to centered crops. Focus X/Y use normalized, orientation-corrected coordinates; click the focus preview or use its arrow keys. Enable up to four distinct output sizes. Each enabled size applies the same focal point and receives a dimension suffix. With no sizes enabled, the original single-output workflow remains.

Each source/size is a separate result. Retry failed images only retries unsuccessful variants, retaining successful download URLs. Previous valid results remain downloadable after failure or cancellation; settings changes mark them as previous. Per-image overrides remain in the current page; saved recipes contain the global settings only.

## Graph Studio

Plot up to eight `y=f(x)` expressions with `a–d` parameters. Trigonometric functions use radians. Parameter range, step and value are configurable. Pan, zoom, reset and numerical windows share one view. Empty, undefined and non-real samples remain gaps. Graphs are numerical samples, not symbolic proofs or exact intersections.

The pinned mathjs engine runs in a disposable Worker. Expressions are limited to 128 AST nodes, 500 characters, approved scalar functions, constants and arithmetic. Assignments, property access, arrays, imports and nested evaluation are rejected. Each job samples at most 19,208 points in total, discards obsolete responses and can be cancelled. No implicit, polar or parametric curves are included.

Export PNG (2000×1250), standalone SVG (1000×625) or valid sampled points as CSV. Recipes store expressions, parameters and view only.

## Data Studio charts

Bar, line and scatter charts use the entire current filtered table or complete successful SQL result, rather than the current page. Choose matching columns explicitly. Text-to-number conversion is opt-in; original values, including leading zeros, stay unchanged. Null/empty values remain gaps or are omitted. Non-numeric selected values produce an error. More than 10,000 input rows requires filtering or aggregation; no samples are silently truncated.

Chart presets contain source kind, column names, title, labels and presentation settings only. They use a distinct recipe kind so that Analyze recipes and chart recipes cannot overwrite or load into each other. After loading a preset, choose the source files and matching columns. PNG/SVG exports share the same chart renderer as Graph Studio.

## PDF batch stamps

The existing Page numbers / watermark operation accepts at most 10 PDFs, 50 MiB / 200 pages combined. Each output remains a separate original document with its editable form fields. Reordering stays within each document in the batch; page-range selection refers to the displayed combined page list.

Defaults: start at 1, reset for each document, bottom-center, 24-point margin, 12-point numbering. Enable continuous numbering to use the shared start across documents. Only selected stamped pages count toward `{pages}`; skipping the first output page removes it from both the numbering sequence and denominator. `{filename}` uses the original source name. A non-1 start can therefore produce a label such as `8/2`; choose an appropriate format if that is not intended.

Select All PDFs for shared settings or a document plus Override this PDF. Per-file overrides stay in page memory; reusable recipes contain shared settings only. Header/footer alignment, font size, margins and watermark location/angle are configurable. Text that does not fit the page produces an error. Numbering and text use rotation/CropBox-aware PDF.js coordinates; Chinese header/footer text uses the existing local full Unicode font. Watermarks are raster text overlays. Unsupported characters are reported instead of silently replaced.

Preview prepares the selected document using the actual output pipeline. Create download prepares the batch, then downloads a PDF or ZIP. Completed files have separate preview/download actions and failed documents can be retried. Cancelling or failing a new run keeps earlier valid outputs. Previous results are clearly marked after settings changes.

## Local handoffs

Image Studio, Graph Studio and Data Studio can send raster outputs to Design Studio. Design exports can be sent to Image Studio or PDF Toolkit. The existing BroadcastChannel handoff protocol, five-minute expiry, format/size checks and receipt deduplication remain in use. Existing Design content requires confirmation before adding received images. Receiving does not automatically export or process files.

## Verification

Run `python build.py`, `pnpm test:i18n`, `pnpm test:structure`, `pnpm test:unit`, `pnpm test:database` and `pnpm test:visual-studios` against a local static preview. Browser fixtures disable backend configuration and use synthetic local files; they are not evidence of live Google login or cross-device account saves.

The visual-studios browser suite covers design recovery and Workspace links, focal pixels, partial variant retry, actual BroadcastChannel transfer, graph restrictions/discontinuities, full-table/SQL charts, Chinese PDF extraction, editable forms, CropBox/rotation, ZIP delivery and bilingual layouts. Set `WORKSHOP_BROWSER_ENGINE=firefox` or `webkit` to run the same flows. Screenshots and exported fixtures stay under `_qa`.

Android physical touch and file-chooser behavior require a separate manual check. Manual tasks: make a poster, restore its layout and relink its image; drag the crop focus and export two sizes; move a graph parameter; create a chart; batch-stamp two PDFs and open the downloads in an independent reader.
