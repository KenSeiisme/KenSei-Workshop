import { mountSubtitleEditing } from "./subtitle-edit-workspace.js";
import { editHistory } from "./video-mix.js";
import { $, status, downloadText } from "./common.js";
import {
  parseSubtitles,
  serialize,
  timestamp,
  formatTime,
  validateCue,
  shiftCues,
} from "./subtitle-core.js";
import { uiMsg, uiJoin, uiError, uiText, uiConfirm } from "../site/ui.js";

let cues = [],
  selected = null,
  page = 0,
  url = null,
  dirty = false,
  expectedSlot = null,
  sourceRevision = 0,
  baseline = [],
  restoring = false;
const history = editHistory();
const video = $("#sub-video"),
  pageSize = 50;
function draw() {
  if (JSON.stringify(cues) !== JSON.stringify(baseline)) {
    if (!restoring) history.push(baseline);
    baseline = structuredClone(cues);
  }
  window.dispatchEvent(new Event("subtitle-changed"));
  window.dispatchEvent(new Event("tool-content-changed"));
  const list = $("#sub-list");
  list.replaceChildren();
  const sorted = [...cues].sort((a, b) => a.start - b.start);
  for (const c of sorted.slice(page * pageSize, (page + 1) * pageSize)) {
    const b = document.createElement("button");
    b.className = "saved-row sub-cue";
    uiText(b, formatTime(c.start) + " → " + formatTime(c.end) + " · " + c.text);
    b.dataset.cueId = c.id;
    b.setAttribute("aria-current", String(selected === c.id));
    b.onclick = () => {
      document
        .querySelectorAll(".sub-cue")
        .forEach((n) => n.setAttribute("aria-current", String(n === b)));
      selected = c.id;
      $("#sub-start").value = formatTime(c.start);
      $("#sub-end").value = formatTime(c.end);
      $("#sub-text").value = c.text;
      if (url) video.currentTime = c.start / 1000;
    };
    list.append(b);
  }
  uiText(
    $("#sub-page"),
    uiJoin([
      page +
        1 +
        " / " +
        Math.max(1, Math.ceil(cues.length / pageSize)) +
        " · " +
        cues.length,
      uiMsg(" cues"),
    ]),
  );
  $("#sub-prev").disabled = page === 0;
  $("#sub-next").disabled = (page + 1) * pageSize >= cues.length;
  $("#sub-download").disabled = !cues.length;
  const overlap = sorted.some((c, i) => i > 0 && c.start < sorted[i - 1].end);
  uiText(
    $("#sub-warning"),
    overlap
      ? uiMsg(
          "Some cues overlap. This can be intentional; export is still available.",
        )
      : "",
  );
  overlay();
}
function overlay() {
  const now = video.currentTime * 1000;
  uiText(
    $("#sub-overlay"),
    cues
      .filter((c) => c.start <= now && c.end > now)
      .map((c) => c.text)
      .join("\n"),
  );
}
$("#sub-file").onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  try {
    if (file.size > 5000000) throw Error("Subtitle file exceeds 5 MB.");
    const text = new TextDecoder("utf-8", { fatal: true }).decode(
        await file.arrayBuffer(),
      ),
      next = parseSubtitles(text);
    cues = next;
    selected = null;
    page = 0;
    dirty = false;
    draw();
    status(
      uiMsg("Subtitles loaded. Edits stay on this page; download your result."),
    );
  } catch (e) {
    status(
      e instanceof TypeError
        ? uiMsg("Use a valid UTF-8 subtitle file.")
        : uiError(e),
      true,
    );
  }
};
$("#sub-save").onclick = () => {
  try {
    const c = validateCue({
      id: selected || crypto.randomUUID(),
      start: timestamp($("#sub-start").value),
      end: timestamp($("#sub-end").value),
      text: $("#sub-text").value,
    });
    if (!selected && cues.length >= 5000)
      throw Error("Use at most 5,000 cues.");
    const next = cues.filter((x) => x.id !== c.id).concat(c);
    serialize(next, "vtt");
    cues = next;
    selected = c.id;
    dirty = true;
    draw();
    status(uiMsg("Cue updated. Download to keep your changes."));
  } catch (e) {
    status(uiError(e), true);
  }
};
$("#sub-new").onclick = () => {
  selected = null;
  $("#sub-start").value = formatTime(Math.round(video.currentTime * 1000) || 0);
  $("#sub-end").value = formatTime(
    (Math.round(video.currentTime * 1000) || 0) + 2000,
  );
  $("#sub-text").value = "";
  $("#sub-text").focus();
};
$("#sub-delete").onclick = () => {
  if (!selected) return;
  cues = cues.filter((c) => c.id !== selected);
  selected = null;
  page = Math.min(page, Math.max(0, Math.ceil(cues.length / pageSize) - 1));
  dirty = true;
  draw();
  status(uiMsg("Cue removed."));
};
$("#sub-shift").onclick = () => {
  try {
    cues = shiftCues(cues, Number($("#sub-offset").value));
    dirty = true;
    draw();
    status(
      uiJoin([
        uiMsg("Timing shifted by "),
        $("#sub-offset").value,
        uiMsg(" ms."),
      ]),
    );
  } catch (e) {
    status(uiError(e), true);
  }
};
$("#sub-download").onclick = () => {
  try {
    const f = $("#sub-format").value;
    downloadText(
      serialize(cues, f),
      "kensei-subtitles." + f,
      f === "vtt" ? "text/vtt;charset=utf-8" : "text/plain;charset=utf-8",
    );
    dirty = false;
    status(uiMsg("Subtitle download ready."));
  } catch (e) {
    status(uiError(e), true);
  }
};
$("#sub-prev").onclick = () => {
  page--;
  draw();
};
$("#sub-next").onclick = () => {
  page++;
  draw();
};
let videoFile = null;
function showVideo(file, nextUrl = URL.createObjectURL(file)) {
  sourceRevision++;
  expectedSlot = null;
  videoFile = file;
  window.dispatchEvent(new Event("tool-content-changed"));
  if (url) URL.revokeObjectURL(url);
  url = nextUrl;
  video.src = url;
  video.hidden = false;
  video.load();
  status(
    uiMsg("Local video ready. Browser codec support determines playback."),
  );
}
$("#sub-video-file").onchange = async (event) => {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  if (file.size > 500000000)
    return status(uiMsg("Choose a video no larger than 500 MB."), true);
  try {
    await receiveVideo(file, () => true);
  } catch (e) {
    status(uiError(e), true);
  }
};

async function receiveVideo(file, current) {
  const revision = ++sourceRevision;
  const candidate = URL.createObjectURL(file);
  const probe = document.createElement("video");
  let committed = false,
    timer;
  try {
    await new Promise((resolve, reject) => {
      const unavailable = () =>
        reject(Error("This browser could not open the received video."));
      probe.preload = "metadata";
      probe.onloadedmetadata = resolve;
      probe.onerror = unavailable;
      timer = setTimeout(unavailable, 10000);
      probe.src = candidate;
    });
    if (!current() || revision !== sourceRevision) return false;
    if (expectedSlot) {
      if (
        expectedSlot.duration > 0 &&
        (!Number.isFinite(probe.duration) ||
          probe.duration * 1000 + 1 < expectedSlot.duration)
      )
        throw Error("Confirm a source mapping that covers every clip range.");
      if (
        !uiConfirm(
          uiMsg("Use {0} for media slot {1}?", [file.name, expectedSlot.name]),
        )
      )
        return false;
    }
    showVideo(file, candidate);
    committed = true;
  } finally {
    clearTimeout(timer);
    probe.onloadedmetadata = probe.onerror = null;
    probe.removeAttribute("src");
    probe.load();
    if (!committed) URL.revokeObjectURL(candidate);
  }
}
video.ontimeupdate = overlay;
video.onerror = () =>
  video.getAttribute("src") &&
  status(
    uiMsg(
      "This video format cannot play here. Subtitle editing and downloads remain available.",
    ),
    true,
  );
window.addEventListener("beforeunload", (e) => {
  if (dirty) {
    e.preventDefault();
    e.returnValue = "";
  }
});
window.addEventListener("pagehide", () => {
  video.pause();
});
draw();

export function recoveryData() {
  return cues.length ? serialize(cues, "vtt") : "";
}
export function restoreRecovery(text) {
  if (typeof text !== "string") throw Error("Invalid subtitle recovery copy.");
  const next = text ? parseSubtitles(text) : [];
  cues = next;
  selected = null;
  page = 0;
  dirty = true;
  draw();
}

window.KenseiAdvancedContexts ||= {};
window.KenseiAdvancedContexts["subtitle-studio"] = {
  receiveVideo,
  get selected() {
    return selected;
  },
  get canUndo() {
    return history.canUndo;
  },
  get canRedo() {
    return history.canRedo;
  },
  undo() {
    const saved = history.undo(structuredClone(cues));
    if (!saved) return;
    restoring = true;
    cues = saved;
    selected = null;
    page = 0;
    dirty = true;
    draw();
    restoring = false;
  },
  redo() {
    const saved = history.redo(structuredClone(cues));
    if (!saved) return;
    restoring = true;
    cues = saved;
    selected = null;
    page = 0;
    dirty = true;
    draw();
    restoring = false;
  },
  get missingSlot() {
    return expectedSlot;
  },
  restoreProject(state) {
    sourceRevision++;
    video.pause();
    video.removeAttribute("src");
    video.load();
    video.hidden = true;
    if (url) URL.revokeObjectURL(url);
    url = null;
    videoFile = null;
    expectedSlot = state?.slots[0] || null;
    while (history.canUndo) history.trim();
    while (history.canRedo) history.trim();
    restoring = true;
    cues = state?.cues || [];
    selected = null;
    page = 0;
    dirty = !!cues.length;
    draw();
    restoring = false;
  },
  get videoFile() {
    return videoFile;
  },
  get cues() {
    return cues;
  },
  replace(next) {
    if (next.length > 5000) throw Error("Use at most 5,000 cues.");
    serialize(next, "vtt");
    cues = next;
    selected = null;
    page = 0;
    dirty = true;
    draw();
  },
};

mountSubtitleEditing(
  document.querySelector("[data-tool]"),
  window.KenseiAdvancedContexts["subtitle-studio"],
);
