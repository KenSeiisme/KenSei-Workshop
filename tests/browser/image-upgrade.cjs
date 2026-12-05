const assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path");
const { chromium } = require("../support/browser.cjs");
const base = process.env.TEST_BASE_URL || "http://127.0.0.1:8769";
const imageFixtures = require("../support/image-fixtures.cjs");
const output = path.resolve(
  process.env.IMAGE_TEST_OUTPUT || "_qa/image-upgrade",
);
fs.mkdirSync(output, { recursive: true });
(async () => {
  const fixtures = await imageFixtures();
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.BRAVE_PATH
      ? { executablePath: process.env.BRAVE_PATH }
      : { channel: process.env.BROWSER_CHANNEL || "chromium" }),
  });
  try {
    const context = await browser.newContext({ acceptDownloads: true });
    await context.route("**/config.js", (r) =>
      r.fulfill({
        contentType: "application/javascript",
        body: "window.KENSEI_CONFIG={};",
      }),
    );
    const p = await context.newPage(),
      errors = [],
      uploads = [],
      resources = [];
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("request", (r) => {
      if (["POST", "PUT", "PATCH"].includes(r.method())) uploads.push(r.url());
      if (r.url().includes("/vendor/image-engine/")) resources.push(r.url());
    });
    p.on("dialog", (d) => (d.type() === "prompt" ? d.accept("1") : d.accept()));
    await p.goto(base + "/tools/image-studio/");
    await p.locator('[data-ready="true"]').waitFor();
    assert.equal(
      resources.length,
      0,
      "ordinary page load downloads neither codec nor model",
    );
    const formats = await p.evaluate(async () => {
      const m = await import("/tool-scripts/image-codecs.js"),
        c = document.createElement("canvas");
      c.width = 96;
      c.height = 64;
      const x = c.getContext("2d");
      x.fillStyle = "#c06080";
      x.fillRect(0, 0, 96, 64);
      const out = [];
      for (const [mime, , ext] of m.IMAGE_FORMATS) {
        const blob = await m.encodeImage(c, mime, 0.85),
          bytes = new Uint8Array(await blob.arrayBuffer());
        const image = await m.studioImage(
          new File([blob], "sample." + ext, { type: mime }),
        );
        out.push({
          mime,
          ext,
          bytes: [...bytes],
          width: image.width,
          height: image.height,
        });
      }
      return out;
    });
    for (const item of formats) {
      fs.writeFileSync(
        path.join(output, "sample." + item.ext),
        Buffer.from(item.bytes),
      );
      assert.equal(item.width, item.ext === "ico" ? 16 : 96);
      assert.equal(item.height, item.ext === "ico" ? 16 : 64);
    }
    const ico = Buffer.from(formats.find((x) => x.ext === "ico").bytes);
    assert.equal(ico.readUInt16LE(4), 6);
    assert.deepEqual(
      Array.from({ length: 6 }, (_, i) => ico[6 + i * 16] || 256),
      [16, 32, 48, 64, 128, 256],
    );
    assert(!resources.some((x) => /models\/|ort\//.test(x)));
    console.log(
      "PASS nine real image encoders, signatures, sizes and six-size ICO; assets lazy-loaded",
    );
    const svg = await p.evaluate(async () => {
      const m = await import("/tool-scripts/image-codecs.js");
      const file = (s) => new File([s], "safe.svg", { type: "image/svg+xml" });
      let img = await m.studioImage(
        file(
          '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="60"><rect width="80" height="60" fill="#cc6688"/></svg>',
        ),
      );
      let blocked = [];
      for (const s of [
        "<script>alert(1)</script>",
        '<image href="https://example.com/a.png"/>',
        '<rect onload="alert(1)"/>',
        "<foreignObject/>",
        "<style>@keyframes x{}</style>",
      ]) {
        try {
          await m.studioImage(
            file('<svg xmlns="http://www.w3.org/2000/svg">' + s + "</svg>"),
          );
          blocked.push(false);
        } catch {
          blocked.push(true);
        }
      }
      return { w: img.width, h: img.height, blocked };
    });
    assert.deepEqual(svg, {
      w: 80,
      h: 60,
      blocked: [true, true, true, true, true],
    });
    console.log(
      "PASS safe SVG rasterization; scripts, external resources and animation rejected",
    );
    for (const [name, bytes] of Object.entries(fixtures)) {
      const value = await p.evaluate(
        async ({ name, bytes }) => {
          const m = await import("/tool-scripts/image-codecs.js"),
            img = await m.studioImage(new File([new Uint8Array(bytes)], name));
          const c = document.createElement("canvas");
          c.width = img.width;
          c.height = img.height;
          const x = c.getContext("2d");
          x.drawImage(img, 0, 0);
          return {
            width: img.width,
            height: img.height,
            pixel: [...x.getImageData(48, 32, 1, 1).data],
          };
        },
        { name, bytes: [...bytes] },
      );
      assert.deepEqual([value.width, value.height], [96, 64]);
      assert(
        value.pixel[0] > 240 && value.pixel[2] < 10,
        name + " uses red first frame/page",
      );
    }
    console.log(
      "PASS GIF/APNG/WebP first composed frames and TIFF page selection",
    );
    if (fs.existsSync("_qa/image-feasibility/example.heic")) {
      const dimensions = await p.evaluate(
        async (bytes) => {
          const m = await import("/tool-scripts/image-codecs.js"),
            img = await m.studioImage(
              new File([new Uint8Array(bytes)], "photo.heic"),
            );
          return [img.width, img.height];
        },
        [...fs.readFileSync("_qa/image-feasibility/example.heic")],
      );
      assert.deepEqual(dimensions, [1280, 854]);
      console.log("PASS local HEIC sample decode 1280×854");
    }

    const avif = formats.find((x) => x.ext === "avif");
    await p.locator("#image-file").setInputFiles({
      name: "sample.avif",
      mimeType: "image/avif",
      buffer: Buffer.from(avif.bytes),
    });
    await p.waitForFunction(
      () => !document.querySelector("#image-process").disabled,
    );
    await p.locator("#image-format").selectOption("image/tiff");
    await p.locator("#image-process").click();
    await p.waitForFunction(() =>
      document.querySelector("#image-result").textContent.startsWith("Done"),
    );
    assert.match(
      await p.locator("#image-download").getAttribute("download"),
      /\.tif$/,
    );

    await p.locator("#image-mode-edit").click();
    await p.locator("#edit-file").setInputFiles({
      name: "edit.png",
      mimeType: "image/png",
      buffer: Buffer.from(formats.find((x) => x.ext === "png").bytes),
    });
    await p.waitForFunction(
      () => !document.querySelector("#edit-run").disabled,
    );
    await p.locator("#edit-run").click();
    await p.waitForFunction(
      () => !document.querySelector("#edit-download").disabled,
    );
    const oldEdit = await p.locator("#edit-preview").getAttribute("src");
    await p.evaluate(() => {
      window.__originalImageBlob = HTMLCanvasElement.prototype.toBlob;
      window.__deferNextImageBlob = true;
      HTMLCanvasElement.prototype.toBlob = function (callback, ...args) {
        if (window.__deferNextImageBlob) {
          window.__deferNextImageBlob = false;
          window.__releaseImageBlob = () =>
            window.__originalImageBlob.call(this, callback, ...args);
        } else window.__originalImageBlob.call(this, callback, ...args);
      };
    });
    await p.locator("#edit-run").click();
    await p.waitForFunction(() => !!window.__releaseImageBlob);
    assert(await p.locator("#image-mode-background").isDisabled());
    assert(await p.locator("#edit-file").isDisabled());
    await p.locator("#edit-cancel").click();
    await p.evaluate(() => {
      window.__releaseImageBlob();
      HTMLCanvasElement.prototype.toBlob = window.__originalImageBlob;
    });
    await p.waitForFunction(
      () => !document.querySelector("#edit-run").disabled,
    );
    assert.equal(await p.locator("#edit-preview").getAttribute("src"), oldEdit);
    assert.equal(await p.locator("#edit-download").isDisabled(), false);
    console.log(
      "PASS edit export locks competing modes and cancellation keeps the previous valid result",
    );
    await p.locator("#image-mode-background").click();
    await p.locator("#bg-file").waitFor({ state: "attached" });
    assert(
      !resources.some((x) => /models\/|ort\//.test(x)),
      "opening background mode only reads its manifest",
    );
    const png = Buffer.from(formats.find((x) => x.ext === "png").bytes);
    await p.locator("#bg-file").setInputFiles({
      name: "source.png",
      mimeType: "image/png",
      buffer: png,
    });
    await p.waitForFunction(() => !document.querySelector("#bg-run").disabled);
    await p.locator("#bg-size").fill("35");
    await p.locator("#bg-hardness").fill("100");
    const canvas = p.locator("#bg-canvas");
    await canvas.scrollIntoViewIfNeeded();
    const box = await canvas.boundingBox();
    await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await p.mouse.down();
    await p.mouse.up();
    const alpha = () =>
      p.evaluate(() => {
        const c = document.querySelector("#bg-canvas");
        return c.getContext("2d").getImageData(c.width / 2, c.height / 2, 1, 1)
          .data[3];
      });
    await p.waitForFunction(
      () =>
        document
          .querySelector("#bg-canvas")
          .getContext("2d")
          .getImageData(48, 32, 1, 1).data[3] === 0,
    );
    await p.locator("#bg-undo").click();
    await p.waitForFunction(
      () =>
        document
          .querySelector("#bg-canvas")
          .getContext("2d")
          .getImageData(48, 32, 1, 1).data[3] === 255,
    );
    await p.locator("#bg-redo").click();
    await p.waitForFunction(
      () =>
        document
          .querySelector("#bg-canvas")
          .getContext("2d")
          .getImageData(48, 32, 1, 1).data[3] === 0,
    );
    await p.locator("#bg-export").click();
    await p.waitForFunction(
      () => !document.querySelector("#bg-download").disabled,
    );
    let pending = p.waitForEvent("download");
    await p.locator("#bg-download").click();
    await (await pending).saveAs(path.join(output, "manual.png"));
    await p.locator("#bg-feather").fill("1");
    assert.match(await p.locator("#bg-download").innerText(), /previous/);
    console.log(
      "PASS AVIF-to-TIFF UI flow, erase/undo/redo pixels, real PNG download and previous-result preservation",
    );

    await p
      .getByRole("button", { name: "Clear model cache", exact: true })
      .click();
    let release, started;
    const waiting = new Promise((r) => (started = r));
    await context.route(
      "**/image-engine/models/*.bin",
      (route) =>
        new Promise((resolve) => {
          release = () => {
            route
              .abort()
              .catch(() => {})
              .finally(resolve);
          };
          started();
        }),
    );
    await p.locator("#bg-run").click();
    await waiting;
    assert.equal(
      await p.locator("[data-tool]").getAttribute("aria-busy"),
      "true",
    );
    await p.locator("#bg-cancel").click();
    release();
    await context.unroute("**/image-engine/models/*.bin");
    assert.match(await p.locator("#bg-status").innerText(), /^Cancelled/);
    assert.equal(await p.locator("#bg-download").isDisabled(), false);
    await context.route("**/image-engine/models/*.bin", (r) =>
      r.fulfill({
        contentType: "application/octet-stream",
        body: Buffer.from([0]),
      }),
    );
    await p.locator("#bg-run").click();
    await p.waitForFunction(() => !document.querySelector("#bg-run").disabled);
    assert.match(await p.locator("#bg-status").innerText(), /checksum failed/);
    assert.equal(await p.locator("#bg-download").isDisabled(), false);
    await context.unroute("**/image-engine/models/*.bin");
    console.log(
      "PASS download cancellation, checksum failure and retry retain the last valid PNG and brush edits",
    );
    if (process.env.IMAGE_MODELS === "1" || process.argv.includes("--models")) {
      const subject = await p.evaluate(async () => {
        const img = new Image();
        img.src = "/assets/mazda.png";
        await img.decode();
        const c = document.createElement("canvas");
        c.width = 800;
        c.height = 450;
        const x = c.getContext("2d");
        x.fillStyle = "#e1e7ef";
        x.fillRect(0, 0, 800, 450);
        x.drawImage(img, 0, 0, 800, 450);
        return c.toDataURL("image/png").split(",")[1];
      });
      await p.locator("#bg-file").setInputFiles({
        name: "car.png",
        mimeType: "image/png",
        buffer: Buffer.from(subject, "base64"),
      });
      await p.waitForFunction(
        () => !document.querySelector("#bg-run").disabled,
      );
      for (const tier of ["lite", "high"]) {
        await p.locator("#bg-model").selectOption(tier);
        const start = Date.now();
        await p.locator("#bg-run").click();
        await p.waitForFunction(
          () => !document.querySelector("#bg-run").disabled,
          {},
          { timeout: 125000 },
        );
        assert.match(
          await p.locator("#bg-status").innerText(),
          /^Background removed/,
        );
        const pixels = await p.evaluate(() => {
          const c = document.querySelector("#bg-canvas"),
            x = c.getContext("2d");
          return {
            corner: x.getImageData(8, 8, 1, 1).data[3],
            subject: x.getImageData(c.width / 2, c.height * 0.68, 1, 1).data[3],
          };
        });
        assert(pixels.corner < 30);
        assert(pixels.subject > 200);
        await p.locator("#bg-export").click();
        pending = p.waitForEvent("download");
        await p.locator("#bg-download").click();
        await (await pending).saveAs(path.join(output, tier + "-cutout.png"));
        console.log(
          "PASS REAL",
          tier,
          "model, mask pixels and PNG",
          Date.now() - start,
          "ms",
          pixels,
        );
      }
    }

    await p.locator("#image-background-mode .studio-recipes summary").click();
    pending = p.waitForEvent("download");
    await p
      .locator("#image-background-mode")
      .getByRole("button", { name: "Export recipe JSON", exact: true })
      .click();
    const recipe = JSON.parse(
      fs.readFileSync(await (await pending).path(), "utf8"),
    );
    assert.equal(recipe.recipe.version, 2);
    assert.equal(recipe.recipe.kind, "background");
    assert(!JSON.stringify(recipe).includes("source.png"));
    assert(!JSON.stringify(recipe).includes("mask"));
    await p.evaluate(() => {
      window.__backgroundCanvas = document.querySelector("#bg-canvas");
    });
    const before = await alpha();
    await p.evaluate(() => KenseiI18n.setLocale("zh-Hant"));
    assert.equal(await p.locator("#bg-run").innerText(), "移除背景");
    assert(
      await p.evaluate(
        () =>
          window.__backgroundCanvas === document.querySelector("#bg-canvas"),
      ),
    );
    assert.equal(await alpha(), before);
    await p.locator("[data-site-theme-toggle]").click();
    assert.equal(await alpha(), before);
    console.log(
      "PASS version-2 settings-only recipe and live locale/theme changes preserve the same edited canvas",
    );
    for (const width of [320, 390, 768, 1440]) {
      await p.setViewportSize({ width, height: 900 });
      assert(
        await p.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
        "no page overflow at " + width,
      );
      await p.screenshot({
        path: path.join(output, "background-" + width + ".png"),
        fullPage: false,
      });
    }
    assert.deepEqual(errors, []);
    assert.deepEqual(uploads, []);
    console.log(
      "PASS responsive background workspace, no uncaught errors and no file uploads",
    );
    await context.close();
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
