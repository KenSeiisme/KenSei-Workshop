import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { licensingFixture } from "../support/studio-license-fixture.mjs";

const f = await licensingFixture();
const { db, ids, call, install, renew } = f;
let checks = 0;
const check = () => checks++;
try {
  assert.equal((await call("account", {}, 1)).account.status, "revoked");
  check();
  assert.equal(
    (await call("request.save", { note: "show" }, undefined)).httpStatus,
    401,
  );
  check();
  let result = await call(
    "request.save",
    { note: "<img src=x onerror=alert(1)>", status: "active", userId: ids[0] },
    1,
  );
  assert.equal(result.httpStatus, 200);
  let req = result.request;
  assert.equal((await call("account", {}, 1)).account.status, "revoked");
  check();
  assert.equal(
    (await call("request.save", { note: req.note }, 1)).request.id,
    req.id,
  );
  check();
  assert.equal(
    (
      await call(
        "request.save",
        { id: req.id, version: req.version, note: "steal" },
        2,
      )
    ).httpStatus,
    409,
  );
  check();
  assert.equal((await call("admin.requests", {}, 1)).httpStatus, 403);
  check();
  assert.equal(
    (
      await call(
        "admin.review",
        {
          id: req.id,
          version: req.version,
          decision: "approved",
          maxDevices: 10,
        },
        1,
      )
    ).httpStatus,
    403,
  );
  check();
  req = (
    await call(
      "request.save",
      { id: req.id, version: req.version, note: "Rehearsal" },
      1,
    )
  ).request;
  assert.equal(req.version, 2);
  check();
  assert.equal(
    (
      await call(
        "admin.review",
        { id: req.id, version: 1, decision: "approved", maxDevices: 2 },
        0,
      )
    ).httpStatus,
    409,
  );
  check();
  req = (await call("request.cancel", { id: req.id, version: req.version }, 1))
    .request;
  assert.equal(req.status, "cancelled");
  assert.equal((await call("account", {}, 1)).account.status, "revoked");
  check();
  assert.equal(
    (
      await call(
        "admin.review",
        {
          id: req.id,
          version: req.version,
          decision: "approved",
          maxDevices: 2,
        },
        0,
      )
    ).httpStatus,
    409,
  );
  check();
  req = (await call("request.save", { note: "New request" }, 1)).request;
  assert.equal(
    (
      await call(
        "admin.review",
        {
          id: req.id,
          version: req.version,
          decision: "rejected",
          reply: "Please explain the show",
        },
        0,
      )
    ).request.status,
    "rejected",
  );
  check();
  let account = await call("account", {}, 1);
  assert.equal(account.request.reply, "Please explain the show");
  assert.equal(account.account.status, "revoked");
  assert.equal(account.requests.length, 2);
  check();
  req = (await call("request.save", { note: "Stage test" }, 1)).request;
  const device = await install(1);
  assert.equal((await renew(device)).status, "revoked");
  check();
  const race = await Promise.all([
    call(
      "admin.review",
      { id: req.id, version: req.version, decision: "approved", maxDevices: 2 },
      0,
    ),
    call(
      "admin.review",
      { id: req.id, version: req.version, decision: "rejected" },
      0,
    ),
  ]);
  assert.equal(race.filter((r) => r.updated).length, 1);
  assert.equal(race.filter((r) => r.httpStatus === 409).length, 1);
  check();
  let lease = await renew(device);
  assert.equal(lease.status, "active");
  assert.ok(lease.token);
  assert.equal(lease.summary.request.status, "approved");
  assert.equal(lease.summary.activeDevices, 1);
  assert.equal(lease.summary.device.name, "QA computer");
  assert.ok(lease.summary.lastVerifiedAt);
  check();
  assert.equal(
    (await call("request.save", { note: "Already active" }, 1)).httpStatus,
    409,
  );
  check();
  assert.equal(
    (
      await call(
        "self.rename",
        { deviceId: device.deviceId, name: "Friendly name" },
        2,
      )
    ).httpStatus,
    404,
  );
  check();
  assert.equal(
    (
      await call(
        "self.rename",
        { deviceId: device.deviceId, name: "Friendly name" },
        1,
      )
    ).updated,
    true,
  );
  assert.equal((await renew(device)).summary.device.name, "Friendly name");
  check();
  const more = await Promise.all([install(1), install(1)]);
  const seats = await Promise.all(more.map(renew));
  assert.equal(seats.filter((r) => r.token).length, 1);
  assert.equal(seats.filter((r) => r.status === "device_limit").length, 1);
  check();
  assert.equal(
    (
      await call(
        "admin.update",
        { userId: ids[1], status: "active", maxDevices: 1 },
        0,
      )
    ).error,
    "unbind_first",
  );
  check();
  req = (await call("request.save", { note: "Manual approval" }, 2)).request;
  assert.equal(
    (
      await call(
        "admin.update",
        { userId: ids[2], status: "active", maxDevices: 2 },
        0,
      )
    ).updated,
    true,
  );
  assert.equal((await call("account", {}, 2)).request.status, "approved");
  check();
  assert.equal(
    (await call("request.cancel", { id: req.id, version: req.version }, 2))
      .httpStatus,
    409,
  );
  check();
  await call(
    "admin.update",
    { userId: ids[2], status: "revoked", maxDevices: 2 },
    0,
  );
  assert.equal((await call("account", {}, 2)).account.status, "revoked");
  check();
  for (let i = 100; i < 132; i++) {
    const id = `10000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
    await db.query("insert into auth.users values($1,$2)", [
      id,
      `paging${i}@example.invalid`,
    ]);
    await db.query("insert into auth.identities values($1,'google')", [id]);
    await db.query(
      "insert into studio_private.accounts(user_id,email)values($1,$2)",
      [id, `paging${i}@example.invalid`],
    );
    await db.query(
      "insert into studio_private.access_requests(user_id,note)values($1,$2)",
      [id, "Pagination"],
    );
  }
  const first = await call(
      "admin.requests",
      { filter: "pending", search: "paging" },
      0,
    ),
    second = await call(
      "admin.requests",
      { filter: "pending", search: "paging", offset: 25 },
      0,
    );
  assert.equal(first.requests.length, 25);
  assert.equal(second.requests.length, 7);
  assert.equal(first.total, 32);
  assert.equal(
    new Set([...first.requests, ...second.requests].map((r) => r.id)).size,
    32,
  );
  check();
  const users = await call(
    "admin.list",
    { paged: true, filter: "revoked", search: "paging" },
    0,
  );
  assert.equal(users.users.length, 25);
  assert.equal(users.total, 32);
  check();
  assert.ok(
    (await call("admin.list", {}, 0)).users.length > 25,
    "The legacy nonpaged API remains compatible",
  );
  check();
  assert.equal(
    (await call("request.save", { note: "x".repeat(501) }, 2)).httpStatus,
    400,
  );
  check();
  for (const role of ["anon", "authenticated"]) {
    await assert.rejects(() =>
      db.transaction(async (tx) => {
        await tx.exec("set local role " + role);
        await tx.query("select * from studio_private.access_requests");
      }),
    );
    await assert.rejects(() =>
      db.transaction(async (tx) => {
        await tx.exec("set local role " + role);
        await tx.query("select public.studio_license_rpc($1,$2,$3)", [
          "admin.requests",
          ids[0],
          {},
        ]);
      }),
    );
    check();
  }
  await fs.writeFile(
    "_qa/authorization-0.13.0/backend-result.json",
    JSON.stringify(
      {
        passed: true,
        checks,
        defaultRevoked: true,
        requestIsolation: true,
        atomicReview: true,
        threeInstallationsTwoSeats: true,
        legacyCompatibility: true,
      },
      null,
      2,
    ),
  );
  console.log(
    `PASS ${checks} request/review, ownership, race, seats, metadata and compatibility checks.`,
  );
} finally {
  await f.close();
}
