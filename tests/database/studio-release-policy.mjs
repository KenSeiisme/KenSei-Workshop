import assert from "node:assert/strict";
import { licensingFixture } from "../support/studio-license-fixture.mjs";
const f = await licensingFixture();
let count = 0;
const ok = () => count++;
try {
  await f.call("account", {}, 1);
  await f.call(
    "admin.update",
    { userId: f.ids[1], status: "active", maxDevices: 2 },
    0,
  );
  const device = await f.install();
  assert.equal((await f.renew(device)).status, "active");
  ok();
  assert.equal((await f.renew(device, "0.14.0")).status, "active");
  ok();
  const activation = {
    latestVersion: "0.14.0",
    minimumVersion: "0.14.0",
    verified: true,
    sha256: "a".repeat(64),
    downloadUrl:
      "https://kensei-workshop.vercel.app/downloads/kensei-studio/windows/x64/KenSei-Studio-Setup.exe",
  };
  await assert.rejects(
    () => f.rpc("release.activate", f.ids[1], activation),
    /forbidden/,
  );
  ok();
  assert.notEqual(
    (await f.call("release.activate", activation, 1)).httpStatus,
    200,
  );
  ok();
  await f.db.exec("set role authenticated");
  await assert.rejects(
    () => f.db.query("select * from studio_private.release_policy"),
    /permission denied/,
  );
  ok();
  await f.db.exec("reset role");
  await f.rpc("release.activate", null, activation);
  const old = await f.renew(device);
  assert.equal(old.httpStatus, 426);
  assert.equal(old.requiredVersion, "0.14.0");
  ok();
  assert.equal(
    (await f.renew(device, "0.13.0")).error,
    "client_update_required",
  );
  ok();
  assert.equal((await f.renew(device, "0.14.0")).status, "active");
  ok();
  assert.equal((await f.call("account", {}, 1)).account.status, "active");
  ok();
  const base = {
    deviceId: device.deviceId,
    sessionSecret: device.sessionSecret,
    clientVersion: "0.14.0",
    protocolVersion: 2,
  };
  const challenge = await f.call("lease.challenge", base);
  const text = `KENSEI-STUDIO-LEASE-V2\n${device.deviceId}\n${challenge.nonce}\n0.13.0\n2`;
  const signature = Buffer.from(
    await crypto.subtle.sign(
      "Ed25519",
      device.pair.privateKey,
      new TextEncoder().encode(text),
    ),
  ).toString("base64url");
  assert.equal(
    (
      await f.call("lease.finish", {
        ...base,
        nonce: challenge.nonce,
        signature,
      })
    ).error,
    "invalid_proof",
  );
  ok();
  await assert.rejects(
    () =>
      f.rpc("release.activate", null, {
        ...activation,
        minimumVersion: "0.12.0",
      }),
    /invalid_request/,
  );
  ok();
  assert.equal((await f.call("signout", base)).error, undefined);
  ok();
  console.log(
    `PASS ${count} release policy checks with real Edge handler and SQL; no production policy changed.`,
  );
} finally {
  await f.close();
}
