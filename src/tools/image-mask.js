export function maskHistory(limit = 30) {
  let undo = [],
    redo = [],
    committed = [];
  return {
    get strokes() {
      return [...committed, ...undo];
    },
    get canUndo() {
      return !!undo.length;
    },
    get canRedo() {
      return !!redo.length;
    },
    add(stroke) {
      undo.push(structuredClone(stroke));
      if (undo.length > limit) committed.push(undo.shift());
      redo = [];
    },
    undo() {
      if (undo.length) redo.push(undo.pop());
    },
    redo() {
      if (redo.length) undo.push(redo.pop());
    },
    reset() {
      undo = [];
      redo = [];
      committed = [];
    },
  };
}
export function paintStroke(ctx, stroke, scale) {
  const radius = Math.max(0.25, (stroke.size * scale) / 2);
  ctx.save();
  ctx.globalCompositeOperation =
    stroke.tool === "erase" ? "destination-out" : "source-over";
  const dot = (x, y) => {
    if (stroke.hardness >= 0.999) ctx.fillStyle = "#fff";
    else {
      const g = ctx.createRadialGradient(
        x,
        y,
        radius * stroke.hardness,
        x,
        y,
        radius,
      );
      g.addColorStop(0, "rgba(255,255,255,1)");
      g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = g;
    }
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
  };
  let previous;
  for (const [px, py] of stroke.points) {
    const x = px * scale,
      y = py * scale;
    if (previous) {
      const distance = Math.hypot(x - previous[0], y - previous[1]),
        steps = Math.min(5000, Math.ceil(distance / Math.max(1, radius / 4)));
      for (let n = 1; n <= steps; n++)
        dot(
          previous[0] + ((x - previous[0]) * n) / steps,
          previous[1] + ((y - previous[1]) * n) / steps,
        );
    } else dot(x, y);
    previous = [x, y];
  }
  ctx.restore();
}
export function composeMask(
  source,
  item,
  width,
  height,
  { background = "transparent", color = "#ffffff", feather = 0, stroke } = {},
) {
  const out = document.createElement("canvas"),
    mask = document.createElement("canvas"),
    base = document.createElement("canvas");
  out.width = mask.width = width;
  out.height = mask.height = height;
  const m = mask.getContext("2d"),
    ctx = out.getContext("2d"),
    scale = width / source.width;
  if (item.mask) {
    base.width = base.height = item.side;
    const b = base.getContext("2d"),
      pixels = new Uint8ClampedArray(item.side * item.side * 4);
    for (let i = 0; i < item.mask.length; i++) {
      pixels[i * 4] = pixels[i * 4 + 1] = pixels[i * 4 + 2] = 255;
      pixels[i * 4 + 3] = item.mask[i];
    }
    b.putImageData(new ImageData(pixels, item.side, item.side), 0, 0);
    m.filter = `blur(${feather * scale}px)`;
    m.drawImage(base, 0, 0, width, height);
    m.filter = "none";
  } else {
    m.fillStyle = "#fff";
    m.fillRect(0, 0, width, height);
  }
  for (const value of item.history.strokes) paintStroke(m, value, scale);
  if (stroke) paintStroke(m, stroke, scale);
  ctx.drawImage(source, 0, 0, width, height);
  ctx.globalCompositeOperation = "destination-in";
  ctx.drawImage(mask, 0, 0);
  ctx.globalCompositeOperation = "destination-over";
  if (background === "color") {
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, width, height);
  }
  ctx.globalCompositeOperation = "source-over";
  mask.width = base.width = 0;
  return out;
}
