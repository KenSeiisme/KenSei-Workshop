import { studioImage as image } from "./image-codecs.js";
import { el, field, row, select, button } from "./advanced-ui.js";
import { recipeControls } from "./studio-recipes.js";
import {
  validateImageRecipe,
  orientedCrop,
  drawWatermark,
  imageVariants,
} from "./image-recipe-core.js";
import { canvasBlob, status } from "./common.js";
import { uiJoin, uiMsg, uiText } from "../site/ui.js";
export function imageRecipes(context) {
  const parent = document.querySelector(".settings-panel"),
    controls = {};
  const options = el("details", "", { class: "image-pipeline" });
  const summary = el("summary");
  const recipeBody = el("div", "", { class: "image-pipeline-fields" });
  options.append(summary, recipeBody);
  const enabledSteps = {
    orientation: "Orientation",
    crop: "Focal crop",
    watermark: "Watermark",
  };
  function paintSummary() {
    const steps = Object.entries(enabledSteps)
      .filter(([key]) => controls[key].checked)
      .map(([, label]) => uiMsg(label));
    if (enable.checked) steps.push(uiMsg("Override this image"));
    if (!controls.resize.checked) steps.push(uiMsg("Original size"));
    if (!controls.encode.checked) steps.push(uiMsg("Original format"));
    uiText(
      summary,
      steps.length
        ? uiMsg("Batch recipe · {0}", [
            uiJoin(steps.flatMap((step, i) => (i ? [" · ", step] : [step]))),
          ])
        : uiMsg("Batch recipe"),
    );
  }
  const check = (key, text, value = false) => {
    const n = el("input", "", { type: "checkbox", checked: value });
    controls[key] = n;
    recipeBody.append(field(text, n));
    return n;
  };
  const input = (key, text, attrs) => {
    const n = el("input", "", attrs);
    controls[key] = n;
    recipeBody.append(field(text, n));
    return n;
  };
  check("orientation", "Enable orientation");
  controls.rotation = select([
    ["0", "0°"],
    ["90", "90°"],
    ["180", "180°"],
    ["270", "270°"],
  ]);
  recipeBody.append(field("Rotation", controls.rotation));
  check("flipX", "Flip horizontal");
  check("flipY", "Flip vertical");
  check("crop", "Enable ratio crop");
  controls.ratio = select([
    ["1", "1:1"],
    ["1.333333333333", "4:3"],
    ["1.777777777778", "16:9"],
    [".5625", "9:16"],
  ]);
  recipeBody.append(field("Crop ratio", controls.ratio));
  input("focusX", "Crop focus · horizontal", {
    type: "number",
    min: 0,
    max: 1,
    step: 0.001,
    value: 0.5,
  });
  input("focusY", "Crop focus · vertical", {
    type: "number",
    min: 0,
    max: 1,
    step: 0.001,
    value: 0.5,
  });
  const focusCanvas = el("canvas", "", {
    width: 640,
    height: 360,
    class: "image-focus-canvas",
    tabIndex: 0,
    "aria-label": "Crop focus preview",
  });
  focusCanvas.hidden = true;
  let focusImage = null;
  const paintFocus = () => {
    if (!focusImage) return;
    const ctx = focusCanvas.getContext("2d");
    ctx.clearRect(0, 0, focusCanvas.width, focusCanvas.height);
    ctx.drawImage(focusImage, 0, 0, focusCanvas.width, focusCanvas.height);
    const x = +controls.focusX.value * focusCanvas.width,
      y = +controls.focusY.value * focusCanvas.height;
    ctx.strokeStyle = "#efc4e7";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x - 15, y);
    ctx.lineTo(x + 15, y);
    ctx.moveTo(x, y - 15);
    ctx.lineTo(x, y + 15);
    ctx.stroke();
  };
  recipeBody.append(
    button("Choose crop focus on image", async () => {
      if (!validate()) return;
      flush();
      const file = context.files[Math.max(0, selected)];
      if (!file) throw Error("Choose images first.");
      const token = file,
        rotation = read().rotation,
        img = await image(file);
      if (
        context.files[Math.max(0, selected)] !== token ||
        rotation !== read().rotation
      )
        return;
      if (focusImage) focusImage.width = focusImage.height = 0;
      const oriented = orientedCrop(img, { ...read(), crop: false });
      focusCanvas.width = Math.min(640, oriented.width);
      focusCanvas.height = Math.max(
        1,
        Math.round((focusCanvas.width * oriented.height) / oriented.width),
      );
      focusImage = document.createElement("canvas");
      focusImage.width = focusCanvas.width;
      focusImage.height = focusCanvas.height;
      focusImage
        .getContext("2d")
        .drawImage(oriented, 0, 0, focusImage.width, focusImage.height);
      oriented.width = oriented.height = 0;
      focusCanvas.hidden = false;
      paintFocus();
    }),
    focusCanvas,
  );
  focusCanvas.onpointerdown = (e) => {
    const box = focusCanvas.getBoundingClientRect();
    controls.focusX.value = Math.max(
      0,
      Math.min(1, (e.clientX - box.left) / box.width),
    ).toFixed(3);
    controls.focusY.value = Math.max(
      0,
      Math.min(1, (e.clientY - box.top) / box.height),
    ).toFixed(3);
    flush();
    context.stale();
    paintFocus();
  };
  focusCanvas.onkeydown = (e) => {
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key))
      return;
    e.preventDefault();
    const n =
      e.key === "ArrowLeft" || e.key === "ArrowRight"
        ? controls.focusX
        : controls.focusY;
    n.value = Math.max(
      0,
      Math.min(
        1,
        +n.value +
          (e.key === "ArrowLeft" || e.key === "ArrowUp" ? -0.01 : 0.01),
      ),
    ).toFixed(3);
    flush();
    context.stale();
    paintFocus();
  };
  const variantBox = el("fieldset", "", { class: "image-variants" });
  variantBox.append(
    el("legend", "Multiple output sizes"),
    el(
      "p",
      "Enable up to four sizes. Each size uses the selected crop focus.",
      { class: "muted small" },
    ),
  );
  const variantControls = [
    [1080, 1080],
    [1080, 1920],
    [1280, 720],
    [1080, 1440],
  ].map(([width, height], i) => {
    const enabled = el("input", "", { type: "checkbox" }),
      w = el("input", "", {
        type: "number",
        min: 1,
        max: 12000,
        value: width,
        "aria-label": "Output width",
      }),
      h = el("input", "", {
        type: "number",
        min: 1,
        max: 12000,
        value: height,
        "aria-label": "Output height",
      });
    const caption = el("label");
    caption.append(el("span", uiMsg("Size {0}", [i + 1])), enabled);
    variantBox.append(row(caption, w, el("span", "×"), h));
    return { enabled, w, h };
  });
  recipeBody.append(variantBox);
  check("resize", "Enable resize", true);
  check("watermark", "Enable watermark");
  input("text", "Watermark text", { maxLength: 100 });
  input("color", "Watermark color", { type: "color", value: "#ffffff" });
  input("opacity", "Watermark opacity", {
    type: "number",
    min: 0,
    max: 1,
    step: 0.05,
    value: 0.7,
  });
  input("fontSize", "Text size · % of shorter side", {
    type: "number",
    min: 1,
    max: 20,
    value: 5,
  });
  controls.position = select([
    ["bottom-right", "Bottom right"],
    ["center", "Center"],
    ["top-left", "Top left"],
  ]);
  recipeBody.append(field("Watermark position", controls.position));
  check("encode", "Enable output encoding", true);
  parent.querySelector("#image-process").before(options);
  const overrideList = el("select", "", {
      "aria-label": "Image settings scope",
    }),
    enable = el("input", "", { type: "checkbox" }),
    info = el(
      "p",
      "Recipes store global steps; per-image overrides stay on this page.",
      {
        class: "muted small",
      },
    );
  const scope = row(
    field("Settings scope", overrideList),
    field("Override this image", enable),
  );
  scope.classList.add("image-recipe-scope");
  summary.after(scope, info);
  paintSummary();
  const overrides = new Map();
  let selected = -1,
    loading = false;
  const base = {
    width: document.querySelector("#image-width"),
    format: document.querySelector("#image-format"),
    quality: document.querySelector("#image-quality"),
    targetKiB: document.querySelector("#image-target-kib"),
    backgroundColor: document.querySelector("#image-background"),
  };
  let global;
  const read = () =>
    validateImageRecipe({
      ...Object.fromEntries(
        Object.entries(controls).map(([k, n]) => [
          k,
          n.type === "checkbox" ? n.checked : n.value,
        ]),
      ),
      width: +base.width.value || 1600,
      format: base.format.value,
      quality: +base.quality.value / 100,
      targetKiB: +base.targetKiB.value || 0,
      backgroundColor: base.backgroundColor.value,
      variants: variantControls
        .filter((v) => v.enabled.checked)
        .map((v) => ({ width: +v.w.value, height: +v.h.value })),
    });
  function write(s) {
    loading = true;
    for (const [k, n] of Object.entries(controls)) {
      if (n.type === "checkbox") n.checked = s[k];
      else n.value = s[k];
    }
    base.width.value = s.width;
    base.format.value = s.format;
    base.quality.value = s.quality * 100;
    base.backgroundColor.value = s.backgroundColor;
    base.targetKiB.value = s.targetKiB || "";
    variantControls.forEach((v, i) => {
      v.enabled.checked = !!s.variants[i];
      if (s.variants[i]) {
        v.w.value = s.variants[i].width;
        v.h.value = s.variants[i].height;
      }
    });
    focusCanvas.hidden = true;
    document.querySelector("#quality-value").value = s.quality * 100 + "%";
    loading = false;
    base.format.dispatchEvent(new Event("change"));
    paintSummary();
  }
  function invalidSetting() {
    return [
      ...Object.values(controls),
      ...Object.values(base),
      ...variantControls
        .filter((v) => v.enabled.checked)
        .flatMap((v) => [v.w, v.h]),
    ].find((input) => input.willValidate && !input.validity.valid);
  }
  function validate() {
    const invalid = invalidSetting();
    if (!invalid) return true;
    if (options.contains(invalid)) options.open = true;
    invalid.reportValidity();
    status(uiMsg("Image recipe contains an invalid value."), true);
    return false;
  }
  function flush() {
    if (loading || invalidSetting()) return;
    try {
      if (selected < 0) global = read();
      else if (enable.checked) overrides.set(selected, read());
    } catch {
      /* 整組驗證時顯示錯誤，不覆蓋上次有效配方。 */
    }
  }
  recipeBody.addEventListener("input", () => {
    paintSummary();
    paintFocus();
    flush();
    context.stale();
  });
  Object.values(base).forEach((n) =>
    n.addEventListener("input", () => {
      flush();
      context.stale();
    }),
  );
  enable.onchange = () => {
    if (selected < 0) {
      enable.checked = false;
      return;
    }
    if (enable.checked) {
      if (!validate()) {
        enable.checked = false;
        return;
      }
      overrides.set(selected, read());
    } else {
      overrides.delete(selected);
      write(global);
    }
    paintSummary();
    context.stale();
  };
  function scopes(previous) {
    flush();
    if (previous) {
      const remaining = [...overrides].flatMap(([index, recipe]) => {
        const current = context.files.indexOf(previous[index]);
        return current < 0 ? [] : [[current, recipe]];
      });
      overrides.clear();
      for (const [index, recipe] of remaining) overrides.set(index, recipe);
    } else overrides.clear();
    if (selected >= 0) write(global);
    selected = -1;
    overrideList.replaceChildren(
      el("option", "Global recipe", { value: "-1" }),
    );
    context.files.forEach((f, i) => {
      const o = el("option", "", { value: i });
      o.textContent = f.name;
      overrideList.append(o);
    });
    enable.checked = false;
    enable.disabled = true;
    paintSummary();
  }
  overrideList.onchange = () => {
    if (!validate()) {
      overrideList.value = String(selected);
      return;
    }
    flush();
    selected = +overrideList.value;
    enable.disabled = selected < 0;
    enable.checked = overrides.has(selected);
    write(overrides.get(selected) || global);
  };
  global = read();
  scopes();
  context.onFiles(scopes);
  const preview = el("div", "", { class: "compare-images" }),
    previewNote = el("p", "Select an image, then preview the current recipe.", {
      role: "status",
      class: "muted small",
    });
  options.append(
    field(
      "Preview output size",
      (() => {
        const n = select([
          ["0", "Size 1"],
          ["1", "Size 2"],
          ["2", "Size 3"],
          ["3", "Size 4"],
        ]);
        n.id = "image-preview-variant";
        return n;
      })(),
    ),
    button("Preview selected image", async () => {
      if (!validate()) return;
      flush();
      const i = Math.max(0, selected),
        file = context.files[i];
      if (!file) throw Error("Choose images first.");
      const s =
          imageVariants(overrides.get(i) || global)[
            +document.querySelector("#image-preview-variant").value
          ] || imageVariants(overrides.get(i) || global)[0],
        original = await image(file),
        source = orientedCrop(original, s),
        out = document.createElement("canvas");
      out.width = s.resize ? s.width : source.width;
      out.height =
        s.height || Math.round((out.width * source.height) / source.width);
      if (out.width * out.height > 40000000 || out.height > 12000)
        throw Error("Target image is too large. Reduce the width.");
      out.getContext("2d").drawImage(source, 0, 0, out.width, out.height);
      drawWatermark(out, s);
      preview
        .querySelectorAll("img")
        .forEach((n) => URL.revokeObjectURL(n.src));
      preview.replaceChildren(
        el("img", "", {
          src: URL.createObjectURL(file),
          alt: "Original image",
        }),
        el("img", "", {
          src: URL.createObjectURL(await canvasBlob(out)),
          alt: "Recipe preview",
        }),
      );
      uiText(
        previewNote,
        uiMsg("Preview only. Process the batch to encode and download."),
      );
      source.width = source.height = out.width = out.height = 0;
    }),
    previewNote,
    preview,
  );
  const old = document.querySelector("#save-preset");
  old.hidden = true;
  recipeControls(
    parent,
    "image-studio",
    () => {
      flush();
      return global;
    },
    (s) => {
      selected = -1;
      overrideList.value = "-1";
      overrides.clear();
      enable.checked = false;
      enable.disabled = true;
      global = s;
      write(s);
      context.stale();
    },
    validateImageRecipe,
    (s) => ({ width: s.width, format: s.format, quality: s.quality * 100 }),
  );
  return {
    validate() {
      if (!validate()) return false;
      try {
        read();
        return true;
      } catch (e) {
        options.open = true;
        status(uiMsg(e.message), true);
        return false;
      }
    },
    get(i) {
      flush();
      return overrides.get(i) || global;
    },
    prepare: orientedCrop,
    watermark: drawWatermark,
    variants: imageVariants,
  };
}
