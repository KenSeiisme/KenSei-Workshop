import { create, all } from "/vendor/math.js";
import { sampleGraph } from "./graph-core.js";
const math = create(all, { number: "number" });
// AST 白名單以外再關閉可修改執行環境或遞迴解析的入口。
math.import(
  Object.fromEntries(
    [
      "import",
      "createUnit",
      "reviver",
      "evaluate",
      "simplify",
      "derivative",
      "resolve",
    ].map((name) => [
      name,
      () => {
        throw Error("This function is disabled.");
      },
    ]),
  ),
  { override: true },
);
self.onmessage = ({ data }) => {
  try {
    self.postMessage({
      id: data.id,
      series: sampleGraph(math, data.settings, data.count),
    });
  } catch (error) {
    self.postMessage({ id: data.id, error: error.message });
  }
};
