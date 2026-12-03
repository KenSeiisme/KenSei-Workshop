import fs from "node:fs/promises";
const metadata = new URL(
  "../data/kensei-studio/download.json",
  import.meta.url,
);
export function installerLocation(info) {
  const url = new URL(info.downloadUrl);
  if (
    url.protocol !== "https:" ||
    url.hostname !== "2nuoywu6nupmxirk.public.blob.vercel-storage.com" ||
    !url.pathname.startsWith(
      "/kensei-studio/windows/x64/" + info.version + "/",
    ) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !/^\d+\.\d+\.\d+$/.test(info.version) ||
    !/^[a-f0-9]{64}$/.test(info.sha256) ||
    !(info.bytes > 0)
  )
    throw Error("Invalid published installer receipt");
  return url.href;
}
export default async function handler(req, res) {
  for (const key of [
    "Cache-Control",
    "CDN-Cache-Control",
    "Vercel-CDN-Cache-Control",
  ])
    res.setHeader(key, "no-store, max-age=0");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (!["GET", "HEAD"].includes(req.method)) {
    res.setHeader("Allow", "GET, HEAD");
    res.statusCode = 405;
    return res.end();
  }
  try {
    const info = JSON.parse(await fs.readFile(metadata, "utf8"));
    res.setHeader("Location", installerLocation(info));
    res.statusCode = 307;
    res.end();
  } catch {
    res.statusCode = 503;
    res.end("The installer is temporarily unavailable. Please retry.");
  }
}
