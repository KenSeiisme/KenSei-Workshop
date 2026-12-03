const assert = require("node:assert/strict");
const { chromium } = require("../support/browser.cjs");
const base = process.env.TEST_BASE_URL || "http://127.0.0.1:8790";
const owner = "11111111-1111-4111-8111-111111111111",
  other = "22222222-2222-4222-8222-222222222222";
const sdk = `export function createClient(){
let user={id:'${owner}',email:'qa@example.invalid'},listener;
window.__setMediaUser=id=>{user={id,email:'qa@example.invalid'};listener?.('SIGNED_IN',{user});};
function from(table){let op='read',filters={},payload,single=false;const send=async()=>{const response=await fetch('/__qa-media-items',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({owner:user.id,table,op,filters,payload,single})});const result=await response.json();if(result.error)result.error=new Error(result.error);return result;};const b={select(){return b;},order(){return b;},limit(){return b;},eq(k,v){filters[k]=v;return b;},upsert(v){op='upsert';payload=v;return b;},insert(v){op='insert';payload=v;return b;},update(v){op='update';payload=v;return b;},single(){single=true;return send();},maybeSingle(){single=true;return send();},then(a,z){return send().then(a,z);}};return b;}
return {auth:{getSession:async()=>({data:{session:{user}},error:null}),onAuthStateChange(fn){listener=fn;return{data:{subscription:{unsubscribe(){}}}};},signInWithOAuth:async()=>({error:null})},from,rpc:async(name)=>({data:name==='get_my_profile'?{public_id:'qa-owner',display_name:'QA',bio:''}:null,error:null})};
}`;
(async () => {
  const browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || "msedge",
    headless: true,
  });
  const c = await browser.newContext(),
    a = await c.newPage(),
    b = await c.newPage();
  const rows = new Map(),
    errors = [];
  let tick = 0,
    lose = false,
    delay = false,
    release;
  const now = () => new Date(Date.UTC(2026, 11, 3, 0, 0, ++tick)).toISOString();
  const canonical = (v) =>
    v && typeof v === "object"
      ? Array.isArray(v)
        ? v.map(canonical)
        : Object.fromEntries(
            Object.keys(v)
              .sort()
              .reverse()
              .map((k) => [k, canonical(v[k])]),
          )
      : v;
  await c.route("**/config.js", (r) =>
    r.fulfill({
      contentType: "application/javascript",
      body: 'window.KENSEI_CONFIG={supabaseUrl:"https://qa.supabase.co",supabasePublishableKey:"public-fixture"};',
    }),
  );
  await c.route("**/vendor/supabase-2.119.0.js*", (r) =>
    r.fulfill({ contentType: "application/javascript", body: sdk }),
  );
  await c.route("**/__qa-media-items", async (r) => {
    const q = r.request().postDataJSON();
    let result;
    if (q.table !== "workspace_items")
      result = { data: q.single ? null : [], error: null };
    else {
      const matches = (row) =>
        row.user_id === q.owner &&
        Object.entries(q.filters).every(([k, v]) => row[k] === v);
      if (q.op === "read") {
        const found = [...rows.values()].filter(matches);
        result = { data: q.single ? found[0] || null : found, error: null };
      } else if (q.op === "update") {
        const row = [...rows.values()].find(matches);
        if (row) {
          Object.assign(row, {
            data: canonical(q.payload.data),
            updated_at: now(),
          });
          result = { data: row, error: null };
        } else result = { data: null, error: null };
        if (lose) {
          lose = false;
          result = { data: null, error: "Lost save receipt" };
        }
        if (delay) {
          delay = false;
          await new Promise((resolve) => (release = resolve));
        }
      } else {
        assert.equal(q.payload.user_id, q.owner);
        assert.ok(!JSON.stringify(q.payload.data).includes("blob:"));
        const row = {
          ...q.payload,
          data: canonical(q.payload.data),
          updated_at: now(),
        };
        rows.set(q.owner + ":" + row.id, row);
        result = { data: row, error: null };
      }
    }
    await r.fulfill({
      contentType: "application/json",
      body: JSON.stringify(result),
    });
  });
  for (const p of [a, b]) {
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("dialog", (d) => d.accept());
  }
  const ready = async (p) => {
    await p.waitForSelector("[data-ready=true]");
    await p.waitForFunction(() => KenseiWorkspace.user?.id);
    await p.locator(".media-project-panel").evaluate((n) => (n.open = true));
  };
  const edit = async (p, text) => {
    await p.locator(".sub-cue").first().click();
    await p.fill("#sub-text", text);
    await p.click("#sub-save");
  };
  const save = async (p) => {
    await p.getByRole("button", { name: "Save project", exact: true }).click();
    await p.waitForFunction(() =>
      document
        .querySelector(".media-project-panel [role=status]")
        .textContent.includes("Private project saved"),
    );
  };
  try {
    await a.goto(base + "/tools/subtitle-studio/");
    await ready(a);
    await a.fill("#sub-text", "Initial");
    await a.click("#sub-save");
    await a.getByLabel("Project name", { exact: true }).fill("Cloud QA");
    await save(a);
    const original = [...rows.values()][0];
    assert.equal(rows.size, 1);
    await b.goto(base + "/tools/subtitle-studio/?draft=" + original.id);
    await ready(b);
    await b.getByText("Initial", { exact: false }).first().waitFor();
    await edit(a, "First editor");
    await save(a);
    await edit(b, "Stale editor");
    await save(b);
    assert.equal(rows.size, 2);
    assert.equal(original.data.mediaProject.state.cues[0].text, "First editor");
    assert.ok(
      [...rows.values()].some(
        (r) =>
          r.data.name.endsWith("(conflict copy)") &&
          r.data.mediaProject.state.cues[0].text === "Stale editor",
      ),
    );
    console.log(
      "PASS two browser views use atomic expected-version saves and retain a conflict copy",
    );
    await edit(a, "Receipt retry");
    lose = true;
    await a.getByRole("button", { name: "Save project", exact: true }).click();
    await a
      .locator(".media-project-panel [role=status]")
      .filter({ hasText: "Lost save receipt" })
      .waitFor();
    await save(a);
    assert.equal(rows.size, 2);
    assert.equal(
      original.data.mediaProject.state.cues[0].text,
      "Receipt retry",
    );
    console.log(
      "PASS a successful save with lost acknowledgement retries without another project",
    );
    await edit(a, "Pending old identity");
    delay = true;
    await a.getByRole("button", { name: "Save project", exact: true }).click();
    for (let i = 0; !release && i < 100; i++)
      await new Promise((r) => setTimeout(r, 20));
    assert.ok(release);
    await a.evaluate((id) => __setMediaUser(id), other);
    await a.waitForFunction((id) => KenseiWorkspace.user?.id === id, other);
    release();
    await a.waitForTimeout(200);
    assert.equal(
      [...rows.values()].filter((r) => r.user_id === other).length,
      0,
    );
    assert.equal(
      await a.evaluate(() =>
        localStorage.getItem(
          "kensei-media-project:v1:" +
            KenseiWorkspace.user.id +
            ":subtitle-studio",
        ),
      ),
      null,
    );
    assert.match(
      await a.locator(".media-project-panel [role=status]").textContent(),
      /account changed/,
    );
    assert.match(
      await a.locator("#sub-list").textContent(),
      /Pending old identity/,
    );
    assert.deepEqual(errors, []);
    console.log(
      "PASS late save responses and identity changes cannot copy private projects into another account",
    );
  } finally {
    release?.();
    await c.close();
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
