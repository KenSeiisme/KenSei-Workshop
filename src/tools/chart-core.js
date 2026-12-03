export const CHART_COLORS = [
  "#cda6e7",
  "#68bba1",
  "#e58ea9",
  "#8aafdb",
  "#d8ac66",
  "#b79de5",
  "#79becb",
  "#c89b79",
];
const escape = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
export const compactNumber = (n) =>
  Math.abs(n) >= 1e6 || (Math.abs(n) > 0 && Math.abs(n) < 0.001)
    ? n.toExponential(2)
    : +n.toPrecision(5) + "";
function domain(values, fallback = [-1, 1]) {
  let min = Infinity,
    max = -Infinity;
  for (const n of values)
    if (Number.isFinite(n)) {
      min = Math.min(min, n);
      max = Math.max(max, n);
    }
  if (!Number.isFinite(min)) return fallback;
  if (min === max)
    return [min - (Math.abs(min) * 0.1 || 1), max + (Math.abs(max) * 0.1 || 1)];
  const pad = (max - min) * 0.05;
  return [min - pad, max + pad];
}
export function chartSVG({
  series = [],
  type = "line",
  title = "",
  xLabel = "",
  yLabel = "",
  xDomain,
  yDomain,
  categorical = false,
  dark = true,
  legend = true,
}) {
  const W = 1000,
    H = 625,
    left = 90,
    top = title ? 65 : 35,
    right = 35,
    bottom = 90 + (legend ? Math.ceil(series.length / 3) * 26 : 0);
  const width = W - left - right,
    height = H - top - bottom;
  const points = series.flatMap((s) =>
    s.points.filter((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y)),
  );
  const xd = xDomain || domain(points.map((p) => p.x)),
    yd =
      yDomain ||
      domain(points.map((p) => p.y).concat(type === "bar" ? [0] : []));
  const x = (v) => left + ((v - xd[0]) / (xd[1] - xd[0])) * width,
    y = (v) => top + height - ((v - yd[0]) / (yd[1] - yd[0])) * height;
  const bg = dark ? "#211c2c" : "#faf7fc",
    fg = dark ? "#ede5f3" : "#302637",
    grid = dark ? "#665a75" : "#d7cbdf";
  const ink = (value, index) => {
    const c = /^#[a-f0-9]{6}$/i.test(value)
      ? value
      : CHART_COLORS[index % CHART_COLORS.length];
    return dark
      ? c
      : "#" +
          c
            .slice(1)
            .match(/../g)
            .map((v) =>
              Math.round(parseInt(v, 16) * 0.65)
                .toString(16)
                .padStart(2, "0"),
            )
            .join("");
  };
  let content = `<rect width="1000" height="625" fill="${bg}"/><defs><clipPath id="plot-area"><rect x="${left}" y="${top}" width="${width}" height="${height}"/></clipPath></defs>`;
  if (title)
    content += `<text x="500" y="32" text-anchor="middle" font-size="22">${escape(title)}</text>`;
  for (let i = 0; i <= 5; i++) {
    const xv = xd[0] + ((xd[1] - xd[0]) * i) / 5,
      yv = yd[0] + ((yd[1] - yd[0]) * i) / 5;
    content += `<path d="M${x(xv)} ${top}v${height}M${left} ${y(yv)}h${width}" stroke="${grid}" stroke-width="1" opacity=".45"/>`;
    if (!categorical)
      content += `<text x="${x(xv)}" y="${top + height + 27}" text-anchor="middle" font-size="15">${escape(compactNumber(xv))}</text>`;
    content += `<text x="${left - 12}" y="${y(yv) + 5}" text-anchor="end" font-size="15">${escape(compactNumber(yv))}</text>`;
  }
  if (xd[0] <= 0 && xd[1] >= 0)
    content += `<path d="M${x(0)} ${top}v${height}" stroke="${fg}" opacity=".6"/>`;
  if (yd[0] <= 0 && yd[1] >= 0)
    content += `<path d="M${left} ${y(0)}h${width}" stroke="${fg}" opacity=".6"/>`;
  content += '<g clip-path="url(#plot-area)">';
  for (const [i, s] of series.entries()) {
    const color = ink(s.color, i);
    if (type === "line") {
      let d = "",
        connected = false;
      for (const p of s.points) {
        if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) {
          connected = false;
          continue;
        }
        d += `${connected ? "L" : "M"}${x(p.x).toFixed(3)} ${y(p.y).toFixed(3)} `;
        connected = true;
      }
      content += `<path d="${d}" fill="none" stroke="${color}" stroke-width="3" stroke-linejoin="round"/>`;
    } else
      for (const p of s.points) {
        if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
        if (type === "scatter")
          content += `<circle cx="${x(p.x)}" cy="${y(p.y)}" r="4" fill="${color}" opacity=".85"><title>${escape(p.label || compactNumber(p.x))}: ${escape(compactNumber(p.y))}</title></circle>`;
        else {
          const bw = Math.max(
            0.2,
            Math.min(
              70,
              ((width / Math.max(1, s.points.length)) * 0.7) / series.length,
            ),
          );
          content += `<rect x="${x(p.x) - (bw * series.length) / 2 + bw * i}" y="${Math.min(y(0), y(p.y))}" width="${bw}" height="${Math.abs(y(p.y) - y(0))}" fill="${color}"><title>${escape(p.label || p.x)}: ${escape(compactNumber(p.y))}</title></rect>`;
        }
      }
  }
  content += "</g>";
  if (categorical && series[0]) {
    const ps = series[0].points.filter(Boolean),
      step = Math.max(1, Math.ceil(ps.length / 8));
    ps.forEach((p, i) => {
      if (i % step === 0)
        content += `<text x="${x(p.x)}" y="${top + height + 28}" text-anchor="middle" font-size="14">${escape(String(p.label ?? p.x).slice(0, 20))}</text>`;
    });
  }
  content += `<text x="${left + width / 2}" y="${top + height + 62}" text-anchor="middle" font-size="17">${escape(xLabel)}</text><text transform="translate(24 ${top + height / 2}) rotate(-90)" text-anchor="middle" font-size="17">${escape(yLabel)}</text>`;
  if (legend)
    series.forEach((s, i) => {
      const lx = 95 + (i % 3) * 290,
        ly = H - 18 - Math.floor(i / 3) * 26;
      content += `<rect x="${lx}" y="${ly - 13}" width="18" height="6" fill="${ink(s.color, i)}"/><text x="${lx + 27}" y="${ly}" font-size="15">${escape(String(s.name || "").slice(0, 32))}</text>`;
    });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="625" viewBox="0 0 1000 625" role="img" aria-label="${escape(title || "Chart")}" font-family="sans-serif" fill="${fg}">${content}</svg>`;
}
export async function chartPNG(svg) {
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  const canvas = document.createElement("canvas"),
    img = new Image();
  try {
    img.src = url;
    await img.decode();
    canvas.width = 2000;
    canvas.height = 1250;
    canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve, reject) =>
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(Error("Could not export the chart."))),
        "image/png",
      ),
    );
  } finally {
    URL.revokeObjectURL(url);
    canvas.width = canvas.height = 0;
  }
}
