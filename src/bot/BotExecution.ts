// SPDX-License-Identifier: AGPL-3.0-only
/**
 * BotExecution — the real-engine adapter (OpenFrontIO v0.38.2).
 *
 * This is the file scripts/setup-engine.mjs copies into
 *   tools/game/packages/engine/src/execution/bot/BotExecution.ts
 * It extends the game's own NationExecution (the Impossible AI) and
 * delegates every decision to the engine-agnostic BotPolicy
 * (src/bot/policy.ts): this adapter only builds a GameView from the
 * live engine state and executes the returned Actions by queueing the
 * engine's own Execution classes (AttackExecution, SpawnExecution,
 * ConstructionExecution, … — the same objects ExecutionManager builds
 * from client intents). Decisions never live here.
 *
 * ENGINE API PIN: OpenFrontIO v0.38.2 (tag v0.38.2, commit e836a9b05).
 * The v0.38 Execution interface is init(mg, ticks) / tick(ticks) /
 * snapshot(w); players expose troops()/gold()/unitCount()/tiles();
 * troop caps and prices come from mg.config() (maxTroops(player),
 * unitInfo(type).cost(game, player)). See docs/03-architecture.md.
 *
 * Snapshot caveat: BotExecution inherits NationExecution's snapshot
 * record (behaviors are never initialized on this subclass, so they
 * serialize as null). Restoring a snapshot therefore revives the slot
 * as a plain NationExecution with base ratios — the headless runner
 * (src/harness/RealBotGame.ts) replaces restored bot executions with
 * fresh BotExecutions when branching via --fromSnap.
 */
import type { TileRef } from "@openfront/engine-api/game/GameMap";
import type { Nation } from "@openfront/engine-api/game/GameTypes";
import type { GameID } from "@openfront/engine-api/Schemas";
import type { Game, Player } from "@openfront/engine/game/Game";
// Runtime engine surface via the shim (stubs in-repo; setup-engine.mjs
// overwrites it with real re-exports inside tools/game). See
// engine-executions.ts header — this keeps BotExecution importable
// by this repo's unit tests without an engine checkout.
import {
  AttackExecution,
  AllianceExtensionExecution,
  AllianceRequestExecution,
  BreakAllianceExecution,
  execSnapshotType,
  z,
  ConstructionExecution,
  DonateGoldExecution,
  DonateTroopsExecution,
  NationStructurePlacement,
  PlayerType,
  PseudoRandom,
  RetreatExecution,
  simpleHash,
  SpawnExecution,
  TerrainType,
  TransportShipExecution,
  UnitType,
  UpgradeStructureExecution,
} from "./engine-executions.js";
import { NationExecution } from "../NationExecution";
import { AUTOPLAY_PARAMS, validateParams, type BotParams } from "./params.js";
import { BotPolicy } from "./policy.js";
import { eventForAction, NULL_SINK, type EventSink } from "./events.js";
import { sampleViewFeatures, type ViewRecorder } from "./recordViews.js";
import type { Action, GameView, PlayerView, SpawnCandidate } from "./types.js";
import { FREE_LAND_TARGET } from "./types.js";

export { AUTOPLAY_PARAMS, DEFAULT_PARAMS } from "./params.js";
export type { BotParams };

const DEFAULT_COSTS = {
  mirv: 25_000_000, atomBomb: 200_000, hydrogenBomb: 1_000_000,
  city: 100_000, port: 50_000, factory: 75_000, silo: 250_000, sam: 500_000,
  warship: 1_000_000, defensePost: 25_000,
};

const BUILD_UNIT_TYPES: Record<string, UnitType> = {
  city: UnitType.City,
  port: UnitType.Port,
  factory: UnitType.Factory,
  silo: UnitType.MissileSilo,
  sam: UnitType.SAMLauncher,
  warship: UnitType.Warship,
  defensePost: UnitType.DefensePost,
};

/** Gold-income samples per player (goldEarned is cumulative-only in the API). */
const incomeSamples = new WeakMap<Player, { earned: number; tick: number }>();
function goldIncomePerSecond(mg: Game, me: Player): number {
  const tick = mg.ticks();
  const earned = Number(me.goldEarned());
  const prev = incomeSamples.get(me);
  if (!prev) {
    incomeSamples.set(me, { earned, tick });
    return 0;
  }
  if (tick <= prev.tick) { prev.earned = earned; prev.tick = tick; return 0; }
  const dSec = (tick - prev.tick) / 10;
  const rate = dSec > 0 ? Math.max(0, (earned - prev.earned) / dSec) : 0;
  prev.earned = earned;
  prev.tick = tick;
  return rate;
}

function unitCost(mg: Game, me: Player, type: UnitType, fallback: number): number {
  try {
    const c = mg.unitInfo(type).cost(mg, me);
    const n = Number(c);
    return Number.isFinite(n) && n > 0 ? n : fallback;
  } catch {
    return fallback;
  }
}

function mapPlayerType(t: PlayerType): PlayerView["type"] {
  switch (t) {
    case PlayerType.Human: return "human";
    case PlayerType.Nation: return "nation";
    case PlayerType.Bot: return "tribes"; // engine bot players are tribes
    default: return "human";
  }
}

/** Chebyshev gap between two players' cluster boxes (0 when boxes touch). */
function boxDistance(a: { min: { x: number; y: number }; max: { x: number; y: number } } | null,
                     b: { min: { x: number; y: number }; max: { x: number; y: number } } | null): number {
  if (!a || !b) return 9999;
  const dx = Math.max(0, Math.max(a.min.x - b.max.x, b.min.x - a.max.x));
  const dy = Math.max(0, Math.max(a.min.y - b.max.y, b.min.y - a.max.y));
  return Math.max(dx, dy);
}

function isWater(mg: Game, ref: TileRef): boolean {
  try {
    return mg.terrainType(ref) === TerrainType.Ocean;
  } catch {
    return false;
  }
}

function hasWaterNeighbor(mg: Game, ref: TileRef): boolean {
  let found = false;
  mg.forEachNeighbor(ref, (n) => { if (!found && isWater(mg, n)) found = true; });
  return found;
}

/**
 * Build a GameView from the live engine game. This is the ONLY place
 * that knows engine internals; everything downstream is engine-agnostic.
 * Expensive scans (shared-border counts, structure-near-border checks)
 * are bounded and run at most once per decision tick (params.rate).
 */
export function buildGameView(
  game: Game,
  me: Player,
  opts: { spawnCandidates?: SpawnCandidate[]; allianceMax?: number; recentGainShare?: number } = {},
): GameView {
  const cfg = game.config();
  const gc = (cfg.gameConfig?.() ?? {}) as Record<string, unknown>;
  const totalLand = Math.max(1, game.totalLandTiles());
  const now = game.ticks();
  const myId = me.id();
  const myPortCount = me.unitCount(UnitType.Port);
  const myTroops = me.troops();
  const myTiles = me.numTilesOwned();
  const maxTroopsOf = (p: Player, fallbackTroops: number): number => {
    try {
      const v = cfg.maxTroops(p);
      return Number.isFinite(v) && v > 0 ? v : Math.max(1, fallbackTroops);
    } catch {
      return Math.max(1, fallbackTroops);
    }
  };

  // Shared-border lengths: walk our border tiles once, tally neighbors.
  const borderCounts = new Map<string, number>();
  let freeLandBorderTiles = 0;
  const myBorder = me.borderTiles();
  for (const t of myBorder) {
    let touchesFree = false;
    game.forEachNeighbor(t, (n) => {
      const o = game.owner(n);
      if (!o.isPlayer()) {
        touchesFree = true;
        return;
      }
      const oid = o.id();
      if (oid === myId) return;
      borderCounts.set(oid, (borderCounts.get(oid) ?? 0) + 1);
    });
    if (touchesFree) freeLandBorderTiles++;
  }

  const myBox = me.largestClusterBoundingBox;
  const players: PlayerView[] = [];
  let troopsOut = 0;
  const outgoingByTarget = new Map<string, number>();
  for (const a of me.outgoingAttacks()) {
    const n = Number(a.troops());
    if (Number.isFinite(n) && n > 0) {
      troopsOut += n;
      const tid = a.target().id();
      if (tid) outgoingByTarget.set(tid, (outgoingByTarget.get(tid) ?? 0) + n);
    }
  }

  const structureTilesNearMe = (p: Player): number => {
    let count = 0;
    for (const u of p.units([UnitType.City, UnitType.Port, UnitType.MissileSilo, UnitType.SAMLauncher, UnitType.DefensePost])) {
      const tile = u.tile();
      let near = false;
      game.forEachNeighbor(tile, (n) => {
        if (!near && game.owner(n).id() === myId) near = true;
      });
      if (near) count++;
    }
    return count;
  };

  for (const p of game.players()) {
    const pid = p.id();
    if (pid === myId) continue;
    const tiles = p.numTilesOwned();
    const troops = p.troops();
    const incoming = p.incomingAttacks();
    let incomingTroops = 0;
    let incomingBoatTroops = 0;
    let underAttackByOthers = false;
    for (const a of incoming) {
      const n = Number(a.troops());
      if (Number.isFinite(n) && n > 0) {
        incomingTroops += n;
        if (a.sourceTile() !== null) incomingBoatTroops += n;
      }
      if (a.attacker().id() !== myId) underAttackByOthers = true;
    }
    const outgoing = outgoingByTarget.get(pid) ?? 0;
    let coastalStructures = 0;
    for (const u of p.units([UnitType.City, UnitType.Port])) {
      if (hasWaterNeighbor(game, u.tile())) coastalStructures++;
    }
    const alliance = me.allianceWith(p);
    const borderTiles = borderCounts.get(pid) ?? 0;
    const distance = borderTiles > 0 ? 0 : boxDistance(myBox, p.largestClusterBoundingBox);
    const boatReachable = myPortCount > 0 && coastalStructures > 0;
    players.push({
      id: pid,
      name: p.name(),
      type: mapPlayerType(p.type()),
      alive: p.isAlive(),
      tiles,
      troops,
      maxTroops: maxTroopsOf(p, troops),
      gold: Number(p.gold()),
      share: tiles / totalLand,
      // Engine: isAlliedWith(p) === (allianceWith(p) !== null) — reuse the
      // alliance already fetched above instead of a second engine scan.
      isAlly: alliance != null,
      isTraitor: p.isTraitor(),
      isAFK: p.isDisconnected(),
      borderTiles,
      distance,
      incomingTroops,
      outgoingTroops: outgoing,
      incomingBoatTroops,
      structuresNearBorder: borderTiles > 0 ? structureTilesNearMe(p) : 0,
      coastalStructures,
      silos: p.unitCount(UnitType.MissileSilo),
      sams: p.unitCount(UnitType.SAMLauncher),
      warships: p.unitCount(UnitType.Warship),
      tradeShips: p.unitCount(UnitType.TradeShip),
      idleSeconds: Math.min(3600, Math.max(0, (now - p.lastTileChange()) / 10)),
      allianceSecondsLeft: alliance ? Math.max(0, (alliance.expiresAt() - now) / 10) : 0,
      underAttackByOthers,
      boatReachable,
      boatTravelSeconds: boatReachable ? Math.max(1, distance / 10) : 0,
      effectiveTroops: troops,
    });
  }

  let leader: PlayerView | null = null;
  for (const p of players) if (p.alive && (!leader || p.share > leader.share)) leader = p;

  const cities = me.units(UnitType.City);
  let cityLevels = 0;
  for (const c of cities) {
    const lvl = (c as unknown as { level?: () => number }).level?.();
    cityLevels += Number.isFinite(lvl) ? (lvl as number) : 1;
  }

  // Incoming nukes aimed at our tiles (counter-nuke window). Unit target
  // tiles are what the engine nuke executions carry; match by ownership.
  // ETA is real: straight-line air distance / config().nukeSpeed (tiles
  // per tick, 10 ticks/s). Falls back to 15s when speed/position are
  // unavailable (older engine surface / fakes).
  const incomingNukes: { ownerId: string; secondsToImpact: number }[] = [];
  for (const type of [UnitType.AtomBomb, UnitType.HydrogenBomb] as const) {
    let speed = Number.NaN;
    try { speed = Number(cfg.nukeSpeed(type)); } catch { /* fall through to the 15s fallback */ }
    for (const u of game.units(type)) {
      const ownerId = u.owner().id();
      if (ownerId === myId) continue;
      const dst = u.targetTile();
      if (dst === undefined || game.owner(dst).id() !== me.id()) continue;
      let eta = 15;
      try {
        const src = u.tile();
        if (src !== undefined && Number.isFinite(speed) && speed > 0) {
          const d = Math.hypot(game.x(src) - game.x(dst), game.y(src) - game.y(dst));
          eta = Math.max(0, d / speed / 10);
        }
      } catch { /* keep fallback ETA */ }
      incomingNukes.push({ ownerId, secondsToImpact: eta });
    }
  }

  let doomsdaySeconds = Infinity;
  try {
    const dc = cfg.doomsdayClockConfig?.() as { enabled?: boolean; warnSeconds?: number } | undefined;
    if (dc?.enabled && me.inDoomsdayClock?.()) {
      doomsdaySeconds = Math.max(0, (dc.warnSeconds ?? 30) - me.doomsdayClockTicks() / 10);
    }
  } catch { /* no doomsday clock in this lobby */ }

  return {
    tick: now,
    minute: now / 600, // 10 ticks/s
    second: (now % 600) / 10,
    mapName: String(gc.gameMap ?? "World"),
    difficulty: String(gc.difficulty ?? "Medium"),
    playerCount: players.length + 1,
    totalLandTiles: totalLand,
    winShare: (typeof gc.winThresholdTenths === "number" && gc.winThresholdTenths > 0
      ? gc.winThresholdTenths : 800) / 1000,
    me: {
      id: myId, tiles: myTiles, troops: myTroops, maxTroops: maxTroopsOf(me, myTroops),
      gold: Number(me.gold()), share: myTiles / totalLand,
      cities: me.unitCount(UnitType.City), ports: myPortCount,
      factories: me.unitCount(UnitType.Factory),
      silos: me.unitCount(UnitType.MissileSilo), sams: me.unitCount(UnitType.SAMLauncher),
      warships: me.unitCount(UnitType.Warship),
      defensePosts: me.unitCount(UnitType.DefensePost), cityLevels,
      troopsOut, troopsHome: Math.max(0, myTroops - troopsOut),
    },
    players,
    freeLandBorderTiles,
    recentGainShare: opts.recentGainShare,
    leader: leader ? { id: leader.id, share: leader.share, tiles: leader.tiles } : null,
    incomingNukes,
    spawnCandidates: opts.spawnCandidates ?? [],
    doomsdaySeconds,
    goldIncomePerSecond: goldIncomePerSecond(game, me),
    costs: {
      mirv: unitCost(game, me, UnitType.MIRV, DEFAULT_COSTS.mirv),
      atomBomb: unitCost(game, me, UnitType.AtomBomb, DEFAULT_COSTS.atomBomb),
      hydrogenBomb: unitCost(game, me, UnitType.HydrogenBomb, DEFAULT_COSTS.hydrogenBomb),
      city: unitCost(game, me, UnitType.City, DEFAULT_COSTS.city),
      port: unitCost(game, me, UnitType.Port, DEFAULT_COSTS.port),
      factory: unitCost(game, me, UnitType.Factory, DEFAULT_COSTS.factory),
      silo: unitCost(game, me, UnitType.MissileSilo, DEFAULT_COSTS.silo),
      sam: unitCost(game, me, UnitType.SAMLauncher, DEFAULT_COSTS.sam),
      warship: unitCost(game, me, UnitType.Warship, DEFAULT_COSTS.warship),
      defensePost: unitCost(game, me, UnitType.DefensePost, DEFAULT_COSTS.defensePost),
    },
    allianceCap: { used: me.alliances().length, max: Math.max(0, Math.floor(opts.allianceMax ?? 5)) },
  };
}

/** Deterministic spawn-candidate sampling (adapter-owned PRNG stream). */
function landComponentSizes(game: Game): (tile: TileRef) => number {
  const cache = new Map<TileRef, number>();
  const CAP = 5000;
  return (start: TileRef): number => {
    const hit = cache.get(start);
    if (hit !== undefined) return hit;
    const seen = new Set<TileRef>([start]);
    const stack = [start];
    while (stack.length) {
      const cur = stack.pop() as TileRef;
      game.forEachNeighbor(cur, (n) => {
        if (seen.size >= CAP || seen.has(n)) return;
        if (!game.isLand(n)) return;
        seen.add(n);
        stack.push(n);
      });
      if (seen.size >= CAP) break;
    }
    const size = seen.size;
    for (const s of seen) cache.set(s, size);
    return size;
  };
}

export function sampleSpawnCandidates(game: Game, me: Player, gameID: string, count: number): SpawnCandidate[] {
  const random = new PseudoRandom(simpleHash(gameID) + simpleHash(me.id()));
  const width = game.width();
  const height = game.height();
  const rivalCoords: { x: number; y: number }[] = [];
  for (const p of game.players()) {
    if (p.id() === me.id()) continue;
    const s = p.spawnTile();
    if (s !== undefined) rivalCoords.push({ x: game.x(s), y: game.y(s) });
  }
  for (const n of game.nations()) {
    const cell = (n as unknown as { spawnCell?: { x: number; y: number } }).spawnCell;
    if (cell && game.isValidCoord(cell.x, cell.y)) rivalCoords.push({ x: cell.x, y: cell.y });
  }
  const componentSize = landComponentSizes(game);
  const out: SpawnCandidate[] = [];
  const maxTries = Math.max(200, count * 20);
  for (let tries = 0; tries < maxTries && out.length < count; tries++) {
    const x = random.nextInt(0, width - 1);
    const y = random.nextInt(0, height - 1);
    if (!game.isValidCoord(x, y)) continue;
    const tile = game.ref(x, y);
    if (!game.isLand(tile) || game.hasOwner(tile) || game.isImpassable(tile)) continue;
    if (game.terrainType(tile) === TerrainType.Mountain && random.chance(2)) continue;
    let landNeighbors = 0;
    let waterNeighbors = 0;
    let tribesNearby = 0;
    const cx = game.x(tile);
    const cy = game.y(tile);
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        if (!game.isValidCoord(cx + dx, cy + dy)) continue;
        const n = game.ref(cx + dx, cy + dy);
        const owner = game.owner(n);
        if (owner.isPlayer() && owner.type() === PlayerType.Bot) tribesNearby++;
        if (Math.abs(dx) <= 1 && Math.abs(dy) <= 1) {
          if (game.isLand(n)) landNeighbors++;
          if (isWater(game, n)) waterNeighbors++;
        }
      }
    }
    let distanceToRival = 9999;
    for (const r of rivalCoords) {
      const d = Math.abs(r.x - cx) + Math.abs(r.y - cy);
      if (d < distanceToRival) distanceToRival = d;
    }
    out.push({
      tile,
      distanceToRival: rivalCoords.length ? distanceToRival : 200,
      landDensity: landNeighbors / 9,
      landTiles: componentSize(tile),
      tribesNearby,
      waterScore: waterNeighbors > 0 ? 1 : 0,
      isFreeLand: true,
    });
  }
  return out;
}

/** Max ticks to wait for the team anchor to spawn before falling back
 *  to normal spawn scoring (anchor AFK / never spawns). */
export const TEAM_ANCHOR_WAIT_TICKS = 1200;

/**
 * Team-mode ring tile (roadmap #7): the legal spawn tile nearest the
 * ring point — anchor spawn tile + teamSlot offset (N/E/S/W, 7 tiles
 * out, so radius-4 spawn blobs touch at tick 0). Expanding-square
 * search to radius 12; deterministic tie-break by grid index.
 * Returns null when the anchor has not spawned or no legal tile exists
 * nearby (caller falls back to normal candidate scoring).
 */
export function resolveTeamRingTile(game: Game, params: BotParams): number | null {
  if (!params.teamSpawn || !params.teamAnchor) return null;
  const anchor = game.allPlayers().find((pl) => pl.id() === params.teamAnchor);
  const at = anchor?.spawnTile();
  if (at === undefined || at === null) return null;
  const offsets = [[0, -7], [7, 0], [0, 7], [-7, 0]] as const;
  const slot = Math.min(3, Math.max(0, Math.floor(params.teamSlot)));
  const [dx, dy] = offsets[slot];
  const cx = game.x(at) + dx;
  const cy = game.y(at) + dy;
  for (let r = 0; r <= 12; r++) {
    let best: number | null = null;
    let bestD = Infinity;
    for (let oy = -r; oy <= r; oy++) {
      for (let ox = -r; ox <= r; ox++) {
        if (Math.max(Math.abs(ox), Math.abs(oy)) !== r) continue;
        const x = cx + ox;
        const y = cy + oy;
        if (!game.isValidCoord(x, y)) continue;
        const tile = game.ref(x, y);
        if (!game.isLand(tile) || game.hasOwner(tile) || game.isImpassable(tile)) continue;
        const d = Math.hypot(ox, oy);
        if (d < bestD || (d === bestD && best !== null && tile < best)) { best = tile; bestD = d; }
      }
    }
    if (best !== null) return best;
  }
  return null;
}

export interface BotExecutionOptions {
  events?: EventSink;
  /** Actor id stamped on recorded events (leagues pass per-bot ids). */
  actor?: string;
  /**
   * Also run the inherited NationExecution behaviors each tick
   * (structure placement pacing, warships, MIRV/nuke enemy behaviors,
   * incoming-alliance handling). Solo autoplay enables this (the bot
   * plays at Impossible-AI strength plus our policy overlay); league
   * training leaves it OFF so param-set differences stay measurable.
   */
  nationFallback?: boolean;
  /**
   * Optional sampled-feature recorder (roadmap #6 instrumentation):
   * called with flat features extracted from the decision GameView at
   * most once per `recordEveryTicks` ticks. Pure read — never affects
   * decisions. The harness sink adds seed/engine/actor + JSONL I/O.
   */
  recordView?: ViewRecorder;
  /** Sampling interval in ticks (default 600 = once per game minute). */
  recordEveryTicks?: number;
}

export class BotExecution extends NationExecution {
  private policy: BotPolicy;
  private params: BotParams;
  private events: EventSink;
  private actor: string;
  private myGameID: string;
  private myPlayerID: string;
  private gameRef: Game | null = null; // (base class owns a private `mg`)
  private nextDecisionTick = 0;
  private spawnQueued = false;
  private started = false;
  private activeFlag = true;
  private spawnCache: SpawnCandidate[] | null = null;
  private seenAttackers = new Set<string>();
  private nukeOwnersActive = new Set<string>();
  private anchorSpawnTick: number | null = null;
  private allyRequestAt = new Map<string, number>();
  private placement: NationStructurePlacement | null = null;
  private nationFallback: boolean;
  private recordView: ViewRecorder | null;
  private recordEveryTicks: number;
  private lastRecordTick = -Infinity;
  // (tick, tiles) samples for recentGainShare; pruned to a 2-minute window.
  private tileHist: { tick: number; tiles: number }[] = [];


  /** Tiles gained over the last 2 min (share of land). Undefined until 2 min of history exist. */
  private recentGainShare(mg: Game, me: Player, now: number): number | undefined {
    const tiles = me.numTilesOwned();
    this.tileHist.push({ tick: now, tiles });
    const cutoff = now - 1200; // 10 ticks/s x 120 s
    while (this.tileHist.length > 1 && this.tileHist[1].tick <= cutoff) this.tileHist.shift();
    const base = this.tileHist[0];
    if (!base || base.tick > cutoff) return undefined;
    return (tiles - base.tiles) / Math.max(1, mg.totalLandTiles());
  }
  constructor(gameID: string, nation: Nation, params: BotParams = AUTOPLAY_PARAMS, opts: BotExecutionOptions = {}) {
    super(gameID, nation);
    this.myGameID = gameID;
    const info = (nation as unknown as { playerInfo?: { id?: string } } | null)?.playerInfo;
    this.myPlayerID = info?.id ?? "";
    this.params = validateParams({ ...params });
    this.policy = new BotPolicy(this.params);
    // Optional event sink (harness attaches file/memory sinks for debug
    // logging; production play defaults to discarding). See events.ts.
    this.events = opts.events ?? NULL_SINK;
    this.actor = opts.actor ?? "us";
    this.nationFallback = opts.nationFallback ?? false;
    this.recordView = opts.recordView ?? null;
    this.recordEveryTicks = Math.max(1, Math.floor(opts.recordEveryTicks ?? 600));
  }

  getParams(): BotParams {
    return this.params;
  }

  /**
   * Snapshot restore onto a prototype shell (no constructor ran).
   * The engine registry maps name "Nation" to NationExecution (our
   * BotExecutionSnapshot is registered under the same name, earlier in
   * the list, so restores yield NationExecution and the headless
   * runner swaps in a fresh BotExecution with the run's params — see
   * RealBotGame --fromSnap). This override is belt-and-braces: if a
   * BotExecution shell is ever materialized, it must not tick with
   * undefined fields.
   */
  restoreSnapshot(state: unknown, reader: unknown): void {
    (super.restoreSnapshot as (s: unknown, r: unknown) => void)(state, reader);
    const gameID = (state as { gameID?: unknown } | null)?.gameID;
    this.myGameID = typeof gameID === "string" ? gameID : "";
    this.myPlayerID = "";
    this.params = validateParams({ ...AUTOPLAY_PARAMS });
    this.policy = new BotPolicy(this.params);
    this.events = NULL_SINK;
    this.actor = "us";
    this.nationFallback = false;
    this.recordView = null;
    this.recordEveryTicks = 600;
    this.lastRecordTick = -Infinity;
    this.gameRef = null;
    this.nextDecisionTick = 0;
    this.spawnQueued = false;
    this.started = false;
    this.activeFlag = true;
    this.spawnCache = null;
    this.seenAttackers = new Set();
    this.nukeOwnersActive = new Set();
    this.anchorSpawnTick = null;
    this.allyRequestAt = new Map();
    this.placement = null;
  }

  setEventSink(sink: EventSink, actor?: string): void {
    this.events = sink;
    if (actor) this.actor = actor;
  }

  init(mg: Game) {
    super.init(mg);
    this.gameRef = mg;
  }

  isActive(): boolean {
    return this.activeFlag;
  }

  activeDuringSpawnPhase(): boolean {
    return true;
  }

  private lookupMe(mg: Game): Player | null {
    try {
      return this.myPlayerID && mg.hasPlayer(this.myPlayerID) ? mg.player(this.myPlayerID) : null;
    } catch {
      return null;
    }
  }

  /**
   * One engine tick. Spawn phase: sample candidates, let the policy
   * score them (after spawnDelay so nations place first), queue the
   * SpawnExecution. Live phase: rate-gated decide + execute. A
   * throwing view/policy skips the tick instead of killing the bot.
   */
  tick(ticks: number) {
    if (!this.activeFlag) return;
    const mg = this.gameRef;
    if (!mg) return;
    const me = this.lookupMe(mg);

    if (!me?.hasSpawned()) {
      if (this.spawnQueued || !me) return;
      if (ticks < this.params.spawnDelay) return;
      try {
        this.spawnCache ??= sampleSpawnCandidates(mg, me, this.myGameID, Math.max(1, this.params.spawnSamples));
        let candidates = this.spawnCache;
        if (this.params.teamSpawn && this.params.teamAnchor) {
          // Team ring: wait for the anchor to place, hold teamLead ticks,
          // then ring him. The resolved tile rides at candidates[0]; the
          // policy's chooseTeamSpawn prefers it. Bounded wait so an AFK
          // anchor can never strand the bot unspawned.
          const anchor = mg.allPlayers().find((pl) => pl.id() === this.params.teamAnchor);
          const anchorTile = anchor?.spawnTile();
          if (anchorTile === undefined || anchorTile === null) {
            if (ticks - this.params.spawnDelay < TEAM_ANCHOR_WAIT_TICKS) return;
          } else {
            this.anchorSpawnTick ??= ticks;
            if (ticks - this.anchorSpawnTick < Math.max(0, Math.floor(this.params.teamLead))) return;
            const ring = resolveTeamRingTile(mg, this.params);
            if (ring !== null) {
              candidates = [{ tile: ring, distanceToRival: 0, landDensity: 0.5, tribesNearby: 0, waterScore: 0, isFreeLand: true }, ...this.spawnCache];
            }
          }
        }
        const view = buildGameView(mg, me, { spawnCandidates: candidates, allianceMax: this.params.allyMax });
        const actions = this.policy.decide(view);
        const spawn = actions.find((a) => a.type === "spawn");
        const tile = spawn && Number.isFinite(spawn.tile) ? spawn.tile : candidates[0]?.tile;
        if (tile === undefined) return;
        this.spawnQueued = true;
        // Skip building the event object entirely for the discard sink
        // (the production default): eventForAction allocates per action.
        if (this.events !== NULL_SINK) {
          try {
            this.events.record(eventForAction({ type: "spawn", tile }, { tick: ticks, minute: view.minute, myTroops: view.me.troops, myShare: view.me.share }, this.actor));
          } catch { /* a broken sink must never kill the bot */ }
        }
        mg.addExecution(new SpawnExecution(this.myGameID as GameID, me.info(), tile));
      } catch {
        return; // retry next tick with fresh state
      }
      return;
    }

    if (mg.inSpawnPhase()) return; // spawned; wait for the game to start
    if (!me.isAlive()) {
      this.activeFlag = false;
      return;
    }
    if (this.nationFallback) {
      // Inherited Impossible-AI behaviors (structures/warships/nukes/
      // alliance handling). Our policy below still drives spawn, land
      // attacks, boats and diplomacy decisions for this slot.
      try { super.tick(ticks); } catch { /* base behavior must not kill the bot */ }
      if (!me.isAlive()) { this.activeFlag = false; return; }
    }
    if (ticks < this.nextDecisionTick) return;
    this.nextDecisionTick = ticks + Math.max(1, Math.round(this.params.rate));
    let view: GameView;
    let actions: Action[];
    try {
      view = buildGameView(mg, me, { allianceMax: this.params.allyMax, recentGainShare: this.recentGainShare(mg, me, ticks) });
      actions = this.policy.decide(view);
    } catch {
      return;
    }
    if (this.recordView && ticks - this.lastRecordTick >= this.recordEveryTicks) {
      this.lastRecordTick = ticks;
      try { this.recordView(sampleViewFeatures(view)); } catch { /* recorder failures are never fatal */ }
    }
    const emitEvents = this.events !== NULL_SINK;
    if (!this.started) {
      this.started = true;
      if (emitEvents) {
        try {
          this.events.record({ minute: view.minute, tick: ticks, type: "game.start", actor: this.actor, details: { engine: "real-v0.38.2" } });
        } catch { /* sink failures are never fatal */ }
      }
    }
    // Opponent telemetry: first sighting of each current attacker (boat
    // landings carry a sourceTile — stamped details.viaBoat for the loss
    // taxonomy), enemy-nuke episodes, and periodic checkpoints.
    try {
      const meId = me.id();
      const attackers = new Map<string, { troops: number; viaBoat: boolean }>();
      for (const a of me.incomingAttacks()) {
        const id = a.attacker().id();
        if (!id || id === meId) continue;
        const cur = attackers.get(id) ?? { troops: 0, viaBoat: false };
        cur.troops += Number(a.troops()) || 0;
        if (a.sourceTile() !== null) cur.viaBoat = true;
        attackers.set(id, cur);
      }
      for (const [id, info] of attackers) {
        if (emitEvents && !this.seenAttackers.has(id)) {
          this.events.record({ minute: view.minute, tick: ticks, type: "opponent.attack", actor: id, targetId: meId, troops: info.troops, myShare: view.me.share, myTroops: view.me.troops, ...(info.viaBoat ? { details: { viaBoat: true } } : {}) });
        }
      }
      this.seenAttackers = new Set(attackers.keys());
      const nukeNow = new Set<string>();
      for (const n of view.incomingNukes) {
        nukeNow.add(n.ownerId);
        if (emitEvents && !this.nukeOwnersActive.has(n.ownerId)) {
          this.events.record({ minute: view.minute, tick: ticks, type: "opponent.nuke", actor: n.ownerId, targetId: meId, myShare: view.me.share, myTroops: view.me.troops, details: { secondsToImpact: n.secondsToImpact } });
        }
      }
      this.nukeOwnersActive = nukeNow;
      if (emitEvents && ticks % 600 < this.params.rate) {
        this.events.record({ minute: view.minute, tick: ticks, type: "state.checkpoint", actor: this.actor, myShare: view.me.share, myTroops: view.me.troops, details: { gold: view.me.gold, tiles: view.me.tiles, sams: view.me.sams, silos: view.me.silos, cities: view.me.cities } });
      }
    } catch { /* telemetry must never kill the bot */ }
    for (const a of actions) {
      if (emitEvents) {
        try {
          this.events.record(eventForAction(a, { tick: ticks, minute: view.minute, myTroops: view.me.troops, myShare: view.me.share }, this.actor));
        } catch { /* a broken sink must never kill the bot */ }
      }
      this.execute(mg, me, a, ticks);
    }
  }

  private target(mg: Game, id: string): Player | undefined {
    try {
      return mg.hasPlayer(id) ? mg.player(id) : undefined;
    } catch {
      return undefined;
    }
  }

  /** First coastal tile of `target` suitable as a boat landing. */
  private coastalTileOf(mg: Game, target: Player): TileRef | undefined {
    let scanned = 0;
    for (const t of target.borderTiles()) {
      if (++scanned > 4000) break;
      if (hasWaterNeighbor(mg, t)) return t;
    }
    scanned = 0;
    for (const t of target.tiles()) {
      if (++scanned > 4000) break;
      if (hasWaterNeighbor(mg, t)) return t;
    }
    return target.spawnTile();
  }

  /**
   * Build tile: the engine's own NationStructurePlacement scoring first
   * (ports on trade water, cities deep/rail-connected, SAMs covering
   * land), then a deterministic bounded first-legal search as fallback.
   * Placement is adapter mechanics; WHAT to build stays policy.
   */
  private findBuildTile(mg: Game, me: Player, type: UnitType): TileRef | undefined {
    try {
      this.placement ??= new NationStructurePlacement(
        new PseudoRandom(simpleHash(this.myGameID) + simpleHash(this.myPlayerID)),
        mg,
        me,
      );
      this.placement.startRound();
      const placed = this.placement.spawnTile(type);
      if (placed !== null && placed !== undefined) return placed;
    } catch { /* fall through to the bounded search */ }
    const preferBorder = type === UnitType.DefensePost || type === UnitType.SAMLauncher;
    const myTilesSet = me.tiles();
    const total = myTilesSet.size;
    const stride = Math.max(1, Math.floor(total / 200));
    const border = me.borderTiles();
    let fallback: TileRef | undefined;
    let i = 0;
    for (const t of myTilesSet) {
      if ((i++ % stride) !== 0) continue;
      const onBorder = border.has(t);
      if (preferBorder !== onBorder && fallback === undefined) {
        if (me.canBuild(type, t) !== false) fallback = t;
        continue;
      }
      if (me.canBuild(type, t) !== false) return t;
    }
    if (fallback !== undefined) return fallback;
    // Last resort: first tile at all (canBuild may still accept it).
    for (const t of myTilesSet) return t;
    return me.spawnTile();
  }

  private execute(mg: Game, me: Player, a: Action, ticks: number) {
    // Every branch is guarded: targets can die/be removed between the view
    // snapshot and execution, and engine calls must never throw out of tick().
    try {
      switch (a.type) {
        case "spawn":
          if (Number.isFinite(a.tile)) {
            mg.addExecution(new SpawnExecution(this.myGameID as GameID, me.info(), a.tile));
          }
          break;
        case "attack": {
          if (a.targetId === FREE_LAND_TARGET) {
            const troops = Math.floor(a.troops);
            if (Number.isFinite(troops) && troops > 0) {
              mg.addExecution(new AttackExecution(troops, me, mg.terraNullius().id()));
            }
            break;
          }
          const t = this.target(mg, a.targetId);
          const troops = Math.floor(a.troops);
          if (t && t.isAlive() && Number.isFinite(troops) && troops > 0 && me.canAttackPlayer(t)) {
            mg.addExecution(new AttackExecution(troops, me, t.id()));
          }
          break;
        }
        case "boat": {
          const t = this.target(mg, a.targetId);
          const troops = Math.floor(a.troops);
          const dst = a.targetTile !== undefined && Number.isFinite(a.targetTile)
            ? a.targetTile
            : t ? this.coastalTileOf(mg, t) : undefined;
          if (t && dst !== undefined && Number.isFinite(troops) && troops > 0 && me.canAttackPlayer(t)) {
            mg.addExecution(new TransportShipExecution(me, dst, troops));
          }
          break;
        }
        case "build": {
          if (a.unit === "upgradeCity") {
            // Min-level scan == filter + stable sort-by-level + take[0]
            // (strict < keeps the first minimum in iteration order).
            let target: any;
            let bestLevel = Infinity;
            for (const u of me.units(UnitType.City)) {
              if (!me.canUpgradeUnit(u)) continue;
              const lvl = u.level();
              if (lvl < bestLevel) { bestLevel = lvl; target = u; }
            }
            if (target) mg.addExecution(new UpgradeStructureExecution(me, target.id(), 1));
            break;
          }
          const type = BUILD_UNIT_TYPES[a.unit];
          if (!type) break;
          if (type === UnitType.Warship) {
            // Patrol tile: a water tile next to one of our ports/coasts.
            let patrol: TileRef | undefined;
            for (const u of me.units(UnitType.Port)) {
              let found: TileRef | undefined;
              mg.forEachNeighbor(u.tile(), (n) => { if (found === undefined && isWater(mg, n)) found = n; });
              if (found !== undefined) { patrol = found; break; }
            }
            if (patrol !== undefined) {
              mg.addExecution(new ConstructionExecution(me, type, patrol));
            }
            break;
          }
          const tile = a.tile !== undefined && Number.isFinite(a.tile)
            ? a.tile
            : this.findBuildTile(mg, me, type);
          if (tile !== undefined) {
            mg.addExecution(new ConstructionExecution(me, type, tile));
          }
          break;
        }
        case "allyRequest": {
          const t = this.target(mg, a.targetId);
          // Adapter-level 60s per-target cooldown: nations that ignore a
          // request would otherwise be re-asked every decision tick.
          const last = this.allyRequestAt.get(a.targetId) ?? -1e9;
          if (t && ticks - last >= 600 && me.canSendAllianceRequest(t)) {
            this.allyRequestAt.set(a.targetId, ticks);
            mg.addExecution(new AllianceRequestExecution(me, t.id()));
          }
          break;
        }
        case "allyAccept": {
          const req = me.incomingAllianceRequests().find((r) => r.requestor().id() === a.targetId);
          req?.accept();
          break;
        }
        case "allyRenew": {
          const t = this.target(mg, a.targetId);
          if (t) mg.addExecution(new AllianceExtensionExecution(me, t.id()));
          break;
        }
        case "breakAlliance": {
          const t = this.target(mg, a.targetId);
          if (t) mg.addExecution(new BreakAllianceExecution(me, t.id()));
          break;
        }
        case "nuke": {
          const t = this.target(mg, a.targetId);
          if (!t) break;
          const city = t.units(UnitType.City)[0];
          const dst = city?.tile() ?? t.spawnTile() ?? t.tiles().values().next().value as TileRef | undefined;
          if (dst === undefined) break;
          const type = a.kind === "mirv" ? UnitType.MIRV
            : a.kind === "hydrogen" ? UnitType.HydrogenBomb
            : UnitType.AtomBomb;
          mg.addExecution(new ConstructionExecution(me, type, dst));
          break;
        }
        case "donate": {
          const t = this.target(mg, a.targetId);
          if (!t) break;
          if (a.troops > 0) mg.addExecution(new DonateTroopsExecution(me, t.id(), Math.floor(a.troops)));
          if (a.gold > 0) mg.addExecution(new DonateGoldExecution(me, t.id(), Math.floor(a.gold)));
          break;
        }
        case "retreat": {
          const atk = me.outgoingAttacks().find((x) => x.target().id() === a.targetId);
          if (atk) mg.addExecution(new RetreatExecution(me, atk.id()));
          break;
        }
        case "none":
          break;
      }
    } catch {
      // Intentionally swallowed per-action: a rejected order (dead target,
      // insufficient gold…) must not abort the remaining actions this tick.
    }
  }
}

/**
 * Snapshot registration (engine patch: ExecutionRegistry.ts).
 *
 * GameSnapshot throws unless every execution's prototype is registered.
 * BotExecution reuses the inherited NationExecution snapshot payload
 * (rec.t === "Nation"), so it registers under the SAME name — placed
 * BEFORE NationExecutionSnapshot in EXECUTION_SNAPSHOT_TYPES so the
 * name→type restore map still resolves "Nation" to NationExecution
 * (the headless runner swaps restored slots for fresh BotExecutions
 * carrying the resume run's params; see RealBotGame --fromSnap).
 * The passthrough schema is never used for parsing restores (the
 * Nation schema owns that name/version); it exists to satisfy the
 * execSnapshotType contract. BotExecution.restoreSnapshot above keeps
 * a BotExecution shell safe if it is ever materialized directly.
 */
export const BotExecutionSnapshot = execSnapshotType({
  name: "Nation",
  version: 1,
  schema: z.object({}).passthrough(),
  cls: () => BotExecution,
});
