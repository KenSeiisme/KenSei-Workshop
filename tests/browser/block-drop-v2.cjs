const assert = require("node:assert/strict");
const { chromium } = require("../support/browser.cjs");
const { gameSelect, openSettings } = require("../support/game-shell.cjs");
const base = process.env.TEST_BASE_URL || "http://127.0.0.1:8769";

(async () => {
  const browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || "chromium",
    headless: true,
  });
  try {
    const page = await browser.newPage({
      viewport: { width: 320, height: 740 },
      hasTouch: true,
    });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(base + "/zh-hant/games/block-drop/");
    await page
      .locator("#game-difficulty option[value=practice]")
      .waitFor({ state: "attached" });
    assert.match(
      await page.locator("#game-difficulty option[value=score]").textContent(),
      /得分/,
    );
    await gameSelect(page, "#game-difficulty", "practice");
    await openSettings(page);
    const settings = page.locator(".drop-settings");
    assert(await settings.isVisible());
    const hard = settings
      .getByRole("button", { name: /硬降|Hard drop/, exact: false })
      .first();
    await hard.click();
    await hard.press("KeyH");
    await page
      .locator("[data-shell-settings-dialog] [data-shell-close]")
      .last()
      .click();
    await page.locator("#game-start").click();
    await page.locator(".drop-canvas").waitFor();
    assert.equal(await page.locator("#drop-next-pieces .drop-mini").count(), 5);
    await page.locator("#game-board").press("KeyH");
    await page.waitForFunction(
      () => Number(document.querySelector("#game-score")?.textContent) > 0,
    );
    await page.locator("#game-undo").click();
    await page.waitForFunction(
      () => Number(document.querySelector("#game-score")?.textContent) === 0,
    );
    await page.locator("[data-drop-input=hard]").tap();
    await page.waitForFunction(
      () => Number(document.querySelector("#game-score")?.textContent) > 0,
    );
    await page.locator(".drop-versus-open").click();
    const room = page.locator(".drop-versus-dialog");
    assert(await room.isVisible());
    assert(await room.locator("#drop-versus-sign-in").isVisible());
    await room.locator("#drop-versus-close").click();
    assert(await page.locator("#game-resume").isVisible());
    await page.waitForFunction(() =>
      document.activeElement?.classList.contains("drop-versus-open"),
    );
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    );
    await page.goto(base + "/zh-hant/games/block-drop/?code=4F12E0AA");
    await page.locator(".drop-versus-dialog[open]").waitFor();
    assert.equal(
      await page.locator("#drop-versus-code").inputValue(),
      "4F12E0AA",
    );
    assert(await page.locator("#drop-versus-join").isVisible());
    await page.locator("#drop-versus-close").click();
    await page.evaluate(() => {
      const api = window.KenseiWorkspace;
      const user = { id: "11111111-1111-4111-8111-111111111111" };
      window.__roomActions = [];
      Object.defineProperty(api, "user", { configurable: true, value: user });
      Object.defineProperty(api, "profile", {
        configurable: true,
        value: { nickname: "Latency fixture" },
      });
      const client = {
        functions: {
          async invoke(_name, { body }) {
            window.__roomActions.push(body.action);
            await new Promise((resolve) => setTimeout(resolve, 500));
            return { data: {} };
          },
        },
        rpc: async () => ({ data: [], error: null }),
        channel() {
          const channel = { on: () => channel, subscribe: () => channel };
          return channel;
        },
        removeChannel() {},
      };
      Object.defineProperty(api, "client", {
        configurable: true,
        value: client,
      });
    });
    await page.locator(".drop-versus-open").click();
    await page.waitForFunction(() => window.__roomActions.includes("read"));
    assert(await page.locator("#block-drop-create").isDisabled());
    await page.locator("#block-drop-create").click();
    await page.waitForFunction(() => window.__roomActions.includes("create"));
    assert.deepEqual(await page.evaluate(() => window.__roomActions), [
      "read",
      "create",
    ]);
    await page.locator("#drop-versus-close").click();
    assert.deepEqual(errors, []);
    console.log(
      "PASS Block Drop mobile five-piece queue, key remap, Practice undo/touch, bilingual room entry, focus restore.",
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
