const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { PDFDocument, degrees } = require("pdf-lib");
const { unzipSync } = require("fflate");
const { chromium } = require("../support/browser.cjs");
const base = process.env.TEST_BASE_URL || "http://127.0.0.1:8769";
const output = path.resolve(
  process.env.WORKSHOP_BROWSER_ARTIFACTS || "_qa/visual-studios",
  process.env.WORKSHOP_BROWSER_ENGINE || "chromium",
);
(async () => {
  await fs.mkdir(output, { recursive: true });
  const browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || "msedge",
    headless: true,
  });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    acceptDownloads: true,
  });
  await context.route("**/config.js", (r) =>
    r.fulfill({
      contentType: "application/javascript",
      body: "window.KENSEI_CONFIG={};",
    }),
  );
  const page = await context.newPage(),
    errors = [],
    network = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (d) => d.accept());
  page.on("request", (r) => {
    if (
      /^https?:/.test(r.url()) &&
      !r.url().startsWith(base) &&
      r.method() !== "GET"
    )
      network.push(r.url());
  });
  const open = async (slug, locale = "") => {
    await page.goto(base + locale + "/tools/" + slug + "/");
    await page.waitForSelector("[data-ready=true]");
  };
  const dl = async (fn) => {
    const pending = page.waitForEvent("download", { timeout: 90000 });
    await fn();
    return fs.readFile(await (await pending).path());
  };
  const pngSize = (bytes) => {
    assert.equal(bytes.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  };
  const synthetic = async () =>
    Buffer.from(
      await page.evaluate(() => {
        const c = document.createElement("canvas");
        c.width = 400;
        c.height = 200;
        const x = c.getContext("2d");
        x.fillStyle = "#ff0000";
        x.fillRect(0, 0, 200, 200);
        x.fillStyle = "#00ff00";
        x.fillRect(200, 0, 200, 200);
        return c.toDataURL().split(",")[1];
      }),
      "base64",
    );
  try {
    await open("design-studio");
    await page.getByRole("button", { name: "Add text", exact: true }).click();
    const text = page.locator(".visual-properties textarea");
    await text.fill("海報 · Design");
    await text.press("Tab");
    await page.setInputFiles("#design-files", {
      name: "source.png",
      mimeType: "image/png",
      buffer: await synthetic(),
    });
    await page.waitForFunction(
      () => document.querySelectorAll("[data-design-layer]").length === 2,
    );
    const xProp = page.locator('[data-design-prop="x"]'),
      yProp = page.locator('[data-design-prop="y"]');
    await xProp.fill("80");
    await xProp.press("Tab");
    await yProp.fill("90");
    await yProp.press("Tab");
    assert.equal(await xProp.inputValue(), "80");
    assert.equal(await yProp.inputValue(), "90");
    await page.getByLabel("Lock layer", { exact: true }).check();
    assert.equal(await xProp.isDisabled(), true);
    await page.getByLabel("Lock layer", { exact: true }).uncheck();
    const board = page.locator("#design-canvas");
    await board.scrollIntoViewIfNeeded();
    const bounds = await board.boundingBox();
    const cx = bounds.x + (bounds.width * 458) / 1080,
      cy = bounds.y + (bounds.height * 279) / 1080;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 20, cy + 10, { steps: 3 });
    await page.mouse.up();
    assert(Number(await xProp.inputValue()) > 80);
    assert(Number(await yProp.inputValue()) > 90);
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await page.locator("[data-design-layer]").first().click();
    assert.equal(await xProp.inputValue(), "80");
    await page.getByRole("button", { name: "Redo", exact: true }).click();
    await page.locator("[data-design-layer]").first().click();
    assert(Number(await xProp.inputValue()) > 80);
    await page.fill("#design-name", "Poster QA");
    await page.evaluate(() => {
      window.__designPropertyNode = document.querySelector(
        '[data-design-prop="x"]',
      );
      const original = KenseiWorkspace.saveItem;
      KenseiWorkspace.saveItem = async (...args) => {
        await new Promise((resolve) => {
          window.__finishDesignSave = resolve;
        });
        KenseiWorkspace.saveItem = original;
        return original(...args);
      };
    });
    await page
      .getByRole("button", { name: "Save design", exact: true })
      .click();
    await page.waitForFunction(() => !!window.__finishDesignSave);
    await page.evaluate(() => KenseiI18n.setLocale("zh-Hant"));
    assert.equal(
      await page.evaluate(
        () =>
          window.__designPropertyNode ===
          document.querySelector('[data-design-prop="x"]'),
      ),
      true,
    );
    await page.evaluate(() => {
      window.__finishDesignSave();
    });
    await page.evaluate(() => KenseiI18n.setLocale("en"));
    await page
      .getByText("Design saved on this device.", { exact: true })
      .waitFor();
    const png = await dl(() =>
      page.getByRole("button", { name: "Export image", exact: true }).click(),
    );
    assert.deepEqual(pngSize(png), [1080, 1080]);
    await fs.writeFile(path.join(output, "design.png"), png);
    const backup = JSON.parse(
      (
        await dl(() =>
          page
            .getByRole("button", { name: "Download JSON", exact: true })
            .click(),
        )
      ).toString(),
    );
    assert.equal(backup.design.elements.length, 2);
    assert.equal(backup.design.elements[0].text, "海報 · Design");
    assert(!JSON.stringify(backup).includes("blob:"));
    assert(!JSON.stringify(backup).includes("data:image"));
    await page.reload();
    await page.waitForSelector("#design-canvas");
    await page
      .getByRole("button", { name: "Continue local layout", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Export image", exact: true })
      .click();
    await page
      .getByText("Select the missing images before exporting.", { exact: true })
      .first()
      .waitFor();
    await page.locator("[data-design-layer]").first().click();
    // 選圖槽位由按鈕設定，不能讓隱藏輸入跳過槽位選擇。
    await page
      .getByRole("button", { name: "Select image for this slot", exact: true })
      .click();
    await page.setInputFiles('input[type="file"][hidden]', {
      name: "replacement.png",
      mimeType: "image/png",
      buffer: await synthetic(),
    });
    await page.getByText("Image ready in this tab", { exact: true }).waitFor();
    await page.screenshot({
      path: path.join(output, "design-desktop.png"),
      fullPage: true,
    });
    console.log(
      "PASS design image export, layout-only backup and missing-slot recovery",
    );
    await page.goto(base + "/workspace/");
    await page
      .locator('#saved-drafts a[href*="design-studio"]')
      .first()
      .waitFor();
    await page
      .locator('#saved-drafts a[href*="design-studio"]')
      .first()
      .click();
    await page.waitForFunction(
      () => document.querySelectorAll("[data-design-layer]").length === 2,
    );
    assert.equal(await page.locator("#design-name").inputValue(), "Poster QA");

    await open("image-studio");
    await page.setInputFiles("#image-file", {
      name: "focus.png",
      mimeType: "image/png",
      buffer: await synthetic(),
    });
    await page.waitForFunction(
      () => !document.querySelector("#image-process").disabled,
    );
    await page.locator(".image-pipeline > summary").click();
    await page.getByLabel("Crop focus · horizontal", { exact: true }).fill("1");
    const variant = page.locator(".image-variants .action-row").first();
    await variant.locator('input[type="checkbox"]').check();
    await variant.locator('input[type="number"]').nth(0).fill("100");
    await variant.locator('input[type="number"]').nth(1).fill("100");
    await page.selectOption("#image-format", "image/png");
    await page.click("#image-process");
    await page.waitForFunction(
      () =>
        document.querySelectorAll("#batch-results a[download]").length === 1,
    );
    const focused = await dl(() =>
      page.locator("#batch-results a[download]").first().click(),
    );
    assert.deepEqual(pngSize(focused), [100, 100]);
    const pixel = await page.evaluate(async (b64) => {
      const img = new Image();
      img.src = "data:image/png;base64," + b64;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = c.height = 100;
      const cx = c.getContext("2d");
      cx.drawImage(img, 0, 0);
      return [...cx.getImageData(50, 50, 1, 1).data];
    }, focused.toString("base64"));
    assert(pixel[1] > 240 && pixel[0] < 15, pixel);
    const secondVariant = page.locator(".image-variants .action-row").nth(1);
    await secondVariant.locator('input[type="checkbox"]').check();
    await secondVariant.locator('input[type="number"]').nth(0).fill("200");
    await secondVariant.locator('input[type="number"]').nth(1).fill("100");
    await page.evaluate(() => {
      const original = HTMLCanvasElement.prototype.toBlob;
      let failed = false;
      HTMLCanvasElement.prototype.toBlob = function (callback, ...args) {
        if (!failed && this.width === 200) {
          failed = true;
          callback(null);
          return;
        }
        return original.call(this, callback, ...args);
      };
    });
    await page.click("#image-process");
    await page.locator("#image-retry-failed").waitFor();
    const firstURL = await page
      .locator("#batch-results a[download]")
      .first()
      .getAttribute("href");
    await page.click("#image-retry-failed");
    await page.waitForFunction(
      () =>
        document.querySelectorAll("#batch-results a[download]").length === 2,
    );
    assert.equal(
      await page
        .locator("#batch-results a[download]")
        .first()
        .getAttribute("href"),
      firstURL,
    );
    const imageZIP = unzipSync(await dl(() => page.click("#image-zip")));
    assert.equal(Object.keys(imageZIP).length, 2);
    assert(
      Object.values(imageZIP).some(
        (bytes) => pngSize(Buffer.from(bytes))[0] === 200,
      ),
    );
    console.log(
      "PASS focal crop uses right-side pixels and exact variant dimensions",
    );

    await open("graph-studio");
    await page
      .getByText("Graph ready · radians · undefined values remain gaps.", {
        exact: true,
      })
      .waitFor();
    await page.getByLabel("Function expression", { exact: true }).fill("a/x");
    await page
      .getByText("Graph ready · radians · undefined values remain gaps.", {
        exact: true,
      })
      .waitFor();
    const graphSVG = (
      await dl(() =>
        page.getByRole("button", { name: "Download SVG", exact: true }).click(),
      )
    ).toString();
    assert(graphSVG.includes("a/x"));
    const svgPath = /<path d="([^"]+)" fill="none"/.exec(graphSVG)?.[1];
    assert((svgPath.match(/M/g) || []).length >= 2);
    const samples = (
      await dl(() =>
        page
          .getByRole("button", { name: "Download sampled CSV", exact: true })
          .click(),
      )
    )
      .toString()
      .trim()
      .split(/\r?\n/);
    assert.equal(Number(samples[1].split(",")[1]), -10);
    const graphPNG = await dl(() =>
      page.getByRole("button", { name: "Download PNG", exact: true }).click(),
    );
    assert.deepEqual(pngSize(graphPNG), [2000, 1250]);
    const recoveryBefore = await page.evaluate(() =>
      localStorage.getItem("kensei-design-layout-v1:guest"),
    );
    const incoming = context.waitForEvent("page");
    await page
      .locator(".handoff-controls")
      .getByRole("button", { name: "Design Studio", exact: true })
      .click();
    const receiver = await incoming;
    await receiver.waitForFunction(
      () => document.querySelectorAll("[data-design-layer]").length === 1,
    );
    assert.equal(await receiver.locator("#design-canvas").count(), 1);
    assert.equal(
      await receiver.evaluate(() =>
        localStorage.getItem("kensei-design-layout-v1:guest"),
      ),
      recoveryBefore,
    );
    await receiver.close();
    await page
      .getByLabel("Function expression", { exact: true })
      .fill('import("x")');
    await page
      .getByText("Use x, a–d and the supported numeric functions only.", {
        exact: true,
      })
      .waitFor();
    await page
      .getByLabel("Function expression", { exact: true })
      .fill("sin(x)");
    await page
      .getByText("Graph ready · radians · undefined values remain gaps.", {
        exact: true,
      })
      .waitFor();
    await page.screenshot({
      path: path.join(output, "graph-desktop.png"),
      fullPage: true,
    });
    console.log(
      "PASS graph worker, discontinuity, PNG/SVG and expression rejection",
    );
    await page.locator("[data-site-theme-toggle]").click();
    await page.waitForFunction(
      () =>
        document
          .querySelector("#graph-plot svg > rect")
          ?.getAttribute("fill") === "#faf7fc",
    );
    assert.equal(
      await page
        .getByLabel("Function expression", { exact: true })
        .inputValue(),
      "sin(x)",
    );
    await page.locator("[data-site-theme-toggle]").click();

    await open("data-studio");
    await page.fill(
      "#data-csv",
      "code,value\n" +
        Array.from(
          { length: 120 },
          (_, i) => String(i + 1).padStart(3, "0") + "," + (i + 1),
        ).join("\n"),
    );
    await page.click("#data-csv-preview");
    await page.waitForSelector("#data-table tr:nth-child(5)");
    const charts = page.locator("#data-charts");
    await charts
      .getByRole("button", { name: "Refresh columns", exact: true })
      .click();
    await charts.getByLabel("X column", { exact: true }).selectOption("code");
    await charts.getByLabel("Y column", { exact: true }).selectOption("value");
    await charts
      .getByLabel("Convert selected columns to numbers", { exact: true })
      .check();
    await charts
      .getByRole("button", { name: "Create chart", exact: true })
      .click();
    await charts
      .getByText("Chart ready · 120 rows from the complete current result.", {
        exact: true,
      })
      .waitFor();
    const chart = (
      await dl(() =>
        charts
          .getByRole("button", { name: "Download SVG", exact: true })
          .click(),
      )
    ).toString();
    assert(chart.includes("120: 120"));
    assert.equal((chart.match(/<title>/g) || []).length, 120);
    assert.match(await page.locator("#data-csv").inputValue(), /001,1/);
    console.log(
      "PASS chart uses 120 rows across table pages and preserves leading zeros",
    );
    await page.getByRole("tab", { name: "Analyze", exact: true }).click();
    await page.setInputFiles("#analyze-files", {
      name: "values.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("code,value\n001,2\n002,3\n003,4"),
    });
    await page.waitForFunction(() =>
      document.querySelector("#analyze-sql").value.includes("SELECT"),
    );
    await page.fill(
      "#analyze-sql",
      "SELECT code, CAST(value AS DOUBLE) AS amount FROM table_1 ORDER BY code",
    );
    await page.getByRole("button", { name: "Run query", exact: true }).click();
    await page.locator("#analyze-status").waitFor({ timeout: 90000 });
    await charts.getByLabel("Data source", { exact: true }).selectOption("sql");
    await charts.getByLabel("X column", { exact: true }).selectOption("code");
    await charts.getByLabel("Y column", { exact: true }).selectOption("amount");
    await charts
      .getByLabel("Convert selected columns to numbers", { exact: true })
      .uncheck();
    await charts
      .getByRole("button", { name: "Create chart", exact: true })
      .click();
    await charts
      .getByText("Chart ready · 3 rows from the complete current result.", {
        exact: true,
      })
      .waitFor();

    const docs = [];
    for (let i = 0; i < 2; i++) {
      const doc = await PDFDocument.create();
      for (let n = 0; n < 2; n++) {
        const p = doc.addPage([420, 600]);
        if (n === 1) {
          p.setCropBox(20, 30, 370, 520);
          p.setRotation(degrees(90));
        }
      }
      const input = doc.getForm().createTextField("field" + i);
      input.setText("keep editable");
      input.addToPage(doc.getPages()[0], {
        x: 30,
        y: 300,
        width: 150,
        height: 30,
      });
      docs.push({
        name: "document-" + i + ".pdf",
        mimeType: "application/pdf",
        buffer: Buffer.from(await doc.save()),
      });
    }
    await open("pdf-toolkit");
    await page.selectOption("#pdf-operation", "stamp");
    await page.setInputFiles("#pdf-files", docs);
    await page.waitForFunction(
      () => document.querySelectorAll(".pdf-page-row").length === 4,
    );
    await page.fill("#pdf-number-format", "{page}/{pages}");
    await page
      .getByLabel("Continue numbering across PDFs", { exact: true })
      .check();
    await page.getByLabel("Header", { exact: true }).fill("文件 QA");
    await page.click("#pdf-output-preview");
    await page
      .getByText(
        "Actual output preview ready. Download the previewed PDF to keep it.",
        { exact: true },
      )
      .first()
      .waitFor({ timeout: 90000 });
    const pdf = await dl(() => page.click("#pdf-output-download")),
      document = await PDFDocument.load(pdf);
    assert.equal(document.getPageCount(), 2);
    assert.equal(
      document.getForm().getTextField("field0").getText(),
      "keep editable",
    );
    assert.equal(document.getPages()[1].getRotation().angle, 90);
    assert.equal(document.getPages()[1].getCropBox().x, 20);
    const texts = await page.evaluate(async (base64) => {
      const module = await import("/tool-scripts/pdf-studio-core.js");
      const doc = await module.pdfDocument(
        Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)),
      );
      try {
        const out = [];
        for (let i = 1; i <= doc.numPages; i++) {
          const p = await doc.getPage(i),
            text = await p.getTextContent();
          out.push(text.items.map((x) => x.str).join(" "));
        }
        return out;
      } finally {
        await module.closePdf(doc);
      }
    }, pdf.toString("base64"));
    assert.match(texts[0], /1\/4/);
    assert.match(texts[1], /2\/4/);
    assert.match(texts.join(" "), /文件 QA/);
    await fs.writeFile(path.join(output, "stamped.pdf"), pdf);
    console.log(
      "PASS actual batch PDF numbering, searchable Chinese, CropBox/rotation and editable form",
    );
    await page.getByLabel("Header", { exact: true }).fill("QA");
    const pdfZIP = unzipSync(await dl(() => page.click("#pdf-run")));
    assert.equal(Object.keys(pdfZIP).length, 2);
    for (const bytes of Object.values(pdfZIP))
      assert.equal((await PDFDocument.load(bytes)).getPageCount(), 2);

    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      for (const slug of ["design-studio", "graph-studio"])
        for (const locale of ["", "/zh-hant"]) {
          await open(slug, locale);
          if (width === 390)
            await page.locator("[data-site-theme-toggle]").click();
          const overflow = await page.evaluate(
            () => document.documentElement.scrollWidth > innerWidth + 1,
          );
          assert.equal(overflow, false, slug + locale + " " + width);
          if (width === 320)
            await page.screenshot({
              path: path.join(
                output,
                slug + (locale ? "-zh" : "-en") + "-320.png",
              ),
              fullPage: true,
            });
        }
    }
    assert.deepEqual(errors, []);
    assert.deepEqual(network, []);
    console.log(
      "PASS bilingual layouts 320/390/768/1440, no page errors and no file uploads",
    );
  } catch (error) {
    console.error(error);
    await page
      .screenshot({
        path: path.join(output, "failure.png"),
        fullPage: true,
        timeout: 5000,
      })
      .catch(() => {});
    throw error;
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
