import { canvasBlob } from "./common.js";
import { uiMsg, uiText, uiPrompt, uiConfirm } from "../site/ui.js";
import {
  IMAGE_FORMATS,
  IMAGE_ACCEPT,
  IMAGE_INPUTS,
  lossyFormat,
  imageExtension,
  opaqueFormat,
  imageDimensions,
  imageSignature,
} from "./image-formats.js";
export {
  IMAGE_FORMATS,
  IMAGE_ACCEPT,
  IMAGE_INPUTS,
  lossyFormat,
  imageExtension,
  opaqueFormat,
};
const native = ["image/jpeg", "image/png", "image/webp"],
  assets = new WeakMap();
let worker, pending;
function reset() {
  worker?.terminate();
  worker = null;
}
export function cancelImageCodec() {
  if (pending) {
    pending.reject(Error("Cancelled."));
    pending = null;
  }
  reset();
}
function request(op, data) {
  if (pending)
    return Promise.reject(Error("An image operation is already running."));
  worker ||= new Worker(new URL("./image-codec-worker.js", import.meta.url), {
    type: "module",
  });
  return new Promise((resolve, reject) => {
    const id = crypto.randomUUID(),
      timer = setTimeout(() => {
        pending = null;
        reset();
        reject(
          Error("Image processing took too long. Try smaller dimensions."),
        );
      }, 60000);
    pending = {
      reject: (e) => {
        clearTimeout(timer);
        reject(e);
      },
    };
    worker.onmessage = ({ data: r }) => {
      if (r.id !== id) return;
      clearTimeout(timer);
      pending = null;
      r.error ? reject(Error(r.error)) : resolve(r.value);
    };
    worker.onerror = () => {
      pending?.reject(
        Error("Image engine could not load. Retry the operation."),
      );
      pending = null;
      reset();
    };
    worker.postMessage({ id, op, ...data });
  });
}
export async function inspectImage(file) {
  if (assets.has(file)) return assets.get(file);
  if (file.size > 20 * 1048576)
    throw Error("Choose an image smaller than 20 MB.");
  const bytes = new Uint8Array(await file.arrayBuffer()),
    mime = imageSignature(bytes),
    asset = { mime, page: 0 };
  if (mime === "image/svg+xml") {
    if (file.size > 2 * 1048576) throw Error("Use an SVG smaller than 2 MB.");
    const doc = new DOMParser().parseFromString(
      new TextDecoder().decode(bytes),
      "image/svg+xml",
    );
    if (
      doc.querySelector("parsererror") ||
      doc.doctype ||
      doc.documentElement.localName !== "svg" ||
      doc.querySelectorAll("*").length > 10000
    )
      throw Error("This SVG could not be opened safely.");
    for (const node of doc.querySelectorAll("*")) {
      if (
        [
          "script",
          "foreignObject",
          "animate",
          "animateTransform",
          "animateMotion",
          "set",
          "image",
          "feImage",
        ].includes(node.localName)
      )
        throw Error(
          "SVG scripts, animation and external resources are not supported.",
        );
      for (const a of node.attributes) {
        if (a.name === "xmlns" || a.name === "xmlns:xlink") continue;
        if (
          /^on/i.test(a.name) ||
          /url\s*\(\s*['"]?(?!#)/i.test(a.value) ||
          (/href$/i.test(a.name) && !a.value.startsWith("#")) ||
          /(?:https?:|file:|data:|@import|@font-face|@keyframes|animation|javascript:|\\)/i.test(
            a.value,
          )
        )
          throw Error(
            "SVG scripts, animation and external resources are not supported.",
          );
      }
      if (
        node.localName === "style" &&
        /url\s*\(|@import|@font-face|@keyframes|animation|\\/i.test(
          node.textContent,
        )
      )
        throw Error("SVG external styles are not supported.");
    }
    asset.blob = new Blob([new XMLSerializer().serializeToString(doc)], {
      type: mime,
    });
  } else if (
    !native.includes(mime) ||
    (mime === "image/webp" &&
      new TextDecoder().decode(bytes).includes("ANIM")) ||
    (mime === "image/png" && new TextDecoder().decode(bytes).includes("acTL"))
  ) {
    asset.bytes = bytes;
    const info = await request("probe", { bytes, mime });
    Object.assign(asset, info);
    if (
      info.multiple ||
      (mime === "image/png" && new TextDecoder().decode(bytes).includes("acTL"))
    ) {
      if (mime === "image/tiff" || mime === "image/vnd.microsoft.icon") {
        const raw = uiPrompt(
          uiMsg("Choose a page or icon size (1–{0}).", [info.pages.length]) +
            "\n" +
            info.pages
              .map((x, i) => `${i + 1}: ${x.width} × ${x.height}`)
              .join(" · "),
          "1",
        );
        if (raw === null) throw Error("Cancelled.");
        const index = Number(raw) - 1;
        if (!Number.isInteger(index) || index < 0 || index >= info.pages.length)
          throw Error("Choose a valid page or icon size.");
        asset.page = index;
      } else if (
        !uiConfirm(
          uiMsg(
            "This image contains animation. Import only its first composed frame?",
          ),
        )
      )
        throw Error("Cancelled.");
    }
  }
  assets.set(file, asset);
  return asset;
}
async function nativeImage(blob) {
  const url = URL.createObjectURL(blob),
    img = new Image();
  let timer;
  try {
    img.src = url;
    await Promise.race([
      img.decode(),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          img.src = "";
          reject(Error("Image decoding took too long. Try another file."));
        }, 30000);
      }),
    ]);
    imageDimensions(img.width, img.height);
    return img;
  } finally {
    clearTimeout(timer);
    URL.revokeObjectURL(url);
  }
}
export async function studioImage(file) {
  const a = await inspectImage(file);
  if (!a.bytes)
    return nativeImage(a.blob || new Blob([file], { type: a.mime }));
  const d = await request("decode", {
    bytes: a.bytes,
    mime: a.mime,
    page: a.page,
  });
  const c = document.createElement("canvas");
  c.width = d.width;
  c.height = d.height;
  c.getContext("2d").putImageData(
    new ImageData(new Uint8ClampedArray(d.pixels), d.width, d.height),
    0,
    0,
  );
  return c;
}
export async function imagePreview(source, maximum = 640) {
  const c = document.createElement("canvas"),
    s = Math.min(1, maximum / source.width, maximum / source.height);
  c.width = Math.max(1, Math.round(source.width * s));
  c.height = Math.max(1, Math.round(source.height * s));
  c.getContext("2d").drawImage(source, 0, 0, c.width, c.height);
  try {
    return await canvasBlob(c, "image/png");
  } finally {
    c.width = c.height = 0;
  }
}
export async function encodeImage(canvas, mime, quality = 0.85) {
  if (!IMAGE_FORMATS.some((x) => x[0] === mime))
    throw Error(
      "Choose a supported output format. HEIC and SVG are input only.",
    );
  let blob;
  if (native.includes(mime)) {
    let timer;
    try {
      blob = await Promise.race([
        canvasBlob(canvas, mime, quality),
        new Promise((_, reject) => {
          timer = setTimeout(
            () =>
              reject(
                Error(
                  "Image processing took too long. Try smaller dimensions.",
                ),
              ),
            60000,
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  } else {
    const pixels = canvas
      .getContext("2d")
      .getImageData(0, 0, canvas.width, canvas.height).data;
    const bytes = await request("encode", {
      pixels,
      width: canvas.width,
      height: canvas.height,
      mime,
      quality,
    });
    blob = new Blob([bytes], { type: mime });
  }
  const actual = imageSignature(
    new Uint8Array(await blob.slice(0, 2048).arrayBuffer()),
  );
  if (actual !== mime || blob.type !== mime)
    throw Error(
      "The browser returned a different image format. Choose another format.",
    );
  return blob;
}
export function setupImageFormats(select) {
  const value = select.value;
  select.replaceChildren(
    ...IMAGE_FORMATS.map(([mime, label]) => {
      const option = new Option("", mime);
      uiText(option, uiMsg(label));
      return option;
    }),
  );
  select.value = value;
}
export async function sourcePreview(file) {
  const img = await studioImage(file);
  return imagePreview(img);
}
window.addEventListener("pagehide", () => cancelImageCodec());
