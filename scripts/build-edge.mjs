// Bündelt jede Edge Function samt Engine zu EINER Datei (supabase/functions/<name>/dist/index.ts).
import { build } from "esbuild";
import { mkdirSync } from "node:fs";

for (const name of ["game-start", "game-resolve"]) {
  mkdirSync(`dist/edge/${name}`, { recursive: true });
  await build({
    entryPoints: [`supabase/functions/${name}/index.ts`],
    outfile: `dist/edge/${name}/index.ts`,
    bundle: true,
    format: "esm",
    platform: "neutral",
    target: "es2022",
    external: ["npm:*"],
    legalComments: "none",
  });
}
console.log("Edge Functions gebündelt in dist/edge/");
