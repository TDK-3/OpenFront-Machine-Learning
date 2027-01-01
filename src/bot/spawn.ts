// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Scored spawn selection.
 *
 * The spawn tile is the single highest-leverage decision in the game: it
 * fixes your early food (tribes), your distance from rivals, your water
 * access (ports/boats/trade) and your expansion corridors for the first
 * minutes. We score every candidate tile and take the best:
 *
 *   score = wDist * min(distToRival, distCap)/distCap
 *         + wLand * landDensity
 *         + wTribe * min(tribesNearby, cap)/cap
 *         + wWater * waterScore
 *
 * Tribes are capped so one tribe cluster doesn't dominate; distance is
 * capped at distCap so "far enough" stops paying. On a map without water
 * every waterScore is 0 and the term vanishes (no free points for anyone).
 * See docs/research/spawn.md and docs/02-strategy.md § Opening.
 */
import type { BotParams } from "./params.js";
import type { GameView, SpawnCandidate } from "./types.js";

export interface ScoredSpawn {
  tile: number;
  score: number;
  parts: { dist: number; land: number; tribe: number; water: number };
}

export function scoreSpawn(c: SpawnCandidate, p: BotParams): ScoredSpawn {
  const dist = Math.min(c.distanceToRival, p.distCap) / Math.max(1, p.distCap);
  // Real-adapter candidates carry the connected-land component size: a
  // 33-tile island blob must not score like a continent interior.
  const land = c.landTiles !== undefined
    ? 0.5 * c.landDensity + 0.5 * Math.min(1, c.landTiles / 2500)
    : c.landDensity;
  const tribe = Math.min(c.tribesNearby, 20) / 20;
  const water = c.waterScore;
  const score = p.wDist * dist + p.wLand * land + p.wTribe * tribe + p.wWater * water;
  return { tile: c.tile, score, parts: { dist, land, tribe, water } };
}

export function chooseSpawn(view: GameView, p: BotParams): ScoredSpawn | null {
  if (!view.spawnCandidates.length) return null;
  // Sample at most spawnSamples candidates (engine scores a fixed sample for
  // speed; we take the first N — the adapter pre-samples deterministically).
  const pool = view.spawnCandidates.slice(0, Math.max(1, p.spawnSamples));
  let best: ScoredSpawn | null = null;
  for (const c of pool) {
    if (![c.distanceToRival, c.landDensity, c.tribesNearby, c.waterScore].every(Number.isFinite)) continue;
    const s = scoreSpawn(c, p);
    if (!Number.isFinite(s.score)) continue;
    if (!best || s.score > best.score) best = s;
  }
  return best;
}

/**
 * Team-mode spawn: fixed ring offset around the anchor (or a learned hot
 * spot). Two radius-4 spawn blobs 7 tiles apart overlap by one tile, so
 * teammates border each other at tick 0 — the point of the ring.
 */
export function chooseTeamSpawn(view: GameView, p: BotParams): number | null {
  if (!p.teamSpawn) return null;
  // The adapter resolves the ring tile from teamAnchor/teamHot; the policy
  // only decides *whether* to use it (last legal tick, anchor known).
  if (p.teamAnchor && view.players.some((x) => x.id === p.teamAnchor && x.alive)) {
    return p.teamHot || view.spawnCandidates[0]?.tile || null;
  }
  if (p.teamHot) return p.teamHot;
  return null;
}
