import { PGlite } from "@electric-sql/pglite";
import { build } from "esbuild";
import fs from "node:fs/promises";
import assert from "node:assert/strict";
await fs.mkdir("_qa", { recursive: true });
await build({
  entryPoints: ["supabase/functions/studio-license/index.ts"],
  outfile: "_qa/studio-license-edge.mjs",
  bundle: true,
  platform: "neutral",
  format: "esm",
  target: "es2022",
});
const { makeHandler, b64, hash, proofText } =
  await import("../../_qa/studio-license-edge.mjs");
const db = new PGlite();
await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
create schema auth;create table auth.users(id uuid primary key,email text);create table auth.identities(user_id uuid,provider text);
create schema vault;create table vault.secrets(id uuid primary key default gen_random_uuid(),secret text);
create view vault.decrypted_secrets as select id,secret decrypted_secret from vault.secrets;
create function vault.create_secret(text,text,text) returns uuid language sql as $$insert into vault.secrets(secret)values($1)returning id$$;`);
await db.exec(
  await fs.readFile(
    "supabase/migrations/20261202091214_kensei_studio_license.sql",
    "utf8",
  ),
);
const ids = [
  "11111111-1111-4111-8111-111111111111",
  "22222222-2222-4222-8222-222222222222",
  "33333333-3333-4333-8333-333333333333",
];
for (const [i, id] of ids.entries()) {
  await db.query("insert into auth.users values($1,$2)", [
    id,
    `license${i}@example.invalid`,
  ]);
  await db.query("insert into auth.identities values($1,'google')", [id]);
}
await db.query("insert into studio_private.admins(user_id)values($1)", [
  ids[0],
]);
// Exercise migration against existing active and legacy pending accounts.
await db.query(
  "insert into studio_private.accounts(user_id,email,status,max_devices,revision) values($1,'existing@example.invalid','active',3,7),($2,'legacy@example.invalid','pending',2,1)",
  [ids[0], ids[1]],
);
const defaultsMigration = (await fs.readdir("supabase/migrations")).find(
  (name) => name.endsWith("_studio_new_accounts_revoked.sql"),
);
assert.ok(defaultsMigration, "Default-revocation migration must be included");
await db.exec(
  await fs.readFile("supabase/migrations/" + defaultsMigration, "utf8"),
);
assert.deepEqual(
  (
    await db.query(
      "select status,max_devices,revision from studio_private.accounts where user_id=$1",
      [ids[0]],
    )
  ).rows[0],
  { status: "active", max_devices: 3, revision: 7 },
);
assert.equal(
  (
    await db.query(
      "select status from studio_private.accounts where user_id=$1",
      [ids[1]],
    )
  ).rows[0].status,
  "pending",
);
const requestsMigration = (await fs.readdir("supabase/migrations")).find((n) =>
  n.endsWith("_studio_access_requests_and_license_summary.sql"),
);
assert.ok(requestsMigration);
await db.exec(
  await fs.readFile("supabase/migrations/" + requestsMigration, "utf8"),
);
await db.exec(
  await fs.readFile(
    "supabase/migrations/20261203115035_studio_release_policy.sql",
    "utf8",
  ),
);
const rpc = async (operation, actor_id, body) =>
  db.transaction(async (tx) => {
    await tx.exec("set local role service_role");
    return (
      await tx.query("select public.studio_license_rpc($1,$2,$3) value", [
        operation,
        actor_id,
        body,
      ])
    ).rows[0].value;
  });
const handler = makeHandler({
  env: (k) =>
    ({
      SUPABASE_URL: "https://fixture.invalid",
      SUPABASE_SERVICE_ROLE_KEY: "server-only",
    })[k],
  request: async (url, opt) => {
    if (url.endsWith("/auth/v1/user")) {
      const i = Number(opt.headers.Authorization.split(".")[1]);
      return ids[i]
        ? Response.json({
            id: ids[i],
            email: `license${i}@example.invalid`,
            identities: [{ provider: "google" }],
          })
        : new Response(null, { status: 401 });
    }
    try {
      return Response.json(await rpc(...Object.values(JSON.parse(opt.body))));
    } catch (e) {
      console.error("SQL check:", JSON.parse(opt.body).operation, e.message);
      return Response.json({ message: e.message }, { status: 400 });
    }
  },
});
const call = async (action, p = {}, actor) => {
  const res = await handler(
    new Request("https://fixture.invalid/functions/v1/studio-license", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(actor === undefined
          ? {}
          : { Authorization: `Bearer test.${actor}.auth` }),
      },
      body: JSON.stringify({ action, ...p }),
    }),
  );
  return { status: res.status, ...(await res.json()) };
};
const update = async (user, status = "active", maxDevices = 2) =>
  call("admin.update", { userId: ids[user], status, maxDevices }, 0);
async function installation(user = 0) {
  const keys = await crypto.subtle.generateKey("Ed25519", true, [
    "sign",
    "verify",
  ]);
  const publicKey = b64(
      new Uint8Array(await crypto.subtle.exportKey("spki", keys.publicKey)),
    ),
    claimSecret = b64(crypto.getRandomValues(new Uint8Array(32)));
  const start = await call("pair.start", {
    installation: crypto.randomUUID(),
    publicKey,
    claimHash: await hash(claimSecret),
    name: "QA Windows PC",
  });
  assert.ok(start.id, JSON.stringify(start));
  assert.equal(start.code.length, 6);
  assert.equal(
    (await call("pair.approve", { id: start.id, code: start.code }, user))
      .approved,
    true,
  );
  const claim = await call("pair.poll", { id: start.id, claimSecret });
  assert.ok(claim.deviceId, JSON.stringify(claim));
  return {
    keys,
    publicKey,
    sessionSecret: claimSecret,
    deviceId: claim.deviceId,
    start,
    claimSecret,
  };
}
async function renew(d) {
  const c = await call("lease.challenge", d);
  assert.ok(c.nonce, JSON.stringify(c));
  const signature = b64(
    new Uint8Array(
      await crypto.subtle.sign(
        "Ed25519",
        d.keys.privateKey,
        new TextEncoder().encode(proofText(d.deviceId, c.nonce)),
      ),
    ),
  );
  return call("lease.finish", {
    ...d,
    keys: undefined,
    signature,
    nonce: c.nonce,
  });
}
let checks = 0;
function checked() {
  checks++;
}
assert.equal((await call("admin.list", {}, 1)).status, 403);
checked();
assert.equal((await call("key.read", {}, 0)).status, 400);
checked();
assert.equal(
  (
    await call(
      "admin.update",
      { userId: ids[1], status: "active", maxDevices: 2 },
      1,
    )
  ).status,
  403,
);
checked();
// Listing/signing in/pairing must never issue a license to a new account.
assert.equal(
  (await call("admin.list", {}, 0)).users.find((user) => user.id === ids[2])
    .status,
  "revoked",
);
checked();
assert.equal((await call("account", {}, 2)).account.status, "revoked");
checked();
const newDevice = await installation(2);
const deniedLease = await renew(newDevice);
assert.equal(deniedLease.status, "revoked");
assert.equal(deniedLease.token, undefined);
checked();
assert.equal((await call("account", {}, 2)).account.status, "revoked");
checked();
assert.equal((await update(2)).updated, true);
assert.equal((await renew(newDevice)).status, "active");
checked();
await update(2, "revoked");
const revokedLease = await renew(newDevice);
assert.equal(revokedLease.status, "revoked");
assert.equal(revokedLease.token, undefined);
checked();
assert.equal((await update(0)).updated, true);
checked();
assert.equal((await call("admin.list", {}, 0)).users.length, 3);
checked();
assert.ok((await call("admin.detail", { userId: ids[0] }, 0)).audit.length > 0);
checked();
const devices = await Promise.all([
  installation(),
  installation(),
  installation(),
]);
const results = await Promise.all(devices.map(renew));
assert.equal(results.filter((r) => r.token).length, 2);
assert.equal(results.filter((r) => r.status === "device_limit").length, 1);
checked();
const active = devices.filter((_, i) => results[i].token),
  keyMeta = await (
    await handler(new Request("https://fixture.invalid/?action=public-key"))
  ).json();
const token = results.find((r) => r.token).token,
  parts = token.split(".");
const vk = await crypto.subtle.importKey(
  "spki",
  Uint8Array.from(Buffer.from(keyMeta.publicKey, "base64url")),
  "Ed25519",
  false,
  ["verify"],
);
assert.ok(
  await crypto.subtle.verify(
    "Ed25519",
    vk,
    Buffer.from(parts[2], "base64url"),
    new TextEncoder().encode(parts[0] + "." + parts[1]),
  ),
);
checked();
const payload = JSON.parse(Buffer.from(parts[1], "base64url"));
assert.equal(payload.expiresAt - payload.issuedAt, 48 * 3600000);
checked();
assert.equal((await renew(active[0])).status, "active");
checked();
const d = active[0],
  challenge = await call("lease.challenge", d);
assert.equal(
  (
    await call("lease.finish", {
      ...d,
      keys: undefined,
      nonce: challenge.nonce,
      signature: b64(new Uint8Array(64)),
    })
  ).error,
  "invalid_proof",
);
checked();
const sig = b64(
  new Uint8Array(
    await crypto.subtle.sign(
      "Ed25519",
      d.keys.privateKey,
      new TextEncoder().encode(proofText(d.deviceId, challenge.nonce)),
    ),
  ),
);
assert.equal(
  (
    await call("lease.finish", {
      ...d,
      keys: undefined,
      nonce: challenge.nonce,
      signature: sig,
    })
  ).status,
  "active",
);
assert.equal(
  (
    await call("lease.finish", {
      ...d,
      keys: undefined,
      nonce: challenge.nonce,
      signature: sig,
    })
  ).error,
  "challenge_expired",
);
checked();
assert.equal((await update(0, "suspended")).updated, true);
assert.equal((await renew(d)).status, "suspended");
checked();
await update(0);
assert.equal((await renew(d)).status, "active");
checked();
assert.equal(
  (await call("self.unbind", { deviceId: d.deviceId }, 1)).status,
  404,
);
checked();
assert.equal(
  (await call("self.unbind", { deviceId: d.deviceId }, 0)).unbound,
  true,
);
assert.equal((await call("lease.challenge", d)).error, "signed_out");
checked();
assert.equal(
  (await renew(devices.find((x) => !active.includes(x)))).status,
  "active",
);
checked();
const account = await call("account", {}, 0);
assert.equal(account.transfersUsed, 1);
assert.ok(account.devices.length === 3);
checked();
assert.equal((await call("account", {}, 1)).devices.length, 0);
checked();
await call("self.unbind", { deviceId: active[1].deviceId }, 0);
assert.equal(
  (
    await call(
      "self.unbind",
      { deviceId: devices.find((x) => !active.includes(x)).deviceId },
      0,
    )
  ).error,
  "transfer_limit",
);
checked();
assert.equal((await call("admin.reset", { userId: ids[0] }, 0)).updated, true);
assert.equal((await call("account", {}, 0)).transfersUsed, 0);
checked();
for (const role of ["anon", "authenticated"]) {
  await assert.rejects(() =>
    db.transaction(async (tx) => {
      await tx.exec("set local role " + role);
      await tx.query("select public.studio_license_rpc($1,$2,$3)", [
        "admin.list",
        ids[0],
        {},
      ]);
    }),
  );
  checked();
  await assert.rejects(() =>
    db.transaction(async (tx) => {
      await tx.exec("set local role " + role);
      await tx.query("select * from studio_private.accounts");
    }),
  );
  checked();
}
const expired = await installation(1);
await db.query(
  "update studio_private.pairings set expires_at=now()-interval '1 minute' where id=$1",
  [expired.start.id],
);
assert.equal(
  (
    await call("pair.poll", {
      id: expired.start.id,
      claimSecret: expired.claimSecret,
    })
  ).error,
  "pair_expired",
);
checked();
const denied = await handler(
  new Request("https://fixture.invalid", {
    method: "POST",
    headers: { Origin: "https://attacker.invalid" },
    body: "{}",
  }),
);
assert.equal(denied.status, 403);
checked();
const file = "_qa/studio-license-result.json";
await fs.writeFile(
  file,
  JSON.stringify(
    {
      passed: true,
      checks,
      offlineHours: 48,
      localPostgres: true,
      concurrentActivationRequests: 3,
      acceptedSeats: 2,
      privateTables: true,
      signer: "ephemeral test Vault stub; not production Vault",
    },
    null,
    2,
  ),
);
console.log(
  "PASS " +
    checks +
    " local PostgreSQL/Edge licensing checks, 48-hour signatures, seats and RLS",
);
await db.close();
