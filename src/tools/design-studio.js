import {
  api,
  image,
  canvasBlob,
  download,
  downloadText,
  status,
} from "./common.js";
import { el, field, row, button, select } from "./advanced-ui.js";
import { workspaceTabs } from "./studio-recipes.js";
import { receiveHandoff, sendControl } from "./handoff.js";
import { uiMsg, uiText, uiConfirm, uiAttr, uiRender } from "../site/ui.js";
import {
  blankDesign,
  validateDesign,
  DESIGN_SIZES,
  drawDesign,
  designHit,
  designPoint,
} from "./design-core.js";

const root = document.querySelector("#design-studio");
let scene = blankDesign(),
  selected = null,
  owner = api.user?.id || "guest",
  current = null,
  revision = null;
let undo = [],
  redo = [],
  gesture = null,
  loading = false,
  dirty = false,
  generation = 0,
  importBusy = false;
const images = new Map(),
  imageBytes = new Map();
const side = el("section", "", { class: "panel visual-assets tool-form" }),
  work = el("section", "", { class: "panel visual-canvas-pane" }),
  props = el("section", "", { class: "panel visual-properties tool-form" });
const name = el("input", "", {
  value: uiRender(uiMsg("My design")),
  maxLength: 100,
  id: "design-name",
});
const saved = select([["", "Choose a saved design"]]);
uiAttr(saved, "aria-label", uiMsg("Choose a saved design"));
const note = el(
  "p",
  "Layout and text can be saved. Images must be selected again after reopening.",
  { role: "status", class: "muted small" },
);
const canvas = el("canvas", "", {
  id: "design-canvas",
  tabIndex: 0,
  "aria-label": "Design canvas",
});
const stage = el("div", "", { class: "design-stage" });
stage.append(canvas);
const ctx = canvas.getContext("2d");
const sizeChoice = select([
  ["square", "Square post"],
  ["story", "Story image"],
  ["poster", "Poster"],
  ["cover", "Video cover"],
  ["custom", "Custom"],
]);
const cw = el("input", "", {
  type: "number",
  min: 1,
  max: 8192,
  value: 1080,
  "aria-label": "Canvas width",
});
const ch = el("input", "", {
  type: "number",
  min: 1,
  max: 8192,
  value: 1080,
  "aria-label": "Canvas height",
});
const background = el("input", "", { type: "color", value: scene.background });
const transparent = el("input", "", { type: "checkbox" });
const layers = el("div", "", { id: "design-layers", class: "design-layers" });
const selectionTitle = el("h2", "Layer properties"),
  inspector = el("div");
const send = el("div"),
  exportType = select([
    ["image/png", "PNG"],
    ["image/jpeg", "JPG"],
  ]);
const saveButton = button("Save design", () => save(false), true);
const undoButton = button("Undo", () => travel(false)),
  redoButton = button("Redo", () => travel(true));
const picker = el("input", "", {
  type: "file",
  multiple: true,
  accept: "image/png,image/jpeg,image/webp",
  id: "design-files",
});
const relink = el("input", "", {
  type: "file",
  accept: "image/png,image/jpeg,image/webp",
  hidden: true,
});
let relinkId = null;
const key = () => "kensei-design-layout-v1:" + owner;
const snapshot = () => JSON.stringify(validateDesign(scene));
function recover() {
  if (window.KenseiTemporaryHandoff) return null;
  try {
    localStorage.setItem(
      key(),
      JSON.stringify({ name: name.value, design: validateDesign(scene) }),
    );
    return true;
  } catch {
    uiText(
      note,
      uiMsg("Local recovery could not be saved. Download a JSON backup."),
    );
    return false;
  }
}
function changed(before = snapshot()) {
  validateDesign(scene);
  if (before !== snapshot()) {
    undo.push(before);
    if (undo.length > 50) undo.shift();
    redo = [];
  }
  dirty = true;
  generation++;
  send.replaceChildren();
  const recovered = recover();
  paint();
  uiText(
    note,
    uiMsg(
      recovered === null
        ? "Received content stays in this tab until you save the layout."
        : recovered
          ? "Unsaved changes · layout recovery is local. Images stay in this tab."
          : "Local recovery could not be saved. Download a JSON backup.",
    ),
  );
}
function mutate(fn) {
  const before = snapshot();
  try {
    fn();
    changed(before);
  } catch (error) {
    scene = validateDesign(JSON.parse(before));
    inspector.dataset.layer = "";
    paint();
    throw error;
  }
}
function travel(forward) {
  const from = forward ? redo : undo,
    to = forward ? undo : redo;
  if (!from.length) return;
  to.push(snapshot());
  scene = validateDesign(JSON.parse(from.pop()));
  selected = null;
  dirty = true;
  generation++;
  send.replaceChildren();
  recover();
  syncControls();
  paint();
}
function paint() {
  if (!ctx) return;
  if (canvas.width !== scene.width) canvas.width = scene.width;
  if (canvas.height !== scene.height) canvas.height = scene.height;
  drawDesign(ctx, scene, images, { placeholders: true });
  const e = scene.elements.find((e) => e.id === selected);
  if (e && !e.hidden) {
    ctx.save();
    ctx.translate(e.x + e.width / 2, e.y + e.height / 2);
    ctx.rotate((e.rotation * Math.PI) / 180);
    ctx.translate(-e.width / 2, -e.height / 2);
    ctx.strokeStyle = "#f2c4e6";
    ctx.lineWidth = Math.max(2, scene.width / 500);
    ctx.setLineDash([12, 6]);
    ctx.strokeRect(0, 0, e.width, e.height);
    ctx.setLineDash([]);
    ctx.fillStyle = "#f2c4e6";
    const handle =
      (scene.width /
        Math.max(
          1,
          canvas.getBoundingClientRect().width ||
            Math.min(scene.width, innerWidth - 32),
        )) *
      12;
    ctx.fillRect(e.width - handle / 2, e.height - handle / 2, handle, handle);
    ctx.restore();
  }
  undoButton.disabled = !undo.length;
  redoButton.disabled = !redo.length;
  renderLayers();
  renderProperties(e);
}
function renderLayers() {
  const active = document.activeElement?.dataset.designLayer;
  layers.replaceChildren();
  for (const e of [...scene.elements].reverse()) {
    const b = button("", () => {
      selected = e.id;
      paint();
    });
    b.dataset.designLayer = e.id;
    b.setAttribute("aria-pressed", String(e.id === selected));
    b.textContent =
      (e.type === "image" ? "▧ " : e.type === "text" ? "T " : "◇ ") +
      (e.type === "text"
        ? e.text.slice(0, 32)
        : e.sourceName ||
          uiRender(
            uiMsg(
              e.type === "rect"
                ? "Rectangle"
                : e.type === "ellipse"
                  ? "Ellipse"
                  : e.type === "line"
                    ? "Line"
                    : "Image",
            ),
          ));
    if (e.locked) b.append(el("span", " · "), el("span", "Locked"));
    if (e.hidden) b.append(el("span", " · "), el("span", "Hidden"));
    layers.append(b);
  }
  if (active)
    layers
      .querySelector(`[data-design-layer="${active}"]`)
      ?.focus({ preventScroll: true });
}
function renderProperties(e) {
  if (inspector.dataset.layer === e?.id && !loading) {
    for (const n of inspector.querySelectorAll("[data-design-prop]")) {
      const k = n.dataset.designProp;
      if (n !== document.activeElement) {
        if (n.type === "checkbox") n.checked = e[k];
        else n.value = e[k];
      }
      n.disabled = e.locked && k !== "locked";
    }
    for (const n of inspector.querySelectorAll("textarea,select,button"))
      n.disabled = e.locked;
    return;
  }
  inspector.dataset.layer = e?.id || "";
  inspector.replaceChildren();
  if (!e) {
    inspector.append(
      el("p", "Select a layer to edit its properties.", { class: "muted" }),
    );
    return;
  }
  const bound = (label, key, attrs, checkbox = false) => {
    const input = el("input", "", {
      ...attrs,
      "data-design-prop": key,
      ...(checkbox ? { checked: e[key] } : { value: e[key] }),
    });
    input.disabled = e.locked && key !== "locked";
    input.onchange = () => {
      const before = snapshot(),
        old = e[key];
      e[key] = checkbox
        ? input.checked
        : input.type === "number"
          ? +input.value
          : input.value;
      try {
        validateDesign(scene);
        changed(before);
      } catch (error) {
        e[key] = old;
        input.value = old;
        status(uiMsg(error.message), true);
      }
    };
    inspector.append(field(label, input));
    return input;
  };
  for (const [label, k, min, max] of [
    ["X", "x", -32768, 32768],
    ["Y", "y", -32768, 32768],
    ["Width", "width", 1, 16384],
    ["Height", "height", 1, 16384],
    ["Rotation", "rotation", -3600, 3600],
    ["Opacity", "opacity", 0, 1],
  ])
    bound(label, k, {
      type: "number",
      min,
      max,
      step: k === "opacity" ? 0.05 : 1,
      "data-design-prop": k,
    });
  bound("Color", "fill", { type: "color" });
  if (e.type === "text") {
    const text = el("textarea", "", {
      value: e.text,
      maxLength: 5000,
      rows: 3,
    });
    text.disabled = e.locked;
    text.onchange = () =>
      mutate(() => {
        e.text = text.value;
      });
    inspector.append(field("Text", text));
    bound("Font size", "fontSize", { type: "number", min: 8, max: 1000 });
    const align = select(
      [
        ["left", "Left"],
        ["center", "Center"],
        ["right", "Right"],
      ],
      e.align,
    );
    align.disabled = e.locked;
    align.onchange = () =>
      mutate(() => {
        e.align = align.value;
      });
    inspector.append(field("Text alignment", align));
  }
  if (e.type === "image") {
    const fit = select(
      [
        ["cover", "Fill frame"],
        ["contain", "Fit image"],
      ],
      e.fit,
    );
    fit.disabled = e.locked;
    fit.onchange = () =>
      mutate(() => {
        e.fit = fit.value;
      });
    inspector.append(
      field("Image fit", fit),
      el(
        "p",
        images.has(e.id)
          ? "Image ready in this tab"
          : "Missing image · select its source again",
        { class: "muted small" },
      ),
      button("Select image for this slot", () => {
        relinkId = e.id;
        relink.click();
      }),
    );
  }
  bound("Lock layer", "locked", { type: "checkbox" }, true);
  bound("Hide layer", "hidden", { type: "checkbox" }, true);
  const editable = (fn) => {
    if (!e.locked) mutate(fn);
  };
  inspector.append(
    row(
      button("Align left", () =>
        editable(() => {
          e.x = 0;
        }),
      ),
      button("Align center", () =>
        editable(() => {
          e.x = (scene.width - e.width) / 2;
        }),
      ),
      button("Align right", () =>
        editable(() => {
          e.x = scene.width - e.width;
        }),
      ),
      button("Align middle", () =>
        editable(() => {
          e.y = (scene.height - e.height) / 2;
        }),
      ),
      button("Bring forward", () => editable(() => reorder(e, 1))),
      button("Send backward", () => editable(() => reorder(e, -1))),
      button("Delete layer", () =>
        editable(() => {
          scene.elements = scene.elements.filter((x) => x.id !== e.id);
          selected = null;
        }),
      ),
    ),
  );
}
function reorder(e, d) {
  const i = scene.elements.indexOf(e),
    n = Math.max(0, Math.min(scene.elements.length - 1, i + d));
  scene.elements.splice(i, 1);
  scene.elements.splice(n, 0, e);
}
function add(type) {
  if (scene.elements.length >= 100)
    throw Error("Use a version 1 design with up to 100 layers.");
  mutate(() => {
    const id = crypto.randomUUID();
    selected = id;
    scene.elements.push({
      id,
      type,
      x: scene.width * 0.15,
      y: scene.height * 0.15,
      width: scene.width * 0.7,
      height: scene.height * (type === "text" ? 0.25 : 0.4),
      rotation: 0,
      opacity: 1,
      fill: "#d4ade9",
      text: uiRender(uiMsg("Your headline")),
      fontSize: 72,
      align: "left",
      lineWidth: 6,
    });
  });
}
async function addFiles(files, slot = null, isCurrent = () => true) {
  if (importBusy) throw Error("Please wait for the current import.");
  if (!files.length) return;
  const existing = [...imageBytes.values()].reduce((a, b) => a + b, 0);
  if (
    files.length + images.size - (slot && images.has(slot) ? 1 : 0) > 10 ||
    existing -
      (imageBytes.get(slot) || 0) +
      files.reduce((a, f) => a + f.size, 0) >
      100 * 1048576
  )
    throw Error("Use up to 10 images and 100 MB in this design.");
  const token = generation,
    identity = owner;
  importBusy = true;
  try {
    const decoded = [];
    for (const file of files) decoded.push([file, await image(file)]);
    if (token !== generation || identity !== owner || !isCurrent())
      throw Error("The design changed. Import the images again.");
    if (!slot && scene.elements.length + files.length > 100)
      throw Error("Use a version 1 design with up to 100 layers.");
    mutate(() => {
      for (const [file, img] of decoded) {
        let e = scene.elements.find((x) => x.id === slot);
        if (!e) {
          const scale = Math.min(
            (scene.width * 0.7) / img.width,
            (scene.height * 0.7) / img.height,
          );
          e = {
            id: crypto.randomUUID(),
            type: "image",
            x: scene.width * 0.15,
            y: scene.height * 0.15,
            width: img.width * scale,
            height: img.height * scale,
            rotation: 0,
            opacity: 1,
            fit: "cover",
          };
          scene.elements.push(e);
        }
        e.sourceName = file.name;
        images.set(e.id, img);
        imageBytes.set(e.id, file.size);
        selected = e.id;
      }
    });
    inspector.dataset.layer = "";
    paint();
  } finally {
    importBusy = false;
  }
}
picker.onchange = async () => {
  try {
    await addFiles([...picker.files]);
  } catch (e) {
    status(uiMsg(e.message), true);
  } finally {
    picker.value = "";
  }
};
relink.onchange = async () => {
  try {
    if (relink.files[0]) await addFiles([relink.files[0]], relinkId);
  } catch (e) {
    status(uiMsg(e.message), true);
  } finally {
    relink.value = "";
  }
};
function syncControls() {
  sizeChoice.value =
    Object.entries(DESIGN_SIZES).find(
      ([, size]) => size[0] === scene.width && size[1] === scene.height,
    )?.[0] || "custom";
  cw.value = scene.width;
  ch.value = scene.height;
  background.value = scene.background;
  transparent.checked = scene.transparent;
  inspector.dataset.layer = "";
}
function useDesign(data, id = null, updated = null) {
  const next = validateDesign(data.design || data);
  window.KenseiTemporaryHandoff = false;
  scene = next;
  current = id;
  revision = updated;
  name.value = data.name || name.value;
  selected = null;
  images.clear();
  imageBytes.clear();
  undo = [];
  redo = [];
  dirty = false;
  generation++;
  send.replaceChildren();
  syncControls();
  paint();
  uiText(
    note,
    uiMsg("Design loaded. Select source images again for the missing slots."),
  );
}
async function save(asNew) {
  if (loading) return;
  if (!name.value.trim()) throw Error("Give the design a name.");
  const data = {
      tool: "design-studio",
      name: name.value.trim(),
      design: validateDesign(scene),
    },
    saveOwner = owner,
    token = generation;
  loading = true;
  saveButton.disabled = true;
  try {
    const item = await api.saveItem(
      "draft",
      data,
      asNew || !current ? undefined : current,
      asNew ? null : revision,
    );
    if (saveOwner !== owner) return;
    current = item.id;
    revision = item.updated_at;
    window.KenseiTemporaryHandoff = false;
    recover();
    if (token === generation) dirty = false;
    refresh();
    uiText(
      note,
      uiMsg(
        dirty
          ? "Saved version. Newer changes are not saved yet."
          : api.user
            ? "Design saved to your account."
            : "Design saved on this device.",
      ),
    );
  } finally {
    loading = false;
    saveButton.disabled = false;
  }
}
function refresh() {
  saved.replaceChildren(el("option", "Choose a saved design", { value: "" }));
  for (const item of api
    .items("draft")
    .filter((x) => x.data.tool === "design-studio")) {
    const o = el("option", "", { value: item.id });
    o.textContent = item.data.name;
    saved.append(o);
  }
  saved.value = current || "";
}
saved.onchange = () => {
  const item = api
    .items("draft")
    .find((x) => x.id === saved.value && x.data.tool === "design-studio");
  if (item && (!dirty || uiConfirm(uiMsg("Replace the current design?"))))
    useDesign(item.data, item.id, item.updated_at);
};
const json = el("input", "", {
  type: "file",
  accept: ".json,application/json",
});
json.onchange = async () => {
  const identity = owner;
  try {
    const f = json.files[0];
    if (!f) return;
    if (f.size > 110000)
      throw Error("Design layout must be smaller than 100 KB.");
    const data = JSON.parse(await f.text());
    validateDesign(data.design || data);
    if (
      identity === owner &&
      (!dirty || uiConfirm(uiMsg("Replace the current design?")))
    )
      useDesign(data);
  } catch (e) {
    status(uiMsg(e.message), true);
  } finally {
    json.value = "";
  }
};
side.append(
  el("h2", "Design workspace"),
  field("Design name", name),
  saved,
  row(
    saveButton,
    button("Save as new", () => save(true)),
  ),
  button("Continue local layout", () => {
    const data = localStorage.getItem(key());
    if (!data) throw Error("No local design recovery.");
    if (!dirty || uiConfirm(uiMsg("Replace the current design?")))
      useDesign(JSON.parse(data));
  }),
  row(
    button("New design", () => {
      if (!dirty || uiConfirm(uiMsg("Replace the current design?")))
        useDesign(blankDesign());
    }),
    button("Download JSON", () =>
      downloadText(
        JSON.stringify(
          {
            tool: "design-studio",
            name: name.value,
            design: validateDesign(scene),
          },
          null,
          2,
        ),
        "design-layout.json",
        "application/json",
      ),
    ),
  ),
  field("Import design JSON", json),
  field("Canvas preset", sizeChoice),
  row(field("Width", cw), field("Height", ch)),
  button("Apply canvas size", () =>
    mutate(() => {
      const next = validateDesign({
        ...scene,
        width: +cw.value,
        height: +ch.value,
      });
      scene.width = next.width;
      scene.height = next.height;
    }),
  ),
  field("Background color", background),
  field("Transparent background", transparent),
  field("Import images", picker),
  relink,
  row(
    button("Add text", () => add("text")),
    button("Rectangle", () => add("rect")),
    button("Ellipse", () => add("ellipse")),
    button("Line", () => add("line")),
  ),
  el("h2", "Layers"),
  layers,
);
sizeChoice.onchange = () => {
  const size = DESIGN_SIZES[sizeChoice.value];
  if (size) {
    cw.value = size[0];
    ch.value = size[1];
  }
};
background.oninput = () =>
  mutate(() => {
    scene.background = background.value;
  });
transparent.onchange = () =>
  mutate(() => {
    scene.transparent = transparent.checked;
  });
name.oninput = () => {
  dirty = true;
  generation++;
  recover();
};
work.append(
  row(undoButton, redoButton),
  stage,
  note,
  row(
    field("Output format", exportType),
    button(
      "Export image",
      async () => {
        if (importBusy) throw Error("Please wait for the current import.");
        if (
          scene.elements.some(
            (e) => e.type === "image" && !e.hidden && !images.has(e.id),
          )
        )
          throw Error("Select the missing images before exporting.");
        const token = generation;
        await document.fonts.ready;
        const out = document.createElement("canvas");
        out.width = scene.width;
        out.height = scene.height;
        drawDesign(out.getContext("2d"), scene, images, {
          jpeg: exportType.value === "image/jpeg",
        });
        try {
          const blob = await canvasBlob(out, exportType.value),
            ext = blob.type === "image/jpeg" ? "jpg" : "png";
          if (token !== generation) return;
          const file = new File([blob], "design." + ext, { type: blob.type });
          download(blob, file.name);
          send.replaceChildren();
          sendControl(send, () => ({ kind: "files", files: [file] }), [
            "image-studio",
            "pdf-toolkit",
          ]);
          uiText(note, uiMsg("Image exported. The layout remains editable."));
        } finally {
          out.width = out.height = 0;
        }
      },
      true,
    ),
  ),
  send,
);
props.append(selectionTitle, inspector);
root.append(side, work, props);
workspaceTabs(
  root,
  [
    ["Canvas", work],
    ["Assets and layers", side],
    ["Properties", props],
  ],
  { mobile: true },
);
const point = (event) => {
  const r = canvas.getBoundingClientRect();
  return {
    x: ((event.clientX - r.left) * scene.width) / r.width,
    y: ((event.clientY - r.top) * scene.height) / r.height,
  };
};
canvas.onpointerdown = (event) => {
  if (event.button !== 0 || importBusy) return;
  const p = point(event),
    e = designHit(scene, p.x, p.y);
  selected = e?.id || null;
  inspector.dataset.layer = "";
  paint();
  canvas.focus({ preventScroll: true });
  if (!e) return;
  const local = designPoint(e, p.x, p.y),
    hit = (scene.width / canvas.getBoundingClientRect().width) * 24;
  gesture = {
    pointer: event.pointerId,
    before: snapshot(),
    start: p,
    element: { ...e },
    resize:
      Math.abs(local.x - e.width) < hit && Math.abs(local.y - e.height) < hit,
  };
  canvas.setPointerCapture(event.pointerId);
  event.preventDefault();
};
canvas.onpointermove = (event) => {
  if (!gesture || gesture.pointer !== event.pointerId) return;
  const p = point(event),
    e = scene.elements.find((x) => x.id === selected);
  if (!e) return;
  if (gesture.resize) {
    const local = designPoint(gesture.element, p.x, p.y);
    e.width = Math.max(1, Math.min(16384, local.x));
    e.height = Math.max(1, Math.min(16384, local.y));
  } else {
    e.x = Math.max(
      -32768,
      Math.min(32768, gesture.element.x + p.x - gesture.start.x),
    );
    e.y = Math.max(
      -32768,
      Math.min(32768, gesture.element.y + p.y - gesture.start.y),
    );
  }
  drawDesign(ctx, scene, images, { placeholders: true });
};
function endGesture(cancel = false) {
  if (!gesture) return;
  const g = gesture;
  gesture = null;
  if (canvas.hasPointerCapture(g.pointer))
    canvas.releasePointerCapture(g.pointer);
  if (cancel) scene = validateDesign(JSON.parse(g.before));
  else changed(g.before);
  inspector.dataset.layer = "";
  paint();
}
canvas.onpointerup = () => endGesture();
canvas.onpointercancel = () => endGesture(true);
canvas.onlostpointercapture = () => endGesture(true);
canvas.onkeydown = (event) => {
  if (event.isComposing) return;
  if (event.key === "Escape") {
    endGesture(true);
    selected = null;
    inspector.dataset.layer = "";
    paint();
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
    event.preventDefault();
    travel(event.shiftKey);
    return;
  }
  const e = scene.elements.find((x) => x.id === selected);
  if (!e || e.locked) return;
  if (
    [
      "ArrowLeft",
      "ArrowRight",
      "ArrowUp",
      "ArrowDown",
      "Delete",
      "Backspace",
    ].includes(event.key)
  ) {
    event.preventDefault();
    mutate(() => {
      const d = event.shiftKey ? 10 : 1;
      if (["Delete", "Backspace"].includes(event.key)) {
        scene.elements = scene.elements.filter((x) => x !== e);
        selected = null;
      } else if (event.key === "ArrowLeft") e.x -= d;
      else if (event.key === "ArrowRight") e.x += d;
      else if (event.key === "ArrowUp") e.y -= d;
      else e.y += d;
    });
    inspector.dataset.layer = "";
    paint();
  }
};
let linked = null;
function workspaceReady() {
  const next = api.user?.id || "guest";
  if (next !== owner) {
    endGesture(true);
    owner = next;
    current = revision = null;
    scene = blankDesign();
    selected = null;
    images.clear();
    imageBytes.clear();
    undo = [];
    redo = [];
    generation++;
    dirty = false;
    name.value = uiRender(uiMsg("My design"));
    send.replaceChildren();
    linked = null;
    syncControls();
    paint();
  }
  refresh();
  const id = new URLSearchParams(location.search).get("draft");
  if (!id || linked === id) return;
  const item = api
    .items("draft")
    .find((x) => x.id === id && x.data.tool === "design-studio");
  if (item && (!dirty || uiConfirm(uiMsg("Replace the current design?")))) {
    useDesign(item.data, item.id, item.updated_at);
    linked = id;
  }
}
window.addEventListener("workspace-ready", workspaceReady);
window.addEventListener("workspace-items-change", refresh);
window.addEventListener("locale-change", paint);
const resizeObserver = new ResizeObserver(() => {
  if (canvas.getBoundingClientRect().width) paint();
});
resizeObserver.observe(canvas);
window.addEventListener("pagehide", (event) => {
  resizeObserver.disconnect();
  generation++;
  endGesture(true);
  if (!event.persisted) {
    images.clear();
    imageBytes.clear();
  }
});
window.addEventListener("pageshow", (event) => {
  if (event.persisted) {
    resizeObserver.observe(canvas);
    paint();
  }
});
receiveHandoff(
  "design-studio",
  async (payload, isCurrent) => {
    if (
      scene.elements.length &&
      !uiConfirm(uiMsg("Add the received images to this design?"))
    )
      return false;
    if (loading || gesture)
      throw Error("Please wait for the current operation.");
    await addFiles(payload.files, null, isCurrent);
  },
  () => scene.elements.length > 0,
);
syncControls();
paint();
workspaceReady();
