import assert from "node:assert/strict";
import {
  makeTimeline,
  timelinePosition,
  timelineCues,
  timelineCut,
  cutClips,
} from "../../src/tools/video-timeline.js";
import { makeAssembly, layersAt } from "../../src/tools/video-assembly.js";
import {
  cutBlack,
  pictureOpacity,
  voiceRanges,
  duckGain,
  duckSettings,
} from "../../src/tools/media-edit-core.js";
import {
  mediaProject,
  readMediaProject,
  boundedProject,
  projectBytes,
} from "../../src/tools/media-project-core.js";
const assets = {
  a: {
    duration: 2000,
    cues: [{ id: "cue", start: 200, end: 1800, text: "字幕" }],
    hasAudio: true,
  },
};
for (const rate of [0.5, 1, 2]) {
  const clips = [{ id: "clip", source: "a", start: 0, end: 2000, rate }],
    plan = makeTimeline(clips, assets, true);
  assert.equal(plan.duration, 2000 / rate);
  assert.equal(timelinePosition(plan, 15).sourceMs, 500 * rate);
  assert.deepEqual(timelineCues(plan, assets), [
    {
      start: Math.round(200 / rate),
      end: Math.round(1800 / rate),
      text: "字幕",
    },
  ]);
  const halves = cutClips(clips, timelineCut(plan, plan.frames / 2), "right");
  assert.equal(makeTimeline(halves, assets, true).frames, plan.frames);
}
assert.throws(
  () =>
    makeTimeline([{ source: "a", start: 0, end: 2000, rate: 1.03 }], assets),
  /0.05/,
);
assert.throws(
  () =>
    makeTimeline([{ source: "a", start: 0, end: 2000, rate: 0.01 }], assets),
  /speed/,
);
assert.throws(
  () =>
    makeTimeline(
      [{ source: "a", start: 0, end: 600000, rate: 0.5 }],
      { a: { duration: 600000 } },
      true,
    ),
  /five minutes/,
);
const clips = [
  { id: "left", source: "a", start: 0, end: 1000, dipMs: 500 },
  { id: "right", source: "a", start: 1000, end: 2000 },
];
const plan = makeTimeline(clips, assets, true);
assert.equal(plan.duration, 2000);
assert.equal(cutBlack(plan.segments, 1000), 1);
assert.equal(cutBlack(plan.segments, 750), 0);
assert.equal(cutBlack(plan.segments, 1125), 0.5);
assert.equal(pictureOpacity({ ...clips[0], fadeInMs: 200 }, 100), 0.5);
assert.throws(
  () =>
    makeTimeline(
      [{ ...clips[0], end: 100, dipMs: 500 }, clips[1]],
      assets,
      true,
    ),
  /adjacent/,
);
const layered = makeAssembly(
  clips,
  assets,
  [{ id: "v1", kind: "video" }],
  [
    {
      id: "overlay",
      source: "a",
      lane: "v1",
      at: 0,
      start: 0,
      end: 2000,
      rate: 2,
      volume: 100,
    },
  ],
);
assert.equal(layersAt(layered, 15)[1].sourceMs, 1000);
const ranges = voiceRanges([
  [1, 2],
  [1.5, 3],
  [1, 2],
]);
assert.deepEqual(ranges, [[1, 3]]);
const duck = duckSettings({ enabled: true, reductionDb: 12 });
assert.equal(duckGain(0.9, ranges, duck), 1);
assert.ok(Math.abs(duckGain(2, ranges, duck) - 10 ** (-12 / 20)) < 1e-9);
assert.equal(duckGain(3.25, ranges, duck), 1);
assert.equal(duckGain(2, ranges, { ...duck, enabled: false }), 1);
const state = {
  slots: [
    {
      id: "a",
      name: "source.webm",
      size: 500,
      duration: 2000,
      kind: "video",
      hasAudio: true,
      url: "blob:secret",
      file: "data:secret",
      cues: [
        { id: "cue", start: 0, end: 1000, text: "原文", secret: "data:secret" },
      ],
    },
  ],
  clips,
  tracks: [{ id: 1, kind: "audio" }],
  audioClips: [],
  settings: { fps: 60 },
  levels: { 0: { volume: 100, role: "voice" } },
  duck,
};
const project = mediaProject("video-studio", state),
  json = JSON.stringify(project);
assert.ok(!json.includes("secret"));
assert.equal(project.state.settings.fps, 60);
assert.equal(project.state.levels[0].role, "voice");
assert.deepEqual(readMediaProject(JSON.parse(json), "video-studio"), project);
assert.throws(() => readMediaProject(project, "audio-studio"), /compatible/);
assert.throws(
  () =>
    mediaProject("video-studio", {
      ...state,
      clips: [{ ...clips[0], source: "missing" }],
    }),
  /mapping/,
);
const oversized = mediaProject("subtitle-studio", {
  cues: Array.from({ length: 5000 }, (_, i) => ({
    id: "cue" + i,
    start: i * 1000,
    end: i * 1000 + 900,
    text: "繁體中文內容".repeat(20),
  })),
});
assert.ok(projectBytes(oversized) > 400000);
assert.throws(() => boundedProject(oversized), /400 KB/);
assert.equal(oversized.state.cues.length, 5000);
console.log(
  "PASS rate mapping, subtitles/cuts, fixed-duration black fades, ducking, project whitelist and oversize retention",
);

assert.throws(
  () =>
    mediaProject("subtitle-studio", {
      slots: [state.slots[0], { ...state.slots[0], id: "b" }],
      cues: [],
    }),
  /too many/,
);
assert.throws(
  () =>
    mediaProject("video-studio", {
      ...state,
      slots: [{ ...state.slots[0], size: 250000001 }],
    }),
  /budget/,
);
assert.throws(
  () =>
    mediaProject("video-studio", {
      ...state,
      slots: [{ ...state.slots[0], kind: "audio" }],
      clips: [],
      tracks: [{ id: "v1" }],
      audioClips: [
        { id: "v", source: "a", lane: "v1", at: 0, start: 0, end: 1000 },
      ],
    }),
  /video sources/,
);
