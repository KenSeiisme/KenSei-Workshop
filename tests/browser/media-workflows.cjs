const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require("../support/browser.cjs");
const base = process.env.TEST_BASE_URL || "http://127.0.0.1:8790";
const artifact = path.resolve(
  process.env.WORKSHOP_BROWSER_ARTIFACTS || "_qa/media-workflows",
  process.env.WORKSHOP_BROWSER_ENGINE || "chromium",
);
function tone(name, hz, seconds = 3) {
  const rate = 44100,
    n = rate * seconds,
    b = Buffer.alloc(44 + n * 2);
  b.write("RIFF");
  b.writeUInt32LE(b.length - 8, 4);
  b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36);
  b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++)
    b.writeInt16LE(
      Math.round(8000 * Math.sin((i * 2 * Math.PI * hz) / rate)),
      44 + i * 2,
    );
  return { name, mimeType: "audio/wav", buffer: b };
}
(async () => {
  await fs.mkdir(artifact, { recursive: true });
  const browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || "msedge",
    headless: true,
  });
  const c = await browser.newContext({
      acceptDownloads: true,
      viewport: { width: 1440, height: 1000 },
    }),
    p = await c.newPage(),
    errors = [],
    uploads = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("dialog", (d) => d.accept());
  await c.route("**/config.js", (r) =>
    r.fulfill({
      contentType: "application/javascript",
      body: "window.KENSEI_CONFIG={};",
    }),
  );
  c.on("request", (r) => {
    if (["POST", "PUT", "PATCH"].includes(r.method())) uploads.push(r.url());
  });
  const open = async (slug) => {
    await p.goto(base + "/tools/" + slug + "/");
    await p.waitForSelector('[data-ready="true"]');
  };
  const dl = async (fn) => {
    const wait = p.waitForEvent("download", { timeout: 90000 });
    await fn();
    return fs.readFile(await (await wait).path());
  };
  const expandProjects = () =>
    p.locator(".media-project-panel").evaluate((n) => (n.open = true));
  const saveProject = async (name) => {
    await expandProjects();
    await p.getByLabel("Project name", { exact: true }).fill(name);
    await p.getByRole("button", { name: "Save project", exact: true }).click();
    await p
      .locator(".media-project-panel [role=status]")
      .filter({ hasText: "Project saved on this device" })
      .waitFor();
  };
  try {
    await open("video-studio");
    const generated = await p.evaluate(async () => {
      const m = await import("/vendor/mediabunny-video-1.66.1.mjs");
      if (
        !(await m.canEncodeVideo("vp8", { width: 160, height: 96 })) ||
        !(await m.canEncodeAudio("opus"))
      )
        return null;
      const target = new m.BufferTarget(),
        o = new m.Output({ format: new m.WebMOutputFormat(), target });
      const canvas = document.createElement("canvas");
      canvas.width = 160;
      canvas.height = 96;
      const x = canvas.getContext("2d");
      x.fillStyle = "#e33428";
      x.fillRect(0, 0, 160, 96);
      const video = new m.CanvasSource(canvas, {
          codec: "vp8",
          bitrate: 200000,
        }),
        audio = new m.AudioSampleSource({ codec: "opus", bitrate: 64000 });
      o.addVideoTrack(video, { frameRate: 30 });
      o.addAudioTrack(audio);
      await o.start();
      await Promise.all([
        (async () => {
          for (let i = 0; i < 60; i++) await video.add(i / 30, 1 / 30);
        })(),
        (async () => {
          const sample = new m.AudioSample({
            data: Float32Array.from(
              { length: 96000 },
              (_, i) => 0.25 * Math.sin((i * 2 * Math.PI * 440) / 48000),
            ),
            format: "f32-planar",
            sampleRate: 48000,
            numberOfChannels: 1,
            timestamp: 0,
          });
          await audio.add(sample);
          sample.close();
        })(),
      ]);
      await o.finalize();
      return Array.from(new Uint8Array(target.buffer));
    });
    const source = generated
      ? {
          name: "tone.webm",
          mimeType: "video/webm",
          buffer: Buffer.from(generated),
        }
      : {
          name: "fixture.mp4",
          mimeType: "video/mp4",
          buffer: await fs.readFile(
            path.join(__dirname, "../support/fixtures/video-timeline.mp4"),
          ),
        };
    await p.setInputFiles("#video-sources", [
      source,
      { ...source, name: "second." + (generated ? "webm" : "mp4") },
    ]);
    await p.locator("#video-lane .video-track-clip").last().waitFor();
    if (generated)
      for (let i = 0; i < 2; i++) {
        await p.locator("#video-lane .video-clip-body").nth(i).click();
        await p.getByLabel("Clip end (seconds)", { exact: true }).fill("2");
        await p.getByLabel("Clip end (seconds)", { exact: true }).press("Tab");
      }
    await p.locator(".video-sources-panel").evaluate((n) => (n.open = true));
    await p
      .locator("#video-source-list input[type=file]")
      .first()
      .setInputFiles({
        name: "captions.srt",
        mimeType: "application/x-subrip",
        buffer: Buffer.from("1\n00:00:00,500 --> 00:00:01,500\n字幕\n"),
      });
    await p.getByText("1 subtitle cues", { exact: true }).waitFor();
    await p.locator("#video-lane .video-clip-body").first().click();
    await p.getByLabel("Playback speed", { exact: true }).fill("2");
    await p.getByLabel("Playback speed", { exact: true }).press("Tab");
    if (generated)
      assert.match(await p.textContent("#video-duration"), /3.00 seconds/);
    const subtitles = await dl(() => p.click("#video-srt"));
    assert.match(
      subtitles.toString(),
      generated
        ? /00:00:00,250 --> 00:00:00,750/
        : /00:00:00,250 --> 00:00:00,500/,
    );
    const dip = p.getByLabel("Fade-black at next cut (seconds)", {
      exact: true,
    });
    await dip.fill("0.4");
    await dip.press("Tab");
    const expected = await p.textContent("#video-duration");
    await p.getByLabel("Fade in (seconds)", { exact: true }).fill("0.2");
    await p.getByLabel("Fade in (seconds)", { exact: true }).press("Tab");
    assert.equal(await p.textContent("#video-duration"), expected);
    await saveProject("Video QA");
    const backup = JSON.parse(
      (
        await dl(() =>
          p
            .getByRole("button", { name: "Download project JSON", exact: true })
            .click(),
        )
      ).toString(),
    );
    assert.equal(backup.mediaProject.state.clips[0].rate, 2);
    assert.ok(!JSON.stringify(backup).includes("blob:"));
    assert.ok(!JSON.stringify(backup).includes('"file":'));
    if (generated) {
      await p.selectOption("#video-fps", "60");
      await p.waitForFunction(
        () => !document.querySelector("#video-encode").disabled,
      );
      await p.selectOption("#video-format", "webm");
      await p.click("#video-encode");
      await p.locator("#video-download").waitFor({ timeout: 90000 });
      const bytes = await dl(() => p.click("#video-download"));
      await fs.writeFile(path.join(artifact, "speed.webm"), bytes);
      const decoded = await p.evaluate(async (bytes) => {
        const m = await import("/vendor/mediabunny-video-1.66.1.mjs"),
          input = new m.Input({
            formats: [m.WEBM],
            source: new m.BlobSource(new Blob([new Uint8Array(bytes)])),
          });
        try {
          const vt = await input.getPrimaryVideoTrack(),
            sink = new m.VideoSampleSink(vt),
            canvas = document.createElement("canvas");
          canvas.width = 16;
          canvas.height = 16;
          const x = canvas.getContext("2d");
          const colors = [];
          for (const t of [0.5, 1, 1.5]) {
            const f = await sink.getSample(t);
            f.draw(x, 0, 0, 16, 16);
            colors.push(Array.from(x.getImageData(8, 8, 1, 1).data));
            f.close();
          }
          const at = await input.getPrimaryAudioTrack(),
            audio = new m.AudioSampleSink(at);
          let count = 0,
            last = 0,
            zero = 0,
            seconds = 0;
          for await (const s of audio.samples(0.25, 0.75)) {
            const a = new Float32Array(s.numberOfFrames);
            s.copyTo(a, { planeIndex: 0, format: "f32-planar" });
            for (let i = 0; i < a.length; i++) {
              if (last <= 0 && a[i] > 0) zero++;
              last = a[i];
              count++;
            }
            seconds += a.length / s.sampleRate;
            s.close();
          }
          return {
            duration: await input.computeDuration(),
            colors,
            hz: zero / seconds,
          };
        } finally {
          input.dispose();
        }
      }, Array.from(bytes));
      assert.ok(Math.abs(decoded.duration - 3) < 0.04, JSON.stringify(decoded));
      assert.ok(decoded.colors[0][0] > 100);
      assert.ok(
        Math.max(...decoded.colors[1].slice(0, 3)) < 12,
        JSON.stringify(decoded),
      );
      assert.ok(decoded.hz > 850 && decoded.hz < 910, JSON.stringify(decoded));
      console.log(
        "PASS actual 60fps export: 2x duration/pitch, source captions and fixed-duration fade-black",
      );
    }
    await p.reload();
    await p.waitForSelector('[data-ready="true"]');
    await expandProjects();
    await p
      .getByLabel("Saved projects", { exact: true })
      .selectOption({ label: "Video QA" });
    await p.getByRole("button", { name: "Open project", exact: true }).click();
    assert.equal(await p.locator("#video-encode").isDisabled(), true);
    assert.equal(
      await p.locator("#video-source-list input[type=file]").count(),
      2,
    );
    await p.locator(".video-sources-panel").evaluate((n) => (n.open = true));
    for (let i = 0; i < 2; i++) {
      await p
        .locator("#video-source-list input[type=file]")
        .nth(i)
        .setInputFiles({
          ...source,
          name: i ? "second." + (generated ? "webm" : "mp4") : source.name,
        });
      await p.waitForFunction(
        (i) =>
          document.querySelectorAll(
            '#video-source-list input[accept=".srt,.vtt"]',
          ).length >=
          i + 1,
        i,
      );
    }
    await p.waitForFunction(
      () =>
        document.querySelectorAll(
          '#video-source-list input[accept=".srt,.vtt"]',
        ).length === 2,
    );
    assert.equal(
      await p.getByLabel("Playback speed", { exact: true }).inputValue(),
      "2",
    );
    await p.screenshot({
      path: path.join(artifact, "video-editor.png"),
      fullPage: true,
    });
    console.log(
      "PASS layout-only save, JSON, reload, blocked missing media and explicit source relinking",
    );

    await open("audio-studio");
    await p.getByRole("tab", { name: "Mix", exact: true }).click();
    const audioAvailable = await p.evaluate(
      () =>
        !!(window.AudioContext || window.webkitAudioContext) &&
        !!(window.OfflineAudioContext || window.webkitOfflineAudioContext),
    );
    if (audioAvailable) {
      await p.setInputFiles("#mix-files", [
        tone("music.wav", 330),
        tone("voice.wav", 1200, 1),
      ]);
      await p.locator(".mix-clip").last().waitFor();
      await p
        .locator(".mix-track-settings")
        .evaluateAll((nodes) => nodes.forEach((n) => (n.open = true)));
      await p
        .locator('.mix-track-settings[data-track="0"]')
        .getByLabel("Audio role", { exact: true })
        .selectOption("music");
      await p
        .locator('.mix-track-settings[data-track="1"]')
        .getByLabel("Audio role", { exact: true })
        .selectOption("voice");
      await p.locator('.mix-clip[data-clip="1"]').click();
      const pos = p.getByLabel("Timeline position · seconds", { exact: true });
      await pos.fill("1");
      await pos.press("Tab");
      await p.check("#mix-duck-enabled");
      await p.getByRole("button", { name: "Preview mix", exact: true }).click();
      await p
        .locator("#mix-status")
        .filter({ hasText: "Mix ready. Play or export the rendered result." })
        .waitFor();
      await p.screenshot({
        path: path.join(artifact, "audio-editor.png"),
        fullPage: true,
      });
      const wav = await dl(() =>
        p.getByRole("button", { name: "Export mix", exact: true }).click(),
      );
      const popupWait = p.waitForEvent("popup");
      await p
        .locator("#audio-mix-workspace .handoff-controls > button")
        .click();
      const audioTarget = await popupWait;
      await audioTarget.waitForSelector("#video-source-list .video-item");
      assert.equal(
        await audioTarget.locator("#video-lane .video-track-clip").count(),
        0,
      );
      assert.match(
        await audioTarget.locator("#video-source-list").textContent(),
        /mix\.wav/,
      );
      await p
        .locator("#audio-mix-workspace .handoff-progress")
        .filter({ hasText: "Result received" })
        .waitFor();
      await audioTarget.close();
      console.log(
        "PASS exported Audio → Video transfer adds an asset without inserting a clip",
      );
      const audio = await p.evaluate(async (bytes) => {
        const c = new AudioContext(),
          b = await c.decodeAudioData(new Uint8Array(bytes).buffer);
        try {
          const d = b.getChannelData(0),
            power = (start, end, hz) => {
              let a = 0,
                z = 0,
                n = 0;
              for (
                let i = Math.round(start * b.sampleRate);
                i < Math.round(end * b.sampleRate);
                i++
              ) {
                a += d[i] * Math.cos((2 * Math.PI * hz * i) / b.sampleRate);
                z += d[i] * Math.sin((2 * Math.PI * hz * i) / b.sampleRate);
                n++;
              }
              return (Math.hypot(a, z) * 2) / n;
            };
          return {
            duration: b.duration,
            before: power(0.3, 0.7, 330),
            during: power(1.3, 1.7, 330),
            voice: power(1.3, 1.7, 1200),
          };
        } finally {
          await c.close();
        }
      }, Array.from(wav));
      assert.ok(
        audio.during / audio.before > 0.2 && audio.during / audio.before < 0.3,
        JSON.stringify(audio),
      );
      assert.ok(audio.voice > 0.1, JSON.stringify(audio));
      await p
        .getByLabel("Preview region start (seconds)", { exact: true })
        .fill("0.25");
      await p
        .getByLabel("Preview region end (seconds)", { exact: true })
        .fill("0.65");
      await p.getByLabel("Loop preview region", { exact: true }).check();
      await p.getByRole("button", { name: "Play mix", exact: true }).click();
      await p.waitForTimeout(750);
      const needle = +(await p
        .getByRole("slider", { name: "Audio playhead", exact: true })
        .getAttribute("aria-valuenow"));
      assert.ok(needle >= 0.25 && needle < 0.65, String(needle));
      await p
        .getByRole("button", { name: "Stop playback", exact: true })
        .click();
      await p.locator('.mix-clip[data-clip="0"]').click();
      const playhead = p.getByRole("slider", {
        name: "Audio playhead",
        exact: true,
      });
      await playhead.press("Home");
      for (let i = 0; i < 10; i++) await playhead.press("ArrowRight");
      await p
        .getByRole("button", { name: "Split clip at playhead", exact: true })
        .click();
      assert.equal(await p.locator(".mix-clip").count(), 3);
      await p
        .getByRole("button", { name: "Duplicate clip", exact: true })
        .click();
      assert.equal(await p.locator(".mix-clip").count(), 4);
      await p.getByRole("button", { name: "Undo edit", exact: true }).click();
      assert.equal(await p.locator(".mix-clip").count(), 3);
      await p.getByRole("button", { name: "Redo edit", exact: true }).click();
      assert.equal(await p.locator(".mix-clip").count(), 4);
      await saveProject("Audio QA");
      await p.reload();
      await p.waitForSelector('[data-ready="true"]');
      await p.getByRole("tab", { name: "Mix", exact: true }).click();
      await expandProjects();
      await p
        .getByLabel("Saved projects", { exact: true })
        .selectOption({ label: "Audio QA" });
      await p
        .getByRole("button", { name: "Open project", exact: true })
        .click();
      assert.equal(await p.locator(".mix-clip").count(), 4);
      await p.evaluate(() => {
        const proto = (window.AudioContext || window.webkitAudioContext)
            .prototype,
          decode = proto.decodeAudioData;
        proto.decodeAudioData = function (...args) {
          proto.decodeAudioData = decode;
          const result = decode.apply(this, args);
          return new Promise((resolve, reject) => {
            window.__releaseAudioDecode = () => result.then(resolve, reject);
          });
        };
      });
      await p.setInputFiles("#mix-files", [
        tone("music.wav", 330),
        tone("voice.wav", 1200, 1),
      ]);
      await p.waitForFunction(() => !!window.__releaseAudioDecode);
      assert.equal(
        await p
          .getByRole("button", {
            name: "Confirm audio source mapping",
            exact: true,
          })
          .isDisabled(),
        true,
      );
      await p.getByRole("button", { name: "Preview mix", exact: true }).click();
      assert.match(
        await p.locator("#mix-status").textContent(),
        /Reading audio sources/,
      );
      await p.evaluate(() => __releaseAudioDecode());
      await p
        .locator("#mix-status")
        .filter({ hasText: "Audio sources ready." })
        .waitFor();
      await p
        .getByRole("button", {
          name: "Confirm audio source mapping",
          exact: true,
        })
        .waitFor();
      await p
        .getByRole("button", {
          name: "Confirm audio source mapping",
          exact: true,
        })
        .click();
      await p.getByRole("button", { name: "Preview mix", exact: true }).click();
      await p.locator("#mix-status").filter({ hasText: "Mix ready" }).waitFor();
      assert.equal(await p.locator(".mix-clip").count(), 4);
      assert.equal(await p.isChecked("#mix-duck-enabled"), true);
      console.log(
        "PASS Audio region loop, keyboard playhead, split/duplicate undo/redo and explicit restored-slot mapping",
      );
      console.log(
        "PASS real WAV ducking (-12dB), independent voice, waveform clips and saved mix project",
      );
    }
    await open("subtitle-studio");
    await p.setInputFiles("#sub-file", {
      name: "text.srt",
      mimeType: "application/x-subrip",
      buffer: Buffer.from(
        "1\n00:00:00,200 --> 00:00:01,500\n第一句\n\n2\n00:00:01,600 --> 00:00:01,900\nSecond\n",
      ),
    });
    await p.locator(".sub-cue").first().click();
    await p.getByLabel("Subtitle text", { exact: true }).fill("Changed");
    await p.click("#sub-save");
    await p.getByRole("button", { name: "Undo edit", exact: true }).click();
    assert.match(await p.textContent("#sub-list"), /第一句/);
    await p.getByRole("button", { name: "Redo edit", exact: true }).click();
    assert.match(await p.textContent("#sub-list"), /Changed/);
    await p.setInputFiles("#sub-video-file", source);
    await p.waitForFunction(
      () =>
        document.querySelector("#sub-video").readyState > 0 ||
        document
          .querySelector("#tool-status")
          .textContent.includes("could not open"),
    );
    const nativeVideo = await p
      .locator("#sub-video")
      .evaluate((n) => n.readyState > 0);
    if (nativeVideo) {
      await p
        .getByRole("button", { name: "Load waveform window", exact: true })
        .click();
      await p.waitForFunction(
        () =>
          /Waveform ready|Waveform unavailable/.test(
            document.querySelector(".subtitle-wave-workspace [role=status]")
              .textContent,
          ),
        null,
        { timeout: 20000 },
      );
    } else {
      assert.match(await p.locator("#sub-list").textContent(), /Changed/);
      console.log(
        "CAPABILITY: native video/audio unavailable; subtitle text editing and downloads stay usable",
      );
    }
    await saveProject("Subtitle QA");
    const subProject = JSON.parse(
      (
        await dl(() =>
          p
            .getByRole("button", { name: "Download project JSON", exact: true })
            .click(),
        )
      ).toString(),
    );
    assert.equal(subProject.mediaProject.state.cues.length, 2);
    assert.ok(
      subProject.mediaProject.state.cues.some((c) => c.text === "Changed"),
    );
    console.log(
      "PASS subtitle undo/redo, window waveform with graceful fallback and text-only project backup",
    );
    const popupWait = p.waitForEvent("popup");
    await p
      .locator(".subtitle-wave-workspace .handoff-controls > button")
      .click();
    const captionTarget = await popupWait;
    await captionTarget
      .locator(".video-captions-lane .video-track-clip")
      .first()
      .waitFor();
    assert.equal(
      await captionTarget.locator("#video-lane .video-track-clip").count(),
      0,
    );
    assert.match(
      await captionTarget
        .locator(".video-captions-lane")
        .textContent()
        .catch(() => captionTarget.locator("[data-tool]").textContent()),
      /Changed/,
    );
    await p
      .locator(".subtitle-wave-workspace .handoff-progress")
      .filter({ hasText: "Result received" })
      .waitFor();
    await captionTarget.close();
    console.log(
      "PASS SRT-only transfer creates an independent Video subtitle track",
    );
    for (const slug of ["video-studio", "audio-studio", "subtitle-studio"])
      for (const width of [320, 390, 768, 1440]) {
        await p.setViewportSize({ width, height: 900 });
        await open(slug);
        await p.evaluate(() => KenseiI18n.setLocale("zh-Hant"));
        assert.match(
          await p.locator(".media-project-panel summary").textContent(),
          /剪輯方案/,
        );
        assert.equal(
          await p.evaluate(
            () => document.documentElement.scrollWidth > innerWidth + 1,
          ),
          false,
          slug + " " + width,
        );
      }
    assert.deepEqual(errors, []);
    assert.deepEqual(uploads, []);
    console.log("PASS bilingual responsive projects and zero media uploads");
  } catch (e) {
    console.error(
      "PAGE",
      p.url(),
      "ERRORS",
      errors,
      await p
        .locator("#tool-status")
        .textContent()
        .catch(() => ""),
    );
    await p
      .screenshot({ path: path.join(artifact, "failure.png"), fullPage: true })
      .catch(() => {});
    throw e;
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
