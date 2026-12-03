import assert from "node:assert/strict";
import handler, { installerLocation } from "../../api/studio-download.mjs";
const headers = {};
const res = {
  setHeader(k, v) {
    headers[k] = v;
  },
  end() {},
};
await handler({ method: "GET", url: "/?url=https://attacker.invalid" }, res);
assert.equal(res.statusCode, 307);
assert.match(
  headers.Location,
  /^https:\/\/2nuoywu6nupmxirk\.public\.blob\.vercel-storage\.com\/kensei-studio\/windows\/x64\//,
);
for (const k of [
  "Cache-Control",
  "CDN-Cache-Control",
  "Vercel-CDN-Cache-Control",
])
  assert.match(headers[k], /no-store/);
assert.throws(() =>
  installerLocation({
    downloadUrl: "https://attacker.invalid/a",
    version: "0.14.0",
    bytes: 1,
    sha256: "a".repeat(64),
  }),
);
await handler({ method: "POST" }, res);
assert.equal(res.statusCode, 405);
console.log(
  "PASS fixed installer redirect, no-cache, method and destination checks.",
);
