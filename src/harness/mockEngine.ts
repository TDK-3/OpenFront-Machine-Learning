// SPDX-License-Identifier: AGPL-3.0-only
/**
 * MockEngine — a deterministic, dependency-free stand-in for the real
 * OpenFront engine, for CI, smoke tests and fast iteration.
 *
 * It implements the *shape* of the real game (tile grid, troop growth
 * formula, max-pop formula, border combat, win at >80% land) with
 * simplified resolution, so the full training loop (BotGame -> Eval ->
 * Tune -> paired stats) runs end-to-end with zero engine checkout.
 *
 * League mode (`opts.league`): N policy-controlled bots (distinct
 * BotParams) occupy the first N slots and play each other plus nation
 * stubs — fast bot-vs-bot for agent-diversity sweeps without the real
 * engine checkout. Per-bot placements are returned in `placements`;
 * events carry actor `league-<i>`. The real runner's `--league` is the
 * exact-sim counterpart; mock league results do not transfer.
 *
 * IT IS NOT THE REAL ENGINE. Win rates here do not transfer to
 * openfront.io. Real training requires scripts/setup-engine.mjs
 * (OpenFrontIO v0.38.2 + BotExecution + autoplay patch). See
 * docs/04-training-local.md § Mock vs real engine.
 *
 * Formulas (from the OpenFront wiki, docs/research/combat.md):
 *   maxPop = 2*(tiles^0.6*1000 + 50000) + cityLevels*25000
 *   growth/tick = (10 + pop^0.734) * (1 - pop/maxPop)   (scaled /10 per tick)
 *   defender loses shield/10 per tile; attacker losses scale with terrain.
 */
import fs from "node:fs";
import { BotPolicy } from "../bot/policy.js";
import { eventForAction, NULL_SINK, type EventSink } from "../bot/events.js";
import { sampleViewFeatures, type ViewRecorder } from "../bot/recordViews.js";
import { log } from "./log.mjs";
import { AUTOPLAY_PARAMS, DEFAULT_PARAMS, type BotParams } from "../bot/params.js";
import type { Action, GameView, PlayerView } from "../bot/types.js";

export function hashSeed(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface MockPlayer {
  id: string; name: string; type: "human" | "nation" | "tribes";
  tiles: number; troops: number; gold: number;
  cities: number; ports: number; factories: number; silos: number; sams: number; warships: number; defensePosts: number;
  alive: boolean; isAlly: boolean; isTraitor: boolean; isAFK: boolean;
  borderTiles: number; distance: number; incomingTroops: number; outgoingTroops: number;
  structuresNearBorder: number; coastalStructures: number; tradeShips: number;
  idleSeconds: number; allianceSecondsLeft: number; underAttackByOthers: boolean;
  boatReachable: boolean; boatTravelSeconds: number; effectiveTroops: number;
  maxTroops: number; cityLevels: number;
  attackTarget: string | null; attackTroops: number;
  spawnTile: number;
  /** League/solo: index of the bot that allied this player (-1 = none). */
  alliedBy: number;
}

export interface MockPlacement {
  index: number;
  /** Event actor id (real runner stamps `league-<i>` / `us`). */
  actor?: string;
  outcome: "win" | "dead" | "timeout" | "lost";
  finalShare: number; maxShare: number; finalRank: number;
  deathMin: number | null;
}

export interface MockResult {
  seed: string; outcome: "win" | "dead" | "timeout" | "lost" | "snap" | "error";
  finalShare: number; maxShare: number; finalRank: number; minutes: number;
  deathMin: number | null; hopelessAt: number | null;
  checkpoints: Record<string, { share: number; rank: number; L: number }>;
  lobby: { players: number; map: string; difficulty: string };
  nations: number;
  params: BotParams;
  /** League mode only: per-bot placements (index = league set index). */
  placements?: MockPlacement[];
  leagueParams?: BotParams[];
}

const W = 90, H = 90, TICKS_PER_SEC = 10;
/** Mock lobbies are capped: roulette draws up to 500 players, but the mock
 *  grid/sim is only meaningful (and fast) up to ~100. Real-engine runs
 *  use the full lobby size. */
export const MAX_MOCK_PLAYERS = 100;

/** Build prices in applyActions (same table the policy sees in view().costs). */
const BUILD_COSTS: Record<string, number> = {
  city: 100_000, port: 50_000, factory: 75_000, silo: 250_000,
  sam: 500_000, warship: 1_000_000, defensePost: 25_000, upgradeCity: 150_000,
};

/** Tick at which each checkpoint label is recorded: the first tick
 *  satisfying the original |minute - cp| < 1/600 test (20m/30m land one
 *  tick early on floating-point rounding — preserved exactly). */
const CHECKPOINT_TICK_LABEL: Record<number, string> = {
  3000: "5m", 6000: "10m", 9000: "15m", 11999: "20m", 17999: "30m",
};

export class MockEngine {
  private rng: () => number;
  private land: boolean[] = [];
  private owner: Int32Array;
  private players: MockPlayer[] = [];
  private bot: MockPlayer;
  private policy: BotPolicy;
  /** League mode: one policy per league bot (null in solo play). */
  private leaguePolicies: BotPolicy[] | null = null;
  /** Player indexes controlled by policies (solo: [0]; league: [0..k-1]). */
  private botIndexes: number[] = [0];
  private botIndexSet: Set<number> = new Set([0]);
  private botMaxShare: number[] = [];
  private botDeathMin: (number | null)[] = [];
  private botCheckpoints: Record<string, { share: number; rank: number; L: number }>[] = [];
  private tickCount = 0;
  private maxShare = 0;
  private deathMin: number | null = null;
  private hopelessAt: number | null = null;
  private checkpoints: Record<string, { share: number; rank: number; L: number }> = {};
  private totalLand = 0;
  /** Spawn candidates, generated once in the constructor. Generating them
   *  per view() call consumed RNG state, so param sets with different
   *  decision rates saw different games — breaking paired comparison. */
  private candidates: { tile: number; distanceToRival: number; landDensity: number; tribesNearby: number; waterScore: number; isFreeLand: boolean }[] = [];
  /** id -> player index (players are never added/removed mid-game). */
  private byId = new Map<string, MockPlayer>();
  /** hashSeed(id+seed)%100 per player index (constant per game; was
   *  re-hashed with a string concat per player per view). */
  private idHash100: number[] = [];
  /** Spawn tile coordinates per player index (-1 until spawned).
   *  Self-validating against spawnTileCache so external spawnTile
   *  mutation (tests/tools) cannot stale the coordinates. */
  private spawnX: number[] = [];
  private spawnY: number[] = [];
  private spawnTileCache: number[] = [];
  /** Per-league-bot decision rate (was getParams().rate every tick). */
  private leagueRates: number[] = [];
  /** Per-viewer allyMax (was viewerParams().allyMax per viewFor call). */
  private allyMaxByViewer: number[] = [];
  /** maxPop memo per player index, keyed by (tiles, cityLevels). */
  private maxPopCacheTiles: number[] = [];
  private maxPopCacheLevels: number[] = [];
  private maxPopCacheValue: number[] = [];
  /** FNV-1a state after hashing `${seed}|` (nature() prefix). */
  private seedHashPrefix = 2166136261;

  constructor(
    private seed: string,
    private params: BotParams,
    private opts: { difficulty?: string; map?: string; players?: number; autoplay?: boolean; events?: EventSink; league?: BotParams[]; recordView?: ViewRecorder; recordEveryTicks?: number } = {},
  ) {
    this.rng = mulberry32(hashSeed(seed));
    // FNV-1a over `${seed}|` once (nature() then only hashes its key).
    {
      let h = 2166136261;
      for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619); }
      h ^= "|".charCodeAt(0); h = Math.imul(h, 16777619);
      this.seedHashPrefix = h >>> 0;
    }
    this.owner = new Int32Array(W * H).fill(-1);
    this.genMap();
    this.policy = new BotPolicy(params);
    if (opts.league?.length) {
      this.leaguePolicies = opts.league.map((lp) => new BotPolicy(lp));
      this.leagueRates = this.leaguePolicies.map((pol) => Math.max(1, pol.getParams().rate));
      this.botIndexes = this.leaguePolicies.map((_, i) => i);
      this.botIndexSet = new Set(this.botIndexes);
    }
    this.allyMaxByViewer = this.leaguePolicies
      ? this.leaguePolicies.map((pol) => pol.getParams().allyMax)
      : [this.params.allyMax];
    const requested = opts.players ?? 12;
    let n = Math.max(2, Math.min(MAX_MOCK_PLAYERS, requested));
    if (requested > MAX_MOCK_PLAYERS) {
      log.warn(`players ${requested} clamped to ${MAX_MOCK_PLAYERS} (mock cap; use the real engine for full lobbies)`, { scope: "mock" });
    }
    // League bots take the first k slots; grow the lobby if k > n.
    n = Math.max(n, Math.min(MAX_MOCK_PLAYERS, this.botIndexes.length));
    // Player 0 = our bot (human slot), rest = nations/tribes. In league
    // mode players [0..k-1] are policy bots, the rest nation stubs.
    for (let i = 0; i < n; i++) {
      const isBot = this.botIndexSet.has(i);
      const p: MockPlayer = {
        id: `p${i}`, name: this.leaguePolicies ? (isBot ? `league-${i}` : `nation${i}`) : (isBot ? "us" : `nation${i}`), type: isBot ? "human" : "nation",
        tiles: 0, troops: 0, gold: 1000, cities: 0, ports: 0, factories: 0, silos: 0, sams: 0, warships: 0, defensePosts: 0,
        alive: true, isAlly: false, isTraitor: false, isAFK: false,
        borderTiles: 0, distance: 999, incomingTroops: 0, outgoingTroops: 0,
        structuresNearBorder: 0, coastalStructures: 0, tradeShips: 0,
        idleSeconds: 0, allianceSecondsLeft: 0, underAttackByOthers: false,
        boatReachable: false, boatTravelSeconds: 0, effectiveTroops: 0,
        maxTroops: 0, cityLevels: 0, attackTarget: null, attackTroops: 0, spawnTile: -1, alliedBy: -1,
      };
      this.players.push(p);
      this.byId.set(p.id, p);
      this.idHash100.push(hashSeed(p.id + seed) % 100);
      this.spawnX.push(-1);
      this.spawnY.push(-1);
      this.spawnTileCache.push(-1);
      this.maxPopCacheTiles.push(-1);
      this.maxPopCacheLevels.push(-1);
      this.maxPopCacheValue.push(0);
    }
    this.bot = this.players[0];
    this.botMaxShare = this.players.map(() => 0);
    this.botDeathMin = this.players.map(() => null);
    this.botCheckpoints = this.players.map(() => ({}));
    this.spawnAll();
    this.candidates = this.genSpawnCandidates();
  }

  private genMap() {
    // Land = union of random blobs (deterministic by seed). Only each
    // blob's bounding box is scanned (was the full 90x90 grid per blob).
    this.land = new Array<boolean>(W * H).fill(false);
    const blobs = 14;
    for (let b = 0; b < blobs; b++) {
      const cx = this.rng() * W, cy = this.rng() * H, r = 12 + this.rng() * 22;
      const x0 = Math.max(0, Math.floor(cx - r - 3)), x1 = Math.min(W - 1, Math.ceil(cx + r + 3));
      const y0 = Math.max(0, Math.floor(cy - r - 3)), y1 = Math.min(H - 1, Math.ceil(cy + r + 3));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const d = Math.hypot(x - cx, y - cy) + (this.rng() - 0.5) * 6;
        if (d < r) this.land[y * W + x] = true;
      }
    }
    this.totalLand = this.land.reduce((n, v) => n + (v ? 1 : 0), 0);
  }

  /**
   * Nature randomness keyed by (seed, tick, subject) — NOT the shared sim
   * RNG. Consuming the shared RNG inside per-tick resolution made the game
   * depend on how often the bot happened to act (params.rate), which
   * breaks paired comparison across param sets on shared seeds.
   */
  private nature(key: string): number {
    // Identical to mulberry32(hashSeed(`${seed}|${key}`))() without the
    // string concat or closure allocation: continue the precomputed
    // FNV-1a prefix hash over the key, then take mulberry32's first output.
    let h = this.seedHashPrefix;
    for (let i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 16777619); }
    let a = h >>> 0;
    a = (a + 0x6d2b79f5) | 0;
    let tt = Math.imul(a ^ (a >>> 15), 1 | a);
    tt = (tt + Math.imul(tt ^ (tt >>> 7), 61 | tt)) ^ tt;
    return ((tt ^ (tt >>> 14)) >>> 0) / 4294967296;
  }

  private idx(x: number, y: number) { return y * W + x; }

  private spawnAll() {
    const taken: number[] = [];
    const takenX: number[] = [];
    const takenY: number[] = [];
    for (let pi = 0; pi < this.players.length; pi++) {
      const p = this.players[pi];
      // Pick a land tile far from previous spawns (bot uses policy scoring below).
      let best = -1, bestScore = -1;
      for (let tries = 0; tries < 200; tries++) {
        const x = Math.floor(this.rng() * W), y = Math.floor(this.rng() * H);
        const i = this.idx(x, y);
        if (!this.land[i] || this.owner[i] >= 0) continue;
        let minDist = 999;
        for (let ti = 0; ti < taken.length; ti++) {
          const d = Math.hypot(takenX[ti] - x, takenY[ti] - y);
          if (d < minDist) minDist = d;
        }
        const score = minDist + this.rng() * 10;
        if (score > bestScore) { bestScore = score; best = i; }
      }
      if (best < 0) continue;
      p.spawnTile = best;
      taken.push(best);
      takenX.push(best % W);
      takenY.push(Math.floor(best / W));
      this.spawnX[pi] = takenX[takenX.length - 1];
      this.spawnY[pi] = takenY[takenY.length - 1];
      this.spawnTileCache[pi] = best;
      this.claim(p, best, 25, pi);
      p.troops = 5000; p.maxTroops = this.maxPopFor(pi);
      p.gold = 5000;
    }
  }

  private claim(p: MockPlayer, center: number, radius: number, pi: number) {
    const cx = center % W, cy = Math.floor(center / W);
    const r2 = radius * radius;
    for (let y = Math.max(0, cy - radius); y <= Math.min(H - 1, cy + radius); y++) {
      for (let x = Math.max(0, cx - radius); x <= Math.min(W - 1, cx + radius); x++) {
        const i = this.idx(x, y);
        const dx = x - cx, dy = y - cy;
        // dx*dx+dy*dy <= r*r  <=>  hypot(dx,dy) <= r for integer offsets.
        if (this.land[i] && this.owner[i] < 0 && dx * dx + dy * dy <= r2) {
          this.owner[i] = pi; p.tiles++;
        }
      }
    }
  }

  private maxPopFor(idx: number): number {
    // Memoized on (tiles, cityLevels): growth recomputes this every
    // second for every player, but tiles/levels are unchanged for most
    // players between most seconds. Same inputs -> same Math.pow value.
    const p = this.players[idx];
    if (this.maxPopCacheTiles[idx] === p.tiles && this.maxPopCacheLevels[idx] === p.cityLevels) {
      return this.maxPopCacheValue[idx];
    }
    const v = 2 * (Math.pow(Math.max(1, p.tiles), 0.6) * 1000 + 50000) + p.cityLevels * 25000;
    this.maxPopCacheTiles[idx] = p.tiles;
    this.maxPopCacheLevels[idx] = p.cityLevels;
    this.maxPopCacheValue[idx] = v;
    return v;
  }

  private share(p: MockPlayer) { return p.tiles / Math.max(1, this.totalLand); }

  private rank(p: MockPlayer): number {
    let r = 0;
    for (const x of this.players) if (x.alive && x.tiles > p.tiles) r++;
    return r;
  }

  private leaderShare(viewerIdx = 0): number {
    // Max share == (max tiles among eligible) / totalLand (same positive
    // denominator preserves the argmax; one division instead of N).
    let maxTiles = 0;
    for (let i = 0; i < this.players.length; i++) {
      const x = this.players[i];
      if (i !== viewerIdx && x.alive && x.tiles > maxTiles) maxTiles = x.tiles;
    }
    return maxTiles / Math.max(1, this.totalLand);
  }

  /** Build the GameView policy `viewerIdx` sees (mirrors BotExecution.buildGameView). */
  viewFor(viewerIdx = 0): GameView {
    const me = this.players[viewerIdx];
    const players: PlayerView[] = [];
    let leaderIdx = -1;
    let allyUsed = 0;
    for (let idx = 0; idx < this.players.length; idx++) {
      const p = this.players[idx];
      if (p.alliedBy === viewerIdx) allyUsed++;
      if (idx === viewerIdx) continue;
      if (p.alive && (leaderIdx < 0 || p.tiles > this.players[leaderIdx].tiles)) leaderIdx = idx;
      const d = this.spawnDistIdx(idx, viewerIdx);
      const borderTiles = p.alive && me.alive && d < 35 ? 5 : 0;
      const h = this.idHash100[idx];
      players.push({
        id: p.id, name: p.name, type: p.type, alive: p.alive, tiles: p.tiles, troops: p.troops,
        maxTroops: p.maxTroops, gold: p.gold, share: this.share(p), isAlly: p.alliedBy === viewerIdx,
        isTraitor: p.isTraitor, isAFK: p.isAFK, borderTiles, distance: borderTiles > 0 ? 0 : Math.round(d),
        incomingTroops: p.incomingTroops, outgoingTroops: p.outgoingTroops, incomingBoatTroops: 0,
        structuresNearBorder: p.structuresNearBorder, coastalStructures: p.coastalStructures,
        silos: p.silos, sams: p.sams, warships: p.warships, tradeShips: p.tradeShips,
        idleSeconds: p.idleSeconds, allianceSecondsLeft: p.allianceSecondsLeft,
        underAttackByOthers: p.incomingTroops > 0, boatReachable: h < 30,
        boatTravelSeconds: 10 + (h % 30), effectiveTroops: p.troops,
      });
    }
    const leader = leaderIdx >= 0 ? this.players[leaderIdx] : undefined;
    // Spawn candidates (only before we have tiles beyond the initial blob).
    const spawnCandidates = me.tiles <= 30 ? this.candidates : [];
    return {
      tick: this.tickCount, minute: this.tickCount / (TICKS_PER_SEC * 60),
      second: (this.tickCount % (TICKS_PER_SEC * 60)) / TICKS_PER_SEC,
      mapName: this.opts.map ?? "World", difficulty: this.opts.difficulty ?? "Impossible",
      playerCount: this.players.length, totalLandTiles: this.totalLand, winShare: 0.8,
      me: {
        id: me.id, tiles: me.tiles, troops: me.troops, maxTroops: me.maxTroops, gold: me.gold,
        share: this.share(me), cities: me.cities, ports: me.ports, factories: me.factories,
        silos: me.silos, sams: me.sams, warships: me.warships, defensePosts: me.defensePosts,
        cityLevels: me.cityLevels, troopsOut: me.attackTroops, troopsHome: me.troops - me.attackTroops,
      },
      players, freeLandBorderTiles: me.tiles > 0 ? 10 : 0,
      leader: leader ? { id: leader.id, share: this.share(leader), tiles: leader.tiles } : null,
      incomingNukes: [], spawnCandidates, doomsdaySeconds: Infinity,
      goldIncomePerSecond: 100 + me.tiles * 0.5 + me.ports * 50,
      costs: { mirv: 5_000_000, atomBomb: 200_000, hydrogenBomb: 1_000_000, city: 100_000, port: 50_000, factory: 75_000, silo: 250_000, sam: 500_000, warship: 1_000_000, defensePost: 25_000 },
      allianceCap: { used: allyUsed, max: this.allyMaxByViewer[viewerIdx] },
    };
  }

  /** Solo-view shorthand (viewer 0), kept for existing callers/tests. */
  view(): GameView { return this.viewFor(0); }

  private genSpawnCandidates() {
    const out: typeof this.candidates = [];
    for (let k = 0; k < 50; k++) {
      const x = Math.floor(this.rng() * W), y = Math.floor(this.rng() * H);
      const i = this.idx(x, y);
      if (!this.land[i]) continue;
      out.push({ tile: i, distanceToRival: 50 + this.rng() * 100, landDensity: 0.5 + this.rng() * 0.5, tribesNearby: Math.floor(this.rng() * 10), waterScore: this.rng() * 0.5, isFreeLand: true });
    }
    return out;
  }

  private sink(): EventSink { return this.opts.events ?? NULL_SINK; }

  /** Sampled-feature recording (BotGame --recordViews): per-bot interval
   *  tracking; pure read of the decision view, no RNG consumed. */
  private lastRecordByBot = new Map<number, number>();
  private maybeRecord(idx: number, view: GameView) {
    const rec = this.opts.recordView;
    if (!rec) return;
    const every = Math.max(1, Math.floor(this.opts.recordEveryTicks ?? 600));
    const last = this.lastRecordByBot.get(idx) ?? -Infinity;
    if (this.tickCount - last < every) return;
    this.lastRecordByBot.set(idx, this.tickCount);
    try { rec(sampleViewFeatures(view), idx); } catch { /* recorder failures are never fatal */ }
  }

  private emitAction(a: Action, actorIdx = 0) {
    const sink = this.sink();
    if (sink === NULL_SINK) return; // discard sink: skip event allocation
    const me = this.players[actorIdx];
    try {
      sink.record(eventForAction(a, {
        tick: this.tickCount,
        minute: this.tickCount / (TICKS_PER_SEC * 60),
        myTroops: me.troops, myShare: this.share(me),
      }, this.leaguePolicies ? `league-${actorIdx}` : "us"));
    } catch { /* sink failures must never break the sim */ }
  }

  private applyActions(actions: Action[], actorIdx = 0) {
    const me = this.players[actorIdx];
    for (const a of actions) {
      this.emitAction(a, actorIdx);
      if (a.type === "attack") {
        const t = this.byId.get(a.targetId);
        if (t && t.alive && t.alliedBy !== actorIdx) {
          me.attackTarget = t.id;
          me.attackTroops = Math.min(a.troops, me.troops);
          t.incomingTroops = me.attackTroops;
          me.outgoingTroops = me.attackTroops;
        }
      } else if (a.type === "build") {
        // Same costs the policy sees in view().costs (was: flat 250k fallback
        // that overcharged defense posts 10x and made upgradeCity a no-op).
        const cost = BUILD_COSTS[a.unit] ?? 250_000;
        if (me.gold >= cost) {
          me.gold -= cost;
          if (a.unit === "city") { me.cities++; me.cityLevels++; }
          else if (a.unit === "upgradeCity") me.cityLevels++;
          else if (a.unit === "port") me.ports++;
          else if (a.unit === "factory") me.factories++;
          else if (a.unit === "silo") me.silos++;
          else if (a.unit === "sam") me.sams++;
          else if (a.unit === "warship") me.warships++;
          else if (a.unit === "defensePost") me.defensePosts++;
        }
      } else if (a.type === "allyRequest" || a.type === "allyAccept") {
        const t = this.byId.get(a.targetId);
        if (t && this.nature(`ally:${this.tickCount}:${t.id}`) < 0.7) { t.isAlly = true; t.alliedBy = actorIdx; }
      } else if (a.type === "nuke") {
        const t = this.byId.get(a.targetId);
        if (t && me.gold >= 200_000) {
          me.gold -= 200_000;
          const lost = Math.min(t.tiles, 50 + Math.floor(this.nature(`nuke:${this.tickCount}:${t.id}`) * 100));
          t.tiles = Math.max(0, t.tiles - lost);
          t.troops = Math.max(0, t.troops * 0.7);
        }
      } else if (a.type === "boat") {
        // Boats expand: small tile gain if we have troops to spare.
        if (me.troops > 1000) { me.tiles += 2; me.troops -= Math.min(100, me.troops * 0.05); }
      }
    }
  }

  private spawnDistIdx(ai: number, bi: number): number {
    // Refresh cached coords if spawnTile was mutated externally since
    // spawnAll (MockPlayer.spawnTile is a plain mutable field).
    for (const idx of [ai, bi]) {
      const st = this.players[idx].spawnTile;
      if (st !== this.spawnTileCache[idx]) {
        this.spawnTileCache[idx] = st;
        this.spawnX[idx] = st >= 0 ? st % W : -1;
        this.spawnY[idx] = st >= 0 ? Math.floor(st / W) : -1;
      }
    }
    const ax = this.spawnX[ai], ay = this.spawnY[ai];
    const bx = this.spawnX[bi], by = this.spawnY[bi];
    if (ax < 0 || bx < 0) return 999;
    const dx = ax - bx, dy = ay - by;
    // Integer offsets: sqrt(dx*dx+dy*dy) agrees with hypot on every
    // threshold/rounding this is used for (d<35, Math.round(d)).
    return Math.sqrt(dx * dx + dy * dy);
  }

  private stepBotAI(p: MockPlayer, pi: number) {
    // Simplified Nation AI: expand, then attack weakest *bordering* player
    // if strong enough. Called once per 40 ticks per bot (Impossible
    // nations attack every 30-50 ticks) — see run(), which only invokes
    // this on the bot's scheduled tick instead of every tick.
    if (!p.alive) return;
    p.maxTroops = this.maxPopFor(pi);
    // Expand into neutral land (hash-keyed nature roll, see nature()).
    p.tiles += 1 + Math.floor(this.nature(`expand:${this.tickCount}:${p.id}`) * 3);
    // Weakest bordering player: min-scan == filter + stable sort + [0]
    // (strict < keeps the first minimum in player order).
    let weakestIdx = -1;
    for (let i = 0; i < this.players.length; i++) {
      if (i === pi) continue;
      const x = this.players[i];
      if (!x.alive || x.isAlly || this.spawnDistIdx(pi, i) >= 35) continue;
      if (weakestIdx < 0 || x.troops < this.players[weakestIdx].troops) weakestIdx = i;
    }
    const weakest = weakestIdx >= 0 ? this.players[weakestIdx] : undefined;
    if (weakest && p.troops > weakest.troops * 1.5) {
      const dmg = p.troops * 0.05;
      const sink = this.sink();
      if (sink !== NULL_SINK && this.botIndexSet.has(weakestIdx)) {
        try { sink.record({ minute: this.tickCount / (TICKS_PER_SEC * 60), tick: this.tickCount, type: "opponent.attack", actor: p.id, targetId: weakest.id, troops: Math.round(dmg) }); } catch { /* see emitAction */ }
      }
      weakest.troops = Math.max(0, weakest.troops - dmg);
      p.troops = Math.max(0, p.troops - dmg * 0.5);
      if (weakest.troops <= 0 && weakest.tiles > 0) {
        const steal = Math.min(weakest.tiles, 5 + Math.floor(this.nature(`steal:${this.tickCount}:${p.id}`) * 10));
        weakest.tiles -= steal; p.tiles += steal;
        if (weakest.tiles <= 0) weakest.alive = false;
      }
    }
  }

  private resolveBotAttack(p: MockPlayer) {
    if (!p.attackTarget || p.attackTroops <= 0) return;
    const t = this.byId.get(p.attackTarget);
    if (!t || !t.alive) { p.attackTarget = null; p.attackTroops = 0; return; }
    // Defender loses troops/10 per tick of the attack; attacker loses proportionally.
    const defLoss = p.attackTroops * 0.02;
    t.troops = Math.max(0, t.troops - defLoss);
    p.troops = Math.max(0, p.troops - defLoss * 0.8);
    p.attackTroops = Math.max(0, p.attackTroops - defLoss * 0.8);
    // Tiles transfer while the attack has troops.
    if (this.nature(`transfer:${this.tickCount}`) < 0.3 && t.tiles > 0) { t.tiles -= 1; p.tiles += 1; }
    if (t.tiles <= 0 || t.troops <= 0) {
      t.alive = false; t.tiles = 0;
      p.attackTarget = null; p.attackTroops = 0;
      t.incomingTroops = 0;
    }
  }

  private updateBorders() {
    // Border = spawn distance < 35 tiles (territories grow into each other).
    // boatReachable/travel are derived from the player id hash, NOT the RNG:
    // consuming RNG here made the game depend on how often the bot decides
    // (params.rate), breaking paired comparison across param sets.
    for (let i = 0; i < this.players.length; i++) {
      const p = this.players[i];
      const d = this.spawnDistIdx(i, 0);
      p.borderTiles = p.alive && p !== this.bot && this.bot.alive && d < 35 ? 5 : 0;
      p.distance = p.borderTiles > 0 ? 0 : Math.round(d);
      p.effectiveTroops = p.troops;
      p.underAttackByOthers = p.incomingTroops > 0;
      const h = this.idHash100[i];
      p.boatReachable = h < 30;
      p.boatTravelSeconds = 10 + (h % 30);
    }
    this.bot.incomingTroops = 0;
  }

  run(maxMin: number, opts: { hopeless?: boolean; earlyMin?: number; earlyShare?: number; snapAt?: number; snapOut?: string } = {}): MockResult {
    const isLeague = this.leaguePolicies !== null;
    try { this.sink().record({ minute: 0, tick: 0, type: "game.start", actor: "system", details: { seed: this.seed, players: this.players.length, map: this.opts.map ?? "World", difficulty: this.opts.difficulty ?? "Impossible", ...(isLeague ? { league: this.leaguePolicies!.length } : {}) } }); } catch { /* sink optional */ }
    const maxTicks = Math.floor(maxMin * 60 * TICKS_PER_SEC);
    const rate = Math.max(1, this.params.rate);
    let outcome: MockResult["outcome"] = "timeout";
    for (let t = 0; t < maxTicks; t++) {
      this.tickCount = t;
      const minute = t / (TICKS_PER_SEC * 60);
      // Troop growth + gold, once per second (every 10 ticks) instead of
      // every tick — 10x cheaper for large lobbies, same dynamics.
      if (t % 10 === 0) {
        for (let pi = 0; pi < this.players.length; pi++) {
          const p = this.players[pi];
          if (!p.alive) continue;
          p.maxTroops = this.maxPopFor(pi);
          const toAdd = (10 + Math.pow(Math.max(1, p.troops), 0.734)) * (1 - p.troops / Math.max(1, p.maxTroops));
          p.troops = Math.max(0, p.troops + Math.max(0, toAdd));
          p.gold += 100 + p.tiles * 2 + p.ports * 50 + p.factories * 30;
          if (p.tiles <= 0) {
            p.alive = false;
            if (this.botIndexSet.has(pi) && this.botDeathMin[pi] === null) this.botDeathMin[pi] = minute;
            if (p === this.bot) this.deathMin = minute;
          }
        }
      }
      if (!isLeague && !this.bot.alive) { outcome = "dead"; break; }
      if (isLeague && this.botIndexes.every((i) => !this.players[i].alive)) break;
      if (!isLeague) {
        // Bot decision every `rate` ticks (solo path unchanged).
        if (t % rate === 0) {
          this.updateBorders();
          const view0 = this.viewFor(0);
          this.maybeRecord(0, view0);
          const actions = this.policy.decide(view0);
          this.applyActions(actions, 0);
          // Neutral expansion: spare troops slowly claim free land (the
          // `expand` reserve in the policy gates how much is spare).
          if (this.bot.alive && this.bot.troops > 2000) this.bot.tiles += 2;
        }
        this.resolveBotAttack(this.bot);
      } else {
        // League: each bot decides on its own rate schedule.
        for (const idx of this.botIndexes) {
          const p = this.players[idx];
          if (!p.alive) continue;
          const brate = this.leagueRates[idx];
          if (t % brate !== 0) continue;
          const viewIdx = this.viewFor(idx);
          this.maybeRecord(idx, viewIdx);
          const actions = this.leaguePolicies![idx].decide(viewIdx);
          this.applyActions(actions, idx);
          if (p.alive && p.troops > 2000) p.tiles += 2;
        }
        for (const idx of this.botIndexes) this.resolveBotAttack(this.players[idx]);
      }
      // Nation AI: each bot acts once per 40 ticks, staggered so only
      // ~1/40 of bots act per round (round = t/40 mod 40).
      if (t % 40 === 0) {
        const round = (t / 40) % 40;
        const from = isLeague ? this.botIndexes.length : 1;
        for (let i = from; i < this.players.length; i++) {
          if (i % 40 === round) this.stepBotAI(this.players[i], i);
        }
      }
      // Checkpoints + peak share per bot. Shares computed once here are
      // reused for the hopeless/win checks below (was 2-3 divisions each).
      const cpLabel = CHECKPOINT_TICK_LABEL[t] ?? null;
      let bot0Share = 0;
      let anyWin = false;
      for (const idx of this.botIndexes) {
        const p = this.players[idx];
        const sh = this.share(p);
        if (idx === 0) bot0Share = sh;
        if (sh > 0.8) anyWin = true;
        this.botMaxShare[idx] = Math.max(this.botMaxShare[idx], sh);
        if (cpLabel && !this.botCheckpoints[idx][cpLabel]) {
          this.botCheckpoints[idx][cpLabel] = { share: sh, rank: this.rank(p), L: this.leaderShare(idx) };
        }
      }
      this.maxShare = this.botMaxShare[0];
      // Hopeless cut (bot 0 semantics in both modes; Eval never combines
      // --league with --hopeless).
      if (opts.hopeless && opts.earlyMin && minute >= opts.earlyMin && this.hopelessAt === null) {
        if (bot0Share < (opts.earlyShare ?? 0.01)) {
          this.hopelessAt = minute;
          outcome = "lost"; break;
        }
      }
      // Win: strictly greater than 80%.
      if (!isLeague) {
        if (bot0Share > 0.8) { outcome = "win"; break; }
      } else if (anyWin) {
        outcome = "win"; break;
      }
      // Snapshot (solo only).
      if (!isLeague && opts.snapAt && minute >= opts.snapAt) { outcome = "snap"; break; }
    }
    // League placements (bot0 fields above remain for compat).
    let placements: MockPlacement[] | undefined;
    let leagueParams: BotParams[] | undefined;
    if (isLeague) {
      leagueParams = this.leaguePolicies!.map((pol) => pol.getParams());
      placements = this.botIndexes.map((idx) => {
        const p = this.players[idx];
        const oc: MockPlacement["outcome"] =
          idx === 0 && this.hopelessAt !== null ? "lost"
          : !p.alive ? "dead"
          : this.share(p) > 0.8 ? "win" : "timeout";
        return { index: idx, outcome: oc, finalShare: this.share(p), maxShare: this.botMaxShare[idx], finalRank: this.rank(p), deathMin: this.botDeathMin[idx] };
      });
      outcome = this.hopelessAt !== null ? "lost"
        : placements.some((x) => x.outcome === "win") ? "win"
        : placements.every((x) => x.outcome === "dead") ? "dead" : "timeout";
    }
    // Alive at the cap = "timeout" (matches BotGame docs + Eval counting);
    // "lost" is reserved for hopeless cuts.
    if (outcome === "snap" && opts.snapOut) {
      fs.writeFileSync(opts.snapOut, JSON.stringify({ seed: this.seed, tick: this.tickCount, bot: this.bot, players: this.players }));
    }
    try { this.sink().record({ minute: this.tickCount / (TICKS_PER_SEC * 60), tick: this.tickCount, type: "game.end", actor: "system", details: { outcome, finalShare: this.share(this.bot), maxShare: this.maxShare, deathMin: this.deathMin, ...(placements ? { placements: placements.length } : {}) } }); } catch { /* sink optional */ }
    return {
      seed: this.seed, outcome, finalShare: this.share(this.bot), maxShare: this.maxShare,
      finalRank: this.rank(this.bot), minutes: this.tickCount / (TICKS_PER_SEC * 60),
      deathMin: this.deathMin, hopelessAt: this.hopelessAt, checkpoints: this.botCheckpoints[0],
      lobby: { players: this.players.length, map: this.opts.map ?? "World", difficulty: this.opts.difficulty ?? "Impossible" },
      nations: this.players.length - this.botIndexes.length, params: this.params,
      ...(placements ? { placements, leagueParams } : {}),
    };
  }
}

export function runMockGame(seed: string, params: BotParams, maxMin: number, opts: { difficulty?: string; map?: string; players?: number; hopeless?: boolean; earlyMin?: number; earlyShare?: number; snapAt?: number; snapOut?: string; events?: EventSink; recordView?: ViewRecorder; recordEveryTicks?: number } = {}): MockResult {
  const engine = new MockEngine(seed, params, opts);
  return engine.run(maxMin, opts);
}

/**
 * Bot-vs-bot league on the mock engine: `paramSets[i]` controls league
 * bot i (players 0..k-1); the rest of the lobby is nation stubs.
 * Returns the bot-0 result shape plus per-bot `placements`.
 */
export function runMockLeague(seed: string, paramSets: BotParams[], maxMin: number, opts: { difficulty?: string; map?: string; players?: number; events?: EventSink; recordView?: ViewRecorder; recordEveryTicks?: number } = {}): MockResult {
  if (!paramSets.length) throw new Error("runMockLeague needs at least one param set");
  const engine = new MockEngine(seed, paramSets[0], { ...opts, league: paramSets });
  return engine.run(maxMin, {});
}

export { AUTOPLAY_PARAMS, DEFAULT_PARAMS };
