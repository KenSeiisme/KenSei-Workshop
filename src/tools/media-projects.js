import { api, downloadText } from "./common.js";
import { el, row, field, button } from "./advanced-ui.js";
import { uiMsg, uiText, uiError, uiConfirm, uiAttr } from "../site/ui.js";
import {
  mediaProject,
  readMediaProject,
  boundedProject,
} from "./media-project-core.js";

export function mountMediaProjects(
  parent,
  tool,
  { read, apply, hasContent, isBusy = () => false },
) {
  const identity = () => api.user?.id || "guest";
  const storageKey = () => "kensei-media-project:v1:" + identity() + ":" + tool;
  let current = null,
    expected = null,
    origin = identity(),
    epoch = 0,
    saving = false,
    timer,
    disposed = false,
    attempt = null;
  const panel = el("details", "", { class: "media-project-panel panel" });
  panel.append(el("summary", "Editing projects"));
  const name = el("input", "", {
    maxLength: 100,
    value: "",
    placeholder: "Project name",
  });
  const saved = el("select");
  const note = el(
    "p",
    "Layouts, subtitles and settings only. Select your original media again when reopening.",
    { class: "muted small", role: "status" },
  );
  const run = (label, fn, primary = false) =>
    button(
      label,
      async () => {
        try {
          if (isBusy())
            throw Error(
              "Finish or cancel processing before changing projects.",
            );
          await fn();
        } catch (e) {
          uiText(note, uiError(e));
        }
      },
      primary,
    );
  const refresh = () => {
    const selection = saved.value;
    saved.replaceChildren(
      el("option", "Choose a saved project", { value: "" }),
    );
    for (const item of api
      .items("draft")
      .filter(
        (x) => x.data.tool === tool && x.data.mediaProject?.version === 1,
      )) {
      const option = el("option", "", { value: item.id });
      option.textContent = item.data.name;
      saved.append(option);
    }
    saved.value = current || selection;
  };
  const data = () => ({
    tool,
    name: name.value.trim() || "Untitled media project",
    mediaProject: mediaProject(tool, read()),
  });
  function changed() {
    if (disposed) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (
        window.KenseiTemporaryHandoff ||
        origin !== identity() ||
        !hasContent()
      )
        return;
      try {
        const value = boundedProject(data());
        localStorage.setItem(
          storageKey(),
          JSON.stringify({
            ...value,
            recordId: current,
            baseUpdatedAt: expected,
            savedAt: new Date().toISOString(),
          }),
        );
      } catch (e) {
        uiText(note, uiError(e));
      }
    }, 500);
  }
  async function save(asNew) {
    if (saving) return;
    if (!name.value.trim()) throw Error("Give the project a name.");
    if (origin !== identity() && !asNew)
      throw Error(
        "The account changed. Use Save as new to copy this project explicitly.",
      );
    const value = boundedProject(data()),
      token = epoch,
      owner = identity();
    const signature = JSON.stringify(value);
    if (
      !attempt ||
      attempt.signature !== signature ||
      attempt.owner !== owner ||
      attempt.asNew !== asNew
    )
      attempt = {
        signature,
        owner,
        asNew,
        id: asNew || !current ? crypto.randomUUID() : current,
      };
    saving = true;
    saveButton.disabled = saveAs.disabled = true;
    uiText(note, uiMsg("Saving project…"));
    let saveTimer;
    try {
      const request = api.saveItem(
        "draft",
        value,
        attempt.id,
        asNew ? null : expected,
      );
      const item = await Promise.race([
        request,
        new Promise((_, reject) => {
          saveTimer = setTimeout(
            () =>
              reject(
                Error(
                  "Project save timed out. Your edit is kept; retry or download JSON.",
                ),
              ),
            15000,
          );
        }),
      ]);
      if (token !== epoch || owner !== identity()) return;
      current = item.id;
      expected = item.updated_at;
      origin = owner;
      attempt = null;
      window.KenseiTemporaryHandoff = false;
      const unchanged = JSON.stringify(data()) === signature;
      if (unchanged) name.value = item.data.name;
      uiText(
        note,
        uiMsg(
          !unchanged
            ? "An earlier version was saved. Save again to include your latest edits."
            : owner === "guest"
              ? "Project saved on this device. Original media was not saved."
              : "Private project saved to your account. Original media was not uploaded.",
        ),
      );
      refresh();
      changed();
    } catch (error) {
      if (token !== epoch || owner !== identity()) return;
      throw error;
    } finally {
      clearTimeout(saveTimer);
      saving = false;
      saveButton.disabled = saveAs.disabled = false;
    }
  }
  async function load(value, id = null, updated = null, confirm = true) {
    const project = readMediaProject(value, tool);
    if (
      confirm &&
      hasContent() &&
      !uiConfirm(
        uiMsg(
          "Replace the current editing project? Original files are not saved with projects.",
        ),
      )
    )
      return;
    const token = ++epoch;
    await apply(project.state);
    if (token !== epoch || disposed) return;
    current = id;
    expected = updated;
    origin = identity();
    attempt = null;
    window.KenseiTemporaryHandoff = false;
    name.value = String(value.name || "Untitled media project").slice(0, 100);
    uiText(
      note,
      uiMsg(
        "Project opened. Confirm the missing media slots before preview or export.",
      ),
    );
    refresh();
    changed();
  }
  const saveButton = run("Save project", () => save(false), true),
    saveAs = run("Save as new", () => save(true));
  const importFile = el("input", "", {
    type: "file",
    accept: ".json,application/json",
  });
  importFile.onchange = async () => {
    const file = importFile.files[0];
    importFile.value = "";
    if (!file) return;
    const token = epoch;
    try {
      if (file.size > 6000000) throw Error("Project JSON exceeds 6 MB.");
      const value = JSON.parse(await file.text());
      if (token !== epoch || isBusy()) return;
      await load(value);
    } catch (e) {
      uiText(note, uiError(e));
    }
  };
  const recover = run("Continue local project", async () => {
    const raw = localStorage.getItem(storageKey());
    if (!raw) throw Error("No local project is available for this identity.");
    const value = JSON.parse(raw);
    await load(value, value.recordId || null, value.baseUpdatedAt || null);
  });
  panel.append(
    field("Project name", name),
    field("Saved projects", saved),
    row(
      saveButton,
      saveAs,
      run("Open project", async () => {
        const item = api
          .items("draft")
          .find(
            (x) =>
              x.id === saved.value &&
              x.data.tool === tool &&
              x.data.mediaProject,
          );
        if (!item)
          throw Error("This project is missing or cannot be accessed.");
        await load(item.data, item.id, item.updated_at);
      }),
      recover,
    ),
    row(
      run("Download project JSON", () =>
        downloadText(
          JSON.stringify(data(), null, 2),
          "kensei-" + tool + "-project.json",
          "application/json",
        ),
      ),
      run("New project", async () => {
        if (
          hasContent() &&
          !uiConfirm(
            uiMsg(
              "Start a new project? Download or save your current project first.",
            ),
          )
        )
          return;
        epoch++;
        await apply(null);
        current = expected = null;
        origin = identity();
        name.value = "";
        refresh();
      }),
    ),
    field("Import project JSON", importFile),
    note,
  );
  parent.append(panel);
  name.oninput = changed;
  let linkedLoaded = false;
  const linked = async () => {
    const id = new URLSearchParams(location.search).get("draft");
    if (!id || linkedLoaded) return;
    const item = api
      .items("draft")
      .find((x) => x.id === id && x.data.tool === tool && x.data.mediaProject);
    if (item) {
      linkedLoaded = true;
      try {
        await load(item.data, item.id, item.updated_at, false);
      } catch (e) {
        uiText(note, uiError(e));
      }
    }
  };
  let seen = identity();
  const identityReady = () => {
    if (seen !== identity()) {
      seen = identity();
      epoch++;
      current = expected = null;
      attempt = null;
      if (!hasContent()) origin = identity();
      clearTimeout(timer);
      uiText(
        note,
        uiMsg(
          "The account changed. Use Save as new to copy this project explicitly.",
        ),
      );
    }
    refresh();
    linked();
  };
  window.addEventListener("workspace-ready", identityReady);
  window.addEventListener("auth-identity-change", identityReady);
  window.addEventListener("workspace-items-change", refresh);
  window.addEventListener("pagehide", (event) => {
    clearTimeout(timer);
    if (!event.persisted) {
      disposed = true;
      epoch++;
    }
  });
  uiAttr(panel, "aria-label", uiMsg("Editing projects"));
  refresh();
  queueMicrotask(linked);
  return { changed, panel, load, refresh };
}
