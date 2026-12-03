import { PGlite } from "@electric-sql/pglite";
import { build } from "esbuild";
import fs from "node:fs/promises";

export async function licensingFixture() {
  await fs.mkdir("_qa/authorization-0.13.0", { recursive: true });
  await build({
    entryPoints: ["supabase/functions/studio-license/index.ts"],
    outfile: "_qa/authorization-0.13.0/edge.mjs",
    bundle: true,
    platform: "neutral",
    format: "esm",
    target: "es2022",
  });
  const { makeHandler, b64, hash, proofText, proofTextV2 } =
    await import("../../_qa/authorization-0.13.0/edge.mjs");
  const db = new PGlite();
  await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
create schema auth;create table auth.users(id uuid primary key,email text);create table auth.identities(user_id uuid,provider text);
create schema vault;create table vault.secrets(id uuid primary key default gen_random_uuid(),secret text);
create view vault.decrypted_secrets as select id,secret decrypted_secret from vault.secrets;
create function vault.create_secret(text,text,text) returns uuid language sql as $$insert into vault.secrets(secret)values($1)returning id$$;`);
  const files = (await fs.readdir("supabase/migrations"))
    .filter((name) =>
      /^\d+_(?:kensei_studio_license|studio_[a-z0-9_]+)\.sql$/.test(name),
    )
    .sort();
  for (const required of [
    "kensei_studio_license",
    "studio_new_accounts_revoked",
    "studio_access_requests_and_license_summary",
    "studio_release_policy",
  ])
    if (!files.some((name) => name.endsWith("_" + required + ".sql")))
      throw Error("Missing required Studio migration: " + required);
  for (const file of files)
    await db.exec(await fs.readFile("supabase/migrations/" + file, "utf8"));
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
  const rpc = (op, actor, body) =>
    db.transaction(async (tx) => {
      await tx.exec("set local role service_role");
      return (
        await tx.query("select public.studio_license_rpc($1,$2,$3) value", [
          op,
          actor,
          body,
        ])
      ).rows[0].value;
    });
  const handler = makeHandler({
    env: (k) =>
      ({
        SUPABASE_URL: "https://fixture.invalid",
        SUPABASE_SERVICE_ROLE_KEY: "test-server-only",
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
        const { operation, actor_id, body } = JSON.parse(opt.body);
        return Response.json(await rpc(operation, actor_id, body));
      } catch (e) {
        console.error("QA RPC", JSON.parse(opt.body).operation, e.message);
        return Response.json({ message: e.message }, { status: 400 });
      }
    },
  });
  const call = async (action, body = {}, actor) => {
    const response = await handler(
      new Request("https://fixture.invalid/functions/v1/studio-license", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(actor === undefined
            ? {}
            : { Authorization: `Bearer test.${actor}.auth` }),
        },
        body: JSON.stringify({ action, ...body }),
      }),
    );
    return { httpStatus: response.status, ...(await response.json()) };
  };
  async function install(user = 1) {
    const pair = await crypto.subtle.generateKey("Ed25519", true, [
      "sign",
      "verify",
    ]);
    const publicKey = b64(
      new Uint8Array(await crypto.subtle.exportKey("spki", pair.publicKey)),
    );
    const secret = b64(crypto.getRandomValues(new Uint8Array(32)));
    const ticket = await call("pair.start", {
      installation: crypto.randomUUID(),
      publicKey,
      claimHash: await hash(secret),
      name: "QA computer",
    });
    if (!ticket.id) throw Error(JSON.stringify(ticket));
    await call("pair.approve", { id: ticket.id, code: ticket.code }, user);
    const claimed = await call("pair.poll", {
      id: ticket.id,
      claimSecret: secret,
    });
    return { pair, deviceId: claimed.deviceId, sessionSecret: secret };
  }
  async function renew(device, clientVersion) {
    if (typeof clientVersion !== "string") clientVersion = undefined;
    const base = {
      deviceId: device.deviceId,
      sessionSecret: device.sessionSecret,
      ...(clientVersion ? { clientVersion, protocolVersion: 2 } : {}),
    };
    const challenge = await call("lease.challenge", base);
    if (!challenge.nonce) return challenge;
    const signature = b64(
      new Uint8Array(
        await crypto.subtle.sign(
          "Ed25519",
          device.pair.privateKey,
          new TextEncoder().encode(
            clientVersion
              ? proofTextV2(device.deviceId, challenge.nonce, clientVersion)
              : proofText(device.deviceId, challenge.nonce),
          ),
        ),
      ),
    );
    return call("lease.finish", { ...base, nonce: challenge.nonce, signature });
  }
  return { db, ids, rpc, call, install, renew, close: () => db.close() };
}
