// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Boats: random expansion boats, structure snipes, overseas strikes, chains.
 *
 *  - boatPick: free land first, then tribes; a player only when weak
 *    (its troops x1.5 <= the boat), never a stronger one.
 *  - snipe: boat-snipe enemy coastal structures. Captured structures flip
 *    to the tile owner, so a small boat landing *on* the structure's tile
 *    (snipeSmall) steals a port/city for almost nothing.
 *  - boatStrike: overseas strike at traitors / disconnected players
 *    (level 1) or any player (level 2 — risky, lost wins in testing).
 *  - boatChain: 10-30 s after opening a land attack, boat 10-20% of troops
 *    to a reachable coast tile off the front (double pressure).
 *  - sailMax: no boat whose water path exceeds sailMax tiles (1 tile/tick,
 *    10 ticks/s: 600 = 60 s of sailing) — boats that sail forever are waste.
 */
import type { BotParams } from "./params.js";
import type { GameView, PlayerView } from "./types.js";
import { kinIdsOf } from "./types.js";

export interface BoatDecision {
  targetId: string;
  troops: number;
  kind: "expand" | "snipe" | "strike" | "chain";
  reason: string;
}

export function decideBoats(view: GameView, p: BotParams): BoatDecision[] {
  const out: BoatDecision[] = [];
  const me = view.me;
  if (me.ports === 0 && me.tiles < 500) return out; // need a coast / scale first

  // --- snipe coastal structures -------------------------------------------
  // snipeEvery gates checks to one tick window per interval (view.tick is
  // the engine tick; at 10 ticks/s, snipeEvery=100 checks ~every 10 s).
  const snipeDue = p.snipeEvery <= 0 || view.tick % Math.max(1, Math.round(p.snipeEvery)) < Math.max(1, p.rate);
  const kin = kinIdsOf(p.teamIds);
  const snipeActive = p.snipe && snipeDue && me.troops >= p.snipeHome * me.maxTroops;
  const strikeActive = p.boatStrike > 0;
  if (snipeActive || strikeActive) {
    // One fused pass computes both extrema (was two full players[]
    // scans). Min/max scans == sort + take[0]: strict </> keeps the
    // first extremum, matching stable-sort tie order.
    let weakest: PlayerView | null = null;
    let richest: PlayerView | null = null;
    for (const t of view.players) {
      if (snipeActive && t.alive && !t.isAlly && !kin.has(t.id) && t.coastalStructures > 0 && t.boatReachable && t.distance <= p.snipeRange) {
        if (!weakest || t.troops < weakest.troops) weakest = t;
      }
      if (strikeActive && t.alive && !t.isAlly && !kin.has(t.id) && t.boatReachable && t.borderTiles === 0 &&
        (p.boatStrike >= 2 || t.isTraitor || t.isAFK)) {
        if (!richest || t.tiles > richest.tiles) richest = t;
      }
    }
    if (snipeActive && weakest) {
      const losing = weakest.incomingTroops > 0 || weakest.troops < p.snipeWeak * weakest.maxTroops;
      if (losing) {
        const troops = Math.min(p.snipeMax * me.troops, Math.max(100, p.snipeK * (weakest.troops / Math.max(1, weakest.tiles)) * 40));
        out.push({ targetId: weakest.id, troops, kind: "snipe", reason: "coastalStructure" });
      }
    }
    if (strikeActive && richest) {
      const need = 1.3 * (richest.isTraitor ? 0.6 : 1) * (richest.effectiveTroops || richest.troops);
      if (need <= me.troops * 0.3) {
        out.push({ targetId: richest.id, troops: need, kind: "strike", reason: richest.isTraitor ? "traitor" : "overseas" });
      }
    }
  }

  // --- random expansion boats --------------------------------------------------
  if (p.boatPick && view.freeLandBorderTiles > 0) {
    const troops = Math.min(me.troops * 0.1, Math.max(50, me.troops * 0.05));
    // Target is resolved by the adapter (free-land coast tile); we emit the
    // weakest reachable tribe/player as the intent for logging.
    const tribe = view.players.find((t) => t.alive && t.type === "tribes" && t.boatReachable);
    if (tribe) out.push({ targetId: tribe.id, troops, kind: "expand", reason: "tribe" });
  }

  // --- chain: double pressure after a land attack ------------------------------
  // chainEvery gates the launch cadence (legacy 0 = every decision tick, i.e.
  // a fresh 15% boat wave every ~3 s — the s1 loss shipped 5 x 175k troops
  // into one defended coast in a single minute that way). chainEvery > 0 also
  // refuses a target that already receives a comparable outstanding wave
  // (t.incomingBoatTroops counts every transport attack aimed at them, ours
  // included): one wave per target at a time instead of a naval meat grinder.
  const chainDue = p.chainEvery <= 0 || view.tick % Math.max(1, Math.round(p.chainEvery)) < Math.max(1, p.rate);
  if (p.boatChain && chainDue && me.troopsOut > 0) {
    const t = view.players.find((x) => x.alive && !x.isAlly && x.borderTiles > 0 && x.boatReachable &&
      x.troops <= 0.8 * me.troops &&
      (p.chainEvery <= 0 || x.incomingBoatTroops < me.troops * 0.15));
    if (t) out.push({ targetId: t.id, troops: me.troops * 0.15, kind: "chain", reason: "doublePressure" });
  }

  // sailMax filter: drop boats that would sail too long.
  return out.filter((b) => {
    if (!p.sailMax) return true;
    const t = view.players.find((x) => x.id === b.targetId);
    return !t || !t.boatTravelSeconds || t.boatTravelSeconds * 10 <= p.sailMax;
  });
}

export function pirateDecision(view: GameView, p: BotParams): { targetId: string } | null {
  if (!p.pirate || view.me.warships === 0) return null;
  if (p.pirateEvery > 0 && view.tick % Math.max(1, Math.round(p.pirateEvery)) >= Math.max(1, p.rate)) return null;
  let t: PlayerView | null = null;
  for (const x of view.players) {
    if (x.alive && !x.isAlly && x.tradeShips >= p.pirateMin && x.distance <= p.pirateRange) {
      if (!t || x.tradeShips > t.tradeShips) t = x;
    }
  }
  return t ? { targetId: t.id } : null;
}
