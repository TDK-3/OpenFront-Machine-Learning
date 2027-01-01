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
  const h = hostiles(view);
  let floor = p.defMin * max;
  if (h.length) {
    // Single pass for (strongest, sum of the rest) — was a full sort +
    // slice/reduce. The rest-sum now accumulates in bordering order
    // instead of descending-troop order; the only difference is
    // floating-point summation rounding (~1e-9 relative).
    let top = h[0].troops;
    let rest = 0;
    for (let i = 1; i < h.length; i++) {
      const troops = h[i].troops;
      if (troops > top) { rest += top; top = troops; }
      else rest += troops;
    }
    if (p.defK > 0) floor = Math.max(floor, p.defK * top);
    if (h.length > 1 && p.defSum > 0) {
      floor = Math.max(floor, p.defK * top + p.defSum * rest);
    }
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

/** Internal candidate score; `reasons` is lazy (null => format from ratio). */
interface CandidateScore {
  target: PlayerView;
  score: number;
  troops: number;
  reasons: string[] | null;
  ratio: number | null;
}

function evaluateCandidate(view: GameView, p: BotParams, t: PlayerView, spare: number, kin: ReadonlySet<string>): CandidateScore | null {
  if (t.isAlly || kin.has(t.id)) return null; // allies and team kin are never targets
  if (t.type === "tribes") {
    // Tribes are food: always take them when we have spare troops.
    return { target: t, score: 10 + t.tiles / 1000, troops: Math.min(spare, Math.max(100, t.troops * 1.5)), reasons: ["tribe"], ratio: null };
  }
  // Grab (early game): a bordering nation with structures near our
  // border and troops <= grabRel x ours (x2 when others hit them) is a
  // cheap structure grab — buildings flip to us as their tiles fall.
  // Small repeated waves by design (grabK x their troops, capped by
  // spare), so the trigger/commit gates do not apply. Our view fact
  // counts border-ADJACENT structures, so any grabDist >= 1 behaves
  // the same; grabDist <= 0 disables.
  if (p.grab > 0 && p.grabDist > 0 && view.minute < p.grabUntil && t.structuresNearBorder > 0) {
    const rel = t.underAttackByOthers ? p.grabRel * 2 : p.grabRel;
    if (t.troops <= rel * view.me.troops) {
      return { target: t, score: 9.5, troops: Math.min(spare, Math.max(100, p.grabK * t.troops)), reasons: ["grab"], ratio: null };
    }
  }
  const eff = Math.max(1, t.effectiveTroops || t.troops);
  const ratio = view.me.troops / eff;
  // Ratio gate (trigger), relaxed if someone else already hits them.
  const gate = t.underAttackByOthers ? p.trigger * 0.6 : p.trigger;
  if (ratio < gate) return null;
  // Nuke-risk gate: don't walk into a nuke-armed player without an edge.
  if (p.nukeRisk > 0) {
    const arm = nukeArm(t);
    const samCover = t.silos > 0 ? Math.min(1, view.me.sams / Math.max(1, t.silos)) : 0;
    const need = p.trigger * (1 + p.nukeRisk * arm * (1 - samCover));
    if (ratio < need && t.incomingTroops <= 0) return null;
  }
  // Commitment gate: a strike we cannot size up to commit x the defender's
  // effective troops cannot break a defended border — it only grinds our
  // spare down, feeds the defender kills (their troops grow, raising our own
  // defense floor) and tanks their relation (dogpile fuel on crowded lobbies;
  // the s1 loss shipped 6 minutes of such attacks into one neighbor and was
  // finished by a five-nation pile-on). Relaxed like the trigger gate when
  // others already hit them (their defense is split).
  if (p.commit > 0) {
    const need = p.commit * (t.underAttackByOthers ? 0.6 : 1) * eff;
    if (spare < need) return null;
  }
  // Easy/Medium nations below their own trigger can't retaliate: free food.
  if (p.medBreak > 0 && t.type === "nation" && t.troops < p.medR * t.maxTroops) {
    return { target: t, score: 9, troops: Math.min(spare, p.medBreak * t.troops), reasons: ["medBreak"], ratio };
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
    if (t.gold >= 10_000_000 && t.silos > 0 && view.me.troops < 2 * t.troops) return null; // veto
  }
  score /= 1 + t.distance / 200; // closer = better
  // Send: enough to win the border fight with margin, never below the floor.
  // commit x eff is the send floor (old hardcoded 1.2 is commit's default);
  // the commitment gate above already ensured spare >= need, so min(spare, …)
  // now sends a breakthrough-sized wave instead of a peck.
  const send = Math.min(spare, Math.max(p.commit > 0 ? p.commit * eff : 1.2 * eff, view.me.troops * p.reserve));
  return { target: t, score, troops: send, reasons: null, ratio };
}

function toTargetScore(c: CandidateScore): TargetScore {
  return {
    target: c.target, score: c.score, troops: c.troops,
    reasons: c.reasons ?? [`ratio=${(c.ratio ?? 0).toFixed(2)}`],
  };
}

export function scoreTargets(view: GameView, p: BotParams): TargetScore[] {
  const spare = spareTroops(view, p);
  if (spare <= 0) return [];
  const kin = kinIdsOf(p.teamIds);
  const out: CandidateScore[] = [];
  for (const t of borderingPlayers(view)) {
    const c = evaluateCandidate(view, p, t, spare, kin);
    if (c) out.push(c);
  }
  return out.map(toTargetScore).sort((a, b) => b.score - a.score);
}

export function pickTarget(view: GameView, p: BotParams): TargetScore | null {
  const spare = spareTroops(view, p);
  if (spare <= 0) return null;
  const kin = kinIdsOf(p.teamIds);
  // Focus mode: attack the team anchor whenever we border him, ignoring
  // every other target (kin still wins — never attack kin, even the anchor).
  const focusAnchor = p.focus && p.teamAnchor && !kin.has(p.teamAnchor) ? p.teamAnchor : null;
  // Single best-scan == scoreTargets(...)[0] (strict > keeps the first
  // maximum, matching stable-sort tie order) without building+sorting
  // every candidate. The anchor's own score is tracked alongside.
  let best: CandidateScore | null = null;
  let anchorScore: CandidateScore | null = null;
  let anchorPlayer: PlayerView | null = null;
  for (const t of borderingPlayers(view)) {
    if (focusAnchor && t.id === focusAnchor && t.alive && !t.isAlly) anchorPlayer = t;
    const c = evaluateCandidate(view, p, t, spare, kin);
    if (!c) continue;
    if (focusAnchor && t.id === focusAnchor) anchorScore = c;
    if (!best || c.score > best.score) best = c;
  }
  if (focusAnchor && anchorPlayer) {
    if (anchorScore) return toTargetScore(anchorScore);
    const eff = Math.max(1, anchorPlayer.effectiveTroops || anchorPlayer.troops);
    return { target: anchorPlayer, score: 999, troops: Math.min(spare, Math.max(100, eff * p.trigger)), reasons: ["focus"] };
  }
  return best ? toTargetScore(best) : null;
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

/**
 * Freeze target (navyFreeze): the boat-richest bordering non-ally Nation.
 * Engine fact (NationAttackBehavior.holdsBoatsUnderAttack): nations hold
 * their boat launches while ANY incoming attack exists — Medium skips
 * them half of the time, Hard/Impossible always. A 1-troop land attack
 * per decision tick is the cheapest continuous pin. Boat-richness is
 * proxied by coastalStructures (ports/cities on water = launch sites);
 * navyFreezeK (x our troops) filters overly strong targets when > 0.
 */
export function freezeTarget(view: GameView, p: BotParams): PlayerView | null {
  if (!p.navyFreeze) return null;
  let best: PlayerView | null = null;
  for (const t of borderingPlayers(view)) {
    if (!t.alive || t.isAlly || t.type !== "nation") continue;
    if (t.coastalStructures <= 0) continue; // cannot launch boats
    if (t.troops < p.navyFreezeK * view.me.troops) continue;
    if (!best || t.coastalStructures > best.coastalStructures ||
      (t.coastalStructures === best.coastalStructures && t.troops > best.troops)) best = t;
  }
  return best;
}
