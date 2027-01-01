// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Alliance policy: ask, accept, renew, betray, lapse-strike.
 *
 * Rules of thumb (docs/02-strategy.md § Diplomacy):
 *  - Ally threats (troops >= allyStrong x ours), never feed them.
 *  - Keep weak neighbors as food — don't waste the alliance cap on them.
 *  - Renew by value; a lapsed alliance with a weak ex-ally is a free strike
 *    (lapseStrike), but never strike a nuke-armed ex-ally without an edge.
 *  - Betrayal is a 30 s window where attackers take 0.5x losses against the
 *    traitor — only betray a weaker victim (betrayOk) while not under attack.
 *  - Nations refuse if their relation to us is below Neutral — don't ask.
 */
import type { BotParams } from "./params.js";
import type { GameView, PlayerView } from "./types.js";
import { borderingPlayers , kinIdsOf} from "./types.js";

export type DiplomacyAction =
  | { type: "allyRequest"; targetId: string }
  | { type: "allyAccept"; targetId: string }
  | { type: "allyRenew"; targetId: string }
  | { type: "breakAlliance"; targetId: string }
  | { type: "none" };

export function isThreat(view: GameView, p: BotParams, t: PlayerView): boolean {
  return t.troops >= p.allyStrong * Math.max(1, view.me.troops);
}

export function decideDiplomacy(view: GameView, p: BotParams): DiplomacyAction[] {
  const out: DiplomacyAction[] = [];
  let capLeft = Math.max(0, view.allianceCap.max - view.allianceCap.used);
  // Computed once (was recomputed per ally — O(n^2) over bordering players).
  const underAttack = view.players.some((x) => x.incomingTroops > 0.3 * view.me.troops);

  // Team kin: ally at spawn (before any proximity logic), never betrayed.
  const kin = kinIdsOf(p.teamIds);
  if (kin.size && p.ally > 0) {
    for (const t of view.players) {
      if (capLeft <= 0) break;
      if (kin.has(t.id) && t.alive && !t.isAlly && t.allianceSecondsLeft <= 0) {
        out.push({ type: "allyRequest", targetId: t.id });
        capLeft--;
      }
    }
  }

  for (const t of borderingPlayers(view)) {
    // --- allies: renew, or betray ------------------------------------------
    if (t.isAlly) {
      if (!kin.has(t.id) && shouldBetray(view, p, t, underAttack)) {
        out.push({ type: "breakAlliance", targetId: t.id });
        continue; // never renew an alliance we are about to break
      }
      if (t.allianceSecondsLeft > 0 && t.allianceSecondsLeft <= 30) {
        out.push({ type: "allyRenew", targetId: t.id });
      }
      continue;
    }
    // --- non-allies: ask threats, keep food ------------------------------
    if (t.type === "tribes") continue;
    // allyNoAttack: a nation under our attack has a hostile relation to us —
    // the engine's alliance decision rejects hostile requestors out of hand,
    // so every request is a wasted 60 s cooldown (the s1 loss sent 101
    // requests to the one neighbor it was grinding, zero alliances formed).
    if (p.allyNoAttack && t.outgoingTroops > 0) continue;
    const threat = isThreat(view, p, t);
    if (p.allySelect && !threat && t.troops < 0.5 * view.me.troops) continue; // keep as food
    // Humans are only approached when allyHumans=1 (accepting a threat's
    // request is still allowed — that is defense, not outreach).
    const isHuman = t.type === "human" || t.type === "fakehuman";
    const wantAlly = p.ally && (!isHuman || p.allyHumans) &&
      (threat || t.distance <= p.allyRange || t.incomingTroops > 0);
    if (wantAlly && capLeft > 0) {
      out.push({ type: "allyRequest", targetId: t.id });
      capLeft--; // a request reserves cap this tick; don't over-request
    } else if (threat && capLeft > 0) {
      // Accept a threat's incoming request even if we did not ask ourselves.
      // (Emitting both request+accept for one target in one tick is noise.)
      out.push({ type: "allyAccept", targetId: t.id });
      capLeft--;
    }
  }
  return out;
}

/**
 * Lapse-strike candidate: an ex-ally (idle >60 s, now non-ally) weaker than
 * us and not nuke-armed. attack.ts boosts such targets' score; diplomacy
 * itself emits no attack actions.
 */
export function lapseStrikeTarget(view: GameView, p: BotParams, t: PlayerView): boolean {
  return p.lapseStrike > 0 && !t.isAlly && t.type !== "tribes" && t.alive &&
    t.idleSeconds > 60 && t.troops < p.lapseStrike * view.me.troops && t.silos === 0;
}

/** Should we break an alliance right now? Covers betrayOk + legacy betray=1. */
export function shouldBetray(
  view: GameView, p: BotParams, t: PlayerView,
  underAttack = view.players.some((x) => x.incomingTroops > 0.3 * view.me.troops),
): boolean {
  if (!t.isAlly || t.type === "tribes") return false;
  if (p.betrayOk > 0) {
    return !underAttack && view.minute >= p.betrayMin &&
      t.troops < p.betrayOk * view.me.troops && t.tiles < 0.7 * view.me.tiles;
  }
  if (!p.betray) return false;
  // Legacy: betray when clearly stronger and not under attack.
  return !underAttack && t.troops < 0.5 * view.me.troops && view.minute > 10;
}
