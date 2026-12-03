import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { licensingFixture } from "../support/studio-license-fixture.mjs";
const f = await licensingFixture();
let checks = 0;
try {
  const result = await f.call("account", {}, 1);
  assert.equal(result.account.status, "revoked");
  checks++;
  await f.db
    .exec(`insert into studio_private.rates(key,window_at)select 'expired-'||i,now()-interval '2 days' from generate_series(1,8)i;
    insert into studio_private.rates(key)values('live');`);
  const before = await f.db.query(
    "select count(*)::int n from studio_private.accounts",
  );
  const removed = (
    await f.db.query("select studio_private.cleanup_ephemeral(3) value")
  ).rows[0].value;
  assert.equal(removed.rates, 3);
  checks++;
  assert.equal(
    (
      await f.db.query(
        "select count(*)::int n from studio_private.rates where key like 'expired-%'",
      )
    ).rows[0].n,
    5,
  );
  checks++;
  assert.equal(
    (
      await f.db.query(
        "select count(*)::int n from studio_private.rates where key='live'",
      )
    ).rows[0].n,
    1,
  );
  checks++;
  assert.deepEqual(
    (await f.db.query("select count(*)::int n from studio_private.accounts"))
      .rows,
    before.rows,
  );
  checks++;
  assert.equal(
    (
      await f.db.query(
        "select has_function_privilege('anon','studio_private.cleanup_ephemeral(integer)','execute') permitted",
      )
    ).rows[0].permitted,
    false,
  );
  checks++;
  const source = (
    await f.db.query(
      "select prosrc from pg_proc where oid='studio_private.rpc_v012(text,uuid,jsonb)'::regprocedure",
    )
  ).rows[0].prosrc;
  assert.equal(
    source.includes("delete from studio_private.rates where window_at"),
    false,
  );
  checks++;
  const malformed = await f.call("request.save", { version: 0, id: "bad" }, 1);
  assert.equal(malformed.httpStatus, 400);
  assert.match(malformed.requestId, /^[0-9a-f-]{36}$/);
  assert.ok(malformed.fieldErrors);
  checks++;
  const { makeHandler } =
    await import("../../_qa/authorization-0.13.0/edge.mjs");
  const env = (k) =>
    ({
      SUPABASE_URL: "https://fixture.invalid",
      SUPABASE_SERVICE_ROLE_KEY: "test-only",
    })[k];
  const timed = makeHandler({
    env,
    upstreamTimeoutMs: 5,
    request: (_url, options) =>
      new Promise((_resolve, reject) =>
        options.signal.addEventListener(
          "abort",
          () => reject(options.signal.reason),
          { once: true },
        ),
      ),
  });
  const unavailable = await timed(
    new Request("https://fixture.invalid", {
      method: "POST",
      body: JSON.stringify({ action: "account" }),
    }),
  );
  assert.equal(unavailable.status, 503);
  const failure = await unavailable.json();
  assert.equal(failure.error, "service_unavailable");
  assert.ok(failure.requestId);
  assert.equal(failure.retryAfterMs, 5000);
  checks++;
  const limited = makeHandler({
    env,
    request: async () => Response.json({ allowed: false }),
  });
  const rate = await limited(
    new Request("https://fixture.invalid", {
      method: "POST",
      body: JSON.stringify({ action: "account" }),
    }),
  );
  assert.equal(rate.status, 429);
  assert.equal(rate.headers.get("Retry-After"), "60");
  assert.equal((await rate.json()).retryAfterMs, 60000);
  checks++;
  await fs.mkdir("_qa/reliability-0.16.0", { recursive: true });
  await fs.writeFile(
    "_qa/reliability-0.16.0/result.json",
    JSON.stringify({ passed: true, checks, isolated: true }, null, 2),
  );
  console.log(
    `PASS ${checks} isolated cleanup, permission, account preservation and additive error-contract checks`,
  );
} finally {
  await f.close();
}
