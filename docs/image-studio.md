# Image Studio: conversion and local cutouts

Image Studio remains one of the 33 tools. Batch, Edit, Remove background and Steps
keep independent inputs and results. No database, Edge Function or storage bucket
is added.

## Format support

| Format                   | Input                                      | Output                                              |
| ------------------------ | ------------------------------------------ | --------------------------------------------------- |
| JPG, PNG, WebP           | Yes                                        | Native browser fast path                            |
| AVIF, TIFF, BMP, JPEG XL | Yes                                        | Single 8-bit sRGB image                             |
| GIF                      | Explicit first-frame consent for animation | Static GIF                                          |
| Animated PNG/WebP        | Explicit first-frame consent               | Static PNG/WebP                                     |
| HEIC/HEIF                | Yes                                        | Convert to a supported output format                |
| ICO                      | Choose an entry, with dimensions shown     | 16/32/48/64/128/256px entries, padded transparently |
| SVG                      | Safe rasterization only, up to 2 MiB       | Raster formats only                                 |

TIFF uses one selected page. SVG scripts, animation, external images/fonts/styles
and foreignObject are rejected. No PSD layers, RAW development, animation export
or vectorization is provided. Output removes metadata including EXIF/GPS; conversion
does not preserve HDR, high bit depth, layers or all source color-gamut information.
PNG remains lossless. Transparent JPG/BMP regions use the selected background color.

Limits remain 20 files / 100 MiB combined, 20 MiB per file, 40 million pixels and
12,000px per dimension. Retained batch outputs and cutouts each have a 256 MiB
memory budget. Download results and use a smaller batch when this budget is reached.

## Background removal

High quality uses the fixed 512px BiRefNet Lite browser export (101,066,931 bytes).
The optional 320px U²-Net small model is 4,574,861 bytes. Only clicking Remove
background downloads model weights and the ~28.7 MB single-thread ONNX Runtime.
WebGPU is attempted, with CPU WASM fallback. Models use verified 16 MiB chunks.
Cache Storage contains model resources, never user images. Model requests bypass
the browser HTTP cache so Clear model cache removes the local model copies.

Work is sequential; inference/initialization and encoding have 60-second deadlines.
Downloads have a 30-second inactivity deadline. Cancel terminates the current worker,
retaining source images, prior masks and completed outputs. CPU performance varies;
the lightweight option remains available when the high-quality model cannot run.

The editor composites the original pixels through a mask. Restore/Erase support
size, hardness, feather, zoom, panning, touch and 30-step undo/redo. Older committed
brush strokes remain applied when they leave the undo window. AI can miss hair,
glass and low-contrast details; review before exporting. PNG is the default output;
solid-color output and original comparison are available. Completed results can be
downloaded, zipped, used in Edit/Batch, or sent to Design/PDF/OCR/File Renamer.

## Settings and source distribution

Image Studio writes version-2 settings recipes and accepts legacy/version-1 presets.
Other tools still write version 1. Recipes store model/render parameters only;
images, masks, brush strokes and results remain in page memory. A background recipe
opens its matching tab without starting inference. Identity changes cancel work.

`pnpm vendor:images` reproduces the selected assets. Fixed versions, licenses,
hashes, corresponding source archives and relinking/build instructions live in
`src/vendor/image-engine/`; the public credits page links to them. The two new
packages are pinned; Vercel's normal static build still uses Python standard library.

## Verification

```text
pnpm test:image-upgrade
pnpm test:image-models
node tests/browser/image-studio.cjs
node tests/browser/studios-stage1.cjs
node tests/browser/visual-studios.cjs
node tests/browser/image-steps.cjs
```

Use TEST_BASE_URL for the local server. `WORKSHOP_BROWSER_ENGINE=firefox` or `webkit`
selects another engine; BRAVE_PATH selects an installed Brave executable. Real model
inference is explicit in `test:image-models`; the ordinary smoke job checks format,
mask, lazy loading, cancellation and checksum failure without expensive AI inference.
