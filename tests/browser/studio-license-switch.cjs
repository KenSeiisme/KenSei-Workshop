const path = require("node:path"),
  fs = require("node:fs/promises"),
  assert = require("node:assert/strict");
const root = path.resolve(".");
const { chromium } = require(path.join(root, "tests/support/browser.cjs"));
(async () => {
  const source = await fs.readFile(
    process.env.STUDIO_LICENSE_SOURCE ||
      path.join(root, "src/site/studio-license.js"),
    "utf8",
  );
  const browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || "msedge",
    headless: true,
  });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    await page.setContent(
      '<section data-studio-license="account"><div class="studio-license-content"></div><div class="studio-license-feedback"></div></section>',
    );
    await page.evaluate(() => {
      window.KenseiI18n = {
        msg: (v, args = []) =>
          args.reduce((s, a, i) => s.replace("{" + i + "}", a), v),
        from: (v) => v,
        text: (e, v) => (e.textContent = v),
        confirm: () => true,
        localePath: (v) => v,
      };
      window.KENSEI_CONFIG = { supabaseUrl: "https://fixture.invalid" };
      window.KenseiWorkspace = {
        user: { id: "owner" },
        client: {
          auth: {
            getSession: async () => ({
              data: {
                session: { access_token: window.KenseiWorkspace.user.id },
              },
            }),
          },
        },
      };
      window.__hold = false;
      window.__pending = false;
      window.fetch = async (_url, options) => {
        const actor = options.headers.Authorization.replace("Bearer ", "");
        if (window.__hold) {
          window.__pending = true;
          await new Promise((resolve) => (window.__release = resolve));
        }
        return Response.json({
          account: {
            email: actor + "@example.invalid",
            status: "active",
            max_devices: 2,
          },
          devices: [],
          transfersUsed: 0,
          admin: false,
        });
      };
    });
    await page.addScriptTag({ content: source });
    await page.getByText("owner@example.invalid", { exact: true }).waitFor();
    await page.waitForTimeout(600);
    await page.evaluate(() => (window.__hold = true));
    await page
      .getByRole("button", { name: "Refresh authorization", exact: true })
      .click();
    await page.waitForFunction(() => window.__pending);
    await page.evaluate(() => (window.KenseiWorkspace.user = { id: "other" }));
    await page
      .getByText("owner@example.invalid", { exact: true })
      .waitFor({ state: "detached", timeout: 1800 });
    await page.evaluate(() => {
      window.__hold = false;
      window.__release();
    });
    await page.getByText("other@example.invalid", { exact: true }).waitFor();
    assert.equal(
      await page.getByText("owner@example.invalid", { exact: true }).count(),
      0,
    );
    await fs.mkdir("_qa/studio-license-switch", { recursive: true });
    await fs.writeFile(
      "_qa/studio-license-switch/result.json",
      JSON.stringify(
        {
          passed: true,
          accountChangeDuringPendingRequest: true,
          oldAccountCleared: true,
          newAccountReloaded: true,
        },
        null,
        2,
      ),
    );
    console.log(
      "PASS account changes clear old authorization data and reload after pending requests.",
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
