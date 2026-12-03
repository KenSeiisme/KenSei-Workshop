import { validateCue } from "./subtitle-core.js";
import { validateMixRecipe } from "./audio-mix-core.js";
import {
  clipRate,
  validateEffects,
  duckSettings,
  soundRole,
} from "./media-edit-core.js";

export const MEDIA_PROJECT_LIMIT = 400000;
export const mediaTools = ["video-studio", "audio-studio", "subtitle-studio"];
const text = (v, max = 500) => (typeof v === "string" ? v.slice(0, max) : "");
const num = (v, min, max) => {
  if (!Number.isFinite(v) || v < min || v > max)
    throw Error("The media project contains an invalid range.");
  return v;
};
const list = (v, max) => {
  if (!Array.isArray(v) || v.length > max)
    throw Error("The media project has too many items.");
  return v;
};
const key = (v) => {
  if (typeof v !== "string" || !/^[a-z0-9_-]{1,128}$/i.test(v))
    throw Error("Invalid media slot or clip identifier.");
  return v;
};
const lane = (v) => {
  if (Number.isInteger(v) && v >= 1 && v <= 6) return v;
  if (/^(v[12]|s[1-4])$/.test(v)) return v;
  throw Error("Invalid media track.");
};
const cleanCue = (c, i) =>
  validateCue({
    id: key(c.id || "cue_" + i),
    start: c.start,
    end: c.end,
    text: c.text,
  });
export function sourceSlot(s, id) {
  return {
    id: key(String(id)),
    name: text(s.file?.name ?? s.name),
    size: num(s.file?.size ?? s.size ?? 0, 0, 500000000),
    duration: num(s.duration ?? 0, 0, 36000000),
    kind: s.kind === "audio" ? "audio" : "video",
    width: num(s.width ?? 0, 0, 16384),
    height: num(s.height ?? 0, 0, 16384),
    hasAudio: !!s.hasAudio,
    frameRate: num(s.frameRate ?? 0, 0, 1000),
    cues: list(s.cues || [], 5000).map(cleanCue),
  };
}
function videoClip(c, slots, positioned) {
  const isCaption = positioned && String(c.lane).startsWith("s");
  const clean = {
    id: key(c.id),
    start: num(c.start, 0, 600000),
    end: num(c.end, 0, 600000),
  };
  if (clean.end <= clean.start)
    throw Error("Each clip needs a valid source range.");
  if (positioned) {
    clean.lane = lane(c.lane);
    clean.at = num(c.at, 0, 9000);
  }
  if (isCaption)
    return {
      ...clean,
      text: validateCue({ start: 0, end: 1, text: c.text }).text,
    };
  clean.source = key(c.source);
  const slot = slots.find((s) => s.id === clean.source);
  if (!slot || clean.end > slot.duration + 0.01)
    throw Error("Confirm a source mapping that covers every clip range.");
  if ((!positioned || String(c.lane).startsWith("v")) && slot.kind !== "video")
    throw Error("The main video track needs video sources.");
  clean.rate = clipRate(c);
  for (const k of ["fadeInMs", "fadeOutMs", "dipMs"])
    clean[k] = num(c[k] ?? 0, 0, 2000);
  validateEffects(clean);
  if (positioned) {
    clean.volume = num(c.volume ?? 100, 0, 100);
    clean.full = !!c.full;
    if (c.box)
      clean.box = {
        x: num(c.box.x, 0, 1),
        y: num(c.box.y, 0, 1),
        size: num(c.box.size, 0.15, 1),
      };
  }
  return clean;
}
export function cleanMediaState(tool, state) {
  if (!mediaTools.includes(tool) || !state || typeof state !== "object")
    throw Error("This media project is not compatible with this tool.");
  const slots = list(
    state.slots || [],
    tool === "audio-studio" ? 10 : tool === "subtitle-studio" ? 1 : 12,
  ).map((s, i) => sourceSlot(s, s.id ?? String(i)));
  if (new Set(slots.map((s) => s.id)).size !== slots.length)
    throw Error("Media slot identifiers must be unique.");
  if (
    tool === "video-studio" &&
    (slots.filter((s) => s.kind === "video").length > 6 ||
      slots.filter((s) => s.kind === "audio").length > 6 ||
      slots.some((s) => s.size > 250000000 || s.duration > 600000) ||
      slots.reduce((n, s) => n + s.size, 0) > 500000000)
  )
    throw Error("Video sources exceed the file, duration or combined budget.");
  if (
    tool === "audio-studio" &&
    (slots.some((s) => s.kind !== "audio") ||
      slots.reduce((n, s) => n + s.size, 0) > 50000000 ||
      slots.reduce((n, s) => n + s.duration, 0) > 300000)
  )
    throw Error("Audio sources exceed the file or duration budget.");
  if (tool === "subtitle-studio")
    return {
      slots,
      cues: list(state.cues || [], 5000).map(cleanCue),
    };
  if (tool === "audio-studio") {
    const mix = validateMixRecipe(state.mix);
    if (
      mix.clips.some(
        (c) => !slots[c.slot] || c.end > slots[c.slot].duration / 1000 + 0.001,
      )
    )
      throw Error("Confirm a source mapping that covers every clip range.");
    return { slots, mix, duck: duckSettings(state.duck || mix.duck) };
  }
  const clips = list(state.clips || [], 12).map((c) =>
    videoClip(c, slots, false),
  );
  const tracks = list(state.tracks || [], 12).map((t) => ({
    id: lane(t.id),
    kind: String(t.id).startsWith("v")
      ? "video"
      : String(t.id).startsWith("s")
        ? "captions"
        : "audio",
    name: text(t.name, 50),
    language: text(t.language, 32),
    hidden: !!t.hidden,
  }));
  if (new Set(tracks.map((t) => t.id)).size !== tracks.length)
    throw Error("Media track identifiers must be unique.");
  const positioned = list(state.audioClips || [], 5200).map((c) =>
    videoClip(c, slots, true),
  );
  if (positioned.some((c) => !tracks.some((t) => t.id === c.lane)))
    throw Error("A clip references a missing track.");
  for (const t of tracks)
    if (
      positioned.filter((c) => c.lane === t.id).length >
      (t.kind === "captions" ? 5000 : 12)
    )
      throw Error("The media project has too many items.");
  if (
    new Set([...clips, ...positioned].map((c) => c.id)).size !==
    clips.length + positioned.length
  )
    throw Error("Clip identifiers must be unique.");
  const levels = {};
  for (const id of [
    0,
    ...tracks.filter((t) => t.kind !== "captions").map((t) => t.id),
  ]) {
    const v = state.levels?.[id] || {
      volume: 100,
      muted: String(id).startsWith("v"),
    };
    levels[id] = {
      volume: num(v.volume, 0, 100),
      muted: !!v.muted,
      role: soundRole(v.role),
    };
  }
  const choices = (v) =>
    list(v || [], 2).map((id) =>
      id === "source"
        ? id
        : tracks.some((t) => t.id === id && t.kind === "captions")
          ? id
          : "",
    );
  const settings = state.settings || {};
  return {
    slots,
    clips,
    audioClips: positioned,
    tracks,
    levels,
    duck: duckSettings(state.duck),
    previewCaptions: choices(state.previewCaptions),
    burnCaptions: choices(state.burnCaptions),
    cursor: num(state.cursor ?? 0, 0, 9000),
    settings: {
      resolution: ["720", "1080", "1440"].includes(String(settings.resolution))
        ? String(settings.resolution)
        : "720",
      quality: ["low", "standard", "high"].includes(settings.quality)
        ? settings.quality
        : "standard",
      orientation:
        settings.orientation === "portrait" ? "portrait" : "landscape",
      fps: settings.fps === 60 ? 60 : 30,
      format: settings.format === "mp4" ? "mp4" : "webm",
    },
  };
}
export function mediaProject(tool, state) {
  return { version: 1, tool, state: cleanMediaState(tool, state) };
}
export function readMediaProject(value, tool) {
  const p = value.mediaProject || value;
  if (p.version !== 1 || p.tool !== tool)
    throw Error("This media project is not compatible with this tool.");
  return mediaProject(tool, p.state);
}
export const projectBytes = (value) =>
  new TextEncoder().encode(JSON.stringify(value)).length;
export function boundedProject(value) {
  if (projectBytes(value) > MEDIA_PROJECT_LIMIT)
    throw Error(
      "Project exceeds 400 KB. Keep editing or download a JSON backup; nothing was truncated.",
    );
  return value;
}
