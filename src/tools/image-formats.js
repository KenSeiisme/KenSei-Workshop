export const IMAGE_FORMATS = [
  ["image/webp", "WebP", "webp", "WEBP"],
  ["image/jpeg", "JPG", "jpg", "JPEG"],
  ["image/png", "PNG", "png", "PNG"],
  ["image/avif", "AVIF", "avif", "AVIF"],
  ["image/tiff", "TIFF", "tif", "TIFF"],
  ["image/bmp", "BMP", "bmp", "BMP"],
  ["image/gif", "GIF · still image", "gif", "GIF"],
  ["image/vnd.microsoft.icon", "ICO · multiple sizes", "ico", "ICO"],
  ["image/jxl", "JPEG XL", "jxl", "JXL"],
];
export const IMAGE_INPUTS = [
  ...IMAGE_FORMATS.map((x) => x[0]),
  "image/heic",
  "image/heif",
  "image/svg+xml",
  "image/x-icon",
];
export const IMAGE_ACCEPT =
  IMAGE_INPUTS.join(",") +
  ",.heic,.heif,.avif,.tif,.tiff,.bmp,.gif,.ico,.svg,.jxl";
export const lossyFormat = (mime) =>
  ["image/jpeg", "image/webp", "image/avif"].includes(mime);
export const imageExtension = (mime) =>
  IMAGE_FORMATS.find((x) => x[0] === mime)?.[2] || "png";
export const opaqueFormat = (mime) =>
  ["image/jpeg", "image/bmp"].includes(mime);
export function imageDimensions(width, height) {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width > 12000 ||
    height > 12000 ||
    width * height > 40000000
  )
    throw Error("Use whole dimensions from 1–12,000 px, up to 40 megapixels.");
}
export function imageSignature(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes),
    text = (a, z) => new TextDecoder().decode(b.slice(a, z));
  if (b[0] === 137 && text(1, 4) === "PNG") return "image/png";
  if (b[0] === 255 && b[1] === 216 && b[2] === 255) return "image/jpeg";
  if (text(0, 4) === "RIFF" && text(8, 12) === "WEBP") return "image/webp";
  if (/^GIF8[79]a/.test(text(0, 6))) return "image/gif";
  if (text(0, 2) === "BM") return "image/bmp";
  if (
    (text(0, 2) === "II" && b[2] === 42) ||
    (text(0, 2) === "MM" && b[3] === 42)
  )
    return "image/tiff";
  if (b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0)
    return "image/vnd.microsoft.icon";
  if ((b[0] === 255 && b[1] === 10) || (text(4, 8) === "JXL " && b[0] === 0))
    return "image/jxl";
  if (text(4, 8) === "ftyp") {
    const brands = text(8, Math.min(b.length, 64));
    if (/avif|avis/.test(brands)) return "image/avif";
    if (/heic|heix|hevc|hevx/.test(brands)) return "image/heic";
    if (/mif1|msf1/.test(brands)) return "image/heif";
  }
  if (/<svg[\s>]/i.test(text(0, 2048))) return "image/svg+xml";
  throw Error(
    "This image format is not supported. Choose a supported image file.",
  );
}
