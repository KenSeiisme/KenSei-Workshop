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
    ...(process.env.BROWSER_EXECUTABLE_PATH
      ? { executablePath: process.env.BROWSER_EXECUTABLE_PATH }
      : { channel: process.env.BROWSER_CHANNEL || "msedge" }),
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
    release,
    metaPending = false,
    releaseMeta;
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
    /\/tool-scripts\/network-runner(?:\.html)?\/?(?:\?[^#]*)?(?:#.*)?$/,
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
  await context.route("https://speed.cloudflare.com/**", async (r) => {
    requests.push(new URL(r.request().url()).pathname);
    if (metaPending)
      await new Promise((resolve) => {
        releaseMeta = resolve;
      });
    try {
      await r.fulfill({
        contentType: "application/json",
        body: "{}",
        headers: {
          "access-control-allow-origin": "*",
        },
      });
    } catch {
      /* An aborted optional lookup has no effect on the test. */
    }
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
    assert.match(runner.headers()["cache-control"], /no-store/);
    pass(
      "production security headers protect pages and allow only the same-origin measurement runner",
    );

    await open();
    assert.deepEqual(requests, []);
    await page.click("#network-start");
    const firstRunner = await page.locator("iframe").getAttribute("src");
    assert.equal(new URL(firstRunner, base).searchParams.get("v"), "2");
    assert.ok(new URL(firstRunner, base).searchParams.get("attempt"));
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

    metaPending = true;
    await open();
    await page.click("#network-start");
    await page.waitForFunction(() =>
      document
        .querySelector("#network-status")
        .textContent.includes("Measuring idle latency"),
    );
    assert.equal(
      typeof releaseMeta,
      "function",
      "optional metadata is still pending at measurement startup",
    );
    await page.clock.fastForward(6000);
    assert.match(await status(), /Measuring idle latency/);
    await page.click("#network-cancel");
    metaPending = false;
    releaseMeta();
    releaseMeta = null;
    pass(
      "an optional metadata lookup cannot delay measurement or its cancellation",
    );

    blocked = true;
    await open();
    await page.click("#network-start");
    await page.waitForFunction(
      () =>
        document.querySelector(".tool-feedback").dataset.state === "working",
    );
    await page.clock.fastForward(15001);
    assert.match(await status(), /measurement workspace could not open/);
    assert.equal(
      await page.locator(".tool-feedback").getAttribute("data-state"),
      "error",
    );
    assert.equal(
      await page.locator("#network-startup-help").getAttribute("data-stage"),
      "frame",
    );
    assert.equal(await page.locator("#network-retry-engine").isVisible(), true);
    assert.doesNotMatch(await page.textContent("#network-phase"), /loading/i);
    assert.equal(await page.locator("#network-start").isEnabled(), true);
    assert.equal(await page.locator("#network-cancel").isDisabled(), true);
    await page.evaluate(() => KenseiI18n.setLocale("zh-Hant"));
    assert.match(await status(), /無法開啟測速工作區/);
    assert.match(await page.textContent("#network-startup-help"), /私人視窗/);
    assert.match(
      await page.textContent("#network-retry-engine"),
      /重新載入引擎/,
    );
    pass(
      "blocked frames stop after 15 seconds with stage-specific bilingual recovery guidance",
    );

    blocked = false;
    await page.evaluate(() => KenseiI18n.setLocale("en"));
    await page.click("#network-retry-engine");
    await page.waitForFunction(() =>
      document
        .querySelector("#network-status")
        .textContent.includes("Measuring idle latency"),
    );
    const nextRunner = await page.locator("iframe").getAttribute("src");
    assert.notEqual(nextRunner, firstRunner);
    assert.equal(await page.locator("#network-startup-help").isHidden(), true);
    await page.click("#network-cancel");
    pass(
      "Reload engine starts a fresh uncached runner and hides the previous failure",
    );

    pending = true;
    await open();
    await page.click("#network-start");
    for (let i = 0; !release && i < 100; i++)
      await new Promise((resolve) => setTimeout(resolve, 20));
    assert.ok(release);
    await page.clock.fastForward(14000);
    assert.match(await status(), /Loading the test engine/);
    pending = false;
    release();
    release = null;
    await page.waitForFunction(() =>
      document
        .querySelector("#network-status")
        .textContent.includes("Measuring idle latency"),
    );
    await page.clock.fastForward(119000);
    assert.match(await status(), /Measuring idle latency/);
    await page.clock.fastForward(1001);
    assert.match(await status(), /120 seconds/);
    pass(
      "slow startup does not consume the independent 120-second measurement deadline",
    );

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
    await page.click("#network-retry-engine");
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
    assert.match(await status(), /test engine could not load or start/);
    assert.equal(
      await page.locator("#network-startup-help").getAttribute("data-stage"),
      "engine",
    );
    assert.equal(await page.locator("#network-retry-engine").isVisible(), true);
    await page.setViewportSize({ width: 320, height: 640 });
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth + 1,
      ),
      false,
    );
    assert.ok(
      (await page.locator("#network-retry-engine").boundingBox()).height >= 44,
    );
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
    releaseMeta?.();
    await context.close();
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
