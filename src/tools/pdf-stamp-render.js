import {
  unicodeFont,
  pdfDocument,
  pdfPoint,
  closePdf,
  checkFontText,
} from "./pdf-studio-core.js";
import { validateStampRecipe, stampText } from "./pdf-stamp-core.js";
export async function stampPDF(
  lib,
  job,
  isCurrent = () => true,
  progress = () => {},
) {
  const { source, pages, selected } = job,
    s = validateStampRecipe(job.settings);
  if (!s.numbers && !s.text.trim() && !s.header.trim() && !s.footer.trim())
    throw Error("Enable page numbers or enter watermark text.");
  const doc = await lib.PDFDocument.load(source.bytes.slice(), {
      updateMetadata: false,
    }),
    original = doc.getPages(),
    ordered = pages.map((p) => original[p.index]);
  while (doc.getPageCount()) doc.removePage(0);
  for (const p of ordered) doc.addPage(p);
  const selectedIds = new Set(selected.map((p) => p.id));
  // 英文沿用輕量內建字型；需要中文時才下載本站完整字型。
  const needsUnicode =
    /[^\x20-\x7e]/.test(s.header + s.footer + s.format) ||
    ((s.header + s.footer + s.format).includes("{filename}") &&
      /[^\x20-\x7e]/.test(source.name));
  const font = needsUnicode
    ? await unicodeFont(doc)
    : await doc.embedFont(lib.StandardFonts.Helvetica);
  let watermark = null,
    number = s.start + job.offset;
  if (s.text.trim()) {
    await document.fonts.ready;
    const c = document.createElement("canvas"),
      cx = c.getContext("2d");
    if (!cx) throw Error("Canvas drawing is required for text watermarks.");
    cx.font = `600 ${s.size * 2}px sans-serif`;
    c.width = Math.min(4096, Math.ceil(cx.measureText(s.text).width + 20));
    c.height = Math.ceil(s.size * 3);
    cx.font = `600 ${s.size * 2}px sans-serif`;
    cx.fillStyle = s.color;
    cx.textBaseline = "middle";
    cx.fillText(s.text, 10, c.height / 2, c.width - 20);
    try {
      const blob = await new Promise((resolve, reject) =>
        c.toBlob(
          (b) =>
            b
              ? resolve(b)
              : reject(Error("Watermark image export is unavailable.")),
          "image/png",
        ),
      );
      watermark = await doc.embedPng(await blob.arrayBuffer());
    } finally {
      c.width = c.height = 0;
    }
  }
  const preview = await pdfDocument(source.bytes);
  try {
    for (let i = 0; i < pages.length; i++) {
      if (!isCurrent()) throw Error("Cancelled.");
      const p = pages[i],
        page = doc.getPages()[i];
      page.setRotation(lib.degrees(p.rotation));
      if (selectedIds.has(p.id)) {
        const originalPage = await preview.getPage(p.index + 1),
          v = originalPage.getViewport({ scale: 1, rotation: p.rotation });
        const origin = pdfPoint(v, 0, 1),
          right = pdfPoint(v, 1, 1),
          up = pdfPoint(v, 0, 0);
        page.pushOperators(
          lib.pushGraphicsState(),
          lib.concatTransformationMatrix(
            (right[0] - origin[0]) / v.width,
            (right[1] - origin[1]) / v.width,
            (up[0] - origin[0]) / v.height,
            (up[1] - origin[1]) / v.height,
            ...origin,
          ),
        );
        const line = (template, atTop, align, extra = 0) => {
          if (!template) return;
          const text = stampText(template, number, job.total, source.name),
            tw = font.widthOfTextAtSize(text, s.fontSize);
          if (needsUnicode) checkFontText(font, text);
          if (
            tw > v.width - 2 * s.margin ||
            s.margin + s.fontSize * (extra + 1) > v.height / 2
          )
            throw Error(
              "Stamp text does not fit this page. Reduce font size or margins.",
            );
          page.drawText(text, {
            font,
            size: s.fontSize,
            x:
              align === "left"
                ? s.margin
                : align === "right"
                  ? v.width - s.margin - tw
                  : (v.width - tw) / 2,
            y: atTop
              ? v.height - s.margin - s.fontSize * (extra + 1)
              : s.margin + s.fontSize * extra,
            color: lib.rgb(0.25, 0.2, 0.3),
          });
        };
        line(s.header, true, s.align);
        line(s.footer, false, s.align);
        if (s.numbers) {
          const [vertical, align] = s.position.split("-");
          line(
            s.format,
            vertical === "top",
            align,
            (vertical === "top" ? s.header : s.footer) ? 1.5 : 0,
          );
        }
        if (watermark) {
          const scale = Math.min(
              (v.width * 0.8) / watermark.width,
              (v.height * 0.6) / watermark.height,
              0.5,
            ),
            width = watermark.width * scale,
            height = watermark.height * scale,
            angle = (s.angle * Math.PI) / 180;
          const cx = v.width * s.watermarkX,
            cy = v.height * (1 - s.watermarkY);
          page.drawImage(watermark, {
            x:
              cx -
              (width / 2) * Math.cos(angle) +
              (height / 2) * Math.sin(angle),
            y:
              cy -
              (width / 2) * Math.sin(angle) -
              (height / 2) * Math.cos(angle),
            width,
            height,
            rotate: lib.degrees(s.angle),
            opacity: s.opacity,
          });
        }
        page.pushOperators(lib.popGraphicsState());
        number++;
        originalPage.cleanup();
      }
      progress(i + 1, pages.length);
      await new Promise((r) => setTimeout(r, 0));
    }
    if (!isCurrent()) throw Error("Cancelled.");
    return new Uint8Array(await doc.save());
  } finally {
    await closePdf(preview);
  }
}
