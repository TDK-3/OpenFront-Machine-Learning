// SPDX-License-Identifier: AGPL-3.0-only
/**
 * BotPolicy — the orchestrator. One `decide(view)` call per decision tick
 * (every `rate` ticks) returns the full action list for that tick.
 *
 * Order matters (cheapest, highest-leverage first):
 *   1. spawn (spawn phase only)
 *   2. counters (stop the bleeding before spending troops elsewhere)
 *   3. diplomacy (alliance requests/renewals/betrayals)
 *   4. nukes (counter-nuke / MIRV bank — time-critical)
 *   5. builds (economy — but never while banking for a MIRV)
 *   6. boats (snipe / strike / expand / chain)
 *   7. land attack (the main event: pickTarget + ratio)
 *   8. dump at the troop cap (surplus that would otherwise stall)
 *
 * The policy is pure: same view + same params => same actions. All
 * randomness lives in the adapters (engine PRNG / mock PRNG), which is
 * what makes paired evaluation (same seeds, common random numbers) valid.
 */
import { validateParams, type BotParams } from "./params.js";
import type { Action, GameView, PlayerView } from "./types.js";
import { chooseSpawn, chooseTeamSpawn } from "./spawn.js";
import { counterTroops, freezeTarget, pickTarget, spareTroops } from "./attack.js";
import { decideBuild } from "./economy.js";
import { decideDiplomacy } from "./diplomacy.js";
import { decideBoats } from "./navy.js";
import { decideNukes, shouldBankForMirv } from "./nukes.js";
import { FREE_LAND_TARGET, borderingPlayers, kinIdsOf } from "./types.js";

/** freeStall gate: free-land attacks are pointless while tiles are flat. */
export function freeLandStalled(view: GameView, p: BotParams): boolean {
  return p.freeStall > 0 && view.recentGainShare !== undefined && view.recentGainShare < p.freeStallMin;
}

export class BotPolicy {
  private readonly params: BotParams;

  constructor(params: BotParams) {
    // Validate once at construction (fail fast on bad CLI/config JSON) and
    // freeze a copy so a caller mutating its object mid-game cannot change
    // behavior between ticks (paired-eval determinism).
    this.params = Object.freeze(validateParams({ ...params }));
  }

  getParams(): BotParams {
    return this.params;
  }

  decide(view: GameView): Action[] {
    const p = this.params;
    const actions: Action[] = [];
    const me = view.me;

    // 1. Spawn phase ---------------------------------------------------------
    if (view.spawnCandidates.length) {
      const teamTile = chooseTeamSpawn(view, p);
      const scored = teamTile != null ? { tile: teamTile } : chooseSpawn(view, p);
      if (scored) actions.push({ type: "spawn", tile: scored.tile });
      return actions; // nothing else to do before spawning
    }

    // 2. Counters --------------------------------------------------------------
    // One troop budget for the whole tick: counters, the main attack, the
    // dump and the doomsday grab all draw from `budget` so a tick can
    // never overspend home troops (the engine would otherwise send
    // overlapping ratios against the same troops).
    let budget = Number.isFinite(me.troopsHome) ? Math.max(0, me.troopsHome) : 0;
    const spend = (troops: number): number => {
      if (!Number.isFinite(troops) || troops <= 0) return 0;
      const send = Math.min(troops, budget);
      budget -= send;
      return send;
    };
    const ratioOf = (troops: number): number =>
      Math.max(0, Math.min(1, troops / Math.max(1, me.troops)));
    const kin = kinIdsOf(p.teamIds);
    // Computed once, reused by counters + dump. Kin are excluded: team
    // counters never fire back at teammates (even if shape telemetry
    // briefly shows them incoming during spawn-phase overlap).
    // One filter pass over bordering players (== hostiles minus kin)
    // instead of materializing hostiles() and filtering that again.
    const foes = borderingPlayers(view).filter((h) => !h.isAlly && !kin.has(h.id));
    for (const h of foes) {
      if (h.incomingTroops > 0) {
        const troops = spend(counterTroops(view, p, h));
        if (troops > 0) actions.push({ type: "attack", targetId: h.id, ratio: ratioOf(troops), troops });
      }
    }

    // 3. Diplomacy ---------------------------------------------------------------
    actions.push(...decideDiplomacy(view, p));

    // 4. Nukes -------------------------------------------------------------------
    actions.push(...decideNukes(view, p).map((n) => ({ type: "nuke" as const, targetId: n.targetId, kind: n.kind })));

    // 5. Builds (paused while banking for a MIRV) ----------------------------------
    if (!shouldBankForMirv(view, p)) {
      const build = decideBuild(view, p);
      if (build) actions.push({ type: "build", unit: build.unit });
    }

    // 6. Boats (drawn from the same troop budget as attacks) --------------------
    for (const b of decideBoats(view, p)) {
      const troops = spend(b.troops);
      if (troops > 0) actions.push({ type: "boat", targetId: b.targetId, troops });
    }
    // Warship patrol (pirateDecision) is adapter-level (MoveWarshipExecution),
    // not a boat launch — it is not emitted as an Action here.

    // 7. Land attack -----------------------------------------------------------------
    // Hold-win: once within holdGap of the win line, stop taking land early
    // (solo XP pays per minute alive; an early win forfeits it).
    const nearWin = me.share >= view.winShare - p.holdGap / 100;
    const hold = p.holdWin > 0 && view.minute < p.holdWin && nearWin;
    // Undefined = pickTarget not computed this tick; null = computed, none.
    let mainTarget: ReturnType<typeof pickTarget> | undefined;
    // frontCap: once `frontCap` player fronts are in flight (from frontMin), the
    // main attack may only continue one of them — no new front is opened.
    // holdMin: early game, start no new fight with a player who is not already
    // attacking us (retaliation only). Free land is unaffected.
    let landView = view;
    if (p.holdMin > 0 && view.minute < p.holdMin) {
      landView = { ...view, players: view.players.filter((q) => q.incomingTroops > 0) };
    }
    if (p.frontCap > 0 && view.minute >= p.frontMin) {
      const inFlight = landView.players.filter((q) => q.outgoingTroops > 0);
      if (inFlight.length >= p.frontCap) landView = { ...landView, players: inFlight };
    }
    if (!hold) {
      const target = (mainTarget = pickTarget(landView, p));
      if (target) {
        const troops = spend(target.troops);
        if (troops > 0) {
          actions.push({ type: "attack", targetId: target.target.id, ratio: ratioOf(troops), troops });
        }
      } else if (view.freeLandBorderTiles > 0 && !freeLandStalled(view, p)) {
        // Free-land expansion: nations grow into terra nullius every
        // attack tick; a policy that only fights players stalls and
        // gets eaten. Send a bounded slice of spare troops. (freeStall:
        // skipped while the last 2 min gained no land — free land that
        // yields nothing is a sink for troops.)
        const want = Math.min(spareTroops(view, p), Math.max(200, me.troops * 0.3));
        const troops = spend(want);
        if (troops > 0) {
          actions.push({ type: "attack", targetId: FREE_LAND_TARGET, ratio: ratioOf(troops), troops });
        }
      }
    }

    // 7.5 Navy freeze: a 1-troop land pin on the boat-richest bordering
    // Nation — nations hold their boat launches while under attack
    // (Medium: half of decisions; Hard/Impossible: always), so the pin
    // is the cheapest boat defense there is. Skipped when that target
    // is already attacked this tick (main attack / counters).
    if (p.navyFreeze) {
      const freeze = freezeTarget(view, p);
      if (freeze && !actions.some((a) => a.type === "attack" && a.targetId === freeze.id)) {
        if (spend(1) > 0) actions.push({ type: "attack", targetId: freeze.id, ratio: ratioOf(1), troops: 1 });
      }
    }

    // 8. Dump at the troop cap ---------------------------------------------------------
    if (p.dump && me.troops >= p.dumpAt * me.maxTroops) {
      const keep = p.dumpKeep * me.maxTroops;
      const surplus = me.troops - keep;
      if (surplus > 0) {
        // Min-scan == filter + sort-ascending + take[0] (strict < keeps
        // the first minimum, matching stable-sort tie order).
        let victim: PlayerView | null = null;
        const relCap = p.dumpRel * me.troops;
        for (const h of foes) {
          if (h.troops <= relCap && (!victim || h.troops < victim.troops)) victim = h;
        }
        if (victim) {
          const troops = spend(surplus);
          if (troops > 0) actions.push({ type: "attack", targetId: victim.id, ratio: ratioOf(troops), troops });
        }
      }
    }

    // Doomsday: grab land with troops the drain would take anyway.
    if (p.doomAware && view.doomsdaySeconds < 60 && me.share < view.winShare) {
      // pickTarget is pure: reuse step 7's result when computed (identical
      // value); compute only under hold, matching prior behavior.
      const target = mainTarget !== undefined ? mainTarget : pickTarget(view, p);
      if (target && !actions.some((a) => a.type === "attack" && a.targetId === target.target.id)) {
        const troops = spend(me.troops * 0.5);
        if (troops > 0) actions.push({ type: "attack", targetId: target.target.id, ratio: ratioOf(troops), troops });
      }
    }

    return actions.length ? actions : [{ type: "none" }];
  }
}
