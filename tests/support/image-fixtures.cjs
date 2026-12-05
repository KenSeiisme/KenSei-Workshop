const fs = require("node:fs"),
  zlib = require("node:zlib");
function chunk(type, body) {
  const text = Buffer.from(type),
    bytes = Buffer.concat([text, body]);
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let n = 0; n < 8; n++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  const size = Buffer.alloc(4),
    sum = Buffer.alloc(4);
  size.writeUInt32BE(body.length);
  sum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
  return Buffer.concat([size, bytes, sum]);
}
function apng() {
  const width = 96,
    height = 64,
    ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const control = (n) => {
    const b = Buffer.alloc(26);
    b.writeUInt32BE(n);
    b.writeUInt32BE(width, 4);
    b.writeUInt32BE(height, 8);
    b.writeUInt16BE(1, 20);
    b.writeUInt16BE(5, 22);
    return b;
  };
  const frame = (blue) => {
    const b = Buffer.alloc(height * (width * 4 + 1));
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const i = y * (width * 4 + 1) + 1 + x * 4;
        b[i + (blue ? 2 : 0)] = 255;
        b[i + 3] = 255;
      }
    return zlib.deflateSync(b);
  };
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("acTL", Buffer.from([0, 0, 0, 2, 0, 0, 0, 0])),
    chunk("fcTL", control(0)),
    chunk("IDAT", frame(false)),
    chunk("fcTL", control(1)),
    chunk("fdAT", Buffer.concat([Buffer.from([0, 0, 0, 2]), frame(true)])),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
module.exports = async () => {
  const m = await import("@imagemagick/magick-wasm");
  await m.initializeImageMagick(
    fs.readFileSync("src/vendor/image-engine/magick/magick.wasm"),
  );
  const files = { "animated.png": apng() };
  for (const [name, format] of [
    ["animated.gif", m.MagickFormat.Gif],
    ["animated.webp", m.MagickFormat.WebP],
    ["pages.tif", m.MagickFormat.Tiff],
  ]) {
    const images = m.MagickImageCollection.create();
    try {
      for (const color of [m.MagickColors.Red, m.MagickColors.Blue]) {
        const img = m.MagickImage.create(color, 96, 64);
        img.animationDelay = 20;
        images.push(img);
      }
      images.write(format, (b) => (files[name] = Buffer.from(b)));
    } finally {
      images.dispose();
    }
  }
  return files;
};
