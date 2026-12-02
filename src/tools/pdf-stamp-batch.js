import {
  $,
  library,
  busy,
  status,
  download,
  zip,
  filename,
  api,
} from "./common.js";
import { el, field, row, button, select } from "./advanced-ui.js";
import { recipeControls } from "./studio-recipes.js";
import { uiMsg, uiText, uiAttr } from "../site/ui.js";
import { validateStampRecipe, stampJobs } from "./pdf-stamp-core.js";
import { stampPDF } from "./pdf-stamp-render.js";
import { pdfDocument, closePdf } from "./pdf-studio-core.js";
export function initStampBatch(ctx) {
  const host = $("#pdf-stamp-settings"),
    operation = $("#pdf-operation");
  const controls = {
    numbers: $("#pdf-add-numbers"),
    start: $("#pdf-number-start"),
    position: $("#pdf-number-position"),
    text: $("#pdf-watermark"),
    size: $("#pdf-watermark-size"),
    opacity: $("#pdf-watermark-opacity"),
    color: $("#pdf-watermark-color"),
  };
  for (const [value, label] of [
    ["bottom-left", "Bottom left"],
    ["top-left", "Top left"],
    ["top-center", "Top center"],
    ["top-right", "Top right"],
  ])
    controls.position.append(el("option", label, { value }));
  const extra = el("div", "", {
    class: "chart-settings",
    id: "pdf-batch-options",
  });
  const add = (key, label, attrs) => {
    const n = el("input", "", attrs);
    controls[key] = n;
    extra.append(field(label, n));
    return n;
  };
  add("format", "Page number format", {
    value: "{page}",
    maxLength: 200,
    id: "pdf-number-format",
  });
  add("header", "Header", { maxLength: 200, id: "pdf-stamp-header" });
  add("footer", "Footer", { maxLength: 200, id: "pdf-stamp-footer" });
  controls.align = select(
    [
      ["left", "Left"],
      ["center", "Center"],
      ["right", "Right"],
    ],
    "center",
  );
  extra.append(field("Header / footer alignment", controls.align));
  add("margin", "Margin · points", {
    type: "number",
    min: 6,
    max: 144,
    value: 24,
  });
  add("fontSize", "Page-number font size", {
    type: "number",
    min: 6,
    max: 72,
    value: 12,
  });
  add("skipCover", "Skip the first output page of each PDF", {
    type: "checkbox",
  });
  add("continuous", "Continue numbering across PDFs", { type: "checkbox" });
  add("angle", "Watermark angle", {
    type: "number",
    min: -180,
    max: 180,
    value: 0,
  });
  add("watermarkX", "Watermark horizontal position", {
    type: "number",
    min: 0,
    max: 1,
    step: 0.05,
    value: 0.5,
  });
  add("watermarkY", "Watermark vertical position", {
    type: "number",
    min: 0,
    max: 1,
    step: 0.05,
    value: 0.5,
  });
  const watermarkDetails = host.querySelector("details");
  for (const key of ["angle", "watermarkX", "watermarkY"])
    watermarkDetails.append(controls[key].closest("label"));
  const scope = select([["all", "All PDFs"]]),
    override = el("input", "", { type: "checkbox", disabled: true });
  const target = select([]),
    results = el("div", "", { id: "pdf-batch-results" }),
    summary = el(
      "p",
      "Each PDF stays separate. Page totals count only the stamped pages.",
      { role: "status" },
    );
  const scopeRow = row(
    field("Settings scope", scope),
    field("Override this PDF", override),
  );
  host.prepend(scopeRow);
  host.append(
    extra,
    el(
      "p",
      "Use {page}, {pages} and {filename}. Continuous numbering uses the shared starting number.",
      { class: "muted small" },
    ),
    field("Preview PDF", target),
    summary,
    results,
  );
  let global = read(),
    selectedScope = "all",
    knownSources = ctx.sources,
    loading = false,
    owner = api.user?.id || "guest",
    outputRevision = 0;
  const overrides = new Map(),
    outputs = new Map(),
    failed = new Set();
  function read() {
    return validateStampRecipe(
      Object.fromEntries(
        Object.entries(controls).map(([key, n]) => [
          key,
          n.type === "checkbox"
            ? n.checked
            : key === "opacity"
              ? +n.value / 100
              : n.value,
        ]),
      ),
    );
  }
  function write(s) {
    loading = true;
    for (const [key, n] of Object.entries(controls)) {
      if (n.type === "checkbox") n.checked = s[key];
      else n.value = key === "opacity" ? s[key] * 100 : s[key];
    }
    loading = false;
  }
  function flush() {
    const s = read();
    if (selectedScope === "all") global = s;
    else if (override.checked) overrides.set(+selectedScope, s);
  }
  function invalidate() {
    if (loading) return;
    outputRevision++;
    try {
      flush();
    } catch {
      /* 執行時會顯示完整設定錯誤。 */
    }
    if (outputs.size) {
      results.dataset.stale = "true";
      uiText(
        summary,
        uiMsg("Settings changed. Previous PDF results remain available below."),
      );
    }
  }
  host.addEventListener("input", invalidate);
  scope.onchange = () => {
    try {
      flush();
    } catch (e) {
      scope.value = selectedScope;
      status(uiMsg(e.message), true);
      return;
    }
    selectedScope = scope.value;
    override.disabled = selectedScope === "all";
    override.checked = overrides.has(+selectedScope);
    write(overrides.get(+selectedScope) || global);
  };
  override.onchange = () => {
    if (selectedScope === "all") return;
    try {
      if (override.checked) overrides.set(+selectedScope, read());
      else {
        overrides.delete(+selectedScope);
        write(global);
      }
      invalidate();
    } catch (e) {
      override.checked = false;
      status(uiMsg(e.message), true);
    }
  };
  function updateSources() {
    if (ctx.sources === knownSources) return;
    knownSources = ctx.sources;
    outputs.clear();
    overrides.clear();
    failed.clear();
    outputRevision++;
    selectedScope = "all";
    override.checked = false;
    override.disabled = true;
    results.replaceChildren();
    scope.replaceChildren(el("option", "All PDFs", { value: "all" }));
    target.replaceChildren();
    knownSources.forEach((s, i) => {
      for (const n of [scope, target]) {
        const o = el("option", "", { value: i });
        o.textContent = s.name;
        n.append(o);
      }
    });
    scope.value = "all";
    write(global);
  }
  function drawResults() {
    results.replaceChildren();
    for (const [i, source] of knownSources.entries()) {
      const item = outputs.get(i),
        line = el("div", "", { class: "saved-row" }),
        label = el("strong");
      label.textContent = source.name;
      line.append(label);
      if (item)
        line.append(
          button("Preview result", () => previewResult(i)),
          button("Download PDF", () =>
            download(
              new Blob([item.bytes], { type: "application/pdf" }),
              item.name,
            ),
          ),
        );
      if (failed.has(i))
        line.append(
          el("span", "Failed"),
          button("Retry this PDF", () => run(new Set([i]), false)),
        );
      if (item || failed.has(i)) results.append(line);
    }
    if (outputs.size > 1)
      results.append(
        button("Download ready PDFs as ZIP", () => downloadOutputs()),
      );
    $("#pdf-output-download").disabled = !outputs.has(+target.value);
  }
  async function downloadOutputs() {
    const entries = [...outputs].map(([i, r]) => [
      r.name,
      new Blob([r.bytes], { type: "application/pdf" }),
    ]);
    if (entries.length === 1) download(entries[0][1], entries[0][0]);
    else if (entries.length) await zip(entries, "stamped-pdfs.zip");
  }
  async function previewResult(index) {
    const item = outputs.get(index);
    if (!item) throw Error("Prepare this PDF before previewing.");
    const expected = outputRevision,
      identity = owner,
      doc = await pdfDocument(item.bytes);
    try {
      const page = await doc.getPage(
          Math.min(doc.numPages, item.previewPage + 1),
        ),
        v = page.getViewport({ scale: 1 }),
        viewport = page.getViewport({
          scale: Math.min(1.3, 900 / v.width, 1200 / v.height),
        });
      const canvas = el("canvas", "", {
        id: "pdf-preview",
        width: Math.ceil(viewport.width),
        height: Math.ceil(viewport.height),
      });
      uiAttr(canvas, "aria-label", uiMsg("Actual output PDF preview"));
      await page.render({ canvasContext: canvas.getContext("2d"), viewport })
        .promise;
      if (
        expected === outputRevision &&
        identity === owner &&
        outputs.get(index) === item
      )
        $("#pdf-preview").replaceWith(canvas);
      uiText(
        summary,
        uiMsg(
          "Actual output preview ready. Download the previewed PDF to keep it.",
        ),
      );
    } finally {
      await closePdf(doc);
    }
  }
  async function run(only = null, autoDownload = false, preview = false) {
    updateSources();
    flush();
    const invalid = [...host.querySelectorAll("input")].find(
      (n) => n.willValidate && !n.validity.valid,
    );
    if (invalid) {
      invalid.closest("details")?.setAttribute("open", "");
      invalid.reportValidity();
      throw Error("Check the page-number and watermark settings.");
    }
    const all = stampJobs(
      ctx.sources,
      ctx.pages,
      ctx.ranges($("#pdf-ranges").value),
      global,
      overrides,
    );
    const token = ctx.next(),
      expected = outputRevision,
      identity = owner,
      lib = await library("pdf-lib.js", "PDFLib");
    const isCurrent = () =>
      ctx.revision === token &&
      outputRevision === expected &&
      identity === owner &&
      operation.value === "stamp";
    busy(true);
    try {
      for (const job of all) {
        if (only && !only.has(job.index)) continue;
        if (!isCurrent()) break;
        try {
          const bytes = await stampPDF(lib, job, isCurrent, (i, total) =>
            status(uiMsg("Preparing page {0} of {1}…", [i, total])),
          );
          if (!isCurrent()) break;
          outputs.set(job.index, {
            bytes,
            name: filename(
              job.index +
                1 +
                "-" +
                job.source.name.replace(/\.pdf$/i, "") +
                "-stamped.pdf",
            ),
            previewPage: Math.max(
              0,
              job.pages.findIndex((p) => job.selected[0]?.id === p.id),
            ),
          });
          failed.delete(job.index);
        } catch (e) {
          if (!isCurrent()) break;
          failed.add(job.index);
          const error = el("p", "", { class: "error-text" });
          error.textContent = job.source.name + ": ";
          error.append(el("span", e.message));
          summary.replaceChildren(error);
        }
        drawResults();
      }
      if (!isCurrent()) {
        uiText(summary, uiMsg("Cancelled. Finished PDFs remain available."));
        return;
      }
      delete results.dataset.stale;
      if (!failed.size)
        uiText(
          summary,
          uiMsg("{0} PDF results ready. Original files are unchanged.", [
            outputs.size,
          ]),
        );
      status(
        failed.size
          ? uiMsg(
              "Some PDFs failed. Finished results are kept; retry the failed files.",
            )
          : uiMsg("PDF ready. Files stayed on this device."),
        !!failed.size,
      );
      if (preview && outputs.has(+target.value))
        await previewResult(+target.value);
      if (autoDownload && !failed.size) await downloadOutputs();
    } finally {
      if (ctx.revision === token) busy(false);
    }
  }
  const onRun = $("#pdf-run").onclick,
    onPreview = $("#pdf-output-preview").onclick,
    onDownload = $("#pdf-output-download").onclick;
  const wrap = async (fn) => {
    try {
      await fn();
    } catch (e) {
      status(uiMsg(e.message), true);
    }
  };
  $("#pdf-run").onclick = (e) =>
    operation.value === "stamp" ? wrap(() => run(null, true)) : onRun(e);
  $("#pdf-output-preview").onclick = (e) =>
    operation.value === "stamp"
      ? wrap(() => run(new Set([+target.value]), false, true))
      : onPreview(e);
  $("#pdf-output-download").onclick = (e) =>
    operation.value === "stamp"
      ? wrap(async () => {
          const item = outputs.get(+target.value);
          if (item)
            download(
              new Blob([item.bytes], { type: "application/pdf" }),
              item.name,
            );
        })
      : onDownload(e);
  target.onchange = () => {
    $("#pdf-output-download").disabled = !outputs.has(+target.value);
  };
  for (const event of ["input", "change", "click"])
    $("#pdf-pages").addEventListener(event, invalidate);
  $("#pdf-ranges").addEventListener("input", invalidate);
  operation.addEventListener("change", () => {
    updateSources();
    if (operation.value === "stamp")
      uiText(
        $("#pdf-help"),
        uiMsg(
          "Choose up to ten PDFs. Reorder pages, choose the stamp range and preview each separate output.",
        ),
      );
  });
  new MutationObserver(updateSources).observe($("#pdf-pages"), {
    childList: true,
    subtree: true,
  });
  window.addEventListener("workspace-ready", () => {
    const next = api.user?.id || "guest";
    if (owner === next) return;
    owner = next;
    outputRevision++;
    outputs.clear();
    overrides.clear();
    failed.clear();
    results.replaceChildren();
    selectedScope = "all";
    scope.value = "all";
    override.checked = false;
    override.disabled = true;
    global = validateStampRecipe();
    write(global);
  });
  recipeControls(
    host,
    "pdf-toolkit",
    () => {
      flush();
      return global;
    },
    (s) => {
      global = s;
      selectedScope = "all";
      scope.value = "all";
      override.checked = false;
      override.disabled = true;
      overrides.clear();
      write(s);
      invalidate();
    },
    validateStampRecipe,
    () => ({}),
    "stamp",
  );
}
