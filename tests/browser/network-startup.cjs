const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require("../support/browser.cjs");
const base = process.env.TEST_BASE_URL || "http://127.0.0.1:8769";
const output = process.env.WORKSHOP_BROWSER_ARTIFACTS || "_qa/network-startup";
const engine = `export default class Engine {
  constructor(config) { window.testConfig = config; }
  play() { this.onPhaseChange?.({measurementId:0, measurement:{type:"latency"}}); }
  pause() { window.testPaused = true; }
}`;

(async () => {
  const browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || "msedge",
    headless: true,
  });
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = [],
    checks = [],
    requests = [];
  let blocked = false,
    pending = false,
    failed = false,
    release;
  const pass = (message) => {
    checks.push(message);
    console.log("PASS " + message);
  };
  await context.route("**/config.js", (r) =>
    r.fulfill({
      contentType: "application/javascript",
      body: "window.KENSEI_CONFIG={};",
    }),
  );
  await context.route(
    /\/tool-scripts\/network-runner(?:\.html)?\/?(?:#.*)?$/,
    async (r) => {
      const response = await r.fetch();
      await r.fulfill({
        response,
        headers: {
          ...response.headers(),
          ...(blocked ? { "x-frame-options": "DENY" } : {}),
        },
      });
    },
  );
  await context.route("**/vendor/speedtest.js", async (r) => {
    if (pending)
      await new Promise((resolve) => {
        release = resolve;
      });
    try {
      if (failed) await r.abort();
      else
        await r.fulfill({
          contentType: "application/javascript",
          body: engine,
        });
    } catch {
      /* A cancelled iframe may already have closed its request. */
    }
  });
  await context.route("https://speed.cloudflare.com/**", (r) => {
    requests.push(new URL(r.request().url()).pathname);
    return r.fulfill({
      contentType: "application/json",
      body: "{}",
      headers: {
        "access-control-allow-origin": "*",
      },
    });
  });
  page.on("pageerror", (e) => errors.push(e.message));
  await page.clock.install();
  const open = async () => {
    await page.goto(base + "/tools/network-test/");
    await page.waitForSelector('[data-ready="true"]');
  };
  const status = () => page.textContent("#network-status");
  try {
    const main = await context.request.get(base + "/tools/network-test/");
    assert.equal(main.headers()["x-frame-options"], "DENY");
    const runner = await context.request.get(
      base + "/tool-scripts/network-runner.html",
    );
    assert.equal(runner.status(), 200);
    assert.equal(runner.headers()["x-frame-options"], "SAMEORIGIN");
    pass(
      "production security headers protect pages and allow only the same-origin measurement runner",
    );

    await open();
    assert.deepEqual(requests, []);
    await page.click("#network-start");
    await page.waitForFunction(() =>
      document
        .querySelector("#network-status")
        .textContent.includes("Measuring idle latency"),
    );
    assert.equal(await page.locator("#network-start").isDisabled(), true);
    await page.clock.fastForward(16000);
    assert.match(await status(), /Measuring idle latency/);
    await page.click("#network-cancel");
    assert.equal(await page.locator("#network-start").isEnabled(), true);
    assert.equal(await page.locator("#network-history .saved-row").count(), 0);
    pass(
      "Start launches the isolated engine, phase clears startup timeout and Cancel enables retry without saving",
    );

    blocked = true;
    await open();
    await page.click("#network-start");
    await page.clock.fastForward(15001);
    assert.match(await status(), /test engine could not load/);
    assert.doesNotMatch(await page.textContent("#network-phase"), /loading/i);
    assert.equal(await page.locator("#network-start").isEnabled(), true);
    assert.equal(await page.locator("#network-cancel").isDisabled(), true);
    await page.evaluate(() => KenseiI18n.setLocale("zh-Hant"));
    assert.match(await status(), /無法載入測速引擎/);
    pass(
      "blocked frames stop loading after 15 seconds with a bilingual actionable error",
    );

    blocked = false;
    pending = true;
    await open();
    await page.click("#network-start");
    await page.waitForFunction(() => document.querySelector("iframe"));
    // Wait for the import interception, not a sleep that depends on network speed.
    for (let i = 0; !release && i < 100; i++)
      await new Promise((resolve) => setTimeout(resolve, 20));
    assert.ok(release, "runner reached the engine import");
    await page.clock.fastForward(15001);
    assert.match(await status(), /test engine could not load/);
    await page.clock.fastForward(200);
    pending = false;
    release();
    await page.click("#network-start");
    await page.waitForFunction(() =>
      document
        .querySelector("#network-status")
        .textContent.includes("Measuring idle latency"),
    );
    await page.click("#network-cancel");
    assert.equal(await page.locator("#network-history .saved-row").count(), 0);
    pass(
      "a stalled import times out and a late response cannot interfere with the next attempt",
    );

    failed = true;
    await open();
    await page.click("#network-start");
    await page.waitForFunction(
      () => !document.querySelector("#network-start").disabled,
    );
    assert.match(await status(), /Could not start this test/);
    assert.equal(
      requests.every((p) => p === "/meta"),
      true,
    );
    assert.deepEqual(errors, []);
    pass(
      "failed imports expose retry; fixtures perform no bandwidth measurement or result reporting",
    );
    await fs.mkdir(output, { recursive: true });
    await fs.writeFile(
      path.join(output, "network-startup.json"),
      JSON.stringify({ base, checks }, null, 2),
    );
  } finally {
    release?.();
    await context.close();
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
