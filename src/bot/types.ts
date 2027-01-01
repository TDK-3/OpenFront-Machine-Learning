// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Engine-agnostic game view + action vocabulary.
 *
 * The bot brain (src/bot/policy.ts and friends) never touches the real
 * OpenFront engine API directly. It reads a GameView snapshot and returns
 * Actions. Two adapters feed it:
 *   - src/bot/BotExecution.ts  — the real engine (extends NationExecution)
 *   - src/harness/mockEngine.ts — the deterministic mock simulator (CI/smoke)
 * That seam is what makes the policy unit-testable and the training loop
 * runnable without a 1 GB engine checkout. See docs/03-architecture.md.
 */

export type PlayerType = "human" | "nation" | "bot" | "tribes" | "fakehuman";

/**
 * Sentinel attack target for neutral (terra nullius) land. The policy
 * emits expansion attacks against it when no player target passes the
 * gates; adapters translate it to their engine's free-land attack
 * (real engine: AttackExecution vs mg.terraNullius()).
 */
export const FREE_LAND_TARGET = "terra-nullius";

export interface PlayerView {
  id: string;
  name: string;
  type: PlayerType;
  alive: boolean;
  tiles: number;
  troops: number;
  maxTroops: number;
  gold: number;
  share: number; // tiles / totalLandTiles
  isAlly: boolean;
  isTraitor: boolean;
  isAFK: boolean;
  /** border length (tiles) shared with us; 0 = not bordering */
  borderTiles: number;
  /** distance from our territory (tiles); 0 = bordering */
  distance: number;
  /** troops currently attacking us (land) */
  incomingTroops: number;
  /** troops we currently have attacking them (land) */
  outgoingTroops: number;
  /** troops they have in boats heading at us */
  incomingBoatTroops: number;
  /** structures near our border (cities/ports/silos) — grab/snipe targets */
  structuresNearBorder: number;
  /** coastal structures (ports/cities on water) — snipe targets */
  coastalStructures: number;
  /** missile silos owned (nuke armament) */
  silos: number;
  /** SAM launchers owned */
  sams: number;
  /** warships owned */
  warships: number;
  /** trade ships on the water (pirate targets) */
  tradeShips: number;
  /** seconds since they last acted (AFK / lapse detection) */
  idleSeconds: number;
  /** alliance seconds remaining (0 = none) */
  allianceSecondsLeft: number;
  /** is this player already being hit by someone else? */
  underAttackByOthers: boolean;
  /** reachable by boat from our coast? */
  boatReachable: boolean;
  /** boat travel time in seconds (if reachable) */
  boatTravelSeconds: number;
  /** effective strength incl. local helpers (allies near it) */
  effectiveTroops: number;
}

export interface SpawnCandidate {
  tile: number; // tile ref (engine) / index (mock)
  distanceToRival: number; // tiles to nearest rival spawn
  landDensity: number; // 0..1 land around the tile
  /** Connected-land component size in tiles (real adapter only; mock omits). */
  landTiles?: number;
  tribesNearby: number; // tribe tiles within scoring radius
  waterScore: number; // 0..1 (ocean 1, lake 0.5, none 0)
  isFreeLand: boolean;
}

export interface GameView {
  tick: number;
  minute: number;
  second: number;
  mapName: string;
  difficulty: string;
  playerCount: number;
  totalLandTiles: number;
  winShare: number; // e.g. 0.8 — win is strictly greater than this
  me: {
    id: string;
    tiles: number;
    troops: number;
    maxTroops: number;
    gold: number;
    share: number;
    cities: number;
    ports: number;
    factories: number;
    silos: number;
    sams: number;
    warships: number;
    defensePosts: number;
    cityLevels: number;
    /** troops currently out attacking (land + boats) */
    troopsOut: number;
    /** troops at home (defending) */
    troopsHome: number;
  };
  players: PlayerView[]; // everyone else, alive or not
  /** neutral / tribe tiles bordering us (free expansion front) */
  freeLandBorderTiles: number;
  /** leader (max share, excluding us) */
  leader: { id: string; share: number; tiles: number } | null;
  /** incoming nukes aimed at our land: {ownerId, secondsToImpact} */
  incomingNukes: { ownerId: string; secondsToImpact: number }[];
  /** spawn phase */
  spawnCandidates: SpawnCandidate[];
  /** doomsday clock: seconds until land drain starts (Infinity = none) */
  doomsdaySeconds: number;
  /** our gold income per second (for MIRV-bank affordability) */
  goldIncomePerSecond: number;
  /** cost of a MIRV / atom bomb / hydrogen bomb in gold (engine config) */
  costs: { mirv: number; atomBomb: number; hydrogenBomb: number; city: number; port: number; factory: number; silo: number; sam: number; warship: number; defensePost: number };
  /** our alliance cap usage */
  allianceCap: { used: number; max: number };
}

export type Action =
  | { type: "spawn"; tile: number }
  | { type: "attack"; targetId: string; ratio: number; troops: number }
  | { type: "boat"; targetId: string; troops: number; targetTile?: number }
  | { type: "build"; unit: "city" | "port" | "factory" | "silo" | "sam" | "warship" | "defensePost" | "upgradeCity"; tile?: number }
  | { type: "allyRequest"; targetId: string }
  | { type: "allyAccept"; targetId: string }
  | { type: "allyRenew"; targetId: string }
  | { type: "breakAlliance"; targetId: string }
  | { type: "nuke"; targetId: string; kind: "atom" | "hydrogen" | "mirv" }
  | { type: "donate"; targetId: string; troops: number; gold: number }
  | { type: "retreat"; targetId: string }
  | { type: "none" };

// Memoized per GameView (adapters build a fresh view per decision, and
// hostiles/bordering are recomputed several times per decide). The
// cache validates on players-array identity + length; callers must NOT
// mutate the returned array (sort a copy — hostiles() already returns a
// fresh filtered array, which is the one callers sort).
const borderingCache = new WeakMap<GameView, { players: PlayerView[]; list: PlayerView[] }>();
export function borderingPlayers(view: GameView): PlayerView[] {
  const hit = borderingCache.get(view);
  if (hit && hit.players === view.players && hit.list.length >= 0 && view.players.length >= 0 && hit.players.length === view.players.length) return hit.list;
  const list = view.players.filter((p) => p.alive && p.borderTiles > 0);
  borderingCache.set(view, { players: view.players, list });
  return list;
}

export function hostiles(view: GameView): PlayerView[] {
  return borderingPlayers(view).filter((p) => !p.isAlly);
}

export function strongestHostile(view: GameView): PlayerView | null {
  const h = hostiles(view);
  if (!h.length) return null;
  return h.reduce((a, b) => (b.troops > a.troops ? b : a));
}

/**
 * Team-mode kin set from the `teamIds` param (comma-separated player
 * ids). Kin are never attacked (land/boat/nuke/counter), never
 * betrayed, and are allied at spawn. Pure helper shared by attack,
 * diplomacy, navy, nukes and the policy counters.
 */
export function kinIdsOf(teamIds: string): Set<string> {
  if (!teamIds) return new Set();
  return new Set(teamIds.split(",").map((s) => s.trim()).filter(Boolean));
}

export function leaderShare(view: GameView): number {
  return view.leader?.share ?? 0;
}
