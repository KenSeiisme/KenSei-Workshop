import { el, row, field, button } from "./advanced-ui.js";
import { uiMsg, uiText, uiError } from "../site/ui.js";
import { formatTime, serialize } from "./subtitle-core.js";
import { mountMediaProjects } from "./media-projects.js";
import { sourceSlot } from "./media-project-core.js";
import { sendControl } from "./handoff.js";
import { videoIcon } from "./video-icons.js";

export function mountSubtitleEditing(root, ctx) {
  const panel = el("section", "", { class: "panel subtitle-wave-workspace" });
  const video = document.querySelector("#sub-video");
  const wave = el("canvas", "", {
    width: 900,
    height: 120,
    tabIndex: 0,
    role: "slider",
    "aria-label": "Subtitle waveform playhead",
  });
  const start = el("input", "", { type: "number", min: 0, step: 30, value: 0 });
  const loop = el("input", "", { type: "checkbox" });
  const note = el(
    "p",
    "Choose a video, then load a 30-second waveform window.",
    { class: "muted small", role: "status" },
  );
  let worker,
    revision = 0,
    peaks = null,
    projects;
  const run = (name, fn) =>
    button(name, async () => {
      try {
        await fn();
      } catch (e) {
        uiText(note, uiError(e));
      }
    });
  const undo = videoIcon(
    run("Undo edit", () => ctx.undo()),
    "undo",
    "Undo edit",
  );
  const redo = videoIcon(
    run("Redo edit", () => ctx.redo()),
    "redo",
    "Redo edit",
  );
  const load = run("Load waveform window", () => {
    if (!ctx.videoFile)
      throw Error("Choose a video before loading its waveform.");
    const first = start.valueAsNumber;
    if (
      !Number.isFinite(first) ||
      first < 0 ||
      (Number.isFinite(video.duration) && first >= video.duration)
    )
      throw Error("Choose a waveform window inside the video.");
    worker?.terminate();
    const token = ++revision,
      file = ctx.videoFile;
    worker = new Worker("/tool-scripts/video-export-worker.js", {
      type: "module",
    });
    uiText(note, uiMsg("Reading the visible waveform window…"));
    const timeout = setTimeout(() => {
      if (token === revision) {
        worker?.terminate();
        worker = null;
        uiText(
          note,
          uiMsg(
            "Waveform unavailable. Subtitle editing and timing remain available.",
          ),
        );
      }
    }, 15000);
    worker.onmessage = ({ data }) => {
      if (token !== revision || file !== ctx.videoFile) return;
      clearTimeout(timeout);
      worker?.terminate();
      worker = null;
      if (data.type === "waveform") {
        peaks = data.peaks;
        paint();
        uiText(
          note,
          uiMsg(
            "Waveform ready. Drag to seek; original video and subtitles stay unchanged.",
          ),
        );
      } else
        uiText(
          note,
          uiMsg(
            "Waveform unavailable. Subtitle editing and timing remain available.",
          ),
        );
    };
    worker.onerror = (e) => {
      e.preventDefault();
      clearTimeout(timeout);
      if (token === revision) {
        worker?.terminate();
        worker = null;
        uiText(
          note,
          uiMsg(
            "Waveform unavailable. Subtitle editing and timing remain available.",
          ),
        );
      }
    };
    worker.postMessage({
      action: "waveform",
      file,
      startSeconds: first,
      windowSeconds: 30,
    });
  });
  function paint() {
    const x = wave.getContext("2d");
    if (!x) return;
    x.clearRect(0, 0, 900, 120);
    x.fillStyle = "#bfa0db";
    for (let i = 0; i < (peaks?.length || 0); i++) {
      const p = peaks[i];
      x.fillRect(
        (i * 900) / peaks.length,
        60 - p * 54,
        Math.max(1, 900 / peaks.length),
        Math.max(1, p * 108),
      );
    }
    x.strokeStyle = "#756781";
    x.fillStyle = "#c9c0cf";
    x.font = "13px system-ui";
    for (let i = 0; i <= 6; i++) {
      const at = i * 150;
      x.beginPath();
      x.moveTo(at, 0);
      x.lineTo(at, 120);
      x.stroke();
      x.fillText(
        (+start.value + i * 5).toFixed(1) + "s",
        Math.min(842, at + 3),
        14,
      );
    }
    const at = ((video.currentTime - Number(start.value)) / 30) * 900;
    x.fillStyle = "#f0badb";
    x.fillRect(at, 0, 2, 120);
    wave.setAttribute("aria-valuemin", start.value);
    wave.setAttribute("aria-valuemax", +start.value + 30);
    wave.setAttribute("aria-valuenow", video.currentTime || 0);
  }
  const seek = (e) => {
    if (!ctx.videoFile) return;
    video.pause();
    const box = wave.getBoundingClientRect();
    video.currentTime = Math.max(
      0,
      Math.min(
        Number.isFinite(video.duration) ? video.duration : Infinity,
        +start.value +
          Math.max(0, Math.min(1, (e.clientX - box.left) / box.width)) * 30,
      ),
    );
    paint();
  };
  wave.onpointerdown = (e) => {
    wave.setPointerCapture(e.pointerId);
    seek(e);
    wave.onpointermove = seek;
  };
  wave.onpointerup = wave.onpointercancel = () => (wave.onpointermove = null);
  wave.onkeydown = (e) => {
    if (
      !["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key) ||
      !ctx.videoFile
    )
      return;
    e.preventDefault();
    video.pause();
    video.currentTime = Math.max(
      0,
      Math.min(
        Number.isFinite(video.duration) ? video.duration : Infinity,
        e.key === "Home"
          ? +start.value
          : e.key === "End"
            ? +start.value + 30
            : video.currentTime + (e.key === "ArrowLeft" ? -0.1 : 0.1),
      ),
    );
    paint();
  };
  const setTime = (which) => {
    document.querySelector(
      which === "start" ? "#sub-start" : "#sub-end",
    ).value = formatTime(Math.round(video.currentTime * 1000));
  };
  panel.append(
    el("h2", "Waveform & timing"),
    row(
      undo,
      redo,
      run("Set start at playhead", () => setTime("start")),
      run("Set end at playhead", () => setTime("end")),
      run("Play selected cue", async () => {
        const cue = ctx.cues.find((c) => c.id === ctx.selected);
        if (!cue || !ctx.videoFile)
          throw Error("Select a cue and choose a video first.");
        cuePlayback = true;
        video.currentTime = cue.start / 1000;
        await video.play();
      }),
    ),
    row(
      field("Waveform window start (seconds)", start),
      load,
      run("Cancel waveform", () => {
        revision++;
        worker?.terminate();
        worker = null;
        uiText(
          note,
          uiMsg("Cancelled. Previous waveform and subtitles are retained."),
        );
      }),
      field("Loop selected cue", loop),
    ),
    wave,
    note,
  );
  root.querySelector(".studio-grid")?.after(panel);
  let cuePlayback = false;
  // Timeupdate shares the video's real clock; no separate playback timer is created.
  video.addEventListener("timeupdate", () => {
    paint();
    const cue = ctx.cues.find((c) => c.id === ctx.selected);
    if (
      cue &&
      cuePlayback &&
      !video.paused &&
      video.currentTime * 1000 >= cue.end
    ) {
      if (loop.checked) video.currentTime = cue.start / 1000;
      else {
        video.pause();
        cuePlayback = false;
      }
    }
  });
  video.addEventListener("loadedmetadata", () => {
    revision++;
    worker?.terminate();
    worker = null;
    peaks = null;
    paint();
  });
  start.onchange = () => {
    revision++;
    worker?.terminate();
    worker = null;
    peaks = null;
    paint();
  };
  sendControl(
    panel,
    () =>
      ctx.cues.length
        ? {
            kind: "files",
            files: [
              new File([serialize(ctx.cues, "srt")], "captions.srt", {
                type: "application/x-subrip",
              }),
            ],
          }
        : null,
    ["video-studio"],
  );
  projects = mountMediaProjects(root, "subtitle-studio", {
    read: () => ({
      slots: ctx.videoFile
        ? [
            sourceSlot(
              {
                file: ctx.videoFile,
                duration: Number.isFinite(video.duration)
                  ? video.duration * 1000
                  : 0,
                kind: "video",
                width: video.videoWidth || 0,
                height: video.videoHeight || 0,
              },
              "video",
            ),
          ]
        : ctx.missingSlot
          ? [ctx.missingSlot]
          : [],
      cues: ctx.cues,
    }),
    hasContent: () =>
      ctx.cues.length > 0 || !!ctx.videoFile || !!ctx.missingSlot,
    apply: async (state) => {
      revision++;
      worker?.terminate();
      worker = null;
      peaks = null;
      ctx.restoreProject(state);
      paint();
    },
  });
  window.addEventListener("subtitle-changed", () => {
    undo.disabled = !ctx.canUndo;
    redo.disabled = !ctx.canRedo;
    projects?.changed();
  });
  undo.disabled = redo.disabled = true;
  paint();
  window.addEventListener("pagehide", () => {
    revision++;
    worker?.terminate();
  });
}
