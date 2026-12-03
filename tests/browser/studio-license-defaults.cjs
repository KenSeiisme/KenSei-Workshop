const { chromium } = require("../support/browser.cjs");
const fs = require("node:fs/promises"),
  path = require("node:path"),
  assert = require("node:assert/strict");

(async () => {
  const source = await fs.readFile(
    process.env.STUDIO_LICENSE_SOURCE || "src/site/studio-license.js",
    "utf8",
  );
  const browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || "msedge",
    headless: true,
  });
  try {
    for (const locale of ["en", "zh-Hant"]) {
      const page = await browser.newPage();
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.setContent(
        '<section data-studio-license="admin"><div class="studio-license-content"></div><div class="studio-license-feedback"></div></section>',
      );
      await page.evaluate((locale) => {
        const labels = {
          "Authorization status": "授權狀態",
          "Computer limit": "電腦數量",
          "Save authorization": "儲存授權",
          Revoked: "已撤銷",
          Authorized: "已授權",
          "Waiting for authorization": "等待授權",
        };
        window.KenseiI18n = {
          msg: (v) => v,
          from: (v) => (locale === "zh-Hant" ? labels[v] || v : v),
          text: (e, v) =>
            (e.textContent = locale === "zh-Hant" ? labels[v] || v : v),
          confirm: () => window.__confirm,
          localePath: (v) => v,
        };
        window.KENSEI_CONFIG = { supabaseUrl: "https://fixture.invalid" };
        window.KenseiWorkspace = {
          user: { id: "admin" },
          client: {
            auth: {
              getSession: async () => ({
                data: { session: { access_token: "test-admin" } },
              }),
            },
          },
        };
        window.__confirm = true;
        window.__saves = [];
        window.__users = [
          "pending",
          "revoked",
          "active",
          "suspended",
          undefined,
          "unexpected",
        ].map((status, i) => ({
          id: "user-" + i,
          email: "user" + i + "@example.invalid",
          status,
          max_devices: 2,
        }));
        window.fetch = async (_url, opt) => {
          const body = JSON.parse(opt.body);
          if (body.action === "account") return Response.json({ admin: true });
          if (body.action === "admin.requests")
            return Response.json({ requests: [], total: 0, pendingCount: 0 });
          if (body.action === "admin.list")
            return Response.json({ users: window.__users });
          if (body.action === "admin.update") {
            window.__saves.push(body);
            window.__users.find((u) => u.id === body.userId).status =
              body.status;
            return Response.json({ updated: true });
          }
          throw Error("Unexpected action " + body.action);
        };
      }, locale);
      await page.addScriptTag({ content: source });
      await page.getByRole("button", { name: "Accounts", exact: true }).click();
      const rows = page.locator(".studio-license-row");
      await rows.nth(5).waitFor();
      assert.deepEqual(
        await rows
          .locator("select")
          .evaluateAll((items) => items.map((i) => i.value)),
        ["revoked", "revoked", "active", "suspended", "revoked", "revoked"],
      );
      assert.equal(
        await page.evaluate(() => window.__saves.length),
        0,
        "Loading must not change authorization",
      );
      const saveLabel = locale === "en" ? "Save authorization" : "儲存授權";
      await rows.nth(0).locator("input").fill("3");
      await rows
        .nth(0)
        .getByRole("button", { name: saveLabel, exact: true })
        .click();
      await page.waitForFunction(
        () =>
          window.__saves.length === 1 &&
          !document.querySelector('[aria-busy="true"]'),
      );
      assert.deepEqual(
        await page.evaluate(() => ({
          status: window.__saves[0].status,
          maxDevices: window.__saves[0].maxDevices,
        })),
        { status: "revoked", maxDevices: 3 },
      );
      await rows.nth(1).locator("select").selectOption("active");
      await page.evaluate(() => (window.__confirm = false));
      await rows
        .nth(1)
        .getByRole("button", { name: saveLabel, exact: true })
        .click();
      assert.equal(
        await page.evaluate(() => window.__saves.length),
        1,
        "Cancelled approval must not grant access",
      );
      await page.evaluate(() => (window.__confirm = true));
      await rows
        .nth(1)
        .getByRole("button", { name: saveLabel, exact: true })
        .click();
      await page.waitForFunction(
        () =>
          window.__saves.length === 2 &&
          !document.querySelector('[aria-busy="true"]'),
      );
      assert.equal(
        await page.evaluate(() => window.__saves[1].status),
        "active",
      );
      assert.equal(
        await rows.nth(2).locator("select").inputValue(),
        "active",
        "Existing grants must remain selected",
      );
      assert.deepEqual(errors, []);
      await page.close();
    }
    const output = path.resolve("_qa/license-default-20261202");
    await fs.mkdir(output, { recursive: true });
    await fs.writeFile(
      path.join(output, "ui-result.json"),
      JSON.stringify(
        {
          passed: true,
          locales: ["en", "zh-Hant"],
          newAndPendingDefault: "revoked",
          existingGrantsPreserved: true,
          grantRequiresExplicitSelectionAndConfirmation: true,
        },
        null,
        2,
      ),
    );
    console.log(
      "PASS new/pending/unknown users default to revoked; unchanged saves, cancelled grants and explicit approval in both languages.",
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
