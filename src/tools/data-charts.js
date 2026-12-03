import { api, download, downloadText } from "./common.js";
import { el, field, row, button, select } from "./advanced-ui.js";
import { recipeControls } from "./studio-recipes.js";
import { chartSVG, chartPNG } from "./chart-core.js";
import { dataChart, validateChartRecipe } from "./data-chart-core.js";
import { sendControl } from "./handoff.js";
import { uiMsg, uiText } from "../site/ui.js";
export function initCharts(parent) {
  const pane = el("section", "", {
      class: "panel tool-form",
      id: "data-charts",
    }),
    controls = el("div", "", { class: "chart-settings" }),
    source = select([
      ["table", "Current table view"],
      ["sql", "SQL result"],
    ]),
    type = select([
      ["bar", "Bar chart"],
      ["line", "Line chart"],
      ["scatter", "Scatter plot"],
    ]),
    x = select([]),
    y = select([]),
    title = el("input", "", { maxLength: 120 }),
    xLabel = el("input", "", { maxLength: 120 }),
    yLabel = el("input", "", { maxLength: 120 }),
    numeric = el("input", "", { type: "checkbox" }),
    legend = el("input", "", { type: "checkbox", checked: true }),
    preview = el("div", "", {
      class: "data-chart-preview",
      id: "data-chart-preview",
    }),
    note = el("p", "Choose a data source and columns, then create a chart.", {
      role: "status",
    }),
    send = el("div");
  let svg = "",
    generation = 0,
    rendered = null,
    owner = api.user?.id || "guest",
    pendingMapping = null;
  const table = () =>
    source.value === "sql"
      ? window.KenseiAnalysisView?.()
      : window.KenseiDataView?.();
  const settings = () =>
    validateChartRecipe({
      source: source.value,
      type: type.value,
      xColumn: x.value || pendingMapping?.xColumn,
      yColumn: y.value || pendingMapping?.yColumn,
      numeric: numeric.checked,
      title: title.value,
      xLabel: xLabel.value,
      yLabel: yLabel.value,
      legend: legend.checked,
    });
  function invalidate() {
    generation++;
    send.replaceChildren();
    if (svg) {
      pane.dataset.stale = "true";
      uiText(
        note,
        uiMsg(
          "Chart settings or data changed. Create the chart again before exporting.",
        ),
      );
    }
  }
  function columns() {
    const t = table(),
      oldX = pendingMapping?.xColumn || x.value,
      oldY = pendingMapping?.yColumn || y.value;
    for (const [n, old] of [
      [x, oldX],
      [y, oldY],
    ]) {
      n.replaceChildren(el("option", "Choose a column", { value: "" }));
      for (const name of t?.headers || []) {
        const o = el("option", "", { value: name });
        o.textContent = name;
        n.append(o);
      }
      if (t?.headers.includes(old)) n.value = old;
    }
    if (t?.headers.includes(oldX) && t?.headers.includes(oldY))
      pendingMapping = null;
  }
  function render() {
    columns();
    const t = table(),
      s = settings();
    rendered = dataChart(t, s);
    svg = chartSVG({
      ...rendered,
      dark: document.documentElement.dataset.siteTheme !== "light",
    });
    preview.innerHTML = svg;
    delete pane.dataset.stale;
    uiText(
      note,
      uiMsg("Chart ready · {0} rows from the complete current result.", [
        t.rows.length,
      ]),
    );
  }
  function ready() {
    if (!svg || pane.dataset.stale)
      throw Error("Create the current chart before exporting.");
  }
  controls.append(
    field("Data source", source),
    field("Chart type", type),
    field("X column", x),
    field("Y column", y),
    field("Convert selected columns to numbers", numeric),
    field("Chart title", title),
    field("X axis label", xLabel),
    field("Y axis label", yLabel),
    field("Show legend", legend),
  );
  pane.append(
    el("h2", "Charts"),
    controls,
    row(
      button("Refresh columns", columns),
      button("Create chart", render, true),
      button("Download PNG", async () => {
        ready();
        const token = generation,
          blob = await chartPNG(svg);
        if (token !== generation) return;
        download(blob, "data-chart.png");
        send.replaceChildren();
        sendControl(send, () => {
          ready();
          return {
            kind: "files",
            files: [new File([blob], "data-chart.png", { type: "image/png" })],
          };
        }, ["design-studio", "image-studio", "pdf-toolkit"]);
      }),
      button("Download SVG", () => {
        ready();
        downloadText(svg, "data-chart.svg", "image/svg+xml");
      }),
    ),
    note,
    preview,
    send,
  );
  parent.append(pane);
  source.onchange = () => {
    columns();
    invalidate();
  };
  controls.addEventListener("input", invalidate);
  document.querySelector("[data-tool]").addEventListener("input", (e) => {
    if (!pane.contains(e.target)) invalidate();
  });
  window.addEventListener("data-view-change", () => {
    columns();
    invalidate();
  });
  window.addEventListener("tool-content-changed", () => {
    columns();
    invalidate();
  });
  window.addEventListener("workspace-ready", () => {
    const next = api.user?.id || "guest";
    if (next === owner) return;
    owner = next;
    generation++;
    svg = "";
    rendered = null;
    preview.replaceChildren();
    send.replaceChildren();
    title.value = xLabel.value = yLabel.value = "";
    pendingMapping = null;
    x.value = y.value = "";
    uiText(
      note,
      uiMsg("Choose a data source and columns, then create a chart."),
    );
  });
  recipeControls(
    pane,
    "data-studio",
    settings,
    (s) => {
      source.value = s.source;
      type.value = s.type;
      numeric.checked = s.numeric;
      title.value = s.title;
      xLabel.value = s.xLabel;
      yLabel.value = s.yLabel;
      legend.checked = s.legend;
      pendingMapping = s;
      columns();
      invalidate();
      uiText(
        note,
        uiMsg(
          "Chart recipe loaded. Choose the matching source columns before plotting.",
        ),
      );
    },
    validateChartRecipe,
    () => ({}),
    "chart",
  );

  new MutationObserver(() => {
    if (rendered && !pane.dataset.stale) {
      send.replaceChildren();
      svg = chartSVG({
        ...rendered,
        dark: document.documentElement.dataset.siteTheme !== "light",
      });
      preview.innerHTML = svg;
    }
  }).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-site-theme"],
  });
  columns();
}
