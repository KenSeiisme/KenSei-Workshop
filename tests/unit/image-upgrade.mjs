import assert from "node:assert/strict";
import fs from "node:fs";
import crypto from "node:crypto";
import {
  IMAGE_FORMATS,
  imageSignature,
  imageDimensions,
} from "../../src/tools/image-formats.js";
import { maskHistory } from "../../src/tools/image-mask.js";
import { validateImageRecipe } from "../../src/tools/image-recipe-core.js";

assert.equal(IMAGE_FORMATS.length, 9);
for (const [bytes, mime] of [
  [[137, 80, 78, 71], "image/png"],
  [[255, 216, 255], "image/jpeg"],
  [[0, 0, 1, 0], "image/vnd.microsoft.icon"],
  [[255, 10], "image/jxl"],
  [new TextEncoder().encode("RIFFxxxxWEBP"), "image/webp"],
  [
    new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
    "image/svg+xml",
  ],
])
  assert.equal(imageSignature(new Uint8Array(bytes)), mime);
assert.throws(() => imageSignature(new Uint8Array([1, 2, 3])), /not supported/);
for (const size of [
  [0, 1],
  [12001, 1],
  [8000, 8000],
  [1.5, 2],
])
  assert.throws(() => imageDimensions(...size));
imageDimensions(8000, 5000);
const history = maskHistory();
for (let i = 0; i < 35; i++)
  history.add({ tool: "erase", points: [[i, i]], size: 20, hardness: 1 });
for (let i = 0; i < 40; i++) history.undo();
assert.equal(
  history.strokes.length,
  5,
  "older strokes remain applied beyond the undo limit",
);
for (let i = 0; i < 30; i++) history.redo();
assert.equal(history.strokes.length, 35);
history.undo();
history.add({ points: [[99, 99]] });
assert(!history.canRedo);
history.reset();
assert.equal(history.strokes.length, 0);
for (const [format] of IMAGE_FORMATS)
  assert.equal(validateImageRecipe({ format }).format, format);
assert.equal(validateImageRecipe({}).backgroundColor, "#ffffff");
assert.equal(
  validateImageRecipe({ backgroundColor: "url(evil)" }).backgroundColor,
  "#ffffff",
);
const root = "src/vendor/image-engine/",
  manifest = JSON.parse(fs.readFileSync(root + "models.json"));
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
for (const model of Object.values(manifest.models)) {
  const parts = model.parts.map((p) => {
    const bytes = fs.readFileSync(root + "models/" + p.name);
    assert.equal(bytes.length, p.size);
    assert.equal(sha(bytes), p.sha256);
    assert(p.size <= 16 * 1048576);
    return bytes;
  });
  assert.equal(sha(Buffer.concat(parts)), model.sha256);
}
for (const source of JSON.parse(fs.readFileSync(root + "sources.json")))
  assert.equal(
    sha(fs.readFileSync(root + "sources/" + source.file)),
    source.sha256,
  );
assert.equal(
  manifest.runtimeBytes,
  fs.statSync(root + "ort/ort-wasm-simd-threaded.asyncify.wasm").size,
);
console.log(
  "PASS image signatures, dimensions, nine recipe formats, bounded mask undo, model and corresponding-source integrity",
);
