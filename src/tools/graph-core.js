import { CHART_COLORS } from "./chart-core.js";
export const GRAPH_FUNCTIONS = [
  "sin",
  "cos",
  "tan",
  "asin",
  "acos",
  "atan",
  "sinh",
  "cosh",
  "tanh",
  "sqrt",
  "abs",
  "exp",
  "log",
  "log10",
  "floor",
  "ceil",
  "round",
  "min",
  "max",
  "sign",
];
export function validateGraphRecipe(raw = {}) {
  const finite = (v, fallback) => {
    const n = Number(v ?? fallback);
    if (!Number.isFinite(n))
      throw Error("Graph settings contain an invalid value.");
    return n;
  };
  const functions = raw.functions ?? [
    { expression: "sin(x)", visible: true, color: CHART_COLORS[0] },
  ];
  if (!Array.isArray(functions) || functions.length < 1 || functions.length > 8)
    throw Error("Use one to eight functions.");
  if (raw.view != null && !Array.isArray(raw.view))
    throw Error("Choose a valid graph window.");
  const view = (raw.view || [-10, 10, -10, 10]).map((v) => finite(v));
  if (
    view.length !== 4 ||
    view.some((v) => Math.abs(v) > 1e9) ||
    view[1] - view[0] < 1e-8 ||
    view[3] - view[2] < 1e-8
  )
    throw Error("Choose a valid graph window.");
  const parameters = Object.fromEntries(
    ["a", "b", "c", "d"].map((name) => {
      const p = raw.parameters?.[name] || {},
        min = finite(p.min, -5),
        max = finite(p.max, 5),
        step = finite(p.step, 0.1),
        value = finite(p.value, 1);
      if (
        min >= max ||
        Math.abs(min) > 1e6 ||
        Math.abs(max) > 1e6 ||
        step <= 0 ||
        step > max - min ||
        value < min ||
        value > max
      )
        throw Error("Check parameter ranges, steps and values.");
      return [name, { min, max, step, value }];
    }),
  );
  return {
    functions: functions.map((f, i) => {
      if (!f || typeof f.expression !== "string" || f.expression.length > 500)
        throw Error("Use expressions up to 500 characters.");
      return {
        expression: f.expression,
        visible: f.visible !== false,
        color: /^#[a-f0-9]{6}$/i.test(f.color) ? f.color : CHART_COLORS[i],
      };
    }),
    view,
    parameters,
    title: String(raw.title || "").slice(0, 120),
  };
}
export function compileGraph(math, expression) {
  const node = math.parse(expression);
  let count = 0;
  node.traverse((n, path, parent) => {
    if (++count > 128) throw Error("This expression is too complex.");
    if (
      n.isConstantNode &&
      typeof n.value === "number" &&
      Number.isFinite(n.value)
    )
      return;
    if (n.isParenthesisNode) return;
    if (
      n.isOperatorNode &&
      ["+", "-", "*", "/", "^", "%"].includes(n.op) &&
      n.args.length <= 2
    )
      return;
    if (
      n.isFunctionNode &&
      n.fn.isSymbolNode &&
      GRAPH_FUNCTIONS.includes(n.fn.name) &&
      n.args.length >= 1 &&
      n.args.length <= 2
    )
      return;
    if (
      n.isSymbolNode &&
      (["x", "a", "b", "c", "d", "pi", "e"].includes(n.name) ||
        (parent?.isFunctionNode &&
          path === "fn" &&
          GRAPH_FUNCTIONS.includes(n.name)))
    )
      return;
    throw Error("Use x, a–d and the supported numeric functions only.");
  });
  const code = node.compile();
  return (x, parameters) => {
    try {
      const y = code.evaluate({ ...parameters, x });
      return typeof y === "number" && Number.isFinite(y) ? y : null;
    } catch {
      return null;
    }
  };
}
export function sampleGraph(math, raw, count = 1800) {
  const s = validateGraphRecipe(raw),
    n = Math.max(100, Math.min(2400, Math.floor(count))),
    [xmin, xmax, ymin, ymax] = s.view;
  const parameters = Object.fromEntries(
    Object.entries(s.parameters).map(([k, v]) => [k, v.value]),
  );
  return s.functions.map((f) => {
    if (!f.visible || !f.expression.trim())
      return { name: f.expression, color: f.color, points: [] };
    try {
      const calc = compileGraph(math, f.expression),
        points = [],
        scale = ymax - ymin;
      let previous = null;
      for (let i = 0; i <= n; i++) {
        const x = xmin + ((xmax - xmin) * i) / n,
          value = calc(x, parameters),
          y =
            value !== null &&
            Math.abs(value) < Math.max(Math.abs(ymin), Math.abs(ymax), 1) * 1000
              ? value
              : null;
        if (y === null) {
          points.push(null);
          previous = null;
          continue;
        }
        if (previous) {
          const mid = calc((x + previous.x) / 2, parameters);
          if (
            mid === null ||
            Math.abs(mid - (previous.y + y) / 2) > scale * 2 ||
            Math.abs(y - previous.y) > scale * 2
          )
            points.push(null);
        }
        const p = { x, y };
        points.push(p);
        previous = p;
      }
      return { name: f.expression, color: f.color, points };
    } catch (error) {
      return {
        name: f.expression,
        color: f.color,
        points: [],
        error: error.message,
      };
    }
  });
}
