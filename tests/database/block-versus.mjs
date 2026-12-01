import assert from "node:assert/strict";
import { build } from "esbuild";
import { gameDatabase } from "../support/games-fixture.mjs";
import { defaultHandling, INPUTS } from "../../src/games/block-drop-v2.js";

await build({
  entryPoints: ["supabase/functions/block-versus/index.ts"],
  bundle: true,
  format: "esm",
  platform: "neutral",
  target: "es2022",
  outfile: "_qa/block-versus-test.mjs",
});
const { makeHandler } = await import("../../_qa/block-versus-test.mjs");
const { db, users, rpc, value, as } = await gameDatabase();
const outsider = "33333333-3333-4333-8333-333333333333";
await db.query("insert into auth.users values($1,'{}')", [outsider]);
await rpc(
  "ensure_my_profile",
  { expected_user: outsider },
  "authenticated",
  outsider,
);
const players = [...users, outsider];
const clients = players.map(() => crypto.randomUUID());
const handler = makeHandler(
  (k) =>
    ({
      SUPABASE_URL: "https://fixture.invalid",
      SUPABASE_SERVICE_ROLE_KEY: "fixture",
    })[k],
  async (url, opts) => {
    if (url.endsWith("/auth/v1/user")) {
      const index = Number(opts.headers.Authorization.split(".")[1]);
      return players[index]
        ? Response.json({ id: players[index] })
        : new Response(null, { status: 401 });
    }
    try {
      return Response.json(
        await rpc("block_versus_admin", JSON.parse(opts.body), "service_role"),
      );
    } catch (error) {
      return Response.json({ message: error.message }, { status: 400 });
    }
  },
);
async function call(user, action, body = {}) {
  const res = await handler(
    new Request("https://fixture.invalid/functions/v1/block-versus", {
      method: "POST",
      headers: {
        Authorization: "Bearer mock." + user + ".auth",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ action, client: clients[user], ...body }),
    }),
  );
  return res.json();
}
const room = await call(0, "create");
assert.equal(room.status, "waiting", JSON.stringify(room));
const id = room.id;
assert.match((await call(2, "read", { id })).error, /private/);
await assert.rejects(() =>
  rpc("block_versus_admin", {
    action: "create",
    owner: outsider,
    body: { client: clients[2] },
  }),
);
const profileId = (user) =>
  value(
    "select public_id::text value from public.typing_profiles where user_id=$1",
    [user],
  );
const change = async (actor, friend, action, request_id = null) =>
  rpc(
    "change_friendship",
    {
      expected_user: actor,
      target_profile: await profileId(friend),
      action,
      request: request_id,
    },
    "authenticated",
    actor,
  );
const request = await change(players[0], players[1], "request");
assert.equal(request.state, "outgoing");
assert.equal(
  (await change(players[1], players[0], "accept", request.id)).state,
  "friend",
);
const share = await rpc(
  "send_friend_game_invite",
  {
    expected_user: players[0],
    target_profile: await profileId(players[1]),
    game_key: "block-drop",
    target_room: id,
  },
  "authenticated",
  players[0],
);
assert.equal(share.status, "sent", JSON.stringify(share));
const received = await rpc(
  "open_friend_game_invite",
  { expected_user: players[1], invitation: share.id },
  "authenticated",
  players[1],
);
assert.equal(received.status, "available", JSON.stringify(received));
assert.equal(received.code, room.code);
const live = await rpc("get_my_live_games", {}, "authenticated", players[0]);
assert.equal(live.matches[0]?.id, id);
const joined = await call(1, "join", { code: room.code });
assert.equal(joined.members?.length, 2, JSON.stringify(joined));
assert(!Object.hasOwn(joined, "batches"));
assert.match((await call(2, "join", { code: room.code })).error, /full/);
const topic = "block-versus:" + id + ":" + room.channel_key;
const access = (index) =>
  as("authenticated", players[index], () =>
    value("select workshop_private.block_versus_channel($1) value", [topic]),
  );
assert.equal(await access(0), true);
assert.equal(await access(1), true);
assert.equal(await access(2), false);
const pong = await rpc(
  "pong_room",
  { action: "create", body: { client_id: clients[2] } },
  "authenticated",
  outsider,
);
assert.ok(pong.id);
assert.equal(await value("select workshop_private.board_capacity() value"), 2);
const ready = (user, options = {}) =>
  call(user, "ready", {
    id,
    round: room.round,
    handling: defaultHandling,
    ...options,
  });
assert.equal((await ready(0)).status, "waiting");
assert.equal((await ready(1)).status, "playing");
const batch = (user, seq, through, events = []) =>
  call(user, "batch", {
    id,
    round: room.round,
    sequence: seq,
    through,
    events,
  });
assert.equal((await batch(0, 1, 60)).early, true);
await db.query(
  "update workshop_private.block_versus_rooms set start_at=clock_timestamp()-interval '2 seconds' where id=$1",
  [id],
);
assert.equal((await batch(0, 1, 60, [[1, 999]])).error, "Invalid input batch.");
const hard = INPUTS.indexOf("hard");
assert.equal((await batch(0, 1, 60, [[5, hard]])).queued, true);
let second = await batch(1, 1, 60, [[5, hard]]);
assert.equal(second.state?.tick, 60, JSON.stringify(second.error));
assert.deepEqual(second.state.boards[0], second.state.boards[1]);
assert.equal(second.state.boards[0].moves, 1);
assert.equal((await batch(0, 1, 60, [[5, hard]])).state.boards[0].moves, 1);
const moved = await call(1, "takeover", { id, client: crypto.randomUUID() });
assert.equal(moved.status, "paused", JSON.stringify(moved));
assert.equal((await call(1, "read", { id })).controller, false);
await call(1, "takeover", { id });
assert.equal((await ready(0)).status, "paused");
second = await ready(1);
assert.equal(second.status, "playing");
assert.equal(second.state.tick, 60);
assert.equal(second.sequence, 1);
await db.query(
  "update workshop_private.block_versus_members set seen_at=clock_timestamp()-interval '36 seconds' where room_id=$1 and user_id=$2",
  [id, players[1]],
);
assert.equal((await call(0, "read", { id })).status, "paused");
const ended = await call(0, "read", { id });
assert.equal(ended.status, "finished");
assert.equal(ended.winner, 0);
// V3 must carry its room version through the Edge's internal accept RPC too.
await db.query("delete from workshop_private.block_versus_rooms where id=$1", [
  id,
]);
const upgraded = await call(0, "create", { rules_version: 3 });
assert.equal(upgraded.rules_version, 3);
await call(1, "join", { code: upgraded.code, rules_version: 3 });
await ready(0, { id: upgraded.id, rules_version: 3 });
await ready(1, { id: upgraded.id, rules_version: 3 });
await db.query(
  "update workshop_private.block_versus_rooms set start_at=clock_timestamp()-interval '2 seconds' where id=$1",
  [upgraded.id],
);
const v3batch = (user, events) =>
  call(user, "batch", {
    id: upgraded.id,
    round: 1,
    rules_version: 3,
    sequence: 1,
    through: 60,
    events,
  });
assert.equal(
  (
    await v3batch(0, [
      [5, hard],
      [6, hard],
    ])
  ).queued,
  true,
);
const v3result = await v3batch(1, []);
assert.equal(v3result.state?.tick, 60, JSON.stringify(v3result));
assert.equal(v3result.state.boards[0].version, 3);
assert.equal(v3result.state.events.length, 2);
assert.deepEqual(
  v3result.state.events.map((event) => event.lock),
  [1, 2],
);
assert.equal(
  (
    await v3batch(0, [
      [5, hard],
      [6, hard],
    ])
  ).state.boards[0].moves,
  2,
);
await db.close();
console.log(
  "PASS Block Drop friend rooms: Edge authentication, private topic, shared capacity, ready, idempotent input, tab control, resume and disconnect.",
);
