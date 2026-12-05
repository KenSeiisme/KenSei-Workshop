# Image engine source, build and replacement

The distributed binaries and models are unmodified upstream releases. The UI,
worker adapters and mask editor are Workshop code. Images never leave the browser.

`pnpm install --frozen-lockfile && pnpm vendor:images` restores the selected assets
and verifies model parts and corresponding source archives. `models.json` and
`sources.json` record exact revisions, byte counts and SHA-256 checksums.

## ImageMagick and LGPL components

- magick-wasm 0.0.46: commit `137a421b5d5f87747fb2d411c6c7d6db95e6065f`.
- Magick.Native 2026.1101.825: `ce236bfba506817317517c3d6113b5566ecd03cd`.
- ImageMagick: `5d1bcc55f2c83bc2ff802118b7369756610f3ad4`.
- Dependency build scripts: `8889f5cd9f0e0c1937a89350d95078d28a647a41`.

The local `sources/` archives include the wrapper, native bridge, ImageMagick,
dependency scripts and the LGPL-covered libde265, libheif, glib, liblqr and LibRaw
sources. All other dependency revisions are fixed by the included
`Dependencies/clone-dependencies.sh`. Full component copyright and license texts
are in `magick/NOTICE.txt`. No restrictions on modifying or reverse engineering
this combined image engine are imposed by the Workshop.

To rebuild or relink with modified LGPL components, unpack the native source and
ImageMagick source under `src/ImageMagick/ImageMagick`. Follow the pinned native
`.github/workflows/main.yml` WASM job, with Emscripten **6.0.6**, wasm **x86**, **Q8**,
one thread and OpenMP disabled. Use the pinned Dependencies scripts to obtain and
build the dependency source revisions instead of the workflow's prebuilt dependency
artifact. Replace any LGPL source before that build. Build ImageMagick with
`build/shared/build.imagemagick.sh wasm x86 Q8`, then the native bridge with
`build/shared/build.native.sh wasm x86 Q8`. The included scripts specify all compiler
and linker flags, export lists, configuration and copy steps.

Build the wrapper from the local magick-wasm source with its pinned dev dependencies
and the rebuilt native package (`npm run build`). Replace `magick/index.js` and
`magick/magick.wasm` together. The worker loads this external, replaceable module;
it is not embedded in the Workshop JS. Rebuilding the site uses Python standard
library only; compiling the image engine is a separate development operation.

## AI models and runtime

ONNX Runtime Web 1.31.1 uses its supplied WebGPU module and asyncify WASM pair,
`numThreads = 1`. WebGPU is attempted when available, then CPU WASM. Only this pair
is shipped. MIT copyright notice is in `ort/LICENSE.txt`.

BiRefNet Lite uses the fixed 512px float16-storage/float32-compute browser export at
`https://huggingface.co/clevr-tools/birefnet-lite-web/tree/f01535dcce4c28a8688ee631ca15719b779b3f86`.
That repository contains the export scripts and changes; see `BiRefNet-NOTICE.txt`.
RGB is scaled by 255, then ImageNet mean/std; output logits use sigmoid.

U²-Net small uses the pinned rembg v0.0.0 ONNX release, SHA-256 in the manifest.
Input is 320px, RGB divided by the image maximum, then ImageNet mean/std; the first
output is min/max normalized. Models are stored as verified 16 MiB parts. Model
resources alone may be cached in Cache Storage; Clear model cache removes them.

No model is trained, fine-tuned or downloaded when merely visiting the page.
