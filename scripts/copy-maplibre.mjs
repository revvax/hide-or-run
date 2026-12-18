// Kopiert den MapLibre-Worker nach public/, damit er unter Next.js zuverlässig lädt.
import { cpSync, mkdirSync } from "node:fs";
const from = "node_modules/maplibre-gl/dist";
const to = "public/maplibre";
mkdirSync(to, { recursive: true });
for (const f of ["maplibre-gl-worker.mjs", "maplibre-gl-shared.mjs"]) cpSync(`${from}/${f}`, `${to}/${f}`);
