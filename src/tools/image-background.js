import { $, download, zip } from "./common.js";
import { el, button, field, row, select } from "./advanced-ui.js";
import {
  studioImage,
  inspectImage,
  IMAGE_ACCEPT,
  cancelImageCodec,
  encodeImage,
} from "./image-codecs.js";
import { maskHistory, composeMask } from "./image-mask.js";
import { recipeControls } from "./studio-recipes.js";
import { sendControl } from "./handoff.js";
import { uiMsg, uiText, uiError, uiConfirm } from "../site/ui.js";

export async function init() {
  const root = $("#image-background-mode");
  if (root.dataset.ready) return;
  root.dataset.ready = "true";
  let items = [],
    active = -1,
    source = null,
    manifest,
    worker,
    busy = false,
    exporting = false,
    generation = 0,
    sourceGeneration = 0,
    currentStroke = null,
    zoom = 1,
    gesture,
    raf,
    cancelInference;
  const pointers = new Map();
  const note = el(
    "p",
    "Choose an image, then remove its background or edit the mask manually.",
    { id: "bg-status", role: "status", class: "muted small" },
  );
  const input = el("input", "", {
    type: "file",
    accept: IMAGE_ACCEPT,
    multiple: true,
    id: "bg-file",
    hidden: true,
  });
  const choose = button("Choose images", () => input.click()),
    useSelected = button("Use batch images", () =>
      window.dispatchEvent(new Event("image-background-source-request")),
    );
  const tier = select(
    [
      ["high", "High quality · about 101 MB"],
      ["lite", "Lightweight · about 4.6 MB"],
    ],
    "high",
  );
  tier.id = "bg-model";
  const downloadInfo = el(
    "p",
    "Model files and runtime load only when you click Remove background.",
    { class: "muted small", id: "bg-model-info" },
  );
  const run = button("Remove background", () => runItems(false), true);
  run.id = "bg-run";
  const runAll = button("Remove remaining backgrounds", () => runItems(true));
  runAll.id = "bg-run-all";
  const cancel = button("Cancel", () => cancelRun());
  cancel.id = "bg-cancel";
  cancel.disabled = true;
  const progress = el("progress", "", {
    max: 100,
    value: 0,
    id: "bg-progress",
  });
  const list = el("div", "", {
    class: "bg-files",
    id: "bg-files",
    role: "group",
    "aria-label": "Background images",
  });
  const canvas = el("canvas", "", {
    id: "bg-canvas",
    tabIndex: 0,
    width: 640,
    height: 400,
    "aria-label": "Background mask editor",
  });
  const viewport = el("div", "", { class: "bg-viewport", id: "bg-viewport" });
  viewport.append(canvas);
  const tool = select(
    [
      ["restore", "Restore"],
      ["erase", "Erase"],
      ["pan", "Pan"],
    ],
    "erase",
  );
  tool.id = "bg-brush";
  const size = el("input", "", {
      type: "range",
      min: 1,
      max: 300,
      value: 80,
      id: "bg-size",
    }),
    hardness = el("input", "", {
      type: "range",
      min: 0,
      max: 100,
      value: 80,
      id: "bg-hardness",
    });
  const feather = el("input", "", {
    type: "range",
    min: 0,
    max: 5,
    step: 0.25,
    value: 0,
    id: "bg-feather",
  });
  const mode = select(
    [
      ["transparent", "Transparent"],
      ["color", "Solid color"],
    ],
    "transparent",
  );
  mode.id = "bg-background";
  const color = el("input", "", {
      type: "color",
      value: "#ffffff",
      id: "bg-color",
    }),
    original = el("input", "", { type: "checkbox", id: "bg-original" });
  const undo = button("Undo", () => {
      item()?.history.undo();
      changed();
    }),
    redo = button("Redo", () => {
      item()?.history.redo();
      changed();
    });
  undo.id = "bg-undo";
  redo.id = "bg-redo";
  const reset = button("Reset brush edits", () => {
    if (item() && uiConfirm(uiMsg("Reset the brush edits for this image?"))) {
      item().history.reset();
      changed();
    }
  });
  const zoomOut = button("Zoom out", () => setZoom(zoom / 1.25)),
    zoomIn = button("Zoom in", () => setZoom(zoom * 1.25)),
    fit = button("Fit", () => setZoom(1));
  const exportPNG = button("Export PNG", () => exportCurrent(), true);
  exportPNG.id = "bg-export";
  const downloadPNG = button("Download PNG", () => {
    if (item()?.output) download(item().output.blob, item().output.name);
  });
  downloadPNG.id = "bg-download";
  const edit = button("Continue editing", async () => {
    const value = await exportCurrent();
    if (value)
      window.dispatchEvent(
        new CustomEvent("image-use-in-edit", {
          detail: {
            file: new File([value.blob], value.name, { type: "image/png" }),
          },
        }),
      );
  });
  const batch = button("Use in batch", async () => {
    const value = await exportCurrent();
    if (value)
      window.dispatchEvent(
        new CustomEvent("image-use-in-batch", {
          detail: {
            files: [new File([value.blob], value.name, { type: "image/png" })],
          },
        }),
      );
  });
  const zipButton = button("Download completed PNGs as ZIP", async () => {
    await zip(
      items.filter((x) => x.output).map((x) => [x.output.name, x.output.blob]),
      "kensei-cutouts.zip",
    );
  });
  zipButton.id = "bg-zip";
  const clearCache = button("Clear model cache", async () => {
    if (busy) return;
    try {
      await caches.delete("kensei-image-models-v1");
      message(
        uiMsg("Model cache cleared. The next AI operation downloads it again."),
      );
    } catch {
      message(
        uiMsg(
          "Model caching is unavailable. Processing can still use this session.",
        ),
      );
    }
  });
  const retryInfo = button("Retry model information", () => loadManifest());
  retryInfo.hidden = true;
  const top = el("section", "", { class: "panel" });
  top.append(
    row(choose, useSelected, input),
    field("Model", tier),
    downloadInfo,
    row(run, runAll, cancel, clearCache),
    retryInfo,
    progress,
    note,
    list,
  );
  const editor = el("section", "", { class: "panel bg-editor" });
  editor.append(
    row(
      undo,
      redo,
      reset,
      zoomOut,
      zoomIn,
      fit,
      field("Show original", original),
    ),
    viewport,
  );
  const properties = el("section", "", { class: "panel bg-properties" });
  const rangeField = (text, input, unit) => {
    const label = field(text, input),
      value = el("output");
    value.htmlFor = input.id;
    const update = () => {
      value.textContent = input.value + unit;
    };
    input.addEventListener("input", update);
    update();
    label.append(value);
    return label;
  };
  properties.append(
    field("Brush", tool),
    rangeField("Brush size · original pixels", size, " px"),
    rangeField("Brush hardness", hardness, "%"),
    rangeField("Edge feather · original pixels", feather, " px"),
    field("Background", mode),
    field("Background color", color),
    row(exportPNG, downloadPNG, edit, batch),
    zipButton,
    el(
      "p",
      "Images, masks and brush edits stay in this tab. Download before leaving. Recipes save settings only.",
      { class: "muted small" },
    ),
  );
  properties.append(
    el(
      "p",
      "AI may miss fine hair, glass or low-contrast edges. Review the result and refine the mask before downloading.",
      { class: "muted small" },
    ),
  );
  const grid = el("div", "", { class: "bg-workspace" });
  grid.append(editor, properties);
  root.append(top, grid);
  function item() {
    return items[active];
  }
  function stamp() {
    return JSON.stringify([mode.value, color.value, feather.value]);
  }
  function message(value, error = false) {
    uiText(note, value);
    note.classList.toggle("error-text", error);
  }
  function actions() {
    undo.disabled = busy || !item()?.history.canUndo;
    redo.disabled = busy || !item()?.history.canRedo;
    exportPNG.disabled = edit.disabled = batch.disabled = busy || !source;
    downloadPNG.disabled = busy || !item()?.output;
    zipButton.disabled = busy || !items.some((x) => x.output);
    run.disabled = busy || !source || !manifest;
    runAll.disabled = busy || !items.length || !manifest;
    cancel.disabled = !busy;
    const stale =
      item()?.output &&
      (item().output.version !== item().version ||
        item().output.stamp !== stamp());
    uiText(
      downloadPNG,
      stale ? uiMsg("Download previous PNG") : uiMsg("Download PNG"),
    );
  }
  function setBusy(value) {
    busy = value;
    document
      .querySelector("[data-tool]")
      ?.setAttribute("aria-busy", String(value));
    for (const n of [
      choose,
      useSelected,
      tier,
      clearCache,
      input,
      ...list.querySelectorAll("button"),
      ...document.querySelectorAll(".image-mode-tabs button"),
    ])
      n.disabled = value;
    actions();
  }
  function changed() {
    if (item()) item().version++;
    schedule();
    actions();
  }
  function schedule() {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(paint);
  }
  function paint() {
    if (!source || !item()) return;
    const ratio = Math.min(1, 1600 / source.width, 1600 / source.height),
      width = Math.max(1, Math.round(source.width * ratio)),
      height = Math.max(1, Math.round(source.height * ratio));
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (original.checked) ctx.drawImage(source, 0, 0, width, height);
    else {
      const result = composeMask(source, item(), width, height, {
        background: mode.value,
        color: color.value,
        feather: +feather.value,
        stroke: currentStroke,
      });
      ctx.drawImage(result, 0, 0);
      result.width = 0;
    }
    canvas.style.width = 100 * zoom + "%";
    canvas.style.maxWidth = "none";
    canvas.style.height = "auto";
  }
  function setZoom(value) {
    zoom = Math.max(0.5, Math.min(6, value));
    schedule();
  }
  function renderFiles() {
    list.replaceChildren();
    items.forEach((x, i) => {
      const label = button(x.file.name, () => selectItem(i));
      label.classList.toggle("active", i === active);
      label.setAttribute("aria-pressed", String(i === active));
      label.dataset.bgFile = i;
      label.disabled = busy;
      const state = el(
        "span",
        x.error ? "Processing failed" : x.mask ? "Mask ready" : "Waiting",
        { class: "bg-file-state small" },
      );
      if (x.error) state.title = String(x.error);
      state.dataset.state = x.error ? "error" : x.mask ? "ready" : "waiting";
      const remove = button("Remove", () => {
        if (busy) return;
        items.splice(i, 1);
        active = -1;
        source = null;
        renderFiles();
        if (items.length) selectItem(Math.min(i, items.length - 1));
        else {
          canvas.getContext("2d").clearRect(0, 0, canvas.width, canvas.height);
          actions();
        }
      });
      remove.disabled = busy;
      list.append(row(label, state, remove));
    });
  }
  async function selectItem(index) {
    if (busy) return;
    const token = ++sourceGeneration;
    setBusy(true);
    cancelImageCodec();
    try {
      const decoded = await studioImage(items[index].file);
      if (token !== sourceGeneration) return;
      source = decoded;
      active = index;
      zoom = 1;
      currentStroke = null;
      renderFiles();
      paint();
      actions();
    } catch (e) {
      if (token === sourceGeneration) message(uiError(e), true);
    } finally {
      if (token === sourceGeneration) setBusy(false);
    }
  }
  async function loadFiles(files) {
    if (busy) return;
    const list = [...files];
    if (!list.length) return;
    const token = ++sourceGeneration;
    setBusy(true);
    try {
      if (!list.length) return;
      if (
        list.length > 20 ||
        list.reduce((n, x) => n + x.size, 0) > 100 * 1048576
      )
        throw Error("Choose up to 20 images, totaling no more than 100 MB.");
      for (const file of list) await inspectImage(file);
      const decoded = await studioImage(list[0]);
      if (token !== sourceGeneration) return;
      items = list.map((file, index) => ({
        file,
        number: index + 1,
        id: crypto.randomUUID(),
        history: maskHistory(),
        version: 0,
      }));
      source = decoded;
      active = 0;
      zoom = 1;
      renderFiles();
      paint();
      actions();
      message(
        uiMsg("Images ready. AI runs only when you choose Remove background."),
      );
    } catch (e) {
      if (token === sourceGeneration) message(uiError(e), true);
    } finally {
      if (token === sourceGeneration) setBusy(false);
    }
  }
  input.onchange = () => {
    const files = [...input.files];
    input.value = "";
    loadFiles(files);
  };
  window.addEventListener("image-background-sources", (event) =>
    loadFiles(event.detail.files),
  );
  async function loadManifest() {
    try {
      const r = await fetch("/vendor/image-engine/models.json");
      if (!r.ok) throw Error("Model information could not load. Retry.");
      manifest = await r.json();
      retryInfo.hidden = true;
      modelInfo();
      actions();
    } catch (e) {
      retryInfo.hidden = false;
      message(uiError(e), true);
    }
  }
  function modelInfo() {
    if (manifest) {
      const m = manifest.models[tier.value];
      uiText(
        downloadInfo,
        uiMsg(
          "First use: {0} MB model + {1} MB runtime. Only model resources are cached; images are not uploaded.",
          [(m.size / 1e6).toFixed(1), (manifest.runtimeBytes / 1e6).toFixed(1)],
        ),
      );
    }
  }
  tier.onchange = modelInfo;
  function cancelRun() {
    generation++;
    sourceGeneration++;
    cancelImageCodec();
    cancelInference?.(Error("Cancelled."));
    cancelInference = null;
    worker?.terminate();
    worker = null;
    if (!exporting) setBusy(false);
    else cancel.disabled = true;
    message(uiMsg("Cancelled. Images and completed masks have been kept."));
  }
  async function infer(entry, image) {
    const side = manifest.models[tier.value].side,
      c = document.createElement("canvas");
    c.width = c.height = side;
    c.getContext("2d").drawImage(image, 0, 0, side, side);
    let pixels;
    try {
      pixels = c.getContext("2d").getImageData(0, 0, side, side).data;
    } finally {
      c.width = 0;
    }
    worker ||= new Worker(
      new URL("./image-background-worker.js", import.meta.url),
      { type: "module" },
    );
    return new Promise((resolve, reject) => {
      const id = crypto.randomUUID();
      let timer;
      cancelInference = (e) => {
        clearTimeout(timer);
        reject(e);
      };
      const deadline = () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          worker?.terminate();
          worker = null;
          reject(
            Error(
              "Background processing took too long. Try the lightweight model.",
            ),
          );
        }, 60000);
      };
      worker.onerror = () => {
        clearTimeout(timer);
        reject(Error("The background engine could not load. Retry."));
      };
      worker.onmessage = ({ data: d }) => {
        if (d.id !== id) return;
        if (d.error) {
          clearTimeout(timer);
          reject(Error(d.error));
        } else if (d.phase === "complete") {
          clearTimeout(timer);
          resolve(d);
        } else if (d.phase === "download") {
          progress.value = (d.loaded / d.total) * 100;
          message(
            uiMsg("Downloading model: {0} / {1} MB", [
              (d.loaded / 1e6).toFixed(1),
              (d.total / 1e6).toFixed(1),
            ]),
          );
        } else if (d.phase === "initializing") {
          deadline();
          message(uiMsg("Preparing the background model…"));
        } else if (d.phase === "inference") {
          deadline();
          message(
            d.backend === "webgpu"
              ? uiMsg("Removing background on this device · WebGPU…")
              : uiMsg("Removing background on this device · CPU…"),
          );
        } else if (d.phase === "slow")
          message(
            uiMsg(
              "Preparing the model may take longer on this device. You can cancel or choose the lightweight model.",
            ),
          );
      };
      worker.postMessage({ id, tier: tier.value, pixels }, [pixels.buffer]);
    });
  }
  async function runItems(all) {
    if (busy || !source || !manifest) return;
    const selected = all ? items.filter((x) => !x.mask) : [item()];
    if (!selected.length) return;
    if (
      !all &&
      (item().mask || item().history.strokes.length) &&
      !uiConfirm(
        uiMsg(
          "Replace this image's mask and brush edits? The previous result remains available until processing succeeds.",
        ),
      )
    )
      return;
    const token = ++generation;
    setBusy(true);
    progress.value = 0;
    try {
      for (const entry of selected) {
        if (token !== generation) break;
        try {
          const img = entry === item() ? source : await studioImage(entry.file);
          const result = await infer(entry, img);
          if (token !== generation) break;
          delete entry.error;
          entry.mask = result.mask;
          entry.side = result.side;
          entry.history.reset();
          entry.version++;
          entry.backend = result.backend;
          renderFiles();
          if (entry === item()) paint();
          message(
            uiMsg(
              "Background removed. Review the edges and use Restore or Erase if needed.",
            ),
          );
        } catch (e) {
          if (token !== generation) break;
          entry.error = String(e.message);
          renderFiles();
          message(uiError(e), true);
          if (!all) break;
        }
      }
    } finally {
      if (token === generation) {
        worker?.terminate();
        worker = null;
        setBusy(false);
        progress.value = 100;
      }
    }
  }
  async function exportCurrent() {
    if (!source || !item() || busy) return;
    const entry = item(),
      version = entry.version,
      settings = stamp(),
      token = ++generation;
    exporting = true;
    setBusy(true);
    let canvas;
    try {
      canvas = composeMask(source, entry, source.width, source.height, {
        background: mode.value,
        color: color.value,
        feather: +feather.value,
      });
      const blob = await encodeImage(canvas, "image/png");
      if (
        token !== generation ||
        entry !== item() ||
        entry.version !== version ||
        settings !== stamp()
      )
        return;
      if (
        items.reduce(
          (n, x) => n + (x === entry ? 0 : x.output?.blob.size || 0),
          0,
        ) +
          blob.size >
        256 * 1048576
      )
        throw Error(
          "Download existing PNGs or remove an image before keeping more results.",
        );
      const value = {
        blob,
        name:
          entry.file.name.replace(/\.[^.]+$/, "") +
          "-cutout-" +
          entry.number +
          ".png",
        version,
        stamp: settings,
      };
      entry.output = value;
      actions();
      message(uiMsg("PNG ready. Download it or continue in another editor."));
      return value;
    } catch (e) {
      if (token === generation) message(uiError(e), true);
    } finally {
      exporting = false;
      setBusy(false);
      if (canvas) canvas.width = 0;
    }
  }
  sendControl(properties, () => {
    const value = item()?.output;
    if (!value || value.version !== item().version || value.stamp !== stamp())
      throw Error("Export the current PNG before sending it.");
    return {
      kind: "files",
      files: [new File([value.blob], value.name, { type: "image/png" })],
    };
  }, ["design-studio", "image-to-text", "pdf-toolkit", "file-renamer"]);
  const settings = () => ({
    model: tier.value,
    background: mode.value,
    color: color.value,
    feather: +feather.value,
  });
  const validate = (value) => {
    if (
      !["high", "lite"].includes(value.model) ||
      !["transparent", "color"].includes(value.background) ||
      !/^#[a-f0-9]{6}$/i.test(value.color) ||
      !Number.isFinite(+value.feather) ||
      +value.feather < 0 ||
      +value.feather > 5
    )
      throw Error("Background recipe contains an invalid value.");
    return {
      model: value.model,
      background: value.background,
      color: value.color,
      feather: +value.feather,
    };
  };
  recipeControls(
    properties,
    "image-studio",
    settings,
    (s) => {
      tier.value = s.model;
      mode.value = s.background;
      color.value = s.color;
      feather.value = s.feather;
      modelInfo();
      schedule();
      actions();
    },
    validate,
    () => ({}),
    "background",
  );
  for (const n of [feather, mode, color, original])
    n.addEventListener("input", () => {
      schedule();
      actions();
    });
  function point(event) {
    const r = canvas.getBoundingClientRect();
    return [
      ((event.clientX - r.left) / r.width) * source.width,
      ((event.clientY - r.top) / r.height) * source.height,
    ];
  }
  canvas.addEventListener("pointerdown", (event) => {
    if (!source || busy) return;
    event.preventDefault();
    canvas.focus({ preventScroll: true });
    canvas.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, [event.clientX, event.clientY]);
    if (pointers.size === 2) {
      currentStroke = null;
      const a = [...pointers.values()];
      gesture = {
        distance: Math.hypot(a[0][0] - a[1][0], a[0][1] - a[1][1]),
        zoom,
      };
      schedule();
      return;
    }
    if (tool.value !== "pan" && !original.checked)
      currentStroke = {
        tool: tool.value,
        size: +size.value,
        hardness: +hardness.value / 100,
        points: [point(event)],
      };
  });
  canvas.addEventListener("pointermove", (event) => {
    if (!pointers.has(event.pointerId)) return;
    const before = pointers.get(event.pointerId);
    pointers.set(event.pointerId, [event.clientX, event.clientY]);
    if (pointers.size === 2 && gesture) {
      const a = [...pointers.values()];
      setZoom(
        (gesture.zoom * Math.hypot(a[0][0] - a[1][0], a[0][1] - a[1][1])) /
          Math.max(1, gesture.distance),
      );
    } else if (tool.value === "pan") {
      viewport.scrollLeft -= event.clientX - before[0];
      viewport.scrollTop -= event.clientY - before[1];
    } else if (currentStroke && currentStroke.points.length < 5000) {
      currentStroke.points.push(point(event));
      schedule();
    }
  });
  const finish = (event, cancelled = false) => {
    pointers.delete(event.pointerId);
    if (currentStroke) {
      if (!cancelled) item().history.add(currentStroke);
      currentStroke = null;
      changed();
    }
    if (pointers.size < 2) gesture = null;
  };
  canvas.addEventListener("pointerup", (event) => finish(event));
  canvas.addEventListener("pointercancel", (event) => finish(event, true));
  canvas.addEventListener("lostpointercapture", (event) => {
    if (pointers.has(event.pointerId)) finish(event, true);
  });
  canvas.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    if (event.key === "Escape") {
      currentStroke = null;
      pointers.clear();
      schedule();
    }
    if (
      (event.ctrlKey || event.metaKey) &&
      ["z", "y"].includes(event.key.toLowerCase())
    ) {
      event.preventDefault();
      if (event.shiftKey || event.key.toLowerCase() === "y")
        item()?.history.redo();
      else item()?.history.undo();
      changed();
    }
    if (event.key === "+" || event.key === "=") {
      event.preventDefault();
      setZoom(zoom * 1.25);
    }
    if (event.key === "-") {
      event.preventDefault();
      setZoom(zoom / 1.25);
    }
    if (event.key.startsWith("Arrow")) {
      event.preventDefault();
      viewport.scrollLeft +=
        event.key === "ArrowLeft" ? -40 : event.key === "ArrowRight" ? 40 : 0;
      viewport.scrollTop +=
        event.key === "ArrowUp" ? -40 : event.key === "ArrowDown" ? 40 : 0;
    }
  });
  window.addEventListener("auth-identity-change", () => {
    if (busy) cancelRun();
  });
  window.addEventListener("pagehide", () => {
    cancelInference?.(Error("Cancelled."));
    worker?.terminate();
    cancelAnimationFrame(raf);
  });
  actions();
  await loadManifest();
}
