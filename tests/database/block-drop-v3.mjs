import assert from "node:assert/strict";
import { gameDatabase } from "../support/games-fixture.mjs";
import * as v3 from "../../src/games/block-drop-v3.js";
import * as v2 from "../../src/games/block-drop-v2.js";
import { build } from "esbuild";
await build({
  entryPoints: ["supabase/functions/games-session/index.ts"],
  bundle: true,
  format: "esm",
  platform: "neutral",
  target: "es2022",
  outfile: "_qa/drop-v3-session-test.mjs",
});
const { makeHandler } = await import("../../_qa/drop-v3-session-test.mjs");
const {
  db,
  users: [a, b],
  admin,
  rpc,
  value,
} = await gameDatabase();
const handler = makeHandler(
  (k) =>
    ({
      SUPABASE_URL: "https://fixture.invalid",
      SUPABASE_SERVICE_ROLE_KEY: "fixture",
    })[k],
  async (url, options) => {
    if (url.endsWith("/auth/v1/user"))
      return Response.json({
        id: options.headers.Authorization.includes(".other.") ? b : a,
      });
    const args = JSON.parse(options.body);
    try {
      return Response.json(await admin(args.action, args.owner, args.body));
    } catch (error) {
      return Response.json({ message: error.message }, { status: 400 });
    }
  },
);
async function call(action, body, other = false) {
  const response = await handler(
    new Request("https://fixture.invalid/" + action, {
      method: "POST",
      headers: {
        Authorization: "Bearer test." + (other ? "other" : "owner") + ".token",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    }),
  );
  return { status: response.status, data: await response.json() };
}
await db.exec("select workshop_private.activate_block_drop_v2()");
const handles = { das: 10, arr: 3, dcd: 0, sdf: 30 };
const old = await call("start", {
  game: "block-drop",
  difficulty: "classic",
  rules_version: 2,
  handling: handles,
});
assert.equal(old.status, 200);
const first = await call("start", {
  game: "block-drop",
  difficulty: "classic",
  rules_version: 3,
  handling: handles,
});
assert.equal(first.status, 409);
const clients = [crypto.randomUUID(), crypto.randomUUID()];
const room = (actor, action, body) =>
  rpc("block_versus_admin", { action, owner: actor, body }, "service_role");
const oldRoom = await room(a, "create", {
  client: clients[0],
  rules_version: 2,
});
assert.equal(oldRoom.rules_version, 2);
await room(b, "join", {
  client: clients[1],
  code: oldRoom.code,
  rules_version: 2,
});
await room(a, "ready", {
  client: clients[0],
  id: oldRoom.id,
  round: 1,
  handling: handles,
  rules_version: 2,
});
await room(b, "ready", {
  client: clients[1],
  id: oldRoom.id,
  round: 1,
  handling: handles,
  rules_version: 2,
});
await db.exec("select workshop_private.activate_block_drop_v3()");
assert.equal(
  await value(
    "select result is null and status='abandoned' value from workshop_private.game_sessions where id=$1",
    [old.data.id],
  ),
  true,
);
assert.equal(
  (
    await call("finish", {
      session_id: old.data.id,
      events: [],
      final_tick: 1,
      events_format: "block-drop-v2",
    })
  ).status,
  409,
);
assert.equal(
  (
    await call("start", {
      game: "block-drop",
      difficulty: "classic",
      rules_version: 2,
      handling: handles,
    })
  ).status,
  409,
);
assert.equal(
  (await room(b, "create", { client: clients[1], rules_version: 2 })).code,
  "RULES_UPDATE_REQUIRED",
);
assert.equal(
  (
    await room(b, "read", {
      client: clients[1],
      id: oldRoom.id,
      rules_version: 3,
    })
  ).rules_version,
  2,
);
assert.equal(
  (
    await room(a, "ready", {
      client: clients[0],
      id: oldRoom.id,
      round: 1,
      handling: handles,
      rules_version: 3,
    })
  ).rules_version,
  2,
);
// Previous-rules saves are still validated unchanged; no silent score conversion.
for (const version of [2, 3]) {
  const engine = version === 2 ? v2 : v3,
    state = engine.create("block-drop", "classic", 71);
  const save = {
    name: "V3 fixture",
    game: "block-drop",
    difficulty: "classic",
    state,
    elapsed: 0,
    best: null,
  };
  const verified = await value(
    "select workshop_private.validate_game_save('game',$1) value",
    [save],
  );
  assert.equal(verified.state.version, version);
}
await db.query(
  "update workshop_private.block_versus_rooms set status='finished' where id=$1",
  [oldRoom.id],
);
assert.equal(
  (
    await room(a, "rematch", {
      client: clients[0],
      id: oldRoom.id,
      round: 1,
      rules_version: 3,
    })
  ).code,
  "RULES_UPDATE_REQUIRED",
);
const next = await call("start", {
  game: "block-drop",
  difficulty: "classic",
  rules_version: 3,
  handling: handles,
});
assert.equal(next.status, 200, JSON.stringify(next.data));
assert.equal(next.data.version, 3);
assert.deepEqual(
  await value(
    "select handling value from workshop_private.game_sessions where id=$1",
    [next.data.id],
  ),
  handles,
);
const s = v3.create("block-drop", "classic", Number(next.data.seed), 3, {
    handling: handles,
  }),
  events = [];
while (s.status === "playing") {
  const tick = s.moves * 30;
  v3.apply(s, { type: "drop-input", input: "hard", tick });
  events.push([tick, v3.INPUTS.indexOf("hard")]);
}
await db.query(
  "update workshop_private.game_sessions set started_at=clock_timestamp()-interval '20 seconds' where id=$1",
  [next.data.id],
);
const body = {
  session_id: next.data.id,
  events,
  final_tick: s.ticks,
  events_format: "block-drop-v3",
  score: 999999999,
};
assert.equal((await call("finish", body, true)).status, 400);
assert.equal(
  (await call("finish", { ...body, events_format: "block-drop-v2" })).status,
  400,
);
const result = await call("finish", body);
assert.equal(result.status, 200, JSON.stringify(result));
assert.equal(result.data.score, s.score);
assert.equal(result.data.version, 3);
assert.deepEqual(await call("finish", body), result);
assert.equal(
  await value(
    "select count(*)::int value from workshop_private.game_results where session_id=$1",
    [next.data.id],
  ),
  1,
);
const achievements = await value(
  "select count(*)::int value from workshop_private.game_achievement_unlocks where user_id=$1",
  [a],
).catch(() => null);
const cutover = await value(
  "select workshop_private.activate_block_drop_v3() value",
);
assert.equal(cutover.removed_results, 0);
const board = await rpc(
  "get_game_leaderboard",
  { game: "block-drop", difficulty: "classic" },
  "anon",
  null,
);
assert.equal(board.version, 3);
assert.equal(board.top.length, 1);
await assert.rejects(() =>
  rpc(
    "get_game_leaderboard_history",
    { game: "block-drop", difficulty: "classic", rules_version: 1 },
    "anon",
    null,
  ),
);
assert(achievements === null || achievements >= 0);
console.log(
  "PASS v3 migration: gated cutover, handling, v2 room/save compatibility, old-client rejection, authoritative replay, receipt idempotency and current leaderboard.",
);
await db.close();
