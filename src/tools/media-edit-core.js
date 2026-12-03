// 預覽與匯出共用時間／增益計算，避免編輯器與成品各用一套規則。
export function clipRate(clip) {
  const rate = clip.rate ?? 1;
  if (
    !Number.isFinite(rate) ||
    rate < 0.5 ||
    rate > 2 ||
    Math.abs(rate * 20 - Math.round(rate * 20)) > 1e-6
  )
    throw Error("Use a speed from 0.5 to 2 in steps of 0.05.");
  return rate;
}
export const clipDuration = (clip) => (clip.end - clip.start) / clipRate(clip);
export function validateEffects(clip) {
  const duration = clipDuration(clip);
  for (const key of ["fadeInMs", "fadeOutMs", "dipMs"]) {
    const value = clip[key] ?? 0;
    if (
      !Number.isFinite(value) ||
      value < 0 ||
      value > 2000 ||
      (key !== "dipMs" && value > duration / 2 + 0.001)
    )
      throw Error(
        "Fades must be at most two seconds and fit within half the clip.",
      );
  }
  return clip;
}
export function pictureOpacity(clip, elapsedMs) {
  const duration = clipDuration(clip);
  return Math.max(
    0,
    Math.min(
      1,
      clip.fadeInMs ? elapsedMs / clip.fadeInMs : 1,
      clip.fadeOutMs ? (duration - elapsedMs) / clip.fadeOutMs : 1,
    ),
  );
}
export function cutBlack(segments, timeMs) {
  let opacity = 0;
  for (let i = 0; i < segments.length - 1; i++) {
    const a = segments[i],
      b = segments[i + 1],
      ms = a.dipMs || 0;
    if (!ms) continue;
    const left = (a.frames * 1000) / 30,
      right = (b.frames * 1000) / 30;
    if (ms > Math.min(left, right) + 0.01)
      throw Error(
        "Shorten the fade-black transition to fit the adjacent clips.",
      );
    const cut = (b.firstFrame * 1000) / 30;
    opacity = Math.max(opacity, 1 - Math.abs(timeMs - cut) / (ms / 2));
  }
  return Math.max(0, Math.min(1, opacity));
}
export const soundRole = (role) =>
  ["voice", "music"].includes(role) ? role : "normal";
export function duckSettings(value = {}) {
  const reductionDb = value.reductionDb ?? 12;
  if (!Number.isFinite(reductionDb) || reductionDb < 6 || reductionDb > 24)
    throw Error("Music reduction must be between 6 and 24 dB.");
  return { enabled: !!value.enabled, reductionDb };
}
export function voiceRanges(ranges) {
  const sorted = ranges
    .filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b) && b > a)
    .map((r) => [...r])
    .sort((a, b) => a[0] - b[0]);
  const result = [];
  for (const r of sorted) {
    const last = result.at(-1);
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else result.push(r);
  }
  return result;
}
export function duckGain(time, ranges, settings) {
  if (!settings?.enabled) return 1;
  const target = 10 ** (-settings.reductionDb / 20);
  let gain = 1;
  for (const [start, end] of ranges) {
    if (time < start - 0.08) break;
    if (time > end + 0.25) continue;
    const strength =
      time < start
        ? (time - start + 0.08) / 0.08
        : time <= end
          ? 1
          : 1 - (time - end) / 0.25;
    gain = Math.min(
      gain,
      1 - Math.max(0, Math.min(1, strength)) * (1 - target),
    );
  }
  return gain;
}
