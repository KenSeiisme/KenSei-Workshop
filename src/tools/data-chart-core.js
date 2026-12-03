export function validateChartRecipe(s = {}) {
  const short = (v) => String(v || "").slice(0, 120);
  return {
    source: s.source === "sql" ? "sql" : "table",
    type: ["bar", "line", "scatter"].includes(s.type) ? s.type : "bar",
    xColumn: String(s.xColumn || ""),
    yColumn: String(s.yColumn || ""),
    numeric: !!s.numeric,
    title: short(s.title),
    xLabel: short(s.xLabel),
    yLabel: short(s.yLabel),
    legend: s.legend !== false,
  };
}
function numeric(value, convert) {
  if (
    value === null ||
    value === undefined ||
    (typeof value === "string" && !value.trim())
  )
    return null;
  if (typeof value === "number") {
    if (Number.isFinite(value)) return value;
    return null;
  }
  if (!convert && typeof value === "string")
    throw Error("Enable numeric conversion for the selected text columns.");
  if (typeof value !== "string")
    throw Error("A selected numeric column contains a non-numeric value.");
  const trimmed = value.trim();
  if (
    !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(trimmed) ||
    !Number.isFinite(Number(trimmed))
  )
    throw Error("A selected numeric column contains a non-numeric value.");
  return Number(trimmed);
}
export function dataChart(table, raw) {
  const s = validateChartRecipe(raw);
  if (!table || !Array.isArray(table.headers) || !Array.isArray(table.rows))
    throw Error("Prepare the selected table or query result first.");
  if (table.rows.length > 10000)
    throw Error(
      "Charts support up to 10,000 points. Filter or aggregate the data first.",
    );
  if (new Set(table.headers).size !== table.headers.length)
    throw Error(
      "Chart columns must have unique names. Rename duplicated columns first.",
    );
  const xIndex = table.headers.indexOf(s.xColumn),
    yIndex = table.headers.indexOf(s.yColumn);
  if (xIndex < 0 || yIndex < 0)
    throw Error("Choose matching X and Y columns before plotting.");
  const points = table.rows.map((r, i) => {
    const y = numeric(r[yIndex], s.numeric),
      x = s.type === "scatter" ? numeric(r[xIndex], s.numeric) : i;
    return y === null || x === null
      ? null
      : { x, y, label: String(r[xIndex] ?? "") };
  });
  if (!points.some(Boolean))
    throw Error("There are no numeric values to plot.");
  return {
    ...s,
    categorical: s.type !== "scatter",
    series: [{ name: s.yColumn, color: "#cda6e7", points }],
  };
}
