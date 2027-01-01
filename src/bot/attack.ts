// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Target selection + attack sizing + the defense floor.
 *
 * Three ideas do most of the work (docs/research/combat.md):
 *
 * 1. Defense floor — never let home troops fall below
 *      floor = max(defMin * maxTroops,
 *                  defK * strongest bordering hostile troops,
 *                  defSum * sum(other bordering hostiles))
 *    capped at defCap * maxTroops, and capped at openCap * maxTroops while
 *    free land still borders us (land grab beats paranoia early).
 *    Everything above the floor is "spare" and may be sent out.
 *
 * 2. Ratio gate — attack a player only when our troops are at least
 *    `trigger` of the defender's *effective* troops (the community rule of
 *    thumb is ~30% as a floor, ~2x as comfortable; `trigger` is tuned).
 *    Expansion into neutral/tribe land uses the looser `expand` reserve.
 *
 * 3. Target score — among gated targets prefer: weak (low troops/tiles),
 *    rich (gold — structures flip when we take the tile), close, already
 *    being hit by others (their defense is split), and not nuke-armed
 *    unless we have a big edge (nukeRisk). Allies are never targets
 *    (unless betrayal logic in diplomacy.ts fires first).
 */
import type { BotParams } from "./params.js";
import type { GameView, PlayerView } from "./types.js";
import { borderingPlayers, hostiles, kinIdsOf } from "./types.js";
import { lapseStrikeTarget } from "./diplomacy.js";

export function defenseFloor(view: GameView, p: BotParams): number {
  const max = view.me.maxTroops;
  const h = hostiles(view).sort((a, b) => b.troops - a.troops);
  let floor = p.defMin * max;
  if (h.length && p.defK > 0) floor = Math.max(floor, p.defK * h[0].troops);
  if (h.length > 1 && p.defSum > 0) {
    floor = Math.max(floor, p.defK * h[0].troops + p.defSum * h.slice(1).reduce((s, x) => s + x.troops, 0));
  }
  floor = Math.min(floor, p.defCap * max);
  // Land grab: while free land borders us, don't over-defend.
  if (p.openCap > 0 && view.freeLandBorderTiles > 0) {
    floor = Math.min(floor, p.openCap * max);
  }
  return floor;
}

export function spareTroops(view: GameView, p: BotParams): number {
  return Math.max(0, view.me.troopsHome - defenseFloor(view, p));
}

export function nukeArm(p: PlayerView): number {
  // 1 with hydrogen-bomb gold, 0.4 with atom-bomb gold only, else 0.
  if (p.silos <= 0) return 0;
  return p.gold >= 1_000_000 ? 1 : p.gold >= 200_000 ? 0.4 : 0.15;
}

export interface TargetScore {
  target: PlayerView;
  score: number;
  /** troops we would send */
  troops: number;
  /** why this target won (for logs / replay analysis) */
  reasons: string[];
}

export function scoreTargets(view: GameView, p: BotParams): TargetScore[] {
  const spare = spareTroops(view, p);
  if (spare <= 0) return [];
  const out: TargetScore[] = [];
  const kin = kinIdsOf(p.teamIds);
  for (const t of borderingPlayers(view)) {
    if (t.isAlly || kin.has(t.id)) continue; // allies and team kin are never targets
    if (t.type === "tribes") {
      // Tribes are food: always take them when we have spare troops.
      out.push({ target: t, score: 10 + t.tiles / 1000, troops: Math.min(spare, Math.max(100, t.troops * 1.5)), reasons: ["tribe"] });
      continue;
    }
    const eff = Math.max(1, t.effectiveTroops || t.troops);
    const ratio = view.me.troops / eff;
    // Ratio gate (trigger), relaxed if someone else already hits them.
    const gate = t.underAttackByOthers ? p.trigger * 0.6 : p.trigger;
    if (ratio < gate) continue;
    // Nuke-risk gate: don't walk into a nuke-armed player without an edge.
    if (p.nukeRisk > 0) {
      const arm = nukeArm(t);
      const samCover = t.silos > 0 ? Math.min(1, view.me.sams / Math.max(1, t.silos)) : 0;
      const need = p.trigger * (1 + p.nukeRisk * arm * (1 - samCover));
      if (ratio < need && t.incomingTroops <= 0) continue;
    }
    // Easy/Medium nations below their own trigger can't retaliate: free food.
    if (p.medBreak > 0 && t.type === "nation" && t.troops < p.medR * t.maxTroops) {
      out.push({ target: t, score: 9, troops: Math.min(spare, p.medBreak * t.troops), reasons: ["medBreak"] });
      continue;
    }
    let score = 1 / Math.max(0.05, eff / Math.max(1, view.me.troops)); // weaker = better
    score += Math.min(3, t.tiles / Math.max(1, view.me.tiles)) * 0.5; // more land = more value
    score += Math.min(2, t.structuresNearBorder / 5); // structures flip to us
    if (t.underAttackByOthers) score += 1.5; // their defense is split
    if (t.isAFK) score += 2;
    if (lapseStrikeTarget(view, p, t)) score += 5; // ex-ally lapse: free strike
    if (t.isTraitor) score += 1; // traitor debuff: attackers take 0.5x losses for 30 s
    if (p.richTarget && view.minute >= 5) {
      score += p.richW * Math.min(3, t.gold / Math.max(1, view.costs.city));
      if (t.gold >= 10_000_000 && t.silos > 0 && view.me.troops < 2 * t.troops) continue; // veto
    }
    score /= 1 + t.distance / 200; // closer = better
    // Send: enough to win the border fight with margin, never below the floor.
    const send = Math.min(spare, Math.max(eff * 1.2, view.me.troops * p.reserve));
    out.push({ target: t, score, troops: send, reasons: [`ratio=${ratio.toFixed(2)}`] });
  }
  return out.sort((a, b) => b.score - a.score);
}

export function pickTarget(view: GameView, p: BotParams): TargetScore | null {
  const scored = scoreTargets(view, p);
  // Focus mode: attack the team anchor whenever we border him, ignoring
  // every other target (kin still wins — never attack kin, even the anchor).
  if (p.focus && p.teamAnchor && !kinIdsOf(p.teamIds).has(p.teamAnchor)) {
    const anchor = borderingPlayers(view).find((x) => x.id === p.teamAnchor && x.alive && !x.isAlly);
    if (anchor) {
      const fromScored = scored.find((s) => s.target.id === anchor.id);
      if (fromScored) return fromScored;
      const spare = spareTroops(view, p);
      if (spare > 0) {
        const eff = Math.max(1, anchor.effectiveTroops || anchor.troops);
        return { target: anchor, score: 999, troops: Math.min(spare, Math.max(100, eff * p.trigger)), reasons: ["focus"] };
      }
    }
  }
  return scored[0] ?? null;
}

/** Counter-attack sizing: opposing attacks cancel 1:1, plus cExtra x their home troops. */
export function counterTroops(view: GameView, p: BotParams, attacker: PlayerView): number {
  if (!p.counter) return 0;
  const want = attacker.incomingTroops + p.cExtra * attacker.troops;
  const cap = p.counterMax * view.me.troops;
  let send = Math.min(want, cap, view.me.troopsHome - p.cFloor * view.me.maxTroops);
  if (send < want && p.cPart > 0) send = Math.min(attacker.incomingTroops * p.cPart, cap, view.me.troopsHome);
  return Math.max(0, send);
}
