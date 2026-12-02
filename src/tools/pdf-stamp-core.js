export function validateStampRecipe(s = {}) {
  const number = (v, min, max, fallback) => {
    const n = Number(v ?? fallback);
    if (!Number.isFinite(n) || n < min || n > max)
      throw Error("Check the page-number and watermark settings.");
    return n;
  };
  const start = number(s.start, 1, 999999, 1);
  if (!Number.isInteger(start))
    throw Error("Use a page-number start from 1 to 999,999.");
  return {
    numbers: s.numbers !== false,
    start,
    continuous: !!s.continuous,
    skipCover: !!s.skipCover,
    position: /^(top|bottom)-(left|center|right)$/.test(s.position)
      ? s.position
      : "bottom-center",
    format: String(s.format ?? "{page}").slice(0, 200),
    header: String(s.header || "").slice(0, 200),
    footer: String(s.footer || "").slice(0, 200),
    align: ["left", "center", "right"].includes(s.align) ? s.align : "center",
    margin: number(s.margin, 6, 144, 24),
    fontSize: number(s.fontSize, 6, 72, 12),
    text: String(s.text || "").slice(0, 200),
    size: number(s.size, 8, 120, 48),
    opacity: number(s.opacity, 0, 1, 0.15),
    angle: number(s.angle, -180, 180, 0),
    watermarkX: number(s.watermarkX, 0, 1, 0.5),
    watermarkY: number(s.watermarkY, 0, 1, 0.5),
    color: /^#[\da-f]{6}$/i.test(s.color) ? s.color : "#b7a1c8",
  };
}
export function stampText(template, page, total, filename) {
  return String(template).replace(
    /\{(page|pages|filename)\}/g,
    (_, token) => ({ page, pages: total, filename })[token],
  );
}
export function stampJobs(
  sources,
  pages,
  selected,
  globalSettings,
  overrides = new Map(),
) {
  if (!sources.length || sources.length > 10)
    throw Error("Choose up to ten PDFs for batch stamping.");
  const selectedIds = new Set(selected.map((p) => p.id)),
    base = validateStampRecipe(globalSettings);
  const jobs = sources.map((source, index) => {
    const settings = validateStampRecipe(overrides.get(index) || base),
      ordered = pages.filter((p) => p.source === index);
    const selected = ordered.filter(
      (p, i) => selectedIds.has(p.id) && (!settings.skipCover || i !== 0),
    );
    return { source, index, pages: ordered, selected, settings };
  });
  const total = jobs.reduce((n, job) => n + job.selected.length, 0);
  if (!total) throw Error("Select at least one page to stamp.");
  let offset = 0;
  for (const job of jobs) {
    job.offset = base.continuous ? offset : 0;
    job.total = base.continuous ? total : job.selected.length;
    job.settings.start = base.continuous ? base.start : job.settings.start;
    offset += job.selected.length;
  }
  return jobs;
}
