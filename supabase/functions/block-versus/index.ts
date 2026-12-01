import { handling } from "../../../src/games/block-drop-v2.js";
import {
  createRound,
  releaseInputs,
  resolveWindow,
  validBatch,
  WINDOW,
  ROUND_TICKS,
} from "../../../src/games/block-versus-engine.js";

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const ACTIONS = new Set([
  "create",
  "join",
  "read",
  "ready",
  "batch",
  "takeover",
  "leave",
  "rematch",
  "pause",
]);

export function makeHandler(
  env: (name: string) => string | undefined,
  reqFetch = fetch,
) {
  return async (request: Request) => {
    const origin = request.headers.get("Origin") || "";
    const allowed =
      !origin ||
      origin === "https://kensei-workshop.vercel.app" ||
      /^http:\/\/(?:127\.0\.0\.1|localhost):\d+$/.test(origin);
    const headers = {
      "Access-Control-Allow-Origin": allowed
        ? origin || "https://kensei-workshop.vercel.app"
        : "null",
      "Access-Control-Allow-Headers":
        "authorization, apikey, content-type, x-client-info",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Cache-Control": "no-store",
      "Content-Type": "application/json",
      Vary: "Origin",
    };
    const respond = (result: unknown, status = 200) =>
      new Response(JSON.stringify(result), { status, headers });
    const roomResponse = (room: Record<string, unknown>, status = 200) => {
      const { batches: _batches, ...visible } = room;
      return respond(visible, status);
    };
    if (!allowed) return respond({ error: "Origin not allowed." }, 403);
    if (request.method === "OPTIONS") return new Response(null, { headers });
    if (request.method !== "POST") return respond({ error: "Use POST." }, 405);
    const auth = request.headers.get("Authorization") || "";
    if (!/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(auth))
      return respond({ error: "Sign in with Google to play online" }, 401);
    const base = env("SUPABASE_URL"),
      key = env("SUPABASE_SERVICE_ROLE_KEY");
    if (!base || !key)
      return respond({ error: "Online play is temporarily unavailable." }, 503);
    try {
      const reader = request.body?.getReader();
      if (!reader) return respond({ error: "Missing request body." }, 400);
      const decoder = new TextDecoder();
      let text = "",
        bytes = 0;
      for (;;) {
        const item = await reader.read();
        if (item.done) break;
        bytes += item.value.byteLength;
        if (bytes > 8192) {
          await reader.cancel();
          return respond({ error: "Invalid input batch." }, 413);
        }
        text += decoder.decode(item.value, { stream: true });
      }
      const body = JSON.parse(text + decoder.decode());
      if (
        !ACTIONS.has(body?.action) ||
        !UUID.test(body.client || "") ||
        (body.id && !UUID.test(body.id))
      )
        return respond({ error: "Invalid room request" }, 400);
      const user = await reqFetch(base + "/auth/v1/user", {
        headers: { Authorization: auth, apikey: key },
      });
      if (!user.ok)
        return respond({ error: "Your session expired. Sign in again." }, 401);
      const owner = await user.json();
      if (!UUID.test(owner.id || "") || owner.is_anonymous)
        return respond({ error: "Sign in with Google to play online" }, 403);
      async function rpc(action: string, payload: unknown) {
        const response = await reqFetch(
          base + "/rest/v1/rpc/block_versus_admin",
          {
            method: "POST",
            headers: {
              apikey: key!,
              Authorization: "Bearer " + key,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ action, owner: owner.id, body: payload }),
          },
        );
        const result = await response.json();
        if (!response.ok)
          throw Error(
            result.message || "Online play is temporarily unavailable.",
          );
        return result;
      }
      const {
        action,
        id,
        client,
        code,
        through,
        sequence,
        round,
        events,
        rules_version,
      } = body;
      const requestData = {
        id,
        client,
        code,
        through,
        sequence,
        round,
        events,
        rules_version,
      };
      if (action === "ready")
        return roomResponse(
          await rpc(action, {
            ...requestData,
            handling: handling(body.handling),
          }),
        );
      if (action !== "batch")
        return roomResponse(await rpc(action, requestData));
      if (
        !UUID.test(id || "") ||
        !Number.isSafeInteger(through) ||
        !Number.isSafeInteger(sequence) ||
        sequence < 1
      )
        return respond({ error: "Invalid input batch." }, 400);
      for (let attempt = 0; attempt < 5; attempt++) {
        const state = await rpc("read", requestData);
        if (
          !state ||
          state.error ||
          !state.controller ||
          state.status !== "playing" ||
          !state.start_at ||
          round !== state.round ||
          sequence <= state.sequence
        )
          return roomResponse(state);
        const current =
          state.state ??
          createRound(state.seed, state.handling, state.rules_version || 2);
        if (state.released) releaseInputs(current);
        const nextTick = Math.min(ROUND_TICKS, current.tick + WINDOW);
        if (through !== nextTick || sequence !== state.sequence + 1)
          return roomResponse(
            {
              ...state,
              error: "This match changed. Refresh the room and retry.",
            },
            409,
          );
        if (
          Date.parse(state.start_at) + (nextTick * 1000) / 60 >
          Date.now() + 125
        )
          return roomResponse({ ...state, early: true });
        validBatch(events, current.tick, nextTick);
        const batches = state.batches;
        batches[state.side] = events;
        const next = batches.every(Array.isArray)
          ? resolveWindow(current, batches, nextTick)
          : null;
        const result = await rpc("accept", {
          id,
          client,
          rules_version: state.rules_version || 2,
          round,
          through,
          sequence,
          events,
          revision: state.revision,
          next,
        });
        if (!result.conflict) return roomResponse(result);
      }
      return respond({ error: "The room is busy. Retry when connected." }, 409);
    } catch (error) {
      return respond(
        {
          error:
            error instanceof Error
              ? error.message.slice(0, 200)
              : "Online play is temporarily unavailable.",
        },
        400,
      );
    }
  };
}
if (typeof Deno !== "undefined")
  Deno.serve(makeHandler((name) => Deno.env.get(name)));
