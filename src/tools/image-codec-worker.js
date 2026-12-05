import { IMAGE_FORMATS, imageDimensions } from "./image-formats.js";
let ready;
async function codec() {
  return (ready ||= (async () => {
    const m = await import("/vendor/image-engine/magick/index.js");
    const r = await fetch("/vendor/image-engine/magick/magick.wasm");
    if (!r.ok) throw Error("Image engine could not load. Retry the operation.");
    await m.initializeImageMagick(new Uint8Array(await r.arrayBuffer()));
    m.ResourceLimits.width = 12000n;
    m.ResourceLimits.height = 12000n;
    m.ResourceLimits.area = 40000000n;
    m.ResourceLimits.memory = 536870912n;
    m.ResourceLimits.maxMemoryRequest = 536870912n;
    m.ResourceLimits.disk = 0n;
    m.ResourceLimits.listLength = 200n;
    m.ResourceLimits.time = 60n;
    return m;
  })());
}
self.onmessage = async ({ data: d }) => {
  try {
    const m = await codec(),
      formats = Object.fromEntries(IMAGE_FORMATS.map((x) => [x[0], x[3]])),
      format =
        formats[d.mime] ||
        { "image/heic": "HEIC", "image/heif": "HEIF" }[d.mime];
    if (!format) throw Error("Unsupported image format.");
    if (d.op === "probe") {
      const list = new m.MagickImageCollection();
      try {
        list.ping(
          d.bytes,
          new m.MagickReadSettings({
            format,
            frameCount: d.mime === "image/tiff" || format === "ICO" ? 200 : 2,
          }),
        );
        const pages = list.map((x) => ({
          width: x.width,
          height: x.height,
          depth: x.depth,
          colorSpace: x.colorSpace,
        }));
        pages.forEach((x) => imageDimensions(x.width, x.height));
        self.postMessage({
          id: d.id,
          value: { pages, multiple: pages.length > 1 },
        });
      } finally {
        list.dispose();
      }
      return;
    }
    let value;
    if (d.op === "decode") {
      const settings = new m.MagickReadSettings({
        format,
        frameIndex: d.page || 0,
        frameCount: 1,
      });
      const decode = (image) => {
        image.autoOrient();
        imageDimensions(image.width, image.height);
        image.colorSpace = m.ColorSpace.sRGB;
        value = {
          width: image.width,
          height: image.height,
          pixels: image.getPixels((p) =>
            p.toByteArray(0, 0, image.width, image.height, "RGBA").slice(),
          ),
        };
      };
      if (["GIF", "WEBP"].includes(format)) {
        const frames = m.MagickImageCollection.create();
        try {
          frames.read(d.bytes, settings);
          frames.coalesce();
          decode(frames[0]);
        } finally {
          frames.dispose();
        }
      } else m.ImageMagick.read(d.bytes, settings, decode);
      self.postMessage({ id: d.id, value }, [value.pixels.buffer]);
    } else if (d.op === "encode") {
      imageDimensions(d.width, d.height);
      const settings = new m.MagickReadSettings({
        format: m.MagickFormat.Rgba,
        width: d.width,
        height: d.height,
      });
      m.ImageMagick.read(d.pixels, settings, (image) => {
        image.depth = 8;
        image.colorSpace = m.ColorSpace.sRGB;
        image.quality = Math.round(d.quality * 100);
        image.strip();
        if (format === "ICO") {
          const icons = new m.MagickImageCollection();
          try {
            for (const size of [16, 32, 48, 64, 128, 256]) {
              const icon = m.MagickImage.create(d.pixels, settings);
              icon.backgroundColor = m.MagickColors.Transparent;
              icon.resize(size, size);
              icon.extent(size, size, m.Gravity.Center);
              icons.push(icon);
            }
            icons.write(
              m.MagickFormat.Ico,
              (bytes) => (value = Uint8Array.from(bytes)),
            );
          } finally {
            icons.dispose();
          }
        } else image.write(format, (bytes) => (value = Uint8Array.from(bytes)));
      });
      self.postMessage({ id: d.id, value }, [value.buffer]);
    }
  } catch (e) {
    self.postMessage({ id: d.id, error: String(e.message || e) });
  }
};
