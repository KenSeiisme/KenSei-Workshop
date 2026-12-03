const { chromium } = require("../support/browser.cjs");
const fs = require("node:fs/promises"),
  path = require("node:path"),
  assert = require("node:assert/strict");

// Only Google identity is faked. Browser requests go through the production
// Edge handler, input validation and all real SQL migrations in isolated PGlite.
(async () => {
  const { licensingFixture } =
    await import("../support/studio-license-fixture.mjs");
  const source = await fs.readFile("src/site/studio-license.js", "utf8"),
    catalog = {};
  for (const name of await fs.readdir("src/i18n/catalog"))
    if (name.endsWith(".json"))
      for (const entry of Object.values(
        JSON.parse(await fs.readFile("src/i18n/catalog/" + name, "utf8")),
      ))
        catalog[entry.en] = entry["zh-Hant"];
  const browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || "msedge",
    headless: true,
  });
  const out = path.resolve("_qa/studio-approval-integration-" + Date.now()),
    calls = [],
    errors = [];
  await fs.mkdir(out, { recursive: true });
  try {
    for (const locale of ["en", "zh-Hant"]) {
      const f = await licensingFixture(),
        device = await f.install(1),
        page = await browser.newPage();
      page.setDefaultTimeout(6000);
      page.on("pageerror", (e) => errors.push(e.message));
      const label = (v) => (locale === "zh-Hant" ? catalog[v] || v : v);
      const click = (v) =>
        page.getByRole("button", { name: label(v), exact: true }).click();
      const text = (v) => page.getByText(label(v), { exact: true }).first();
      const account = () => f.call("account", {}, 1);
      try {
        await page.route("https://fixture.invalid/**", async (route) => {
          if (
            new URL(route.request().url()).pathname ===
            "/functions/v1/studio-license"
          ) {
            const { action, ...body } = route.request().postDataJSON();
            const actor = Number(
              route.request().headers().authorization.split(".")[1],
            );
            const { httpStatus, ...value } = await f.call(action, body, actor);
            calls.push({
              locale,
              action,
              decision: body.decision,
              status: httpStatus,
              error: value.error,
            });
            return route.fulfill({ status: httpStatus, json: value });
          }
          return route.fulfill({
            contentType: "text/html",
            body: '<main><section data-studio-license="account"><div class="studio-license-content"></div><div class="studio-license-feedback"></div></section></main>',
          });
        });
        await page.goto(
          "https://fixture.invalid/projects/kensei-studio/account/?current=" +
            device.deviceId,
        );
        await page.evaluate(
          ({ locale, catalog, ids }) => {
            document.documentElement.lang = locale;
            const render = (v, args = []) =>
              args.reduce(
                (s, a, i) => s.replaceAll("{" + i + "}", a),
                locale === "zh-Hant" ? catalog[v] || v : v,
              );
            window.KenseiI18n = {
              msg: render,
              from: (v) => v,
              text: (e, v) => (e.textContent = v),
              confirm: () => true,
              localePath: (v) => v,
            };
            window.KENSEI_CONFIG = { supabaseUrl: "https://fixture.invalid" };
            window.KenseiWorkspace = {
              user: { id: ids[1] },
              client: {
                auth: {
                  getSession: async () => ({
                    data: {
                      session: {
                        access_token:
                          "test." +
                          (window.KenseiWorkspace.user.id === ids[0] ? 0 : 1) +
                          ".auth",
                      },
                    },
                  }),
                },
              },
            };
          },
          { locale, catalog, ids: f.ids },
        );
        await page.addScriptTag({ content: source });
        await text("This computer").waitFor();
        const input = () =>
          page.getByRole("textbox", {
            name: label("Optional note (up to 500 characters)"),
            exact: true,
          });
        await input().fill("Isolated approval contract test");
        await click("Submit application");
        await text("Pending review").waitFor();
        assert.equal((await account()).account.status, "revoked");
        const change = async (admin) => {
          await page.evaluate(
            ({ admin, ids }) => {
              document.querySelector(
                "[data-studio-license]",
              ).dataset.studioLicense = admin ? "admin" : "account";
              window.KenseiWorkspace.user.id = ids[admin ? 0 : 1];
            },
            { admin, ids: f.ids },
          );
          if (admin)
            await page
              .getByRole("button", {
                name: label("Reject application"),
                exact: true,
              })
              .waitFor();
          else
            await page
              .getByRole("heading", {
                name: "license1@example.invalid",
                exact: true,
              })
              .waitFor();
        };
        async function review(button, status) {
          const response = page.waitForResponse(
            (r) =>
              r.url().endsWith("/functions/v1/studio-license") &&
              r.request().postDataJSON()?.action === "admin.review",
          );
          await click(button);
          const received = await response,
            body = await received.json();
          assert.equal(
            received.status(),
            status,
            JSON.stringify({
              decision: received.request().postDataJSON().decision,
              error: body.error,
            }),
          );
          await page.waitForFunction(
            () =>
              !document
                .querySelector("[data-studio-license]")
                .hasAttribute("aria-busy"),
          );
          return body;
        }
        await change(true);
        await page
          .getByRole("textbox", {
            name: label("Reply (up to 500 characters)"),
            exact: true,
          })
          .fill("Please include a rehearsal date");
        await review("Reject application", 200);
        await change(false);
        await text("Rejected").waitFor();
        await text("Please include a rehearsal date").waitFor();
        assert.equal((await account()).account.status, "revoked");
        await input().fill("Rehearsal next Friday");
        await click("Submit application");
        await text("Pending review").waitFor();
        await change(true);
        // Keep the stale-review protection while correcting the wire contract.
        const reviewReply = page.getByRole("textbox", {
          name: label("Reply (up to 500 characters)"),
          exact: true,
        });
        await reviewReply.fill("Keep this review draft");
        await page
          .getByRole("spinbutton", {
            name: label("Computer limit"),
            exact: true,
          })
          .fill("3");
        const latest = (await account()).request;
        const edit = await f.call(
          "request.save",
          {
            id: latest.id,
            version: latest.version,
            note: "Changed while administrator reviewed",
          },
          1,
        );
        assert.equal(edit.httpStatus, 200);
        await review("Approve application", 409);
        assert.equal((await account()).account.status, "revoked");
        await text(
          "This application changed in another window. Refresh before continuing.",
        ).waitFor();
        await click("Reload application");
        await page.waitForFunction(
          () =>
            document.querySelector(
              "[data-studio-license] .studio-license-review textarea",
            )?.value === "Keep this review draft",
        );
        await page.waitForFunction(
          () =>
            !document
              .querySelector("[data-studio-license]")
              .hasAttribute("aria-busy"),
        );
        await review("Approve application", 200);
        await change(false);
        await text("Approved").waitFor();
        const final = await account();
        assert.equal(final.account.status, "active");
        assert.equal(final.account.max_devices, 3);
        assert.equal(final.request.status, "approved");
        assert.equal(await input().count(), 0);
        const lease = await f.renew(device);
        assert.equal(lease.status, "active");
        assert.equal(lease.summary.request.status, "approved");
        const payload = JSON.parse(
          Buffer.from(lease.token.split(".")[1], "base64url"),
        );
        assert.equal(payload.expiresAt - payload.issuedAt, 48 * 3600000);
      } finally {
        await page.close();
        await f.close();
      }
    }
    assert.deepEqual(errors, []);
    assert.deepEqual(
      [
        ...new Set(
          calls
            .filter((c) => c.action === "admin.review")
            .map((c) => c.decision),
        ),
      ].sort(),
      ["approved", "rejected"],
    );
    await fs.writeFile(
      path.join(out, "result.json"),
      JSON.stringify(
        {
          passed: true,
          realEdgeValidation: true,
          realSqlMigrations: true,
          mockedGoogleIdentity: true,
          realGoogle: false,
          calls,
          errors,
        },
        null,
        2,
      ),
    );
    console.log(
      "PASS browser → production Edge validation → SQL: bilingual account switching, rejection, approval, stale versions and signed 48-hour lease.",
    );
    console.log(out);
  } catch (error) {
    await fs.writeFile(
      path.join(out, "failure.json"),
      JSON.stringify(
        { passed: false, error: String(error), calls, errors },
        null,
        2,
      ),
    );
    throw error;
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
