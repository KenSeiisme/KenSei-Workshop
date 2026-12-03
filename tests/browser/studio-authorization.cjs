const { chromium } = require("../support/browser.cjs");
const fs = require("node:fs/promises"),
  path = require("node:path"),
  assert = require("node:assert/strict");
(async () => {
  const source = await fs.readFile("src/site/studio-license.js", "utf8"),
    catalog = {};
  for (const name of await fs.readdir("src/i18n/catalog"))
    if (name.endsWith(".json"))
      for (const row of Object.values(
        JSON.parse(await fs.readFile("src/i18n/catalog/" + name, "utf8")),
      ))
        catalog[row.en] = row["zh-Hant"];
  const browser = await chromium.launch({
      channel: process.env.BROWSER_CHANNEL || "msedge",
      headless: true,
    }),
    out = "_qa/studio-approval-ui-" + Date.now();
  await fs.mkdir(out, { recursive: true });
  const errors = [];
  try {
    for (const locale of ["en", "zh-Hant"]) {
      const page = await browser.newPage({
        viewport: { width: 1100, height: 900 },
      });
      page.on("pageerror", (e) => errors.push(e.message));
      await page.route("https://fixture.invalid/**", (r) =>
        r.fulfill({
          contentType: "text/html",
          body: '<html><head></head><body><main class="studio-license-page"><section data-studio-license="account"><div class="studio-license-content"></div><div class="studio-license-feedback"></div></section></main></body></html>',
        }),
      );
      await page.goto(
        "https://fixture.invalid/projects/kensei-studio/account/?current=11111111-1111-4111-8111-111111111111",
      );
      await page.addStyleTag({
        content:
          "*{box-sizing:border-box}body{background:#111015;color:#f2edf3;font:16px sans-serif;margin:24px}main{margin:auto}input,select,textarea,button{background:#211e28;color:inherit;border:1px solid #ffffff30;padding:10px;border-radius:8px}" +
          (await fs.readFile("src/styles/studio-license.css", "utf8")),
      });
      await page.evaluate(
        ({ locale, catalog }) => {
          const render = (v, args = []) =>
            args.reduce(
              (s, a, i) => s.replaceAll("{" + i + "}", a),
              locale === "zh-Hant" ? catalog[v] || v : v,
            );
          document.documentElement.lang = locale;
          window.KenseiI18n = {
            msg: render,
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
                  data: { session: { access_token: "test" } },
                }),
              },
            },
          };
          window.__account = {
            email: "ordinary@example.invalid",
            status: "revoked",
            max_devices: 2,
          };
          window.__request = null;
          window.__history = [];
          window.__actions = [];
          window.__name = "QA PC";
          window.fetch = async (_url, init) => {
            const b = JSON.parse(init.body);
            window.__actions.push(b);
            const admin = window.KenseiWorkspace.user.id === "admin";
            if (b.action === "account")
              return Response.json({
                account: window.__account,
                devices: [
                  {
                    id: "11111111-1111-4111-8111-111111111111",
                    name: window.__name,
                    state: "pending",
                    createdAt: "2026-12-03T00:00:00Z",
                    lastVerified: null,
                  },
                ],
                transfersUsed: 0,
                admin,
                request: window.__request,
                requests: window.__history,
                pendingRequestCount:
                  window.__request?.status === "pending" ? 1 : 0,
              });
            if (b.action === "self.rename") {
              window.__name = b.name;
              return Response.json({ updated: true });
            }
            if (b.action === "request.save") {
              const old = window.__request;
              if (b.id && (b.id !== old?.id || b.version !== old?.version))
                return Response.json({ error: "conflict" }, { status: 409 });
              window.__request = {
                id: b.id || crypto.randomUUID(),
                note: b.note,
                status: "pending",
                version: (old?.version || 0) + 1,
                createdAt: Date.now(),
                updatedAt: Date.now(),
                reply: "",
              };
              window.__history = [window.__request];
              return Response.json({ request: window.__request });
            }
            if (b.action === "request.cancel") {
              window.__request = {
                ...window.__request,
                status: "cancelled",
                version: window.__request.version + 1,
              };
              return Response.json({ request: window.__request });
            }
            if (b.action === "admin.requests")
              return admin
                ? Response.json({
                    requests:
                      window.__request?.status === b.filter
                        ? [
                            {
                              ...window.__request,
                              email: window.__account.email,
                              maxDevices: 2,
                            },
                          ]
                        : [],
                    total: window.__request?.status === b.filter ? 1 : 0,
                    pendingCount:
                      window.__request?.status === "pending" ? 1 : 0,
                  })
                : Response.json({ error: "forbidden" }, { status: 403 });
            if (b.action === "admin.review") {
              if (!["approved", "rejected"].includes(b.decision))
                return Response.json(
                  { error: "invalid_request" },
                  { status: 400 },
                );
              if (!admin)
                return Response.json({ error: "forbidden" }, { status: 403 });
              if (b.version !== window.__request.version)
                return Response.json({ error: "conflict" }, { status: 409 });
              window.__request = {
                ...window.__request,
                status: b.decision,
                reply: b.reply,
                version: b.version + 1,
              };
              if (b.decision === "approved") window.__account.status = "active";
              return Response.json({ updated: true });
            }
            throw Error("Unexpected mock action " + b.action);
          };
        },
        { locale, catalog },
      );
      await page.addScriptTag({ content: source });
      const label = (v) => (locale === "zh-Hant" ? catalog[v] || v : v);
      const click = (v) =>
        page.getByRole("button", { name: label(v), exact: true }).click();
      const text = (v) => page.getByText(label(v), { exact: true }).first();
      await text("This computer").waitFor();
      await page
        .getByRole("textbox", { name: label("Computer name"), exact: true })
        .fill("Rehearsal laptop");
      await click("Rename computer");
      await text("Rehearsal laptop").waitFor();
      const input = () =>
        page.getByRole("textbox", {
          name: label("Optional note (up to 500 characters)"),
          exact: true,
        });
      await input().fill("Stage rehearsal <script>not HTML</script>");
      await click("Submit application");
      await text("Pending review").waitFor();
      assert.equal(
        await page.evaluate(() => window.__account.status),
        "revoked",
      );
      await input().fill("Updated rehearsal note");
      await click("Update application");
      await click("Cancel application");
      await text("Cancelled").waitFor();
      await click("Submit application");
      await text("Pending review").waitFor();
      const change = async (admin) => {
        await page.evaluate((admin) => {
          document.querySelector(
            "[data-studio-license]",
          ).dataset.studioLicense = admin ? "admin" : "account";
          window.KenseiWorkspace.user.id = admin ? "admin" : "owner";
        }, admin);
      };
      await change(true);
      await page
        .getByRole("button", { name: label("Reject application"), exact: true })
        .waitFor();
      await page
        .getByRole("textbox", {
          name: label("Reply (up to 500 characters)"),
          exact: true,
        })
        .fill("Please add a rehearsal date");
      await click("Reject application");
      await change(false);
      await text("Rejected").waitFor();
      await text("Please add a rehearsal date").waitFor();
      await input().fill("Rehearsal next Friday");
      await click("Submit application");
      await change(true);
      await page
        .getByRole("button", {
          name: label("Approve application"),
          exact: true,
        })
        .waitFor();
      await click("Approve application");
      await change(false);
      await text("Approved").waitFor();
      assert.equal(await input().count(), 0);
      assert.equal(
        await page.evaluate(() => window.__account.status),
        "active",
      );
      assert.ok(
        await page.evaluate(() =>
          window.__actions
            .filter((a) => a.action === "admin.review")
            .every((a) => Number.isInteger(a.version) && a.version > 0),
        ),
      );
      await page.setViewportSize({ width: 390, height: 844 });
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 2,
        ),
      );
      await page.screenshot({
        path: path.join(out, locale + "-account.png"),
        fullPage: true,
      });
      await page.close();
    }
    assert.deepEqual(errors, []);
    await fs.writeFile(
      path.join(out, "result.json"),
      JSON.stringify(
        {
          passed: true,
          locales: ["en", "zh-Hant"],
          applicationLifecycle: true,
          explicitAdminApproval: true,
          rename: true,
          mobile: true,
          mockedIdentity: true,
          realGoogle: false,
        },
        null,
        2,
      ),
    );
    console.log(
      "PASS bilingual application/edit/cancel/reject/resubmit/approve, computer rename, safe text and mobile layout.",
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
