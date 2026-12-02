const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const http = require("node:http");
const { chromium } = require("../support/browser.cjs");
const root = path.resolve(__dirname, "../.."),
  dist = path.join(root, "dist");
const types = {
  ".html": "text/html",
  ".css": "text/css",
  ".js": "text/javascript",
  ".json": "application/json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};
async function main() {
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://localhost");
      let file = path.resolve(dist, "." + decodeURIComponent(url.pathname));
      if (!file.startsWith(dist + path.sep)) throw Error("Invalid path");
      if ((await fs.stat(file)).isDirectory())
        file = path.join(file, "index.html");
      res.setHeader(
        "Content-Type",
        (types[path.extname(file)] || "application/octet-stream") +
          (types[path.extname(file)]?.startsWith("text/")
            ? "; charset=utf-8"
            : ""),
      );
      res.end(await fs.readFile(file));
    } catch {
      res.writeHead(404);
      res.end("Not found");
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  let browser;
  try {
    browser = await chromium.launch({
      headless: true,
      ...(process.platform === "win32"
        ? { channel: process.env.BROWSER_CHANNEL || "msedge" }
        : {}),
    });
    const base =
      process.env.STUDIO_MANUAL_BASE_URL ||
      `http://127.0.0.1:${server.address().port}`;
    const qa =
      process.env.STUDIO_MANUAL_QA_DIR || path.join(root, "_qa/studio-manual");
    await fs.mkdir(qa, { recursive: true });
    for (const [prefix, language, title] of [
      ["", "en", "KenSei Studio user manual"],
      ["/zh-hant", "zh-Hant", "KenSei Studio 使用手冊"],
    ]) {
      for (const [width, height] of [
        [1280, 900],
        [1280, 600],
        [1024, 720],
        [390, 900],
      ]) {
        const page = await browser.newPage({
          viewport: { width, height },
          reducedMotion: "reduce",
        });
        const failures = [];
        page.on("pageerror", (error) => failures.push(error.message));
        const response = await page.goto(
          `${base}${prefix}/projects/kensei-studio/manual/`,
          { waitUntil: "networkidle" },
        );
        assert.equal(response.status(), 200);
        assert.equal(await page.locator("html").getAttribute("lang"), language);
        assert.equal(
          await page.locator(".studio-manual h1").innerText(),
          title,
        );
        assert.equal(
          await page.locator(".manual-content > section").count(),
          22,
        );
        assert.equal(await page.locator("#effects tbody tr").count(), 23);
        assert.equal(await page.locator(".manual-toc a").count(), 22);
        const toc = page.locator(".manual-toc nav");
        const first = toc.locator("a").first();
        const last = toc.locator("a").last();
        // DOM visibility/count checks miss links clipped above a scroll container.
        const initial = await toc.evaluate((nav) => {
          const box = nav.getBoundingClientRect();
          const first = nav.querySelector("a").getBoundingClientRect();
          return {
            scrollTop: nav.scrollTop,
            navTop: box.top,
            navBottom: box.bottom,
            firstTop: first.top,
            firstBottom: first.bottom,
          };
        });
        assert.equal(
          initial.scrollTop,
          0,
          "A fresh contents list starts at the beginning",
        );
        assert.ok(
          initial.firstTop >= initial.navTop - 1 &&
            initial.firstBottom <= initial.navBottom + 1,
          `Chapter 1 is clipped at ${language} ${width}x${height}: ${JSON.stringify(initial)}`,
        );
        for (const href of await page
          .locator(".manual-toc a")
          .evaluateAll((items) =>
            items.map((item) => item.getAttribute("href")),
          ))
          assert.equal(await page.locator(href).count(), 1);
        assert.ok(
          (await page
            .locator(".manual-actions a")
            .first()
            .getAttribute("href")) === `${prefix}/projects/kensei-studio/`,
        );
        assert.equal(
          await page.locator('script[src*="studio-license"]').count(),
          0,
        );
        assert.ok(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth + 1,
          ),
          `Page overflow at ${width}`,
        );
        await page.screenshot({
          path: path.join(qa, `manual-${language}-${width}x${height}.png`),
        });
        await toc.scrollIntoViewIfNeeded();
        await toc.hover();
        await page.mouse.wheel(0, 120);
        await page.waitForFunction(
          () => document.querySelector(".manual-toc nav").scrollTop > 0,
        );
        await last.focus();
        await page.waitForFunction(() => {
          const nav = document.querySelector(".manual-toc nav");
          const box = nav.getBoundingClientRect(),
            last = nav.querySelector("li:last-child a").getBoundingClientRect();
          return last.top >= box.top - 1 && last.bottom <= box.bottom + 1;
        });
        await first.focus();
        await page.waitForFunction(() => {
          const nav = document.querySelector(".manual-toc nav");
          const box = nav.getBoundingClientRect(),
            first = nav.querySelector("a").getBoundingClientRect();
          return first.top >= box.top - 1 && first.bottom <= box.bottom + 1;
        });
        assert.ok(
          await toc.evaluate((nav) => nav.scrollTop <= 1),
          "Chapter 1 can be reached again after scrolling to the end",
        );
        await first.click();
        assert.ok(page.url().endsWith("#start"));
        await page.locator('.manual-toc a[href="#wireless"]').click();
        assert.ok(page.url().endsWith("#wireless"));
        const summary = page.locator(".manual-toc summary");
        await summary.focus();
        await page.keyboard.press("Enter");
        assert.equal(
          await page.locator(".manual-toc").getAttribute("open"),
          null,
        );
        await page.keyboard.press("Enter");
        await page.goto(`${base}${prefix}/projects/kensei-studio/manual/`);
        assert.deepEqual(failures, []);
        await page.close();
      }
    }
    console.log(
      "Studio manual: 22 bilingual sections, 23 effects, visible chapter 1, wheel/keyboard access to both ends, anchors and desktop/short-window/mobile layouts passed.",
    );
  } finally {
    await browser?.close();
    await new Promise((resolve) => server.close(resolve));
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
