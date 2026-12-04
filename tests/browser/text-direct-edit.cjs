const assert = require("node:assert/strict"),
  fs = require("node:fs/promises"),
  path = require("node:path");
const { chromium } = require("../support/browser.cjs");
const base = process.env.TEST_BASE_URL || "http://127.0.0.1:8791";
const artifacts = path.resolve(
  process.env.WORKSHOP_BROWSER_ARTIFACTS || "_qa/text-direct-edit",
  process.env.WORKSHOP_BROWSER_ENGINE || "chromium",
);
(async () => {
  await fs.mkdir(artifacts, { recursive: true });
  const browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || "msedge",
    headless: true,
  });
  const c = await browser.newContext({
    viewport: { width: 1366, height: 900 },
    reducedMotion: "reduce",
    acceptDownloads: true,
  });
  const errors = [],
    uploads = [];
  c.on("page", (p) => {
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("dialog", (d) => d.accept());
  });
  await c.route("**/config.js", (r) =>
    r.fulfill({
      contentType: "text/javascript",
      body: "window.KENSEI_CONFIG={};",
    }),
  );
  await c.route("**/site/analytics.js", (r) =>
    r.fulfill({ contentType: "text/javascript", body: "" }),
  );
  c.on("request", (r) => {
    if (["POST", "PUT", "PATCH"].includes(r.method())) uploads.push(r.url());
  });
  const p = await c.newPage();
  const open = async (query = "") => {
    await p.goto(base + "/tools/text-toolkit/" + query);
    await p.waitForSelector('[data-ready="true"]');
  };
  const baseline = async (text = "") =>
    p.evaluate((text) => {
      const n = document.querySelector("#text-input");
      n.value = text;
      n.dispatchEvent(new Event("input", { bubbles: true }));
    }, text);
  const value = () => p.inputValue("#text-input");
  const line = async (mode) => {
    await p.locator("#text-lines summary").click();
    await p.locator('[data-transform="' + mode + '"]').click();
  };
  try {
    await open();
    assert.equal(
      await p
        .getByRole("button", { name: "Apply changes", exact: true })
        .count(),
      0,
    );
    assert.equal(await p.locator("textarea[readonly]").count(), 0);
    await p.fill("#text-input", "  Hello   world  \n\n\n Next line  ");
    await p.click('[data-transform="clean"]');
    assert.equal(await value(), "Hello world\n\nNext line");
    await p.click('[data-transform="upper"]');
    assert.equal(await value(), "HELLO WORLD\n\nNEXT LINE");
    await p.click("#text-undo");
    assert.equal(await value(), "Hello world\n\nNext line");
    await p.click("#text-redo");
    assert.equal(await value(), "HELLO WORLD\n\nNEXT LINE");
    await p.click('[data-transform="upper"]');
    assert.match(await p.textContent("#text-edit-status"), /No text changed/);
    await p.click("#text-undo");
    assert.equal(await value(), "Hello world\n\nNext line");
    await p.click("#text-redo");
    await p.click('[data-transform="lower"]');
    assert.equal(await value(), "hello world\n\nnext line");
    await p.click('[data-transform="title"]');
    assert.equal(await value(), "Hello World\n\nNext Line");
    await baseline("b\na\nb\n");
    await line("unique");
    assert.equal(await value(), "b\na\n");
    await line("sort");
    assert.equal(await value(), "\na\nb");
    await line("reverse-sort");
    assert.equal(await value(), "b\na\n");
    console.log(
      "PASS direct whole-document transforms, no-op history, multi-step undo/redo and line commands",
    );

    await baseline("a.b a.b <b>");
    await p.click("#text-replace-toggle");
    await p.fill("#text-find", "a.b\nx\n<b>");
    await p.fill("#text-replace", "x\n中文\n");
    assert.equal(await value(), "a.b a.b <b>");
    await p.click("#text-replace-all");
    assert.equal(await value(), "中文 中文 ");
    assert.equal(await p.locator("#text-replace-panel").isHidden(), true);
    await p.click("#text-replace-toggle");
    assert.equal(await p.inputValue("#text-find"), "a.b\nx\n<b>");
    await p.evaluate(() => {
      const check = (e) => {
        if (
          e.target.id === "text-find" &&
          (e.ctrlKey || e.metaKey) &&
          e.key === "z"
        ) {
          window.__findPrevented = e.defaultPrevented;
          window.removeEventListener("keydown", check);
        }
      };
      window.addEventListener("keydown", check);
    });
    await p.locator("#text-find").press("Control+z");
    assert.equal(await value(), "中文 中文 ");
    assert.equal(await p.evaluate(() => window.__findPrevented), false);
    await p.click("#text-replace-close");
    await baseline("direct result");
    await p.click("#text-replace-toggle");
    await p.click('[data-transform="upper"]');
    assert.equal(await value(), "DIRECT RESULT");
    assert.equal(await p.locator("#text-replace-panel").isHidden(), true);
    await baseline("a".repeat(100000));
    await p.evaluate(() => {
      const n = document.querySelector("#text-input");
      n.setSelectionRange(20, 40);
    });
    await p.click("#text-replace-toggle");
    await p.fill("#text-find", "a");
    await p.fill("#text-replace", "aa");
    await p.click("#text-replace-all");
    assert.equal((await value()).length, 100000);
    assert.match(await p.textContent("#text-edit-status"), /100,000/);
    assert.equal(await p.locator("#text-replace-panel").isVisible(), true);
    assert.equal(await p.locator("#text-undo").isDisabled(), true);
    assert.deepEqual(
      await p
        .locator("#text-input")
        .evaluate((n) => [n.selectionStart, n.selectionEnd]),
      [20, 40],
    );
    await p.click("#text-replace-close");
    await baseline("ß".repeat(100000));
    await p.click('[data-transform="upper"]');
    assert.equal(await value(), "ß".repeat(100000));
    console.log(
      "PASS explicit sequential literal replacement, retained settings, native field shortcuts and atomic oversize rejection",
    );

    await baseline();
    await p.locator("#text-input").pressSequentially("abc", { delay: 25 });
    await p.locator("#text-input").press("Control+z");
    assert.equal(await value(), "");
    await p.locator("#text-input").press("Control+Shift+z");
    assert.equal(await value(), "abc");
    await p.evaluate(() => {
      const n = document.querySelector("#text-input");
      n.dispatchEvent(
        new InputEvent("beforeinput", {
          inputType: "insertFromPaste",
          bubbles: true,
          cancelable: true,
        }),
      );
      n.value += " PASTE";
      n.setSelectionRange(n.value.length, n.value.length);
      n.dispatchEvent(
        new InputEvent("input", {
          inputType: "insertFromPaste",
          bubbles: true,
        }),
      );
    });
    await p.click("#text-undo");
    assert.equal(await value(), "abc");
    await p.click("#text-redo");
    assert.equal(await value(), "abc PASTE");
    await baseline("native fallback");
    await p.click('[data-transform="upper"]');
    await p.locator("#text-input").evaluate((n) => {
      n.dispatchEvent(
        new InputEvent("beforeinput", {
          inputType: "historyUndo",
          bubbles: true,
          cancelable: false,
        }),
      );
      n.value = "native browser value";
      n.dispatchEvent(
        new InputEvent("input", { inputType: "historyUndo", bubbles: true }),
      );
    });
    assert.equal(await value(), "native fallback");
    await p.locator("#text-input").evaluate((n) => {
      n.value = "native browser redo";
      n.dispatchEvent(
        new InputEvent("input", { inputType: "historyRedo", bubbles: true }),
      );
    });
    assert.equal(await value(), "NATIVE FALLBACK");
    await baseline("base ");
    await p.locator("#text-input").evaluate((n) => {
      n.dispatchEvent(
        new CompositionEvent("compositionstart", { bubbles: true }),
      );
      n.value = "base 中";
      n.dispatchEvent(
        new InputEvent("input", {
          inputType: "insertCompositionText",
          isComposing: true,
          bubbles: true,
        }),
      );
      n.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "z",
          ctrlKey: true,
          isComposing: true,
          bubbles: true,
          cancelable: true,
        }),
      );
      n.value = "base 中文";
      n.setSelectionRange(n.value.length, n.value.length);
      n.dispatchEvent(
        new CompositionEvent("compositionend", { data: "中文", bubbles: true }),
      );
      n.dispatchEvent(
        new InputEvent("input", { inputType: "insertText", bubbles: true }),
      );
    });
    await p.click("#text-undo");
    assert.equal(await value(), "base ");
    await p.click("#text-redo");
    assert.equal(await value(), "base 中文");
    await p.click("#text-clear");
    assert.equal(await value(), "");
    await p.click("#text-undo");
    assert.equal(await value(), "base 中文");
    console.log(
      "PASS grouped keyboard input, paste, synthetic IME transaction, clear and keyboard redo",
    );

    await baseline("word\n".repeat(180));
    await p.locator("#text-input").evaluate((n) => {
      n.focus({ preventScroll: true });
      n.setSelectionRange(110, 130, "backward");
      n.scrollTop = 200;
      window.__editor = n;
    });
    const before = await p.locator("#text-input").evaluate((n) => n.scrollTop);
    await p.locator('[data-transform="upper"]').evaluate((button) => {
      button.addEventListener(
        "mousedown",
        () =>
          document
            .querySelector("#text-input")
            .setSelectionRange(0, 0, "forward"),
        { once: true },
      );
    });
    await p.click('[data-transform="upper"]');
    const positions = await p
      .locator("#text-input")
      .evaluate((n) => [
        n === window.__editor,
        n.selectionStart,
        n.selectionEnd,
        n.selectionDirection,
        n.scrollTop,
      ]);
    assert.deepEqual(positions.slice(0, 4), [true, 110, 130, "backward"]);
    assert.equal(
      await p.evaluate(() => document.activeElement.id),
      "text-input",
    );
    assert.ok(Math.abs(positions[4] - before) < 2, JSON.stringify(positions));
    await p.locator('[data-transform="upper"]').evaluate((button) => {
      button.addEventListener(
        "mousedown",
        () =>
          document
            .querySelector("#text-input")
            .setSelectionRange(0, 0, "forward"),
        { once: true },
      );
    });
    await p.click('[data-transform="upper"]');
    assert.deepEqual(
      await p
        .locator("#text-input")
        .evaluate((n) => [
          n.selectionStart,
          n.selectionEnd,
          n.selectionDirection,
        ]),
      [110, 130, "backward"],
    );
    await p.evaluate(() => KenseiI18n.setLocale("zh-Hant"));
    assert.match(
      await p.locator("#text-input").getAttribute("placeholder"),
      /從這裡開始/,
    );
    await p.locator("[data-site-theme-toggle]").click();
    assert.equal(
      await p.locator("#text-input").evaluate((n) => n === window.__editor),
      true,
    );
    assert.equal(await value(), "WORD\n".repeat(180));
    await p.click("#text-undo");
    assert.equal(await value(), "word\n".repeat(180));
    await p.evaluate(() => KenseiI18n.setLocale("en"));
    await baseline("b\nb\na");
    await p.locator("#text-input").evaluate((n) => {
      n.focus({ preventScroll: true });
      n.setSelectionRange(1, 5, "backward");
    });
    await line("unique");
    assert.deepEqual(
      await p
        .locator("#text-input")
        .evaluate((n) => [n.value, n.selectionStart, n.selectionEnd]),
      ["b\na", 1, 3],
    );
    await p.click("#text-replace-toggle");
    await p.fill("#text-find", "b");
    await p.fill("#text-replace", "cat");
    await p.click("#text-replace-all");
    assert.deepEqual(
      await p
        .locator("#text-input")
        .evaluate((n) => [n.value, n.selectionStart, n.selectionEnd]),
      ["cat\na", 1, 3],
    );
    await baseline("Hello 中文 😀\nDownload this.");
    await p.click('[data-transform="upper"]');
    assert.equal(
      await p.textContent("#stat-characters"),
      String([...(await value())].length),
    );
    await p.fill("#draft-name", "Direct editing QA");
    await p.click("#save-draft");
    await p.waitForFunction(() =>
      document.querySelector("#draft-state").textContent.includes("Saved"),
    );
    assert.equal(await p.locator("#text-undo").isDisabled(), false);
    await p.evaluate(() => window.dispatchEvent(new Event("workspace-ready")));
    assert.equal(await p.locator("#text-undo").isDisabled(), false);
    const draft = await p.evaluate(
      () =>
        KenseiWorkspace.items("draft").find(
          (x) => x.data.name === "Direct editing QA",
        ).id,
    );
    await p.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async (text) => {
            window.__copied = text;
          },
        },
      });
    });
    await p.click("#text-copy");
    assert.equal(await p.evaluate(() => window.__copied), await value());
    const wait = p.waitForEvent("download");
    await p.click("#text-download");
    const download = await wait;
    assert.equal(
      await fs.readFile(await download.path(), "utf8"),
      await value(),
    );
    await open("?draft=" + encodeURIComponent(draft));
    assert.equal(await value(), "HELLO 中文 😀\nDOWNLOAD THIS.");
    assert.equal(await p.locator("#text-undo").isDisabled(), true);
    console.log(
      "PASS same-node language/theme changes, selection/scroll, latest statistics, copy/TXT and saved-draft reopening",
    );

    await p.evaluate(async () => {
      const { sendControl } = await import("/tool-scripts/handoff.js");
      const box = document.createElement("div");
      box.id = "text-handoff-fixture";
      document.querySelector("[data-tool]").prepend(box);
      sendControl(box, () => ({ kind: "text", text: "imported 中文" }), [
        "text-toolkit",
      ]);
    });
    const popup = p.waitForEvent("popup");
    await p.locator("#text-handoff-fixture .handoff-controls > button").click();
    const target = await popup;
    await target.waitForFunction(
      () => document.querySelector("#text-input")?.value === "imported 中文",
    );
    assert.equal(await target.locator("#text-undo").isDisabled(), true);
    await target.click('[data-transform="upper"]');
    assert.equal(await target.inputValue("#text-input"), "IMPORTED 中文");
    await target.click("#text-undo");
    assert.equal(await target.inputValue("#text-input"), "imported 中文");
    await target.close();
    console.log(
      "PASS real BroadcastChannel handoff establishes a fresh document baseline",
    );

    for (const locale of ["en", "zh-Hant"])
      for (const theme of ["dark", "light"])
        for (const width of [320, 390, 768, 1440]) {
          await p.setViewportSize({ width, height: 640 });
          await open();
          await p.evaluate((locale) => KenseiI18n.setLocale(locale), locale);
          await p.evaluate((theme) => {
            document.documentElement.dataset.siteTheme = theme;
          }, theme);
          await p.evaluate(() =>
            window.scrollTo({ top: 0, behavior: "instant" }),
          );
          const layout = await p.evaluate(() => {
            const n = document.querySelector("#text-input"),
              r = n.getBoundingClientRect(),
              s = getComputedStyle(n),
              button = document
                .querySelector('[data-transform="upper"]')
                .getBoundingClientRect();
            return {
              overflow: document.documentElement.scrollWidth > innerWidth + 1,
              top: r.top,
              visible:
                Math.min(r.bottom, innerHeight) -
                r.top -
                parseFloat(s.paddingTop) -
                parseFloat(s.paddingBottom),
              six: parseFloat(s.lineHeight) * 6,
              button: button.top >= 0 && button.bottom <= innerHeight,
            };
          });
          assert.equal(
            layout.overflow,
            false,
            JSON.stringify({ width, locale, theme, layout }),
          );
          assert.equal(layout.button, true);
          assert.ok(
            layout.visible >= layout.six - 1,
            JSON.stringify({ width, locale, theme, layout }),
          );
          if (locale === "zh-Hant" && width === 390 && theme === "light")
            await p.screenshot({
              path: path.join(artifacts, "phone-zh-light.png"),
              fullPage: true,
            });
          if (locale === "en" && width === 1440 && theme === "dark")
            await p.screenshot({
              path: path.join(artifacts, "desktop-en-dark.png"),
              fullPage: true,
            });
        }
    await p.setViewportSize({ width: 720, height: 450 });
    await open();
    assert.equal(
      await p.evaluate(
        () => document.documentElement.scrollWidth > innerWidth + 1,
      ),
      false,
    );
    await p.fill("#text-input", "zoom text");
    await p.click('[data-transform="upper"]');
    assert.equal(await value(), "ZOOM TEXT");

    assert.deepEqual(errors, []);
    assert.deepEqual(uploads, []);
    console.log(
      "PASS bilingual dark/light 320–1440px first-screen commands and six visible editor lines; no uploads",
    );
  } catch (e) {
    await p
      .screenshot({ path: path.join(artifacts, "failure.png"), fullPage: true })
      .catch(() => {});
    console.error("PAGE", p.url(), errors);
    throw e;
  } finally {
    await c.close();
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
