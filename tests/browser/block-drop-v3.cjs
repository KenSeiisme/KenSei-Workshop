const assert = require("node:assert/strict");
const fs = require("node:fs");
const { chromium } = require("../support/browser.cjs");
const { openSettings } = require("../support/game-shell.cjs");
const base = process.env.TEST_BASE_URL || "http://127.0.0.1:8769";
(async () => {
  const browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || "chromium",
    headless: true,
  });
  try {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
    });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(base + "/games/block-drop/");
    await page.locator('[data-game][data-ready="true"]').waitFor();
    assert.equal(await page.locator(".drop-mode-card").count(), 6);
    assert.equal(
      await page
        .locator('.drop-mode-card[aria-checked="true"]')
        .getAttribute("data-drop-mode"),
      "classic",
    );
    assert.equal(
      await page.locator("#game-board-version option:not([hidden])").count(),
      1,
    );
    await page.locator('[data-drop-mode="practice"]').click();
    await page.locator("#game-start").click();
    await page.locator(".drop-canvas").waitFor();
    await page.locator("#game-board").press("ControlLeft");
    await page.locator("#game-board").press("KeyA");
    await page.locator("#game-board").press("Space");
    assert(Number(await page.locator("#game-score").textContent()) > 0);
    assert.equal(
      await page.locator("#game-run-label").getAttribute("data-rules-version"),
      "3",
    );
    const canvas = await page.locator(".drop-canvas").elementHandle();
    await page.evaluate(() => window.KenseiI18n.setLocale("zh-Hant"));
    assert(await canvas.evaluate((n) => n.isConnected));
    await page.evaluate(() => window.KenseiI18n.setLocale("en"));
    await page.screenshot({ path: "_qa/block-v3-stage.png" });
    await page.goto(base + "/games/block-drop/");
    await page.locator('[data-drop-mode="score"]').click();
    await page.locator("#game-start").click();
    await page.locator(".drop-canvas").waitFor();
    await page.locator("#game-board").press("Space");
    assert.match(await page.locator("#game-clock").textContent(), /^0[12]:/);
    const id = await page.evaluate(async () => {
      const { createRecordStore } =
        await import("/tool-scripts/record-store.js");
      const { create, validateSave } = await import("/game-scripts/engine.js");
      const store = createRecordStore("game", validateSave);
      await store.ready();
      const id = crypto.randomUUID();
      const s = create("block-drop", "classic", 71, 3);
      s.board.fill(0);
      s.piece = { id: 0, x: 3, y: 16, rotation: 1 };
      for (let y = 16; y < 20; y++)
        for (let x = 0; x < 10; x++) if (x !== 5) s.board[(y + 4) * 10 + x] = 2;
      await store.put(
        { game: "block-drop", difficulty: "classic", state: s, elapsed: 0 },
        id,
        "guest",
        0,
      );
      return id;
    });
    await page.goto(base + "/games/block-drop/?save=" + id);
    await page.locator("#game-restore").waitFor({ state: "visible" });
    await page.locator("#game-restore").click();
    await page.locator("#game-board").press("Space");
    await page.locator(".drop-event[data-perfect=true]").waitFor();
    assert.match(await page.locator(".drop-event").innerText(), /2,?800|2800/);
    await page.screenshot({ path: "_qa/block-v3-perfect.png" });
    const observation = await page.evaluate(async () => {
      const { createDropFeedback } =
        await import("/game-scripts/block-drop-feedback.js");
      const host = document.createElement("div");
      document.body.append(host);
      const fx = createDropFeedback(() => host),
        e = {
          lines: 2,
          kind: "full",
          combo: 3,
          chain: 4,
          gain: 3000,
          attack: 10,
          blocked: 4,
          sent: 6,
        };
      const one = fx.show(e, "room:round:player:12"),
        duplicate = fx.show(e, "room:round:player:12");
      const two = fx.show({ ...e, lock: 13 }, "room:round:player:13");
      const count = host.querySelectorAll(".drop-event").length;
      fx.reset();
      host.remove();
      return { one, duplicate, two, count };
    });
    assert.deepEqual(observation, {
      one: true,
      duplicate: false,
      two: true,
      count: 2,
    });
    await page.goto(base + "/zh-hant/games/block-drop/");
    await page.locator(".drop-modes").waitFor();
    assert.match(await page.locator(".drop-modes").innerText(), /好友對戰/);
    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: width < 500 ? 640 : 900 });
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
      if (width === 320)
        await page.screenshot({ path: "_qa/block-v3-320.png" });
    }
    await page.locator('[data-drop-mode="friend"]').click();
    assert(await page.locator(".drop-versus-panel").isVisible());
    assert.equal(await page.locator(".drop-versus-dialog").count(), 0);
    assert(await page.locator("#drop-versus-join").isVisible());
    assert.deepEqual(errors, []);
    console.log(
      "PASS v3 visual modes, default Ctrl/180/hard drop, stable board, actual perfect-clear feedback, dedupe, bilingual and 320/390/768/1440 layouts.",
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
