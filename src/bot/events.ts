// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Game event vocabulary + pure analysis (no IO, no platform APIs).
 *
 * Adapters (BotExecution real-engine, mockEngine) translate Actions and
 * lifecycle moments into GameEvents and hand them to an EventSink. The
 * default sink is a no-op, so production/engine play pays ~nothing; the
 * harness attaches file/memory sinks for debugging and post-game
 * analysis. This module is the contract that lets us answer, after a
// game: what did the bot do, how aggressively, when, and — on a loss —
// why/how it lost, from whatever the game state exposed.
 */
import type { Action } from "./types.js";

export type GameEventType =
  | "game.start" | "game.end"
  | "action.spawn" | "action.attack" | "action.boat" | "action.build"
  | "action.ally" | "action.nuke" | "action.other"
  | "opponent.attack" | "opponent.nuke" | "state.checkpoint";

export interface GameEvent {
  /** game clock in minutes (adapter tick / 600) */
  minute: number;
  tick: number;
  type: GameEventType;
  /** e.g. "us" | opponent player id | "system" */
  actor: string;
  targetId?: string;
  troops?: number;
  ratio?: number;
  unit?: string;
  kind?: string;
  actionType?: string;
  myTroops?: number;
  myShare?: number;
  details?: Record<string, unknown>;
}

export interface EventSink {
  record(event: GameEvent): void;
}

/** Default sink: discards everything (zero-cost in production play). */
export const NULL_SINK: EventSink = { record() {} };

/** Bounded in-memory sink (tests, summaries, dashboard recent-events). */
export class MemoryEventSink implements EventSink {
  readonly events: GameEvent[] = [];
  private ring: GameEvent[] = [];
  private ringWrite = 0;
  private ringCount = 0;
  constructor(private maxRetained = 100_000, private ringSize = 50) {}
  record(event: GameEvent): void {
    if (this.events.length < this.maxRetained) this.events.push(event);
    // Circular buffer: O(1) per record instead of push+shift memmoves.
    const cap = this.ringSize;
    if (cap > 0) {
      if (this.ringCount < cap) { this.ring.push(event); this.ringCount++; }
      else this.ring[this.ringWrite] = event;
      this.ringWrite = (this.ringWrite + 1) % cap;
    }
  }
  get count(): number { return this.events.length; }
  lastEvents(n = this.ringSize): GameEvent[] {
    const want = Math.max(0, Math.min(n, this.ringCount));
    if (want === 0) return [];
    const cap = this.ringSize;
    const start = (this.ringWrite - want + cap * 2) % cap;
    const out: GameEvent[] = new Array(want);
    for (let i = 0; i < want; i++) out[i] = this.ring[(start + i) % cap];
    return out;
  }
}

export interface EventContext {
  minute: number;
  tick: number;
  myTroops?: number;
  myShare?: number;
}

/** Map a policy Action to its event form (shared by both adapters). */
export function eventForAction(action: Action, ctx: EventContext, actor = "us"): GameEvent {
  const base: GameEvent = {
    minute: ctx.minute, tick: ctx.tick, type: "action.other", actor,
    actionType: action.type,
    ...(ctx.myTroops !== undefined ? { myTroops: ctx.myTroops } : {}),
    ...(ctx.myShare !== undefined ? { myShare: ctx.myShare } : {}),
  };
  switch (action.type) {
    case "spawn":
      return { ...base, type: "action.spawn", details: { tile: action.tile } };
    case "attack":
      return { ...base, type: "action.attack", targetId: action.targetId, troops: action.troops, ratio: action.ratio };
    case "boat":
      return { ...base, type: "action.boat", targetId: action.targetId, troops: action.troops, ...(action.targetTile !== undefined ? { details: { targetTile: action.targetTile } } : {}) };
    case "build":
      return { ...base, type: "action.build", unit: action.unit };
    case "allyRequest": case "allyAccept": case "allyRenew": case "breakAlliance":
      return { ...base, type: "action.ally", targetId: action.targetId, kind: action.type };
    case "nuke":
      return { ...base, type: "action.nuke", targetId: action.targetId, kind: action.kind };
    default:
      return base;
  }
}

export interface AggressionSummary {
  durationMin: number;
  attackCount: number;
  attacksPerMin: number;
  attackTroops: number;
  meanAttackRatio: number;
  firstAttackMin: number | null;
  lastAttackMin: number | null;
  boatCount: number;
  buildCount: number;
  buildsByUnit: Record<string, number>;
  allyActions: number;
  nukes: number;
  countersApprox: number;
  /** 0..1 heuristic index with transparent components (see components). */
  index: number;
  components: { tempo: number; commitment: number; reach: number };
}

/**
 * How aggressively did the bot play? Pure aggregation over recorded
 * events. `index` blends tempo (attacks/min), commitment (mean attack
 * ratio), and reach (boats/nukes activity) — components are returned so
 * the weights can be audited instead of trusting a magic scalar.
 */
export function summarizeAggression(events: readonly GameEvent[], durationMin: number): AggressionSummary {
  // Single pass (was ~8 separate filter/map/reduce/spread passes over
  // the whole stream; the Math.min/max spreads also risked stack
  // overflow on very long event streams).
  let attackCount = 0;
  let boatCount = 0;
  let buildCount = 0;
  let allyActions = 0;
  let nukes = 0;
  let oppAttacks = 0;
  let attackTroops = 0;
  let ratioSum = 0;
  let ratioCount = 0;
  let firstAttackMin: number | null = null;
  let lastAttackMin: number | null = null;
  const buildsByUnit: Record<string, number> = {};
  for (const e of events) {
    switch (e.type) {
      case "action.attack":
        attackCount++;
        attackTroops += e.troops ?? 0;
        if (typeof e.ratio === "number" && Number.isFinite(e.ratio)) { ratioSum += e.ratio; ratioCount++; }
        // Math.min/max accumulation (not </>) so NaN minutes propagate
        // exactly like the previous Math.min(...)/Math.max(...) spreads.
        firstAttackMin = firstAttackMin === null ? e.minute : Math.min(firstAttackMin, e.minute);
        lastAttackMin = lastAttackMin === null ? e.minute : Math.max(lastAttackMin, e.minute);
        break;
      case "action.boat": boatCount++; break;
      case "action.build":
        buildCount++;
        buildsByUnit[e.unit ?? "?"] = (buildsByUnit[e.unit ?? "?"] ?? 0) + 1;
        break;
      case "action.ally": allyActions++; break;
      case "action.nuke": nukes++; break;
      case "opponent.attack": oppAttacks++; break;
      default: break;
    }
  }
  const dur = Math.max(durationMin, 1 / 60);
  const meanAttackRatio = ratioCount ? ratioSum / ratioCount : 0;
  const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
  const components = {
    tempo: clamp01((attackCount / dur) / 3),
    commitment: clamp01(meanAttackRatio / 0.5),
    reach: clamp01((boatCount + nukes) / Math.max(1, dur)),
  };
  return {
    durationMin: +dur.toFixed(3),
    attackCount,
    attacksPerMin: +(attackCount / dur).toFixed(3),
    attackTroops: Math.round(attackTroops),
    meanAttackRatio: +meanAttackRatio.toFixed(3),
    firstAttackMin: firstAttackMin !== null ? +firstAttackMin.toFixed(2) : null,
    lastAttackMin: lastAttackMin !== null ? +lastAttackMin.toFixed(2) : null,
    boatCount,
    buildCount,
    buildsByUnit,
    allyActions,
    nukes,
    countersApprox: oppAttacks,
    index: +(0.5 * components.tempo + 0.3 * components.commitment + 0.2 * components.reach).toFixed(3),
    components: { tempo: +components.tempo.toFixed(3), commitment: +components.commitment.toFixed(3), reach: +components.reach.toFixed(3) },
  };
}

export interface LossReason {
  code: string;
  detail: string;
  value?: number;
}

export interface GameAnalysis {
  outcome: string;
  /** headline code, e.g. "eliminated" | "win" | "timeout_below_win_line" */
  primaryReason: string;
  reasons: LossReason[];
  aggression: AggressionSummary;
}

/** Minimal result shape (mock MockResult and real BotGame JSON both fit). */
export interface AnalyzableResult {
  outcome: string;
  finalShare?: number;
  maxShare?: number;
  finalRank?: number;
  minutes?: number;
  deathMin?: number | null;
  hopelessAt?: number | null;
  checkpoints?: Record<string, { share: number; rank: number; L: number }>;
}

/**
 * Why/how did the bot lose (or win)? Evidence-based codes, in priority
 * order, using only what the game exposed: result fields, checkpoints,
 * and the recorded action stream. Every reason carries its value so a
 * human (or the tuner) can audit the claim.
 */
export function analyzeGame(result: AnalyzableResult, events: readonly GameEvent[], aggression?: AggressionSummary): GameAnalysis {
  let maxEventMinute = -Infinity;
  for (const e of events) maxEventMinute = Math.max(maxEventMinute, e.minute);
  const dur = result.minutes ?? (events.length ? maxEventMinute : 0);
  const aggr = aggression ?? summarizeAggression(events, dur);
  const reasons: LossReason[] = [];
  const add = (code: string, detail: string, value?: number) => { reasons.push({ code, detail, ...(value !== undefined ? { value: +value.toFixed(4) } : {}) }); };

  const lastCp = result.checkpoints
    ? Object.values(result.checkpoints).reduce<{ share: number; rank: number; L: number } | undefined>(
        (best, cp) => (!best || cp.share > best.share ? cp : best), undefined)
    : undefined;

  if (result.outcome === "win") {
    add("win", `reached >80% land (finalShare ${(result.finalShare ?? 0).toFixed(3)})`, result.finalShare);
  } else if (result.outcome === "dead") {
    add("eliminated", `eliminated at minute ${(result.deathMin ?? dur).toFixed(1)} of ${dur.toFixed(1)} (finalShare ${(result.finalShare ?? 0).toFixed(3)}, peak ${(result.maxShare ?? 0).toFixed(3)})`, result.deathMin ?? dur);
  } else if (result.outcome === "lost") {
    add("hopeless_cut", `game cut as hopeless at minute ${(result.hopelessAt ?? dur).toFixed(1)} with share ${(result.finalShare ?? 0).toFixed(3)}`, result.hopelessAt ?? dur);
  } else if (result.outcome === "timeout" || result.outcome === "snap") {
    add("timeout_below_win_line", `alive at cap after ${dur.toFixed(1)} min at share ${(result.finalShare ?? 0).toFixed(3)} — ${(0.8 - (result.finalShare ?? 0)).toFixed(3)} short of the 80% win line`, result.finalShare);
  } else {
    add("unknown_outcome", `outcome "${result.outcome}" has no loss taxonomy yet`, result.finalShare);
  }

  if ((result.maxShare ?? 1) < 0.05 && result.outcome !== "win") {
    add("never_expanded", `peak share only ${((result.maxShare ?? 0) * 100).toFixed(1)}% — expansion never got going`, result.maxShare);
  }
  if (aggr.firstAttackMin !== null && aggr.firstAttackMin > 10) {
    add("passive_opening", `first attack at minute ${aggr.firstAttackMin.toFixed(1)} — very late aggression`, aggr.firstAttackMin);
  }
  if (aggr.attackCount === 0 && dur >= 5) {
    add("no_attacks", `zero attacks in ${dur.toFixed(1)} minutes`, 0);
  }
  if (aggr.buildCount === 0 && dur >= 10) {
    add("no_builds", `no structures built in ${dur.toFixed(1)} minutes — economy never developed`, 0);
  }
  if (aggr.allyActions === 0 && dur >= 10) {
    add("no_diplomacy", "no alliance actions recorded (check ally params / cap)", 0);
  }
  if (lastCp && lastCp.L >= 0.5 && (result.finalShare ?? 0) < 0.2) {
    add("runaway_leader", `leader held ${(lastCp.L * 100).toFixed(0)}% at last checkpoint while we were at ${(lastCp.share * 100).toFixed(1)}% — MIRV/counterplay window missed`, lastCp.L);
  }
  if (aggr.attacksPerMin > 4) {
    add("over_aggressive", `${aggr.attacksPerMin.toFixed(1)} attacks/min (mean ratio ${aggr.meanAttackRatio.toFixed(2)}) — possible troop bleed`, aggr.attacksPerMin);
  }

  // Specific killing blows (roadmap taxonomy): an ally's attack, an enemy
  // nuke, or a boat landing in the final minutes before elimination.
  // Detected from the recorded stream only: ally state is replayed from
  // action.ally events (accept/renew confirm an alliance — a bare request
  // does not; break removes), nukes from opponent.nuke events, boats from
  // opponent.attack details.viaBoat (attack from a player we did not
  // border at first sighting).
  const endMin = result.deathMin ?? dur;
  const nearEnd = (m: number, window: number) => m >= endMin - window && m <= endMin + 0.05;
  const alliesNow = new Set<string>();
  let betrayal: { id: string; minute: number; troops?: number } | null = null;
  let lastNukeMin: number | null = null;
  let boatSnipe: { id: string; minute: number; troops?: number } | null = null;
  for (const e of events) {
    if (e.type === "action.ally" && e.targetId) {
      if (e.kind === "breakAlliance") alliesNow.delete(e.targetId);
      else if (e.kind === "allyAccept" || e.kind === "allyRenew") alliesNow.add(e.targetId);
      continue;
    }
    if (e.type === "opponent.attack") {
      if (alliesNow.has(e.actor) && nearEnd(e.minute, 2)) {
        betrayal = { id: e.actor, minute: e.minute, troops: e.troops };
      }
      if (e.details?.viaBoat === true && nearEnd(e.minute, 2)) {
        boatSnipe = { id: e.actor, minute: e.minute, troops: e.troops };
      }
    } else if (e.type === "opponent.nuke" && nearEnd(e.minute, 1.5)) {
      lastNukeMin = e.minute;
    }
  }
  const specific: LossReason[] = [];
  if (lastNukeMin !== null) {
    let cp: GameEvent | undefined;
    for (let i = events.length - 1; i >= 0; i--) {
      const e = events[i];
      if (e.type === "state.checkpoint" && typeof e.details?.sams === "number") { cp = e; break; }
    }
    const samNote = cp ? ` (SAMs at last checkpoint: ${String(cp.details?.sams)})` : "";
    specific.push({
      code: "nuked",
      detail: `enemy nuke incoming at minute ${lastNukeMin.toFixed(1)}${samNote} — elimination followed within ${(endMin - lastNukeMin).toFixed(1)} min`,
      value: +lastNukeMin.toFixed(4),
    });
  }
  if (betrayal) {
    specific.push({
      code: "betrayed",
      detail: `ally ${betrayal.id} attacked at minute ${betrayal.minute.toFixed(1)}${betrayal.troops ? ` (${Math.round(betrayal.troops)} troops)` : ""} — inside the final 2 min`,
      value: +betrayal.minute.toFixed(4),
    });
  }
  if (boatSnipe) {
    specific.push({
      code: "boat_snipe",
      detail: `boat landing from ${boatSnipe.id} at minute ${boatSnipe.minute.toFixed(1)}${boatSnipe.troops ? ` (${Math.round(boatSnipe.troops)} troops)` : ""} — non-bordering attacker in the final 2 min`,
      value: +boatSnipe.minute.toFixed(4),
    });
  }
  if (specific.length) {
    if (result.outcome === "dead") {
      // Specific killing blow outranks the generic "eliminated" headline.
      reasons.unshift(...specific);
    } else {
      reasons.push(...specific);
    }
  }

  return { outcome: result.outcome, primaryReason: reasons[0]?.code ?? "unknown", reasons, aggression: aggr };
}
