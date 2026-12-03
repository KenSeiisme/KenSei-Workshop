import assert from "node:assert/strict";
import { create, all } from "mathjs";
import {
  validateDesign,
  blankDesign,
  designHit,
} from "../../src/tools/design-core.js";
import {
  validateImageRecipe,
  imageVariants,
  orientedCrop,
} from "../../src/tools/image-recipe-core.js";
import {
  compileGraph,
  sampleGraph,
  validateGraphRecipe,
} from "../../src/tools/graph-core.js";
import { chartSVG } from "../../src/tools/chart-core.js";
import { dataChart } from "../../src/tools/data-chart-core.js";
import { stampJobs, stampText } from "../../src/tools/pdf-stamp-core.js";
const scene = validateDesign({
  ...blankDesign(),
  elements: [
    {
      id: "image1",
      type: "image",
      x: 10,
      y: 10,
      width: 100,
      height: 50,
      sourceName: "photo.png",
      file: "must not save",
      url: "blob:private",
      crop: { data: "secret" },
    },
  ],
});
assert(!JSON.stringify(scene).includes("blob:"));
assert(!JSON.stringify(scene).includes("secret"));
assert.equal(designHit(scene, 50, 30)?.id, "image1");
scene.elements[0].locked = true;
assert.equal(designHit(scene, 50, 30), undefined);
assert.throws(
  () => validateDesign({ ...scene, width: 8192, height: 8192 }),
  /megapixels/,
);
assert.throws(
  () =>
    validateDesign({
      ...scene,
      elements: [...scene.elements, ...scene.elements],
    }),
  /layer/,
);
assert.equal(validateImageRecipe({}).focusX, 0.5);
assert.equal(
  imageVariants({
    variants: [
      { width: 200, height: 100 },
      { width: 100, height: 200 },
    ],
  }).length,
  2,
);
assert.throws(
  () =>
    validateImageRecipe({
      variants: [
        { width: 100, height: 100 },
        { width: 100, height: 100 },
      ],
    }),
  /distinct/,
);
const draws = [];
const fakeCanvas = () => ({
  width: 0,
  height: 0,
  getContext: () => ({
    translate() {},
    rotate() {},
    scale() {},
    drawImage(...args) {
      draws.push(args);
    },
  }),
});
orientedCrop(
  { width: 400, height: 200 },
  { crop: true, ratio: 1, focusX: 1, focusY: 0.5 },
  fakeCanvas,
);
assert.equal(draws.at(-1)[1], 200); // 最右焦點必須裁到原圖右邊。
const math = create(all);
assert.equal(
  compileGraph(math, "a*x^2 + sin(pi/2)")(3, { a: 2, b: 1, c: 1, d: 1 }),
  19,
);
for (const expression of [
  "x=4",
  "import(1)",
  'parse("2+2")',
  "x.constructor",
  "[1,2]",
  "factorial(999999)",
  'evaluate("2+2")',
])
  assert.throws(() => compileGraph(math, expression), undefined, expression);
const graph = sampleGraph(
  math,
  { functions: [{ expression: "1/x" }, { expression: "sqrt(x)" }] },
  200,
);
assert(graph[0].points.includes(null));
assert(graph[1].points.filter((p) => p === null).length >= 90);
assert.throws(() => validateGraphRecipe({ view: [0, 0, -1, 1] }), /window/);
const table = {
  headers: ["code", "value"],
  rows: [
    ["001", "2"],
    ["002", ""],
    ["003", null],
    ["004", "4"],
  ],
};
assert.throws(
  () => dataChart(table, { xColumn: "code", yColumn: "value" }),
  /conversion/,
);
const chart = dataChart(table, {
  xColumn: "code",
  yColumn: "value",
  numeric: true,
  type: "line",
});
assert.equal(chart.series[0].points[0].label, "001");
assert.equal(chart.series[0].points[1], null);
assert.equal(table.rows[0][0], "001");
assert.throws(
  () =>
    dataChart(
      { headers: ["value", "value"], rows: [[1, 2]] },
      { xColumn: "value", yColumn: "value" },
    ),
  /unique names/,
);
assert.throws(
  () =>
    dataChart(
      { ...table, rows: Array(10001).fill(["1", "2"]) },
      { xColumn: "code", yColumn: "value", numeric: true },
    ),
  /10,000/,
);
const svg = chartSVG({ ...chart, title: '<script>alert("XSS")</script>' });
assert(!svg.includes("<script>"));
assert(svg.includes("&lt;script&gt;"));
const pages = [0, 1, 2, 3].map((n) => ({
  id: "p" + n,
  source: Math.floor(n / 2),
  index: n % 2,
}));
const jobs = stampJobs([{ name: "a.pdf" }, { name: "b.pdf" }], pages, pages, {
  start: 7,
  continuous: true,
  skipCover: true,
});
assert.deepEqual(
  jobs.map((j) => [j.selected.length, j.offset, j.total, j.settings.start]),
  [
    [1, 0, 2, 7],
    [1, 1, 2, 7],
  ],
);
assert.equal(
  stampText("{filename} · {page}/{pages}", 8, 2, "a.pdf"),
  "a.pdf · 8/2",
);
const separate = stampJobs(
  [{ name: "a.pdf" }, { name: "b.pdf" }],
  pages,
  [pages[3], pages[0]],
  { start: 1 },
);
assert.equal(separate[1].offset, 0);
assert.equal(separate[1].total, 1);
console.log(
  "Visual studios: scene privacy, focal crop, graph safety/discontinuities, chart values and batch numbering passed.",
);
