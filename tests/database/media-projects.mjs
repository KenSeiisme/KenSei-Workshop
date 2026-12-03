import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs/promises";
import assert from "node:assert/strict";
import { mediaProject } from "../../src/tools/media-project-core.js";
const db = new PGlite();
await db.exec((await import("../support/db-fixture.cjs")).bootstrap);
await db.exec(
  await fs.readFile(
    new URL("../../supabase/schema.sql", import.meta.url),
    "utf8",
  ),
);
const a = "11111111-1111-4111-8111-111111111111",
  b = "22222222-2222-4222-8222-222222222222";
await db.query("insert into auth.users(id) values($1),($2)", [a, b]);
async function as(role, id, fn) {
  await db.exec(
    `set role ${role};select set_config('request.jwt.claim.sub','${id}',false);`,
  );
  try {
    return await fn();
  } finally {
    await db.exec("reset role;");
  }
}
const states = {
  "video-studio": {
    slots: [
      {
        id: "v",
        name: "local.webm",
        size: 1000,
        duration: 2000,
        hasAudio: true,
      },
    ],
    clips: [{ id: "c", source: "v", start: 0, end: 2000, rate: 2 }],
    tracks: [],
    audioClips: [],
  },
  "audio-studio": {
    slots: [
      { id: "0", name: "local.wav", size: 1000, duration: 1000, kind: "audio" },
    ],
    mix: {
      tracks: [{ volume: 1, pan: 0, role: "music" }],
      clips: [{ slot: 0, track: 0, start: 0, end: 1, at: 0 }],
    },
    duck: { enabled: true, reductionDb: 12 },
  },
  "subtitle-studio": {
    cues: [{ id: "cue", start: 0, end: 1000, text: "私人字幕" }],
  },
};
for (const [tool, state] of Object.entries(states))
  await as("authenticated", a, () =>
    db.query(
      "insert into public.workspace_items(user_id,id,type,data,updated_at) values($1,$2,'draft',$3,'2026-12-03T00:00:00Z')",
      [
        a,
        tool,
        JSON.stringify({
          tool,
          name: tool,
          mediaProject: mediaProject(tool, state),
        }),
      ],
    ),
  );
assert.equal(
  (
    await as("authenticated", a, () =>
      db.query("select * from public.workspace_items"),
    )
  ).rows.length,
  3,
);
assert.equal(
  (
    await as("authenticated", b, () =>
      db.query("select * from public.workspace_items"),
    )
  ).rows.length,
  0,
);
await assert.rejects(
  () =>
    as("authenticated", b, () =>
      db.query(
        "insert into public.workspace_items(user_id,id,type,data) values($1,'forged','draft','{}')",
        [a],
      ),
    ),
  /policy|security|permission/i,
);
const update = () =>
  db.query(
    "update public.workspace_items set data=jsonb_set(data,'{name}','\"First editor\"'),updated_at='2026-12-03T00:00:01Z' where id='video-studio' and updated_at='2026-12-03T00:00:00Z' returning id",
  );
assert.equal((await as("authenticated", a, update)).rows.length, 1);
assert.equal(
  (await as("authenticated", a, update)).rows.length,
  0,
  "a stale device cannot overwrite the first editor",
);
assert.equal(
  (
    await as("authenticated", b, () =>
      db.query(
        "update public.workspace_items set data='{}' where user_id=$1 returning id",
        [a],
      ),
    )
  ).rows.length,
  0,
);
await assert.rejects(
  () => as("anon", "", () => db.query("select * from public.workspace_items")),
  /permission/i,
);
await db.close();
console.log(
  "PASS three versioned media drafts, private RLS, owner isolation and atomic stale-update rejection without schema changes",
);
