// 文件只含版面、文字與素材槽位；圖片由呼叫端的記憶體 Map 提供。
export const DESIGN_SIZES = {
  square: [1080, 1080],
  story: [1080, 1920],
  poster: [1080, 1440],
  cover: [1280, 720],
};
const color = (s, fallback) => (/^#[\da-f]{6}$/i.test(s) ? s : fallback);
function number(v, min, max, fallback) {
  const n = Number(v ?? fallback);
  if (!Number.isFinite(n) || n < min || n > max)
    throw Error("Design contains an invalid value.");
  return n;
}
export function blankDesign() {
  return {
    version: 1,
    width: 1080,
    height: 1080,
    background: "#211b2e",
    transparent: false,
    elements: [],
  };
}
export function validateDesign(raw) {
  if (
    !raw ||
    raw.version !== 1 ||
    !Array.isArray(raw.elements) ||
    raw.elements.length > 100
  )
    throw Error("Use a version 1 design with up to 100 layers.");
  const width = Math.round(number(raw.width, 1, 8192)),
    height = Math.round(number(raw.height, 1, 8192));
  if (width * height > 40000000)
    throw Error("Please use an image under 40 megapixels.");
  const ids = new Set();
  const elements = raw.elements.map((e) => {
    if (
      !e ||
      !["text", "image", "rect", "ellipse", "line"].includes(e.type) ||
      !/^[\w-]{1,80}$/.test(e.id) ||
      ids.has(e.id)
    )
      throw Error("Design contains an invalid layer.");
    ids.add(e.id);
    const item = {
      id: e.id,
      type: e.type,
      x: number(e.x, -32768, 32768, 0),
      y: number(e.y, -32768, 32768, 0),
      width: number(e.width, 1, 16384, 200),
      height: number(e.height, 1, 16384, 100),
      rotation: number(e.rotation, -3600, 3600, 0),
      opacity: number(e.opacity, 0, 1, 1),
      fill: color(e.fill, "#d4ade9"),
      locked: !!e.locked,
      hidden: !!e.hidden,
    };
    if (e.type === "text")
      Object.assign(item, {
        text: String(e.text ?? "").slice(0, 5000),
        fontSize: number(e.fontSize, 8, 1000, 64),
        align: ["left", "center", "right"].includes(e.align) ? e.align : "left",
      });
    if (e.type === "line") item.lineWidth = number(e.lineWidth, 1, 200, 6);
    if (e.type === "image")
      Object.assign(item, {
        sourceName: String(e.sourceName || "").slice(0, 180),
        fit: e.fit === "contain" ? "contain" : "cover",
      });
    return item;
  });
  const scene = {
    version: 1,
    width,
    height,
    background: color(raw.background, "#211b2e"),
    transparent: !!raw.transparent,
    elements,
  };
  if (new TextEncoder().encode(JSON.stringify(scene)).length > 100000)
    throw Error("Design layout must be smaller than 100 KB.");
  return scene;
}
export function designPoint(e, x, y) {
  const a = (-e.rotation * Math.PI) / 180,
    dx = x - e.x - e.width / 2,
    dy = y - e.y - e.height / 2;
  return {
    x: dx * Math.cos(a) - dy * Math.sin(a) + e.width / 2,
    y: dx * Math.sin(a) + dy * Math.cos(a) + e.height / 2,
  };
}
export function designHit(scene, x, y) {
  return [...scene.elements].reverse().find((e) => {
    if (e.locked || e.hidden) return false;
    const p = designPoint(e, x, y);
    return p.x >= 0 && p.y >= 0 && p.x <= e.width && p.y <= e.height;
  });
}
export function drawDesign(
  ctx,
  scene,
  images = new Map(),
  { placeholders = false, jpeg = false } = {},
) {
  ctx.clearRect(0, 0, scene.width, scene.height);
  if (!scene.transparent || jpeg) {
    ctx.fillStyle = scene.transparent ? "#ffffff" : scene.background;
    ctx.fillRect(0, 0, scene.width, scene.height);
  }
  for (const e of scene.elements) {
    if (e.hidden) continue;
    ctx.save();
    ctx.translate(e.x + e.width / 2, e.y + e.height / 2);
    ctx.rotate((e.rotation * Math.PI) / 180);
    ctx.translate(-e.width / 2, -e.height / 2);
    ctx.globalAlpha = e.opacity;
    ctx.fillStyle = ctx.strokeStyle = e.fill;
    if (e.type === "rect") ctx.fillRect(0, 0, e.width, e.height);
    if (e.type === "ellipse") {
      ctx.beginPath();
      ctx.ellipse(
        e.width / 2,
        e.height / 2,
        e.width / 2,
        e.height / 2,
        0,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
    if (e.type === "line") {
      ctx.lineWidth = e.lineWidth;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(e.width, e.height);
      ctx.stroke();
    }
    if (e.type === "text") {
      ctx.font = `600 ${e.fontSize}px "DM Sans", sans-serif`;
      ctx.textBaseline = "top";
      ctx.textAlign = e.align;
      ctx.beginPath();
      ctx.rect(0, 0, e.width, e.height);
      ctx.clip();
      const lines = [];
      let line = "";
      for (const char of e.text) {
        if (char === "\n") {
          lines.push(line);
          line = "";
          continue;
        }
        if (line && ctx.measureText(line + char).width > e.width) {
          lines.push(line);
          line = "";
        }
        line += char;
      }
      lines.push(line);
      lines.forEach((text, i) =>
        ctx.fillText(
          text,
          e.align === "center"
            ? e.width / 2
            : e.align === "right"
              ? e.width
              : 0,
          i * e.fontSize * 1.25,
        ),
      );
    }
    if (e.type === "image") {
      const img = images.get(e.id);
      if (img) {
        const scale = Math[e.fit === "contain" ? "min" : "max"](
          e.width / img.width,
          e.height / img.height,
        );
        ctx.beginPath();
        ctx.rect(0, 0, e.width, e.height);
        ctx.clip();
        ctx.drawImage(
          img,
          (e.width - img.width * scale) / 2,
          (e.height - img.height * scale) / 2,
          img.width * scale,
          img.height * scale,
        );
      } else if (placeholders) {
        ctx.fillStyle = "#61556e";
        ctx.fillRect(0, 0, e.width, e.height);
        ctx.strokeStyle = "#d4ade9";
        ctx.lineWidth = 3;
        ctx.strokeRect(
          3,
          3,
          Math.max(0, e.width - 6),
          Math.max(0, e.height - 6),
        );
      }
    }
    ctx.restore();
  }
}
