import { build } from "esbuild";
await build({
  entryPoints: ["supabase/functions/games-session/index.ts"],
  bundle: true,
  format: "esm",
  platform: "neutral",
  target: "es2022",
  outfile: "_qa/games-session/index.ts",
});
await build({
  entryPoints: ["supabase/functions/block-versus/index.ts"],
  bundle: true,
  format: "esm",
  platform: "neutral",
  target: "es2022",
  outfile: "_qa/block-versus/index.ts",
});
console.log(
  "Built games-session and block-versus bundles with the canonical game engines.",
);
