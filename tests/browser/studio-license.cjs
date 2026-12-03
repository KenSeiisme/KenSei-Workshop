const { chromium } = require("../support/browser.cjs");
const fs = require("node:fs/promises"),
  path = require("node:path"),
  http = require("node:http"),
  assert = require("node:assert/strict");
(async () => {
  const baseDir = path.resolve("dist"),
    out = path.resolve("_qa/authorization-0.13.0/legacy-browser");
  await fs.mkdir(out, { recursive: true });
  const server = http.createServer(async (req, res) => {
    try {
      const u = new URL(req.url, "http://localhost");
      let name = path.resolve(baseDir, "." + decodeURIComponent(u.pathname));
      if (!name.startsWith(baseDir + path.sep)) throw Error("path");
      if ((await fs.stat(name)).isDirectory())
        name = path.join(name, "index.html");
      const ext = path.extname(name);
      res.setHeader(
        "Content-Type",
        {
          ".html": "text/html",
          ".js": "text/javascript",
          ".mjs": "text/javascript",
          ".css": "text/css",
          ".json": "application/json",
          ".svg": "image/svg+xml",
        }[ext] || "application/octet-stream",
      );
      res.end(await fs.readFile(name));
    } catch {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = "http://127.0.0.1:" + server.address().port;
  const browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || "msedge",
    headless: true,
  });
  const errors = [],
    actions = [];
  try {
    for (const locale of ["en", "zh-Hant"])
      for (const mode of ["account", "admin"]) {
        const context = await browser.newContext({
          viewport: { width: 1200, height: 800 },
        });
        const page = await context.newPage();
        page.on("pageerror", (e) => errors.push(e.message));
        await page.addInitScript(() => {
          const mock = {
            user: { id: "fixture-user" },
            client: {
              auth: {
                getSession: async () => ({
                  data: { session: { access_token: "test-token" } },
                  error: null,
                }),
              },
            },
            openAuth: () => {},
          };
          Object.defineProperty(window, "KenseiWorkspace", {
            configurable: true,
            get: () => mock,
            set: () => {},
          });
        });
        await page.route("**/functions/v1/studio-license", async (route) => {
          const body = route.request().postDataJSON(),
            action = body.action;
          actions.push(action);
          const account = {
            user_id: "fixture-user",
            id: "fixture-user",
            email: "qa@example.invalid",
            status: "active",
            max_devices: 2,
          };
          const devices = [
            {
              id: "fixture-device",
              name: "QA Windows PC",
              state: "active",
              lastVerified: "2026-12-02T00:00:00Z",
            },
          ];
          const value =
            action === "account"
              ? { account, devices, admin: true, transfersUsed: 0 }
              : action === "pair.inspect"
                ? { name: "QA Windows PC", code: "123456" }
                : action === "admin.list"
                  ? { users: [{ ...account, id: "fixture-user" }] }
                  : action === "admin.detail"
                    ? {
                        devices,
                        audit: [
                          {
                            action: "admin.update",
                            created_at: "2026-12-02T00:00:00Z",
                          },
                        ],
                      }
                    : { ok: true };
          await route.fulfill({ json: value });
        });
        await page.goto(
          base +
            (locale === "en" ? "" : "/zh-hant") +
            "/projects/kensei-studio/" +
            mode +
            "/?pair=11111111-1111-4111-8111-111111111111",
        );
        const panel = page.locator(".studio-license-content");
        if (mode === "admin")
          await panel
            .getByRole("button", {
              name: locale === "en" ? "Accounts" : "帳號清單",
              exact: true,
            })
            .click();
        await panel
          .getByText("qa@example.invalid", { exact: true })
          .first()
          .waitFor();
        assert.equal(
          await page.locator('script[src="/site/analytics.js"]').count(),
          0,
        );
        if (mode === "account") {
          await panel
            .getByRole("button", {
              name:
                locale === "en" ? "Authorize this computer" : "授權這台電腦",
              exact: true,
            })
            .click();
          await panel
            .getByText(
              locale === "en"
                ? "Sign-in approved. Return to KenSei Studio to continue."
                : "已確認登入，請回到 KenSei Studio 繼續。",
              { exact: true },
            )
            .waitFor();
        } else {
          await panel
            .getByRole("button", {
              name: locale === "en" ? "Computers and history" : "電腦與紀錄",
              exact: true,
            })
            .click();
          await panel
            .getByText(
              locale === "en" ? "Authorization changed" : "變更使用權",
              { exact: true },
            )
            .waitFor();
        }
        await page.screenshot({
          path: path.join(out, locale + "-" + mode + ".png"),
          fullPage: true,
        });
        await page.setViewportSize({ width: 390, height: 844 });
        assert.ok(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth + 2,
          ),
        );
        await page.screenshot({
          path: path.join(out, locale + "-" + mode + "-mobile.png"),
          fullPage: true,
        });
        await context.close();
      }
    assert.deepEqual(errors, []);
    assert.ok(actions.includes("pair.approve"));
    assert.ok(actions.includes("admin.detail"));
    await fs.writeFile(
      path.join(out, "result.json"),
      JSON.stringify(
        {
          passed: true,
          locales: ["en", "zh-Hant"],
          desktopAndMobile: true,
          mockedGoogleIdentity: true,
          realServerAuthentication: false,
          actions,
          errors,
        },
        null,
        2,
      ),
    );
    console.log(
      "PASS bilingual account, pairing approval, administrator details and mobile layout with isolated mock identity.",
    );
  } finally {
    await browser.close();
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
