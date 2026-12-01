import assert from "node:assert/strict";
import { build } from "esbuild";
import { gameDatabase } from "../support/games-fixture.mjs";
import {
  create,
  apply,
  advanceDrop,
  INPUTS,
} from "../../src/games/block-drop-engine.js";
await build({
  entryPoints: ["supabase/functions/games-session/index.ts"],
  bundle: true,
  format: "esm",
  platform: "neutral",
  target: "es2022",
  outfile: "_qa/block-drop-edge.mjs",
});
const { makeHandler } = await import("../../_qa/block-drop-edge.mjs");
const {
  db,
  users: [a, b],
  admin,
} = await gameDatabase();
const handler = makeHandler(
  (k) =>
    ({
      SUPABASE_URL: "https://test.invalid",
      SUPABASE_SERVICE_ROLE_KEY: "fixture-key",
    })[k],
  async (url, opts) => {
    if (url.endsWith("/auth/v1/user"))
      return Response.json({
        id: opts.headers.Authorization.includes("userB") ? b : a,
      });
    const args = JSON.parse(opts.body);
    try {
      return Response.json(await admin(args.action, args.owner, args.body));
    } catch (e) {
      return Response.json({ message: e.message }, { status: 400 });
    }
  },
);
async function call(action, body, user = "userA") {
  const response = await handler(
    new Request("https://test.invalid/functions/v1/games-session/" + action, {
      method: "POST",
      headers: {
        Origin: "https://kensei-workshop.vercel.app",
        Authorization: `Bearer aaa.${user}.ccc`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    }),
  );
  return { status: response.status, data: await response.json() };
}
const session = (
  await call("start", { game: "block-drop", difficulty: "classic" })
).data;
const s = create("block-drop", "classic", Number(session.seed)),
  events = [];
for (let i = 0; s.status === "playing" && i < 50; i++) {
  const tick = i * 30;
  advanceDrop(s, tick);
  if (s.status !== "playing") break;
  apply(s, { type: "drop-input", input: "hard", tick });
  events.push([tick, INPUTS.indexOf("hard")]);
}
const body = {
  session_id: session.id,
  events,
  final_tick: s.ticks,
  events_format: "block-drop-v1",
  score: 9999999,
  lines: 9999,
};
await db.query(
  "update workshop_private.game_sessions set started_at=clock_timestamp()-interval '10 seconds' where id=$1",
  [session.id],
);
assert.equal((await call("finish", body, "userB")).status, 400);
assert.equal(
  (await call("finish", { ...body, events_format: "legacy" })).status,
  400,
);
const done = await call("finish", body);
assert.equal(done.status, 200);
assert.equal(done.data.score, s.score);
assert.equal(done.data.lines, s.lines);
assert.ok(
  done.data.new_achievements.some((x) => x.achievement_id === "public-first"),
);
assert.deepEqual(await call("finish", body), done);
assert.equal(
  (await call("start", { game: "pong", difficulty: "casual" })).status,
  400,
);
await db.exec("select workshop_private.activate_block_drop_v2()");
assert.equal(
  (await call("start", { game: "block-drop", difficulty: "classic" })).status,
  409,
);
const options = { das: 3, arr: 0, dcd: 2, sdf: 8 };
const nextRun = await call("start", {
  game: "block-drop",
  difficulty: "score",
  rules_version: 2,
  handling: options,
});
assert.equal(nextRun.status, 200, JSON.stringify(nextRun.data));
assert.equal(nextRun.data.version, 2);
const v2 = await import("../../src/games/block-drop-v2.js");
const ranked = v2.create("block-drop", "score", Number(nextRun.data.seed), 2, {
  handling: options,
});
const log = [];
for (const [tick, input] of [
  [5, "left-down"],
  [9, "left-up"],
  [12, "flip"],
  [15, "hard"],
]) {
  assert.ok(v2.apply(ranked, { type: "drop-input", input, tick }));
  log.push([tick, v2.INPUTS.indexOf(input)]);
}
v2.advanceDrop(ranked, 7200);
await db.query(
  "update workshop_private.game_sessions set started_at=clock_timestamp()-interval '121 seconds' where id=$1",
  [nextRun.data.id],
);
const official = await call("finish", {
  session_id: nextRun.data.id,
  events: log,
  final_tick: ranked.ticks,
  events_format: "block-drop-v2",
});
assert.equal(official.status, 200, JSON.stringify(official.data));
assert.equal(official.data.score, ranked.score);
assert.equal(official.data.version, 2);
assert.equal(
  (
    await call("start", {
      game: "block-drop",
      difficulty: "practice",
      rules_version: 2,
      handling: options,
    })
  ).status,
  400,
);
const archive = await admin("read", a, { session_id: session.id });
assert.equal(archive.result.score, s.score);
const results = (
  await db.query(
    "select version,difficulty from workshop_private.game_results where game='block-drop' order by version",
  )
).rows;
assert.deepEqual(results, [
  { version: 1, difficulty: "classic" },
  { version: 2, difficulty: "score" },
]);
await db.close();
console.log(
  "PASS Block Drop Edge: canonical replay, ignored forged metrics, foreign-session denial, format checks, atomic achievement and idempotent response; Pong excluded from ranks.",
);
