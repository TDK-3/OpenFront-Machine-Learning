// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Roulette lobby draw (roadmap #3): pick an online-FFA-style lobby cell
 * (map, player count, compact) deterministically from the game seed.
 *
 * Cells come from config/ffa_cells.json when present — a SYNTHETIC mix
 * generated from the engine's own map list by
 * scripts/generate-ffa-cells.mjs (the reference v0.35 playlist file
 * ffa_cells_v035.json is not in this repo and cannot be fetched).
 * Without the file (or OFML_FFA_CELLS pointing nowhere) the draw falls
 * back to the original inline 8-map × 5-tier table so seeds keep
 * meaning the same lobby in minimal checkouts.
 *
 * The same seed must draw the same cell in the mock BotGame and the
 * real runner, so both import this module (setup-engine.mjs copies it
 * next to the installed RealBotGame; config lookup walks up from the
 * module location, which finds the repo root from either tree).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export interface FfaCell {
  map: string;
  players: number;
  compact: boolean;
}

/** Original inline table (pre-ffa_cells.json behavior). */
const INLINE_MAPS = ["World", "Europe", "Asia", "Africa", "North America", "South America", "Oceania", "Middle East"];
const INLINE_COUNTS = [30, 50, 100, 200, 500];

export function hashSeed(seedStr: string): number {
  let h = 0;
  for (const ch of seedStr) h = (Math.imul(h, 31) + ch.charCodeAt(0)) >>> 0;
  return h;
}

/**
 * Murmur3-style finalizer. The raw polynomial hash clusters badly for
 * sequential seeds ("lg0".."lg23" differ only in trailing digits), so
 * `% cells.length` drew the same handful of maps for whole evals.
 * Mixing decorrelates sequential seeds while staying deterministic.
 */
export function mix32(h: number): number {
  let x = h >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d);
  x ^= x >>> 15;
  x = Math.imul(x, 0x846ca68b);
  x ^= x >>> 16;
  return x >>> 0;
}

/** Draw from an explicit cell list (pure; used by tests + file mode). */
export function drawFromCells(seedStr: string, cells: readonly FfaCell[]): FfaCell {
  if (!cells.length) throw new Error("drawFromCells: empty cell list");
  return cells[mix32(hashSeed(seedStr)) % cells.length];
}

/** Legacy inline-table draw (fallback when no cell file is found). */
export function inlineRouletteLobby(seedStr: string): FfaCell {
  const h = mix32(hashSeed(seedStr));
  return {
    map: INLINE_MAPS[h % INLINE_MAPS.length],
    players: INLINE_COUNTS[Math.floor(h / INLINE_MAPS.length) % INLINE_COUNTS.length],
    compact: false,
  };
}

function validCells(raw: unknown): FfaCell[] | null {
  const list = (raw as { cells?: unknown })?.cells;
  if (!Array.isArray(list)) return null;
  const cells: FfaCell[] = [];
  for (const c of list as Array<Record<string, unknown>>) {
    if (typeof c?.map !== "string" || !c.map) continue;
    const players = Number(c.players);
    if (!Number.isInteger(players) || players < 2 || players > 1000) continue;
    cells.push({ map: c.map, players, compact: c.compact === true });
  }
  return cells.length ? cells : null;
}

let cachedCells: FfaCell[] | null | undefined;

/**
 * Locate + parse config/ffa_cells.json. Search order: $OFML_FFA_CELLS,
 * then config/ffa_cells.json walking up from this module (covers both
 * src/harness/ and the installed tools/game/tests/bot/ copy), then
 * ./config under the cwd. Returns null when nothing usable is found.
 */
export function loadFfaCells(): FfaCell[] | null {
  if (cachedCells !== undefined) return cachedCells;
  const env = process.env.OFML_FFA_CELLS;
  if (env) {
    // Explicit override is authoritative: a missing/unusable file means
    // "no cells" (inline fallback), not a silent search elsewhere.
    try {
      const parsed = validCells(JSON.parse(fs.readFileSync(path.resolve(env), "utf8")));
      cachedCells = parsed;
      return parsed;
    } catch {
      cachedCells = null;
      return null;
    }
  }
  const candidates: string[] = [];
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 6; i++) {
    candidates.push(path.join(dir, "config", "ffa_cells.json"));
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  candidates.push(path.join(process.cwd(), "config", "ffa_cells.json"));
  for (const cand of candidates) {
    try {
      if (!fs.existsSync(cand)) continue;
      const parsed = validCells(JSON.parse(fs.readFileSync(cand, "utf8")));
      if (parsed) { cachedCells = parsed; return parsed; }
    } catch { /* keep searching / fall back */ }
  }
  cachedCells = null;
  return null;
}

/** Test hook: forget the cached cell list (env changes between cases). */
export function resetFfaCellsCache(): void {
  cachedCells = undefined;
}

/**
 * The roulette draw used by BotGame/RealBotGame: file cells when
 * available, legacy inline table otherwise. Deterministic per seed.
 */
export function rouletteLobby(seedStr: string, cells: readonly FfaCell[] | null = loadFfaCells()): FfaCell {
  return cells?.length ? drawFromCells(seedStr, cells) : inlineRouletteLobby(seedStr);
}
