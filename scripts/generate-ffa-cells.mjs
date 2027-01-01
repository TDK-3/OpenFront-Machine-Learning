// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Generate config/ffa_cells.json — the SYNTHETIC online-FFA roulette
 * mix (roadmap #3 fallback: the reference ffa_cells_v035.json playlist
 * is not in this repo and cannot be fetched from here).
 *
 * Cells are built from the real engine checkout's own map list
 * (tools/game/resources/maps/<dir>/manifest.json + bin presence):
 *   - every map with a Normal-size map.bin gets Normal cells,
 *   - every map with map4x.bin + map16x.bin gets Compact cells,
 *   - player tiers scaled by manifest land tiles (Normal map.land /
 *     Compact map4x land): >=300k [30,50,100,200,500], >=100k
 *     [30,50,100,200], >=30k [30,50,100], else [30,50]; Compact caps
 *     at 100. (Uniform tiers put 500 nations on tiny maps — nothing
 *     like a real lobby.)
 * Tutorial and tournament-category maps are excluded (not FFA
 * lobbies). The result is a
 * coverage mix over real maps/sizes, NOT a reproduction of the live
 * playlist's popularity weights — labelled as such in the file.
 *
 * Usage: node scripts/setup-engine.mjs && node scripts/generate-ffa-cells.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const mapsDir = path.join(ROOT, "tools", "game", "resources", "maps");
if (!fs.existsSync(mapsDir)) {
  console.error("[generate-ffa-cells] engine checkout not found at tools/game — run: node scripts/setup-engine.mjs");
  process.exit(2);
}

const tiersFor = (landTiles, compact) => {
  if (compact) return landTiles >= 100_000 ? [30, 50, 100] : landTiles >= 30_000 ? [30, 50] : [30];
  return landTiles >= 300_000 ? [30, 50, 100, 200, 500]
    : landTiles >= 100_000 ? [30, 50, 100, 200]
    : landTiles >= 30_000 ? [30, 50, 100] : [30, 50];
};
const EXCLUDE_IDS = new Set(["Tutorial"]);

const cells = [];
const maps = [];
for (const dir of fs.readdirSync(mapsDir).sort()) {
  const base = path.join(mapsDir, dir);
  const manifestPath = path.join(base, "manifest.json");
  if (!fs.statSync(base).isDirectory() || !fs.existsSync(manifestPath)) continue;
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const id = manifest.id ?? dir;
  if (EXCLUDE_IDS.has(id)) continue;
  if ((manifest.categories ?? []).includes("tournament")) continue;
  const hasNormal = fs.existsSync(path.join(base, "map.bin"));
  const hasCompact = fs.existsSync(path.join(base, "map4x.bin")) && fs.existsSync(path.join(base, "map16x.bin"));
  if (!hasNormal && !hasCompact) continue;
  maps.push(id);
  const normalLand = manifest.map?.num_land_tiles ?? 100_000;
  const compactLand = manifest.map4x?.num_land_tiles ?? normalLand / 4;
  if (hasNormal) for (const players of tiersFor(normalLand, false)) cells.push({ map: id, players, compact: false });
  if (hasCompact) for (const players of tiersFor(compactLand, true)) cells.push({ map: id, players, compact: true });
}
maps.sort();
cells.sort((a, b) => a.map.localeCompare(b.map) || Number(a.compact) - Number(b.compact) || a.players - b.players);

const out = {
  _comment:
    "SYNTHETIC roulette mix (roadmap #3): generated from the v0.38.2 engine's own map list by scripts/generate-ffa-cells.mjs. NOT the reference v0.35 live-playlist weights (ffa_cells_v035.json is absent from this repo). Cells cover real maps/sizes/player tiers uniformly; treat as coverage, not popularity.",
  generatedBy: "scripts/generate-ffa-cells.mjs",
  mapCount: maps.length,
  cellCount: cells.length,
  cells,
};
const dest = path.join(ROOT, "config", "ffa_cells.json");
fs.writeFileSync(dest, JSON.stringify(out, null, 2) + "\n");
console.log(`[generate-ffa-cells] ${maps.length} maps, ${cells.length} cells -> ${path.relative(ROOT, dest)}`);
