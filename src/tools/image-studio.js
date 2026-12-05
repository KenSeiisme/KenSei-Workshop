import {
  studioImage as image,
  inspectImage,
  imagePreview,
  sourcePreview,
  encodeImage,
  setupImageFormats,
  lossyFormat,
  imageExtension,
  opaqueFormat,
  IMAGE_ACCEPT,
  cancelImageCodec,
} from "./image-codecs.js";
import { imageRecipes } from "./image-recipes.js";
import { targetCompression } from "./target-compression.js";
import { el, field, row, button } from "./advanced-ui.js";
import { sendControl, receiveHandoff } from "./handoff.js";
import "./image-editor.js";
import {
  $,
  $$,
  api,
  esc,
  toast,
  library,
  size,
  zip,
  busy,
  filename,
  download,
} from "./common.js";
import {
  uiMsg,
  uiError,
  uiText,
  uiHtml,
  uiPrompt,
  uiAttr,
  uiSource,
  uiJoin,
} from "../site/ui.js";

let files = [],
  results = [],
  generation = 0,
  presetWidth = null;
const failedIndices = new Set();
let retryOnly = false;
let recipe;
let selectionRequest = 0;
let selecting = false;
let previewUrl;
let resultsStale = false;
let lastValidResults = [],
  previousUrls = [];
const filesListeners = [];
const targetSize = el("input", "", {
  type: "number",
  min: 1,
  max: 20480,
  placeholder: "Optional",
  id: "image-target-kib",
});
targetSize.dataset.lock = "";
const targetField = field("Target size per image (KiB)", targetSize);
document.querySelector(".image-size-fields").before(targetField);
const retryFailed = button("Retry failed images", () => {
  retryOnly = true;
  document.querySelector("#image-process").click();
});
retryFailed.id = "image-retry-failed";
retryFailed.hidden = true;
document.querySelector("#image-zip").after(retryFailed);
targetSize.oninput = () => markResultsStale();
const w = $("#image-width"),
  h = $("#image-height"),
  format = $("#image-format"),
  quality = $("#image-quality");
function markResultsStale() {
  generation++;
  if (results.length) {
    resultsStale = true;
    document.querySelector("#batch-results").dataset.stale = "true";
    uiText(
      document.querySelector("#image-result"),
      uiMsg("Settings changed. Process the images again before downloading."),
    );
  }
}
function showPrevious() {
  previousUrls.forEach((url) => URL.revokeObjectURL(url));
  previousUrls = [];
  document.querySelector("#image-previous-results")?.remove();
  const old = lastValidResults.filter(
    (r) => !results.some((x) => x.resultKey === r.resultKey),
  );
  if (!old.length) return;
  const box = el("details", "", {
    id: "image-previous-results",
    class: "panel studio-recipes",
  });
  box.append(el("summary", "Previous valid results · not current settings"));
  for (const r of old) {
    const url = URL.createObjectURL(r.previewBlob || r.blob);
    previousUrls.push(url);
    const name = el("p");
    name.textContent =
      r.name + " · " + r.width + " × " + r.height + " · " + size(r.blob.size);
    box.append(
      name,
      el("img", "", { src: url, alt: r.name, class: "edited-preview" }),
      button("Download previous result", () =>
        download(r.blob, "previous-" + r.name),
      ),
    );
  }
  document.querySelector("#batch-results").after(box);
}
const selection = $("#image-selection");
const preview = $("#image-preview");
const picker = $("#image-file");
const process = $("#image-process");

function fileState(index, state) {
  const rows =
    index < 0 ? [...selection.children] : [selection.children[index]];
  for (const row of rows) {
    const label = row?.querySelector(".file-state");
    if (
      label &&
      (state !== "Cancelled" ||
        !["Complete", "Failed"].includes(uiSource(label)))
    )
      uiText(label, uiMsg(state));
  }
}

function renderSelection() {
  selection.replaceChildren();
  selection.hidden = !files.length;
  for (const [index, file] of files.entries()) {
    const row = el("li"),
      name = el("span"),
      state = el("span", "Waiting", { class: "file-state" }),
      remove = el("button", uiMsg("Remove"), {
        type: "button",
        class: "text-link",
      });
    name.textContent = file.name;
    remove.dataset.imageRemove = String(index);
    uiAttr(remove, "aria-label", uiMsg("Remove {0}", [file.name]));
    row.append(name, state, remove);
    selection.append(row);
  }
}
function clearResults(clearHistory = false) {
  previousUrls.forEach((url) => URL.revokeObjectURL(url));
  previousUrls = [];
  document.querySelector("#image-previous-results")?.remove();
  if (clearHistory) lastValidResults = [];
  resultsStale = false;
  document.querySelector("#batch-results").removeAttribute("data-stale");
  fileState(-1, "Waiting");
  generation++;
  results.forEach((x) => {
    URL.revokeObjectURL(x.url);
    if (x.originalUrl) URL.revokeObjectURL(x.originalUrl);
    if (x.viewUrl) URL.revokeObjectURL(x.viewUrl);
  });
  failedIndices.clear();
  retryFailed.hidden = true;
  document.querySelectorAll("#image-send").forEach((n) => n.remove());
  results = [];
  const summary = document.querySelector("#image-batch-summary");
  if (summary) {
    delete summary.dataset.measured;
    uiText(summary, uiMsg("Select images and process to see results."));
  }
  $("#batch-results").replaceChildren();
  $("#image-download").hidden = $("#image-zip").hidden = true;
  uiText($("#image-result"), "");
}
function applySelection(next, imageSize, previous, previewBlob) {
  clearResults(true);
  files = next;
  filesListeners.forEach((fn) => fn(previous));
  renderSelection();
  $("#dropzone").hidden = !!files.length;
  $(".image-stage").hidden = !files.length;
  w.disabled = h.disabled = !files.length;
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = imageSize ? URL.createObjectURL(previewBlob || files[0]) : null;
  preview.hidden = !previewUrl;
  if (previewUrl) {
    preview.src = previewUrl;
    if (!previous || !+w.value) w.value = presetWidth || imageSize.width;
    h.value = Math.max(
      1,
      Math.round((+w.value * imageSize.height) / imageSize.width),
    );
  } else {
    preview.removeAttribute("src");
    if (!files.length) h.value = "";
  }
  uiText(
    $("#image-info"),
    files.length
      ? uiJoin([
          files.length === 1
            ? uiMsg("1 image selected")
            : uiMsg("{0} images selected", [files.length]),
          " · ",
          size(files.reduce((sum, file) => sum + file.size, 0)),
          ...(imageSize
            ? [
                " · ",
                uiMsg("{0} × {1} first image", [
                  imageSize.width,
                  imageSize.height,
                ]),
              ]
            : []),
        ])
      : uiMsg("Your image stays on this device."),
  );
}

async function load(list, previous, current) {
  const next = [...list];
  if (picker.disabled) return false;
  if (!next.length && !previous) return;
  const id = ++selectionRequest;
  selecting = true;
  w.disabled = h.disabled = true;
  process.disabled = true;
  try {
    if (
      next.length > 20 ||
      next.reduce((sum, file) => sum + file.size, 0) > 100 * 1048576
    )
      throw Error("Choose up to 20 images, totaling no more than 100 MB.");
    for (const file of next) {
      await inspectImage(file);
    }
    // Removal still works if the next file cannot be decoded for a preview.
    const imageSize = next.length
      ? await image(next[0]).catch((error) => {
          if (!previous) throw error;
          return null;
        })
      : null;
    if (current)
      for (const file of next.slice(1)) {
        if (!current()) return false;
        await image(file);
      }
    if (id !== selectionRequest || (current && !current())) return false;
    applySelection(
      next,
      imageSize,
      previous,
      imageSize ? await imagePreview(imageSize) : null,
    );
  } catch (error) {
    if (current) throw error;
    if (id === selectionRequest) toast(uiError(error));
  } finally {
    if (id === selectionRequest) {
      selecting = false;
      w.disabled = h.disabled = !files.length;
      process.disabled = !files.length;
    }
  }
}
picker.addEventListener("change", async () => {
  const next = [...picker.files];
  picker.value = "";
  const focusWasOnPicker = document.activeElement === $("#image-pick");
  await load(next);
  if (
    focusWasOnPicker &&
    files.length &&
    document.activeElement === document.body
  )
    $("#change-image").focus();
});
$("#image-pick").onclick = $("#change-image").onclick = () => picker.click();
selection.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-image-remove]");
  if (!button || selecting || picker.disabled) return;
  const index = Number(button.dataset.imageRemove);
  const previous = files;
  const focused = document.activeElement === button;
  await load(
    previous.filter((_, i) => i !== index),
    previous,
  );
  if (focused && document.activeElement === document.body)
    (
      selection.children[Math.min(index, files.length - 1)]?.querySelector(
        "button",
      ) || $("#image-pick")
    ).focus();
});
for (const type of ["dragenter", "dragover", "dragleave", "drop"])
  $("#dropzone").addEventListener(type, (e) => {
    e.preventDefault();
    $("#dropzone").classList.toggle("drag-over", type === "dragover");
    if (type === "drop") load(e.dataTransfer.files);
  });
w.addEventListener("input", () => {
  if (preview.naturalWidth && +w.value > 0)
    h.value = Math.max(
      1,
      Math.round(
        (+w.value * $("#image-preview").naturalHeight) /
          $("#image-preview").naturalWidth,
      ),
    );
  markResultsStale();
});
h.addEventListener("input", () => {
  if (preview.naturalHeight && +h.value > 0)
    w.value = Math.max(
      1,
      Math.round(
        (+h.value * $("#image-preview").naturalWidth) /
          $("#image-preview").naturalHeight,
      ),
    );
  markResultsStale();
});
function formatChanged() {
  quality.disabled = !lossyFormat(format.value);
  targetSize.disabled = quality.disabled;
  uiText(
    $("#format-note"),
    quality.disabled
      ? uiMsg("Quality and target size apply to JPG, WebP and AVIF only.")
      : opaqueFormat(format.value)
        ? uiMsg("Transparent areas use the selected background color.")
        : uiMsg(
            "Choose quality or a target size; the original image stays unchanged.",
          ),
  );
  markResultsStale();
}
setupImageFormats(format);
picker.accept = IMAGE_ACCEPT;
format.onchange = formatChanged;
document.querySelector("#image-background").oninput = markResultsStale;
quality.oninput = () => {
  $("#quality-value").value = quality.value + "%";
  markResultsStale();
};
$("#cancel-job").onclick = () => {
  generation++;
  cancelImageCodec();
  fileState(-1, "Cancelled");
  uiText(
    $("#image-result"),
    uiMsg("Cancelled. Finished images remain available."),
  );
};
process.onclick = async () => {
  if (selecting || !files.length || !recipe.validate()) return;
  const width = +w.value,
    height = +h.value;
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width > 12000 ||
    height > 12000 ||
    width * height > 40000000
  )
    return toast(
      uiMsg("Use whole dimensions from 1–12,000 px, up to 40 megapixels."),
    );
  const onlyFailed = retryOnly && !resultsStale;
  retryOnly = false;
  const tasks = files.flatMap((_, i) =>
    recipe
      .variants(recipe.get(i))
      .map((settings, variant) => ({ i, settings, key: i + ":" + variant })),
  );
  const indices = onlyFailed
    ? tasks.filter((t) => failedIndices.has(t.key))
    : tasks;
  if (!onlyFailed) clearResults();
  else {
    generation++;
    for (const t of indices)
      document
        .querySelectorAll(`[data-image-result="${t.key}"]`)
        .forEach((n) => n.remove());
  }
  const job = generation,
    mime = format.value,
    q = +quality.value / 100;
  busy(true);
  try {
    let scaler = null,
      browserResize = false;
    for (const task of indices) {
      const { i, settings, key } = task;
      if (job !== generation) break;
      uiText(
        $("#image-result"),
        uiMsg("Processing {0} of {1}…", [
          tasks.indexOf(task) + 1,
          tasks.length,
        ]),
      );
      fileState(i, "Processing");
      try {
        const original = await image(files[i]),
          img = recipe.prepare(original, settings),
          mime = settings.encode
            ? settings.format
            : (await inspectImage(files[i])).mime,
          q = settings.encode ? settings.quality : 1,
          targetWidth = settings.resize ? settings.width : img.width,
          targetHeight =
            settings.height ||
            Math.max(1, Math.round((targetWidth * img.height) / img.width));
        if (targetHeight > 12000 || targetWidth * targetHeight > 40000000)
          throw new Error("Target image is too large. Reduce the width.");
        const canvas = document.createElement("canvas");
        canvas.width = targetWidth;
        canvas.height = targetHeight;
        let blob,
          previewBlob,
          source = null;
        try {
          const ctx = canvas.getContext("2d");
          if (!ctx)
            throw new Error(
              "This browser could not create an image. Try smaller dimensions or another browser.",
            );
          const drawNative = () => {
            ctx.clearRect(0, 0, targetWidth, targetHeight);
            if (opaqueFormat(mime)) {
              ctx.fillStyle = settings.backgroundColor;
              ctx.fillRect(0, 0, targetWidth, targetHeight);
            }
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = "high";
            ctx.drawImage(img, 0, 0, targetWidth, targetHeight);
          };
          // 原尺寸转换不需要读取像素；受限环境使用浏览器原生缩放。
          if (
            (targetWidth === img.width && targetHeight === img.height) ||
            browserResize
          ) {
            drawNative();
          } else {
            try {
              scaler ||= (await library("pica.js", "pica"))();
              source = document.createElement("canvas");
              source.width = img.width;
              source.height = img.height;
              const inputContext = source.getContext("2d");
              if (opaqueFormat(mime)) {
                inputContext.fillStyle = settings.backgroundColor;
                inputContext.fillRect(0, 0, source.width, source.height);
              }
              inputContext.drawImage(img, 0, 0);
              await scaler.resize(source, canvas);
            } catch {
              browserResize = true;
              drawNative();
            }
          }
          recipe.watermark(canvas, settings);
          const compressed = await targetCompression(
            (v) => encodeImage(canvas, mime, v),
            q,
            lossyFormat(mime) && settings.encode && settings.targetKiB > 0
              ? settings.targetKiB * 1024
              : 0,
            () => job === generation,
          );
          blob = compressed.blob;
          previewBlob = await imagePreview(canvas);
          if (!compressed.met)
            toast(
              uiMsg(
                "Target size could not be reached at these dimensions. The smallest tested output is kept.",
              ),
            );
        } catch (e) {
          if (e.name === "SecurityError")
            throw new Error(
              "This browser blocked image export. Check this site's image permissions or try another browser.",
            );
          throw e;
        } finally {
          if (source) source.width = source.height = 0;
          img.width = img.height = 0;
          canvas.width = canvas.height = 0;
        }
        if (job !== generation) break;
        const ext = imageExtension(blob.type);
        const name = filename(
            files[i].name.replace(/\.[^.]+$/, "") +
              "-kensei" +
              (files.length > 1 ? "-" + (i + 1) : "") +
              settings.suffix +
              "." +
              ext,
          ),
          url = URL.createObjectURL(blob);
        const retained = new Set(
          [...lastValidResults, ...results]
            .filter((r) => r.resultKey !== key)
            .map((r) => r.blob),
        );
        if (
          [...retained].reduce((n, b) => n + b.size, 0) + blob.size >
          256 * 1048576
        )
          throw Error("Download current results, then choose a smaller batch.");
        failedIndices.delete(key);
        const originalUrl = URL.createObjectURL(await sourcePreview(files[i]));
        const viewUrl = URL.createObjectURL(previewBlob);
        results.push({
          name,
          blob,
          url,
          originalUrl,
          viewUrl,
          previewBlob,
          sourceIndex: i,
          resultKey: key,
          sourceSize: files[i].size,
          width: targetWidth,
          height: targetHeight,
        });
        lastValidResults = lastValidResults.filter((r) => r.resultKey !== key);
        lastValidResults.push(results.at(-1));
        const summary = document.querySelector("#image-batch-summary");
        if (summary) {
          const inputBytes = [
              ...new Set(results.map((r) => r.sourceIndex)),
            ].reduce((n, index) => n + files[index].size, 0),
            outputBytes = results.reduce((n, r) => n + r.blob.size, 0);
          summary.dataset.measured = "true";
          uiText(
            summary,
            uiMsg(
              "{0} image(s) ready · {1} → {2} · {3} {4}. Per-image dimensions and errors are below.",
              [
                results.length,
                size(inputBytes),
                size(outputBytes),
                outputBytes <= inputBytes
                  ? uiMsg("saved")
                  : uiMsg("increased by"),
                size(Math.abs(inputBytes - outputBytes)),
              ],
            ),
          );
        }
        const diff = (1 - blob.size / files[i].size) * 100;
        $("#batch-results").insertAdjacentHTML(
          "beforeend",
          uiHtml`<div class="saved-row" data-image-result="${key}"><div><strong>${esc(name)}</strong><p>${targetWidth} × ${targetHeight} · ${size(files[i].size)} → ${size(blob.size)} · ${Math.abs(diff).toFixed(0)}% ${diff >= 0 ? "smaller" : "larger"}</p></div><a class="text-link" href="${url}" download="${esc(name)}">Download ↓</a></div>`,
        );
        const comparison = el("details");
        comparison.dataset.imageResult = key;
        comparison.append(el("summary", "Compare original and result"));
        const pictures = el("div", "", { class: "compare-images" });
        pictures.append(
          el("img", "", { src: originalUrl, alt: files[i].name }),
          el("img", "", { src: viewUrl, alt: name }),
        );
        comparison.append(pictures);
        $("#batch-results").append(comparison);
        fileState(i, "Complete");
      } catch (e) {
        if (job !== generation) break;
        failedIndices.add(key);
        fileState(i, "Failed");
        $("#batch-results").insertAdjacentHTML(
          "beforeend",
          uiHtml`<div class="saved-row error-text" data-image-result="${key}">${esc(files[i].name)}: ${esc(e.message)}</div>`,
        );
      }
    }
    const completed = job === generation;
    const outcome = !completed
      ? "Cancelled"
      : results.length === tasks.length
        ? "Done"
        : results.length
          ? "Partially completed"
          : "Processing failed";
    uiText(
      $("#image-result"),
      uiMsg("{0} · {1} of {2} images ready.{3}", [
        uiMsg(outcome),
        results.length,
        tasks.length,
        completed && results.length < tasks.length
          ? uiMsg(" Check the messages below and retry.")
          : "",
      ]),
    );
    showPrevious();
    retryFailed.hidden = !failedIndices.size;
    document.querySelector("#image-send")?.remove();
    if (results.length) {
      const control = sendControl(
        $("#batch-results"),
        () => ({
          kind: "files",
          files: (resultsStale
            ? (() => {
                throw Error(
                  "Settings changed. Process the images again before downloading.",
                );
              })()
            : results
          ).map((r) => new File([r.blob], r.name, { type: r.blob.type })),
        }),
        ["design-studio", "image-to-text", "pdf-toolkit", "file-renamer"],
      );
      control.id = "image-send";
    }
    if (results.length) {
      const first = results[0];
      $("#image-download").href = first.url;
      $("#image-download").download = first.name;
      $("#image-download").hidden = false;
      $("#image-zip").hidden = results.length < 2;
    }
  } catch (e) {
    toast(uiError(e));
  } finally {
    busy(false);
    formatChangedQuality();
  }
};
function formatChangedQuality() {
  targetSize.disabled = !lossyFormat(format.value);
  quality.disabled = !lossyFormat(format.value);
}
$("#image-zip").onclick = async (e) => {
  if (resultsStale)
    return toast(
      uiMsg("Settings changed. Process the images again before downloading."),
    );
  e.target.disabled = true;
  try {
    await zip(
      results.map((x) => [x.name, x.blob]),
      "kensei-images.zip",
    );
  } catch (e) {
    toast(uiError(e));
  } finally {
    e.target.disabled = false;
  }
};
$("#save-preset").onclick = async () => {
  const name = uiPrompt(
    uiMsg("Name this image preset:"),
    uiMsg("My image preset"),
  );
  if (!name?.trim()) return;
  const width = +w.value || null;
  if (width && (!Number.isInteger(width) || width < 1 || width > 12000))
    return toast(uiMsg("Enter a valid width before saving."));
  try {
    await api.saveItem("preset", {
      tool: "image-studio",
      name: name.trim().slice(0, 100),
      width,
      format: format.value,
      quality: +quality.value,
    });
    toast(uiMsg("Preset saved."));
  } catch {
    toast(uiMsg("Preset could not be saved. Try again."));
  }
};
function applyPreset() {
  const id = new URLSearchParams(location.search).get("preset"),
    p = api
      .items("preset")
      .find(
        (x) =>
          x.id === id && (x.data.tool || "image-studio") === "image-studio",
      )?.data;
  if (p && !p.recipe) {
    presetWidth = p.width;
    w.value = p.width || "";
    format.value = p.format;
    quality.value = p.quality;
    $("#quality-value").value = p.quality + "%";
    formatChanged();
  }
}
applyPreset();
window.addEventListener("workspace-ready", applyPreset);
window.addEventListener("beforeunload", () => {
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  results.forEach((x) => URL.revokeObjectURL(x.url));
});

receiveHandoff(
  "image-studio",
  (p, current) => load(p.files, undefined, current),
  () => files.length > 0,
);

recipe = imageRecipes({
  get files() {
    return files;
  },
  stale() {
    if (results.length) {
      resultsStale = true;
      document.querySelector("#batch-results").dataset.stale = "true";
      uiText(
        document.querySelector("#image-result"),
        uiMsg("Settings changed. Process the images again before downloading."),
      );
    }
    window.dispatchEvent(new Event("tool-content-changed"));
  },
  onFiles(fn) {
    filesListeners.push(fn);
  },
});

for (const node of [
  document.querySelector("#batch-results"),
  document.querySelector("#image-download"),
])
  node.addEventListener(
    "click",
    (event) => {
      if (resultsStale && event.target.closest("a[download]")) {
        event.preventDefault();
        toast(
          uiMsg(
            "Settings changed. Process the images again before downloading.",
          ),
        );
      }
    },
    true,
  );

window.addEventListener("image-use-in-batch", async (event) => {
  await load(event.detail.files);
  document.querySelector("#image-mode-batch").click();
});
window.addEventListener("image-background-source-request", () =>
  window.dispatchEvent(
    new CustomEvent("image-background-sources", {
      detail: { files: [...files] },
    }),
  ),
);

// A settings-only background recipe opens its matching workspace without running AI.
let backgroundRecipeOpened = false;
function openBackgroundRecipe() {
  if (backgroundRecipeOpened) return;
  const id = new URLSearchParams(location.search).get("preset");
  if (
    id &&
    api
      .items("preset")
      .some(
        (x) =>
          x.id === id &&
          x.data.tool === "image-studio" &&
          x.data.recipe?.kind === "background",
      )
  ) {
    backgroundRecipeOpened = true;
    document.querySelector("#image-mode-background").click();
  }
}
window.addEventListener("workspace-ready", openBackgroundRecipe);
openBackgroundRecipe();
