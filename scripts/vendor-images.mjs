import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
const root = path.resolve(import.meta.dirname, ".."),
  out = path.join(root, "src/vendor/image-engine");
const hash = (b) => crypto.createHash("sha256").update(b).digest("hex");
await fs.mkdir(out, { recursive: true });
for (const dir of ["magick", "ort", "models"])
  await fs.mkdir(path.join(out, dir), { recursive: true });
for (const [from, to] of [
  ["@imagemagick/magick-wasm/dist/index.js", "magick/index.js"],
  ["@imagemagick/magick-wasm/dist/x86/magick.wasm", "magick/magick.wasm"],
  ["@imagemagick/magick-wasm/NOTICE", "magick/NOTICE.txt"],
  ["@imagemagick/magick-wasm/LICENSE", "magick/LICENSE.txt"],
  ...[
    "ort.webgpu.min.mjs",
    "ort-wasm-simd-threaded.asyncify.mjs",
    "ort-wasm-simd-threaded.asyncify.wasm",
  ].map((f) => ["onnxruntime-web/dist/" + f, "ort/" + f]),
])
  await fs.copyFile(path.join(root, "node_modules", from), path.join(out, to));
await fs.writeFile(
  path.join(out, "ort/LICENSE.txt"),
  `MIT License

Copyright (c) Microsoft Corporation

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`,
);
const definitions = [
  {
    id: "high",
    side: 512,
    source:
      "https://huggingface.co/clevr-tools/birefnet-lite-web/resolve/f01535dcce4c28a8688ee631ca15719b779b3f86/birefnet_lite_512_fp16w.onnx",
    license: "MIT",
    label: "BiRefNet Lite 512",
    size: 101066931,
  },
  {
    id: "lite",
    side: 320,
    source:
      "https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx",
    license: "Apache-2.0",
    label: "U²-Net small",
    size: 4574861,
    sha256: "309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8",
  },
];
let old = {};
try {
  old = JSON.parse(await fs.readFile(path.join(out, "models.json"), "utf8"));
} catch {}
const manifest = {
  version: 1,
  runtime: "onnxruntime-web@1.31.1",
  runtimeBytes: (
    await fs.stat(path.join(out, "ort/ort-wasm-simd-threaded.asyncify.wasm"))
  ).size,
  models: {},
};
for (const item of definitions) {
  const cached = old.models?.[item.id];
  if (cached && cached.source === item.source) {
    let valid = true;
    for (const part of cached.parts) {
      try {
        valid &&=
          hash(await fs.readFile(path.join(out, "models", part.name))) ===
          part.sha256;
      } catch {
        valid = false;
      }
    }
    if (valid) {
      manifest.models[item.id] = cached;
      continue;
    }
  }
  console.log("Downloading", item.label);
  let bytes;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await fetch(item.source, {
        signal: AbortSignal.timeout(180000),
      });
      if (!r.ok) throw Error("HTTP " + r.status);
      bytes = Buffer.from(await r.arrayBuffer());
      break;
    } catch (e) {
      if (attempt === 2) throw e;
    }
  }
  const sha256 = hash(bytes);
  if (bytes.length !== item.size || (item.sha256 && sha256 !== item.sha256))
    throw Error("Model checksum/size mismatch: " + item.id);
  const parts = [];
  for (let at = 0; at < bytes.length; at += 16 * 1048576) {
    const part = bytes.subarray(at, Math.min(at + 16 * 1048576, bytes.length)),
      name =
        item.id + "-" + sha256.slice(0, 12) + "-" + (parts.length + 1) + ".bin";
    await fs.writeFile(path.join(out, "models", name), part);
    parts.push({ name, size: part.length, sha256: hash(part) });
  }
  manifest.models[item.id] = { ...item, sha256, parts };
  console.log(item.id, bytes.length, sha256);
}
await fs.writeFile(
  path.join(out, "models.json"),
  JSON.stringify(manifest, null, 2) + "\n",
);
for (const [url, name] of [
  [
    "https://huggingface.co/clevr-tools/birefnet-lite-web/raw/f01535dcce4c28a8688ee631ca15719b779b3f86/LICENSE",
    "BiRefNet-LICENSE.txt",
  ],
  [
    "https://huggingface.co/clevr-tools/birefnet-lite-web/raw/f01535dcce4c28a8688ee631ca15719b779b3f86/NOTICE",
    "BiRefNet-NOTICE.txt",
  ],
  [
    "https://raw.githubusercontent.com/xuebinqin/U-2-Net/master/LICENSE",
    "U2Net-LICENSE.txt",
  ],
]) {
  const r = await fetch(url);
  if (!r.ok) throw Error("License unavailable: " + url);
  await fs.writeFile(path.join(out, name), await r.text());
}
await fs.writeFile(
  path.join(out, "SOURCES.txt"),
  "Image engine source and build information\n\n@imagemagick/magick-wasm 0.0.46 (wasm32 Q8)\nhttps://github.com/dlemstra/magick-wasm\nhttps://github.com/dlemstra/Magick.Native\nFull bundled component notices: magick/NOTICE.txt\n\nONNX Runtime Web 1.31.1 (JSEP, numThreads=1)\nhttps://github.com/microsoft/onnxruntime/tree/v1.31.1\n\nBiRefNet export, preprocessing and reproducible build:\nhttps://huggingface.co/clevr-tools/birefnet-lite-web/tree/f01535dcce4c28a8688ee631ca15719b779b3f86\nOriginal architecture and weights: https://github.com/ZhengPeng7/BiRefNet\nU2Net: https://github.com/xuebinqin/U-2-Net\nONNX export: https://github.com/danielgatis/rembg\n\nThese files and models are served locally. Image data is not uploaded.\n",
);

// The corresponding source archives are intentionally served alongside the binary.
const sources = JSON.parse(
  await fs.readFile(path.join(out, "sources.json"), "utf8"),
);
for (const source of sources) {
  const file = path.join(out, "sources", source.file);
  let bytes;
  try {
    bytes = await fs.readFile(file);
  } catch {
    const r = await fetch(source.url, { signal: AbortSignal.timeout(180000) });
    if (!r.ok) throw Error("Source archive unavailable: " + source.id);
    bytes = Buffer.from(await r.arrayBuffer());
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, bytes);
  }
  if (hash(bytes) !== source.sha256)
    throw Error("Source archive checksum mismatch: " + source.id);
}
await fs.writeFile(
  path.join(out, "sources.html"),
  `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="robots" content="noindex"><title>Image engine source archives</title><h1>Image engine corresponding source</h1><p>Unmodified upstream source; revisions and SHA-256 are in <a href="sources.json">the manifest</a>. <a href="BUILD.md">Build and relinking instructions</a>.</p><ul>${sources.map((s) => `<li><a href="sources/${s.file}">${s.id}</a> · ${s.revision} · SHA-256: ${s.sha256}</li>`).join("")}</ul></html>`,
);
