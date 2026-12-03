// Account tokens stay in the browser. Desktop credentials are installation-bound.
const ORIGINS = new Set(["https://kensei-workshop.vercel.app"]);
const UUID =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const B64 = /^[A-Za-z0-9_-]+$/;
const encoder = new TextEncoder();
export const b64 = (data: Uint8Array) =>
  btoa(String.fromCharCode(...data))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
export const unb64 = (value: string) =>
  Uint8Array.from(atob(value.replaceAll("-", "+").replaceAll("_", "/")), (c) =>
    c.charCodeAt(0),
  );
export const hash = async (value: string) =>
  Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", encoder.encode(value)),
    ),
    (v) => v.toString(16).padStart(2, "0"),
  ).join("");
export const proofText = (deviceId: string, nonce: string) =>
  `KENSEI-STUDIO-LEASE-V1\n${deviceId}\n${nonce}`;
export const proofTextV2 = (deviceId: string, nonce: string, version: string) =>
  `KENSEI-STUDIO-LEASE-V2\n${deviceId}\n${nonce}\n${version}\n2`;
type Dependencies = {
  env: (key: string) => string | undefined;
  request?: typeof fetch;
  upstreamTimeoutMs?: number;
};
export function makeHandler({
  env,
  request: upstream = fetch,
  upstreamTimeoutMs = 4000,
}: Dependencies) {
  // A slow dependency must not leave a browser or desktop action pending forever.
  const request: typeof fetch = async (input, init = {}) => {
    const signal = AbortSignal.any([
      ...(init.signal ? [init.signal] : []),
      AbortSignal.timeout(upstreamTimeoutMs),
    ]);
    return upstream(input, { ...init, signal });
  };
  const invalidField = (field: string) =>
    Object.assign(Error("invalid_request"), {
      fieldErrors: { [field]: "invalid" },
    });
  let signer:
    Promise<{ kid: string; publicKey: string; key: CryptoKey }> | undefined;
  async function rpc(
    operation: string,
    actor_id: string | null,
    body: unknown,
    signal?: AbortSignal,
  ) {
    const base = env("SUPABASE_URL"),
      key = env("SUPABASE_SERVICE_ROLE_KEY");
    if (!base || !key) throw Error("service_unavailable");
    const response = await request(base + "/rest/v1/rpc/studio_license_rpc", {
      method: "POST",
      signal,
      headers: {
        Authorization: "Bearer " + key,
        apikey: key,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ operation, actor_id, body }),
    });
    const data = await response.json();
    if (!response.ok)
      throw Error(
        [
          "forbidden",
          "unauthorized",
          "not_found",
          "unbind_first",
          "invalid_request",
          "conflict",
          "already_authorized",
        ].find((k) => String(data.message).includes(k)) ??
          "service_unavailable",
      );
    return data;
  }
  async function signing() {
    signer ??= (async () => {
      let value = await rpc("key.read", null, {});
      if (!value.privateKey) {
        const keys = (await crypto.subtle.generateKey("Ed25519", true, [
          "sign",
          "verify",
        ])) as CryptoKeyPair;
        const publicKey = b64(
          new Uint8Array(await crypto.subtle.exportKey("spki", keys.publicKey)),
        );
        value = await rpc("key.create", null, {
          kid: "studio-" + (await hash(publicKey)).slice(0, 16),
          publicKey,
          privateKey: JSON.stringify(
            await crypto.subtle.exportKey("jwk", keys.privateKey),
          ),
        });
      }
      return {
        kid: value.kid,
        publicKey: value.publicKey,
        key: await crypto.subtle.importKey(
          "jwk",
          JSON.parse(value.privateKey),
          "Ed25519",
          false,
          ["sign"],
        ),
      };
    })().catch((e) => {
      signer = undefined;
      throw e;
    });
    return signer;
  }
  async function lease(value: any) {
    if (value.status !== "active") return value;
    const key = await signing(),
      header = b64(
        encoder.encode(
          JSON.stringify({ alg: "EdDSA", typ: "JWT", kid: key.kid }),
        ),
      );
    const payload = b64(
      encoder.encode(
        JSON.stringify({
          ...value.payload,
          iss: env("SUPABASE_URL"),
          aud: "kensei-studio",
        }),
      ),
    );
    const input = header + "." + payload;
    return {
      status: "active",
      summary: value.summary,
      token:
        input +
        "." +
        b64(
          new Uint8Array(
            await crypto.subtle.sign("Ed25519", key.key, encoder.encode(input)),
          ),
        ),
    };
  }
  const text = (p: any, key: string, max: number) => {
    const v = p[key];
    if (typeof v !== "string" || !v || v.length > max || /[\x00-\x1f]/.test(v))
      throw invalidField(key);
    return v;
  };
  const uuid = (p: any, key: string) => {
    const v = text(p, key, 36);
    if (!UUID.test(v)) throw invalidField(key);
    return v;
  };
  const optionalText = (p: any, key: string) => {
    const value = p[key] ?? "";
    if (
      typeof value !== "string" ||
      [...value].length > 500 ||
      /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value)
    )
      throw invalidField(key);
    return value.trim();
  };
  const revision = (p: any) => {
    if (!Number.isInteger(p.version) || p.version < 1)
      throw invalidField("version");
    return p.version;
  };
  const page = (p: any) => {
    const offset = p.offset ?? 0;
    if (!Number.isInteger(offset) || offset < 0 || offset > 100000)
      throw Error("invalid_request");
    return {
      offset,
      search: typeof p.search === "string" ? p.search.slice(0, 100) : "",
      filter: typeof p.filter === "string" ? p.filter : "",
    };
  };
  async function session(p: any) {
    const deviceId = uuid(p, "deviceId"),
      secret = text(p, "sessionSecret", 64);
    if (!B64.test(secret) || secret.length < 40) throw Error("invalid_request");
    return { deviceId, sessionHash: await hash(secret) };
  }
  return async (req: Request) => {
    const requestId = crypto.randomUUID();
    const deadline = AbortSignal.any([req.signal, AbortSignal.timeout(10000)]);
    const callRpc = (op: string, actor: string | null, body: unknown) =>
      rpc(op, actor, body, deadline);
    const origin = req.headers.get("Origin") ?? "";
    const allowed =
      !origin ||
      ORIGINS.has(origin) ||
      /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin);
    const headers = {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": allowed
        ? origin || "https://kensei-workshop.vercel.app"
        : "null",
      "Access-Control-Allow-Headers":
        "authorization,apikey,content-type,x-client-info",
      "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
      Vary: "Origin",
      "X-Request-ID": requestId,
      "Access-Control-Expose-Headers": "X-Request-ID,Retry-After",
    };
    const send = (data: any, status = 200) =>
      new Response(
        JSON.stringify(data?.error ? { ...data, requestId } : data),
        {
          status,
          headers: {
            ...headers,
            ...(status === 429 ? { "Retry-After": "60" } : {}),
          },
        },
      );
    if (!allowed) return send({ error: "forbidden" }, 403);
    if (req.method === "OPTIONS")
      return new Response(null, { status: 204, headers });
    try {
      if (
        req.method === "GET" &&
        new URL(req.url).searchParams.get("action") === "public-key"
      ) {
        const key = await signing();
        return send({
          kid: key.kid,
          publicKey: key.publicKey,
          offlineHours: 48,
        });
      }
      if (req.method !== "POST") return send({ error: "invalid_request" }, 405);
      if (Number(req.headers.get("Content-Length")) > 16000)
        return send({ error: "invalid_request" }, 413);
      const reader = req.body?.getReader();
      let body = "",
        size = 0;
      if (!reader) throw Error("invalid_request");
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > 16000) {
          await reader.cancel();
          return send({ error: "invalid_request" }, 413);
        }
        body += new TextDecoder().decode(value, { stream: true });
      }
      const p = JSON.parse(body);
      if (!p || Array.isArray(p)) throw Error("invalid_request");
      const action = text(p, "action", 32);
      const rateKey = await hash(
        (
          req.headers.get("x-real-ip") ||
          req.headers.get("x-forwarded-for") ||
          "unknown"
        ).slice(0, 200),
      );
      const rate = await callRpc("rate", null, {
        key: rateKey + ":" + action,
        limit: action === "pair.start" ? 6 : 90,
      });
      if (!rate.allowed)
        return send({ error: "rate_limited", retryAfterMs: 60000 }, 429);
      if (action === "pair.start") {
        if (
          !(
            await callRpc("rate", null, {
              key: "global:pair.start",
              limit: 120,
            })
          ).allowed
        )
          return send({ error: "rate_limited", retryAfterMs: 60000 }, 429);
        const installation = uuid(p, "installation"),
          publicKey = text(p, "publicKey", 100),
          claimHash = text(p, "claimHash", 64),
          name = text(p, "name", 60);
        if (!/^[a-f0-9]{64}$/.test(claimHash) || !B64.test(publicKey))
          throw Error("invalid_request");
        const imported = await crypto.subtle.importKey(
          "spki",
          unb64(publicKey),
          "Ed25519",
          true,
          ["verify"],
        );
        if (
          b64(
            new Uint8Array(await crypto.subtle.exportKey("spki", imported)),
          ) !== publicKey
        )
          throw Error("invalid_request");
        const code = String(
          crypto.getRandomValues(new Uint32Array(1))[0] % 1000000,
        ).padStart(6, "0");
        return send(
          await callRpc(action, null, {
            installation,
            publicKey,
            keyDigest: await hash(publicKey),
            claimHash,
            name,
            code,
          }),
        );
      }
      if (action === "pair.poll" || action === "pair.cancel") {
        const id = uuid(p, "id"),
          secret = text(p, "claimSecret", 64);
        if (!B64.test(secret) || secret.length < 40)
          throw Error("invalid_request");
        return send(
          await callRpc(action === "pair.poll" ? "pair.claim" : action, null, {
            id,
            claimHash: await hash(secret),
          }),
        );
      }
      if (["lease.challenge", "lease.finish", "signout"].includes(action)) {
        const s = await session(p);
        const info = await callRpc("device.info", null, s);
        if (info.error) return send(info);
        if (action !== "signout") {
          const policy = await callRpc("release.policy", null, {});
          const validVersion =
            typeof p.clientVersion === "string" &&
            /^\d+\.\d+\.\d+$/.test(p.clientVersion);
          if (p.protocolVersion !== undefined && p.protocolVersion !== 2)
            throw Error("invalid_request");
          if (p.clientVersion !== undefined && !validVersion)
            throw Error("invalid_request");
          const older =
            validVersion &&
            policy.minimumVersion &&
            (() => {
              const a = p.clientVersion.split(".").map(Number),
                b = policy.minimumVersion.split(".").map(Number);
              return a.some(
                (n: number, i: number) =>
                  n < b[i] &&
                  a.slice(0, i).every((v: number, j: number) => v === b[j]),
              );
            })();
          if (
            policy.minimumVersion &&
            Date.parse(policy.effectiveAt) <= Date.now() &&
            (!validVersion || p.protocolVersion !== 2 || older)
          )
            return send(
              {
                error: "client_update_required",
                requiredVersion: policy.latestVersion,
              },
              426,
            );
        }
        if (action === "lease.challenge")
          return send(await callRpc("device.challenge", null, s));
        if (action === "signout")
          return send(await callRpc("device.signout", null, s));
        const nonce = uuid(p, "nonce"),
          signature = text(p, "signature", 128);
        const key = await crypto.subtle.importKey(
          "spki",
          unb64(info.publicKey),
          "Ed25519",
          false,
          ["verify"],
        );
        if (
          !(await crypto.subtle.verify(
            "Ed25519",
            key,
            unb64(signature),
            encoder.encode(
              p.protocolVersion === 2
                ? proofTextV2(s.deviceId, nonce, text(p, "clientVersion", 32))
                : proofText(s.deviceId, nonce),
            ),
          ))
        )
          return send({ error: "invalid_proof" }, 403);
        const issued = await callRpc("lease.issue", null, {
          ...s,
          nonce,
          clientVersion: p.clientVersion,
          protocolVersion: p.protocolVersion,
        });
        return send(
          await lease(issued),
          issued.error === "client_update_required" ? 426 : 200,
        );
      }
      // No browser/admin request is authorized by a UI flag or user_metadata.
      const authorization = req.headers.get("Authorization") ?? "";
      if (
        !/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(
          authorization,
        )
      )
        return send({ error: "unauthorized" }, 401);
      const response = await request(env("SUPABASE_URL") + "/auth/v1/user", {
        signal: deadline,
        headers: {
          Authorization: authorization,
          apikey: env("SUPABASE_SERVICE_ROLE_KEY") ?? "",
        },
      });
      if (!response.ok) return send({ error: "unauthorized" }, 401);
      const user = await response.json();
      if (
        !UUID.test(user.id ?? "") ||
        !user.email ||
        user.is_anonymous ||
        !user.identities?.some((i: any) => i.provider === "google")
      )
        return send({ error: "google_required" }, 403);
      const params: any = {};
      if (action === "account") params.email = user.email;
      else if (action === "pair.inspect") params.id = uuid(p, "id");
      else if (action === "pair.approve") {
        params.id = uuid(p, "id");
        params.code = text(p, "code", 6);
        params.email = user.email;
      } else if (action === "request.save" || action === "request.cancel") {
        params.email = user.email;
        if (action === "request.save") params.note = optionalText(p, "note");
        if (action === "request.cancel" || p.id !== undefined) {
          params.id = uuid(p, "id");
          params.version = revision(p);
        }
      } else if (action === "self.rename") {
        params.deviceId = uuid(p, "deviceId");
        params.name = text(p, "name", 60).trim();
        if (!params.name) throw Error("invalid_request");
      } else if (action === "admin.requests") {
        Object.assign(params, page(p));
      } else if (action === "admin.review") {
        params.id = uuid(p, "id");
        params.version = revision(p);
        params.reply = optionalText(p, "reply");
        if (!["approved", "rejected"].includes(p.decision))
          throw Error("invalid_request");
        params.decision = p.decision;
        if (p.decision === "approved") {
          if (
            !Number.isInteger(p.maxDevices) ||
            p.maxDevices < 1 ||
            p.maxDevices > 10
          )
            throw Error("invalid_request");
          params.maxDevices = p.maxDevices;
        }
      } else if (action === "self.unbind")
        params.deviceId = uuid(p, "deviceId");
      else if (action === "admin.list") {
        params.search =
          typeof p.search === "string" ? p.search.slice(0, 100) : "";
        if (p.paged === true) Object.assign(params, page(p), { paged: true });
      } else if (
        [
          "admin.detail",
          "admin.update",
          "admin.unbind",
          "admin.reset",
        ].includes(action)
      ) {
        params.userId = uuid(p, "userId");
        if (action === "admin.update") {
          if (
            !["active", "suspended", "revoked"].includes(p.status) ||
            !Number.isInteger(p.maxDevices) ||
            p.maxDevices < 1 ||
            p.maxDevices > 10
          )
            throw Error("invalid_request");
          params.status = p.status;
          params.maxDevices = p.maxDevices;
        }
        if (action === "admin.unbind") params.deviceId = uuid(p, "deviceId");
      } else throw Error("invalid_request");
      return send(await callRpc(action, user.id, params));
    } catch (e) {
      const error =
        e instanceof SyntaxError
          ? "invalid_request"
          : String((e as Error).message);
      const code = [
        "forbidden",
        "unauthorized",
        "not_found",
        "unbind_first",
        "invalid_request",
        "conflict",
        "already_authorized",
      ].includes(error)
        ? error
        : "service_unavailable";
      if (code === "service_unavailable")
        console.warn(
          JSON.stringify({ requestId, code, stage: "studio-license" }),
        );
      return send(
        {
          error: code,
          ...(code === "invalid_request" && (e as any)?.fieldErrors
            ? { fieldErrors: (e as any).fieldErrors }
            : {}),
          ...(code === "service_unavailable" ? { retryAfterMs: 5000 } : {}),
        },
        code === "forbidden"
          ? 403
          : code === "unauthorized"
            ? 401
            : code === "not_found"
              ? 404
              : code === "conflict" || code === "already_authorized"
                ? 409
                : code === "service_unavailable"
                  ? 503
                  : 400,
      );
    }
  };
}
if (typeof Deno !== "undefined")
  Deno.serve(makeHandler({ env: (key) => Deno.env.get(key) }));
