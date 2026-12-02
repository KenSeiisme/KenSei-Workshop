import { api, download, downloadText } from "./common.js";
import { el, field, row, button, csvCell } from "./advanced-ui.js";
import { recipeControls } from "./studio-recipes.js";
import { sendControl } from "./handoff.js";
import { uiMsg, uiText, uiAttr } from "../site/ui.js";
import { validateGraphRecipe, GRAPH_FUNCTIONS } from "./graph-core.js";
import {
  CHART_COLORS,
  chartSVG,
  chartPNG,
  compactNumber,
} from "./chart-core.js";

const root = document.querySelector("#graph-studio"),
  grid = el("div", "", { class: "graph-workspace" });
const settings = el("section", "", { class: "panel tool-form" }),
  work = el("section", "", { class: "panel" });
const list = el("div", "", { id: "graph-functions" }),
  parameters = el("div"),
  plot = el("div", "", {
    class: "graph-plot",
    id: "graph-plot",
    tabIndex: 0,
    "aria-label": "Function graph. Drag to pan; use plus and minus to zoom.",
  });
const note = el("p", "Preparing graph…", {
  role: "status",
  class: "visual-chart-status",
  id: "graph-status",
});
const coords = el("output", "", {
  class: "muted small",
  "aria-label": "Graph coordinates",
});
const title = el("input", "", { maxLength: 120 }),
  windowInputs = [];
const exports = el("div"),
  send = el("div");
let state = validateGraphRecipe(),
  series = [],
  svg = "",
  worker = null,
  timer = null,
  debounce = null,
  sequence = 0,
  stale = true,
  dragging = null,
  account = api.user?.id || "guest";
let updating = false;
function syncView() {
  windowInputs.forEach((n, i) => {
    if (n !== document.activeElement) n.value = state.view[i];
  });
}
function renderFunctions() {
  list.replaceChildren();
  state.functions.forEach((f, i) => {
    const visible = el("input", "", {
      type: "checkbox",
      checked: f.visible,
      "aria-label": "Show function",
    });
    const expression = el("input", "", {
      type: "text",
      value: f.expression,
      maxLength: 500,
      spellcheck: false,
      "aria-label": "Function expression",
    });
    const remove = button("×", () => {
      if (state.functions.length > 1) {
        state.functions.splice(i, 1);
        renderFunctions();
        schedule();
      }
    });
    remove.disabled = state.functions.length === 1;
    uiAttr(remove, "aria-label", uiMsg("Remove function"));
    const line = el("div", "", { class: "graph-expression" });
    line.style.setProperty("--function-color", f.color);
    visible.style.accentColor = f.color;
    expression.style.borderInlineStart = "4px solid " + f.color;
    expression.oninput = () => {
      f.expression = expression.value;
      schedule();
    };
    visible.onchange = () => {
      f.visible = visible.checked;
      schedule();
    };
    line.append(visible, expression, remove);
    list.append(line);
  });
}
function renderParameters() {
  parameters.replaceChildren();
  for (const [key, p] of Object.entries(state.parameters)) {
    const box = el("div", "", { class: "graph-parameter" }),
      output = el("output");
    output.textContent = key + " = " + p.value;
    const slider = el("input", "", {
      type: "range",
      min: p.min,
      max: p.max,
      step: p.step,
      value: p.value,
      "aria-label": key,
    });
    slider.oninput = () => {
      p.value = +slider.value;
      output.textContent = key + " = " + p.value;
      schedule();
    };
    const range = row(
      ...["min", "max", "step"].map((k) => {
        const input = el("input", "", {
          type: "number",
          step: "any",
          value: p[k],
          "aria-label": key + " " + k,
        });
        input.onchange = () => {
          const previous = p[k];
          p[k] = +input.value;
          try {
            validateGraphRecipe(state);
            slider.min = p.min;
            slider.max = p.max;
            slider.step = p.step;
            slider.value = p.value;
            schedule();
          } catch (e) {
            p[k] = previous;
            input.value = previous;
            uiText(note, uiMsg(e.message));
          }
        };
        return field(
          k === "min" ? "Minimum" : k === "max" ? "Maximum" : "Step",
          input,
        );
      }),
    );
    const advanced = el("details");
    advanced.append(el("summary", "Range and step"), range);
    box.append(output, slider, advanced);
    parameters.append(box);
  }
}
function currentSVG() {
  return chartSVG({
    series,
    title: state.title,
    xLabel: "x",
    yLabel: "y",
    xDomain: state.view.slice(0, 2),
    yDomain: state.view.slice(2, 4),
    dark: document.documentElement.dataset.siteTheme !== "light",
  });
}
function draw() {
  if (!series.length) return;
  svg = currentSVG();
  plot.innerHTML = svg;
}
function invalidate() {
  sequence++;
  stale = true;
  send.replaceChildren();
  exports.querySelectorAll("button").forEach((n) => {
    n.disabled = true;
  });
}
function schedule(delay = 160) {
  if (updating) return;
  invalidate();
  clearTimeout(debounce);
  uiText(note, uiMsg("Updating graph…"));
  debounce = setTimeout(run, delay);
}
function stop() {
  worker?.terminate();
  worker = null;
  clearTimeout(timer);
}
function run() {
  const id = sequence;
  stop();
  let clean;
  try {
    clean = validateGraphRecipe(state);
  } catch (e) {
    uiText(note, uiMsg(e.message));
    return;
  }
  try {
    worker = new Worker("/tool-scripts/graph-worker.js", { type: "module" });
    const fail = (message) => {
      if (id !== sequence) return;
      stop();
      uiText(note, uiMsg(message));
    };
    timer = setTimeout(
      () =>
        fail(
          "Graph calculation took too long. Simplify the expressions and retry.",
        ),
      5000,
    );
    worker.onerror = () => fail("Graph files could not load. Retry plotting.");
    worker.onmessage = ({ data }) => {
      if (id !== sequence || data.id !== id) return;
      stop();
      if (data.error) {
        uiText(note, uiMsg(data.error));
        return;
      }
      series = data.series;
      stale = false;
      draw();
      exports.querySelectorAll("button").forEach((n) => {
        n.disabled = false;
      });
      const errors = series.filter((s) => s.error);
      if (errors.length) {
        note.replaceChildren();
        for (const error of errors) {
          const line = el("p");
          line.append(
            document.createTextNode(error.name + ": "),
            el("span", error.error),
          );
          note.append(line);
        }
      } else
        uiText(
          note,
          uiMsg("Graph ready · radians · undefined values remain gaps."),
        );
    };
    worker.postMessage({ id, settings: clean, count: 1800 });
  } catch {
    stop();
    uiText(note, uiMsg("This browser could not start the graph worker."));
  }
}
function exportReady() {
  if (stale || !svg) throw Error("Plot the current settings before exporting.");
}
const png = button("Download PNG", async () => {
  exportReady();
  const token = sequence,
    blob = await chartPNG(svg);
  if (token !== sequence || stale) return;
  download(blob, "function-graph.png");
  send.replaceChildren();
  sendControl(send, () => {
    exportReady();
    return {
      kind: "files",
      files: [new File([blob], "function-graph.png", { type: "image/png" })],
    };
  }, ["design-studio", "image-studio", "pdf-toolkit"]);
});
exports.append(
  row(
    png,
    button("Download SVG", () => {
      exportReady();
      downloadText(svg, "function-graph.svg", "image/svg+xml");
    }),
    button("Download sampled CSV", () => {
      exportReady();
      const rows = ["\ufefffunction,x,y"];
      for (const s of series)
        for (const p of s.points)
          if (p)
            rows.push([csvCell(s.name), String(p.x), String(p.y)].join(","));
      downloadText(
        rows.join("\r\n"),
        "function-samples.csv",
        "text/csv;charset=utf-8",
      );
    }),
  ),
);
function zoom(factor, at = null) {
  const [x1, x2, y1, y2] = state.view,
    px = at?.x ?? (x1 + x2) / 2,
    py = at?.y ?? (y1 + y2) / 2;
  const view = [
    px + (x1 - px) * factor,
    px + (x2 - px) * factor,
    py + (y1 - py) * factor,
    py + (y2 - py) * factor,
  ];
  try {
    validateGraphRecipe({ ...state, view });
    state.view = view;
    syncView();
    schedule();
  } catch {
    /* 達到視野邊界時保留當前視窗。 */
  }
}
const getPoint = (e) => {
  const r = plot.getBoundingClientRect(),
    [x1, x2, y1, y2] = state.view;
  const sx = ((e.clientX - r.left) / r.width) * 1000,
    sy = ((e.clientY - r.top) / r.height) * 625,
    top = state.title ? 65 : 35;
  const bottom = 90 + Math.ceil(series.length / 3) * 26;
  return {
    x: x1 + ((sx - 90) / 875) * (x2 - x1),
    y: y2 - ((sy - top) / (625 - top - bottom)) * (y2 - y1),
    sx,
    sy,
  };
};
plot.onpointerdown = (e) => {
  if (e.button !== 0) return;
  const p = getPoint(e);
  if (p.sx < 90 || p.sx > 965) return;
  dragging = {
    pointer: e.pointerId,
    x: e.clientX,
    y: e.clientY,
    view: [...state.view],
  };
  plot.setPointerCapture(e.pointerId);
  plot.focus({ preventScroll: true });
};
plot.onpointermove = (e) => {
  const p = getPoint(e);
  coords.textContent =
    "x ≈ " + compactNumber(p.x) + " · y ≈ " + compactNumber(p.y);
  if (!dragging || dragging.pointer !== e.pointerId) return;
  const r = plot.getBoundingClientRect(),
    v = dragging.view;
  const dx =
    ((((e.clientX - dragging.x) / r.width) * 1000) / 875) * (v[1] - v[0]);
  const dy =
    ((((e.clientY - dragging.y) / r.height) * 625) /
      (625 -
        (state.title ? 65 : 35) -
        90 -
        Math.ceil(series.length / 3) * 26)) *
    (v[3] - v[2]);
  const view = [v[0] - dx, v[1] - dx, v[2] + dy, v[3] + dy];
  try {
    validateGraphRecipe({ ...state, view });
    state.view = view;
    syncView();
    schedule(80);
  } catch {
    /* 保留最後有效視野。 */
  }
};
function endPan(cancel = false) {
  if (!dragging) return;
  const g = dragging;
  dragging = null;
  if (cancel) {
    state.view = g.view;
    syncView();
    schedule();
  }
  if (plot.hasPointerCapture(g.pointer)) plot.releasePointerCapture(g.pointer);
}
plot.onpointerup = () => endPan();
plot.onpointercancel = () => endPan(true);
plot.onlostpointercapture = () => endPan(true);
plot.addEventListener(
  "wheel",
  (e) => {
    if (document.activeElement !== plot && !e.ctrlKey) return;
    e.preventDefault();
    zoom(e.deltaY > 0 ? 1.15 : 1 / 1.15, getPoint(e));
  },
  { passive: false },
);
plot.onkeydown = (e) => {
  if (e.isComposing) return;
  if (["+", "=", "-", "Escape"].includes(e.key)) {
    e.preventDefault();
    if (e.key === "Escape") endPan(true);
    else zoom(e.key === "-" ? 1.25 : 0.8);
  }
};
settings.append(
  el("h2", "Functions · y = f(x)"),
  list,
  button("Add function", () => {
    if (state.functions.length >= 8) throw Error("Use one to eight functions.");
    state.functions.push({
      expression: "",
      visible: true,
      color: CHART_COLORS[state.functions.length],
    });
    renderFunctions();
    list.lastElementChild.querySelector('input[type="text"]').focus();
  }),
  field("Chart title", title),
  el("p", "Trigonometric functions use radians.", { class: "muted small" }),
  el("details"),
  el("h2", "Parameters"),
  parameters,
);
const supported = settings.querySelector("details");
supported.append(
  el("summary", "Supported functions"),
  document.createTextNode(GRAPH_FUNCTIONS.join(", ") + " · pi · e · x · a–d"),
);
const windowRow = row();
["X minimum", "X maximum", "Y minimum", "Y maximum"].forEach((label, i) => {
  const n = el("input", "", {
    type: "number",
    step: "any",
    value: state.view[i],
  });
  windowInputs.push(n);
  n.onchange = () => {
    const view = windowInputs.map((input) => +input.value);
    try {
      validateGraphRecipe({ ...state, view });
      state.view = view;
      schedule();
    } catch (error) {
      uiText(note, uiMsg(error.message));
      syncView();
    }
  };
  windowRow.append(field(label, n));
});
work.append(
  row(
    button("Plot / retry", () => schedule(0), true),
    button("Cancel calculation", () => {
      clearTimeout(debounce);
      invalidate();
      stop();
      uiText(note, uiMsg("Calculation cancelled. The previous graph is kept."));
    }),
    button("Zoom in", () => zoom(0.8)),
    button("Zoom out", () => zoom(1.25)),
    button("Reset view", () => {
      state.view = [-10, 10, -10, 10];
      syncView();
      schedule();
    }),
  ),
  plot,
  coords,
  note,
  windowRow,
  exports,
  send,
);
grid.append(settings, work);
root.append(grid);
title.oninput = () => {
  state.title = title.value;
  schedule();
};
window.addEventListener("workspace-ready", () => {
  const next = api.user?.id || "guest";
  if (next === account) return;
  account = next;
  endPan();
  state = validateGraphRecipe();
  title.value = "";
  renderFunctions();
  renderParameters();
  syncView();
  schedule();
});
recipeControls(
  settings,
  "graph-studio",
  () => state,
  (s) => {
    updating = true;
    state = s;
    title.value = s.title;
    renderFunctions();
    renderParameters();
    syncView();
    updating = false;
    schedule();
  },
  validateGraphRecipe,
);

new MutationObserver(() => {
  if (!stale) {
    draw();
    send.replaceChildren();
  }
}).observe(document.documentElement, {
  attributes: true,
  attributeFilter: ["data-site-theme"],
});
window.addEventListener("pagehide", () => {
  clearTimeout(debounce);
  invalidate();
  stop();
});
window.addEventListener("pageshow", (event) => {
  if (event.persisted) schedule(0);
});
renderFunctions();
renderParameters();
schedule(0);
