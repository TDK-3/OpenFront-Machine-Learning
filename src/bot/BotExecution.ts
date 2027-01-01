// SPDX-License-Identifier: AGPL-3.0-only
/**
 * BotExecution — the real-engine adapter (OpenFrontIO v0.38.x).
 *
 * This is the file scripts/setup-engine.mjs copies into
 *   tools/game/packages/engine/src/execution/bot/BotExecution.ts
 * It extends the game's own NationExecution (the Impossible AI) and
 * delegates every decision to the engine-agnostic BotPolicy
 * (src/bot/policy.ts). The reference bot (Deeznull2/openfront-bot,
 * bot/BotExecution.ts, ~264 kB) does the same thing at much larger scale:
 * it subclasses NationExecution and overrides its behavior hooks with
 * tunable params. This adapter is the clean-room, minimal version of that
 * pattern — same seam, same param names, far less code — so the policy
 * can be tuned headlessly (mock engine) and then dropped into the real
 * engine unchanged.
 *
 * ENGINE API PIN: OpenFrontIO v0.38.2 (tag v0.38.2, commit e836a9b05),
 * the version the reference bot's 0.6.3.8 release targets. The shadow
 * engine re-simulates the game and compares hashes, so the bot MUST run
 * the same version as the server it plays against — a version gap
 * desyncs within seconds of the spawn phase. See docs/05-training-online.md.
 *
 * NOTE: this file is written against the v0.38 engine API surface
 * (imports below). It is type-checked in CI only as far as the mock
 * engine allows; run `npx tsc --noEmit` inside tools/game after
 * setup-engine.mjs to verify against the real engine. If the engine
 * renames a hook, the fix is local to this file — the policy never
 * changes. See docs/03-architecture.md § Engine adapter.
 */
import type { Game, Player } from "@openfront/engine/game/Game";
import { Nation } from "@openfront/engine-api/game/GameTypes";
import { NationExecution } from "../NationExecution";
import { AUTOPLAY_PARAMS, DEFAULT_PARAMS, validateParams, type BotParams } from "./params.js";
import { BotPolicy } from "./policy.js";
import { eventForAction, NULL_SINK, type EventSink } from "./events.js";
import type { Action, GameView, PlayerView, SpawnCandidate } from "./types.js";

export { AUTOPLAY_PARAMS, DEFAULT_PARAMS };
export type { BotParams };

/**
 * Build a GameView from the live engine game. This is the ONLY place that
 * knows engine internals; everything downstream is engine-agnostic.
 * Field mappings follow the v0.38 Game/Player API (see reference index).
 */
const DEFAULT_COSTS = {
  mirv: 5_000_000, atomBomb: 200_000, hydrogenBomb: 1_000_000,
  city: 100_000, port: 50_000, factory: 75_000, silo: 250_000, sam: 500_000,
  warship: 1_000_000, defensePost: 25_000,
};

/** Numeric engine-config override (several key spellings) or the fallback. */
function cfgNum(rec: Record<string, unknown>, keys: string[], fallback: number): number {
  for (const k of keys) {
    const v = rec[k];
    if (typeof v === "number" && Number.isFinite(v) && v > 0) return v;
  }
  return fallback;
}

export function buildGameView(game: Game, me: Player): GameView {
  const cfg = game.config();
  const totalLand = Math.max(1, game.numLandTiles()); // hoisted: was recomputed per player
  let troopsOut = 0;
  // Fields the engine API does not readily expose (boat traffic, structures
  // near border, alliance timers, incoming nukes, spawn candidates) are 0 /
  // empty — the policy treats 0 as "unknown/none", never as a target signal.
  // Populate them here as the engine API grows; see docs/03-architecture.md.
  const players: PlayerView[] = game.players().map((p) => {
    const out = game.outgoingTroops(me, p);
    if (Number.isFinite(out) && out > 0) troopsOut += out;
    return {
      id: p.id(),
      name: p.name(),
      type: p.type() as PlayerView["type"],
      alive: p.isAlive(),
      tiles: p.numTilesOwned(),
      troops: p.troops(),
      maxTroops: p.maxTroops(),
      gold: p.gold(),
      share: p.numTilesOwned() / totalLand,
      isAlly: me.isAlly(p),
      isTraitor: p.isTraitor(),
      isAFK: p.isAFK(),
      borderTiles: game.borderSize(me, p),
      distance: game.distance(me, p),
      incomingTroops: game.incomingTroops(p),
      outgoingTroops: out,
      incomingBoatTroops: 0,
      structuresNearBorder: 0,
      coastalStructures: 0,
      silos: p.numUnits("silo"),
      sams: p.numUnits("sam"),
      warships: p.numUnits("warship"),
      tradeShips: 0,
      idleSeconds: 0,
      allianceSecondsLeft: 0,
      underAttackByOthers: false,
      boatReachable: false,
      boatTravelSeconds: 0,
      effectiveTroops: p.troops(),
    };
  });
  let leader: PlayerView | null = null;
  for (const p of players) if (p.alive && (!leader || p.share > leader.share)) leader = p;
  const gc = (cfg.gameConfig?.() ?? {}) as Record<string, unknown>;
  const myTroops = me.troops();
  return {
    tick: game.ticks(),
    minute: game.ticks() / 600, // 10 ticks/s
    second: (game.ticks() % 600) / 10,
    mapName: cfg.mapName ?? "World",
    difficulty: String(gc.difficulty ?? "Medium"),
    playerCount: players.length,
    totalLandTiles: totalLand,
    winShare: 0.8,
    me: {
      id: me.id(), tiles: me.numTilesOwned(), troops: myTroops, maxTroops: me.maxTroops(),
      gold: me.gold(), share: me.numTilesOwned() / totalLand,
      cities: me.numUnits("city"), ports: me.numUnits("port"), factories: me.numUnits("factory"),
      silos: me.numUnits("silo"), sams: me.numUnits("sam"), warships: me.numUnits("warship"),
      defensePosts: me.numUnits("defensePost"), cityLevels: me.cityLevels(),
      troopsOut, troopsHome: Math.max(0, myTroops - troopsOut),
    },
    players,
    freeLandBorderTiles: game.freeLandBorderTiles(me),
    leader: leader ? { id: leader.id, share: leader.share, tiles: leader.tiles } : null,
    incomingNukes: [],
    spawnCandidates: [] as SpawnCandidate[],
    doomsdaySeconds: Infinity,
    goldIncomePerSecond: me.goldIncome(),
    costs: {
      mirv: cfgNum(gc, ["mirv", "mirvCost"], DEFAULT_COSTS.mirv),
      atomBomb: cfgNum(gc, ["atomBomb", "atomBombCost"], DEFAULT_COSTS.atomBomb),
      hydrogenBomb: cfgNum(gc, ["hydrogenBomb", "hydrogenBombCost"], DEFAULT_COSTS.hydrogenBomb),
      city: cfgNum(gc, ["city", "cityCost"], DEFAULT_COSTS.city),
      port: cfgNum(gc, ["port", "portCost"], DEFAULT_COSTS.port),
      factory: cfgNum(gc, ["factory", "factoryCost"], DEFAULT_COSTS.factory),
      silo: cfgNum(gc, ["silo", "siloCost"], DEFAULT_COSTS.silo),
      sam: cfgNum(gc, ["sam", "samCost"], DEFAULT_COSTS.sam),
      warship: cfgNum(gc, ["warship", "warshipCost"], DEFAULT_COSTS.warship),
      defensePost: cfgNum(gc, ["defensePost", "defensePostCost"], DEFAULT_COSTS.defensePost),
    },
    allianceCap: { used: 0, max: 5 },
  };
}

export class BotExecution extends NationExecution {
  private policy: BotPolicy;
  private params: BotParams;
  private events: EventSink;

  constructor(gameID: string, nation: Nation, params: BotParams = AUTOPLAY_PARAMS, opts: { events?: EventSink } = {}) {
    super(gameID, nation);
    this.params = validateParams({ ...params });
    this.policy = new BotPolicy(this.params);
    // Optional event sink (harness attaches file/memory sinks for debug
    // logging; production play defaults to discarding). See events.ts.
    this.events = opts.events ?? NULL_SINK;
  }

  init(mg: Game) {
    super.init(mg);
  }

  /** Game tick of the next allowed decision (params.rate gate). */
  private nextDecisionTick = 0;

  /**
   * One decision tick: build the view, ask the policy, execute the actions.
   * Rate-gated by params.rate (the engine may call tick() every tick;
   * building a full GameView + deciding every tick is wasteful and the
   * reference Nation AI only acts every ~30-50 ticks). A throwing view or
   * policy must never kill the execution — skip the tick instead.
   */
  tick(mg: Game, me: Player) {
    const now = mg.ticks();
    if (now < this.nextDecisionTick) return;
    this.nextDecisionTick = now + Math.max(1, Math.round(this.params.rate));
    let view: GameView;
    let actions: Action[];
    try {
      view = buildGameView(mg, me);
      actions = this.policy.decide(view);
    } catch {
      return; // one bad tick ≠ dead bot; next decision retries with fresh state
    }
    for (const a of actions) {
      try {
        this.events.record(eventForAction(a, { tick: now, minute: view.minute, myTroops: view.me.troops, myShare: view.me.share }));
      } catch { /* a broken sink must never kill the bot */ }
      this.execute(mg, me, a);
    }
  }

  private target(mg: Game, id: string): Player | undefined {
    try {
      return mg.player(id) as Player | undefined;
    } catch {
      return undefined;
    }
  }

  private execute(mg: Game, me: Player, a: Action) {
    // Every branch is guarded: targets can die/be removed between the view
    // snapshot and execution, and engine calls must never throw out of tick().
    try {
      switch (a.type) {
        case "spawn":
          // SpawnExecution gates on issue time; the policy only picks the tile.
          if (Number.isFinite(a.tile)) mg.spawn(me, a.tile);
          break;
        case "attack": {
          const t = this.target(mg, a.targetId);
          if (t && Number.isFinite(a.ratio)) {
            mg.attack(me, t, Math.max(0, Math.min(1, a.ratio)));
          }
          break;
        }
        case "boat": {
          const t = this.target(mg, a.targetId);
          if (t && Number.isFinite(a.troops) && a.troops > 0) mg.boat(me, t, a.troops);
          break;
        }
        case "build":
          mg.build(me, a.unit, undefined);
          break;
        case "allyRequest": {
          const t = this.target(mg, a.targetId);
          if (t) mg.requestAlliance(me, t);
          break;
        }
        case "allyAccept": {
          const t = this.target(mg, a.targetId);
          const accept = (mg as unknown as Record<string, unknown>).acceptAlliance;
          if (t && typeof accept === "function") {
            (accept as (a: Player, b: Player) => void).call(mg, me, t);
          }
          break;
        }
        case "allyRenew": {
          const t = this.target(mg, a.targetId);
          if (t) mg.renewAlliance(me, t);
          break;
        }
        case "breakAlliance": {
          const t = this.target(mg, a.targetId);
          if (t) mg.breakAlliance(me, t);
          break;
        }
        case "nuke": {
          const t = this.target(mg, a.targetId);
          if (t) mg.nuke(me, t, a.kind);
          break;
        }
        case "donate": {
          const t = this.target(mg, a.targetId);
          const donate = (mg as unknown as Record<string, unknown>).donate;
          if (t && typeof donate === "function") {
            (donate as (a: Player, b: Player, troops: number, gold: number) => void)
              .call(mg, me, t, a.troops, a.gold);
          }
          break;
        }
        case "retreat": {
          const t = this.target(mg, a.targetId);
          const retreat = (mg as unknown as Record<string, unknown>).retreat;
          if (t && typeof retreat === "function") {
            (retreat as (a: Player, b: Player) => void).call(mg, me, t);
          }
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
