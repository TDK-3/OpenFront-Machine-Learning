// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Nuclear policy: when to nuke, when to bank for a MIRV, when to answer back.
 *
 * Endgame reality: once the map is full, land is too expensive to take by
 * ground and the only way across the 80% line is nukes + a land push behind
 * them. The MIRV bank (mirvSave/mirvRich/mirvBank) is the anti-runaway
 * mechanism: if a non-ally holds >= mirvSave x our land, is >= 1.5x our
 * power, and wins within ~20 min (or holds >= 35% of the land), stop other
 * builds and bank gold — but only while our measured income affords
 * MIRV (+ silo) before its win ETA. Fire at once when affordable, then
 * land-attack within 10 s if troops >= 1.22x its remaining.
 */
import type { BotParams } from "./params.js";
import type { GameView, PlayerView } from "./types.js";
import { kinIdsOf } from "./types.js";

export interface NukeDecision {
  targetId: string;
  kind: "atom" | "hydrogen" | "mirv";
  reason: string;
}

export function mirvAffordableBefore(view: GameView, p: BotParams, leader: PlayerView): boolean {
  if (!p.mirvSave) return false;
  const cost = view.costs.mirv + (view.me.silos === 0 ? view.costs.silo : 0);
  if (view.me.gold >= cost) return true;
  if (view.goldIncomePerSecond <= 0) return false;
  const secondsToAfford = (cost - view.me.gold) / view.goldIncomePerSecond;
  // Win ETA proxy: leader share growth needed to cross winShare.
  const gap = Math.max(0, view.winShare - leader.share);
  const etaSeconds = gap > 0 ? gap * 1200 : 0; // ~20 min to close the gap (tuned proxy)
  return secondsToAfford <= etaSeconds;
}

export function decideNukes(view: GameView, p: BotParams): NukeDecision[] {
  const out: NukeDecision[] = [];
  const me = view.me;
  if (me.silos === 0) return out;

  // 1. Counter-nuke: an enemy nuke aimed near our land gets a nuke back at
  //    its owner within 30 s (bypasses the normal gate).
  const kin = kinIdsOf(p.teamIds);
  if (p.counterNuke && view.incomingNukes.length) {
    const n = view.incomingNukes[0];
    if (!kin.has(n.ownerId) && n.secondsToImpact <= 30 && me.gold >= view.costs.atomBomb) {
      out.push({ targetId: n.ownerId, kind: "atom", reason: "counterNuke" });
      return out;
    }
  }

  // 1.5 Offensive atom push (atomPush): a flush treasury + a silo is the
  // closing lever — an atom bomb on the biggest bordering non-ally breaks
  // its garrison for the follow-up land push (measured: counter-nuke +
  // 1.59M push ate a whole nation, share 0.031 -> 0.059 —
  // docs/research/real-engine-r6atom.md). No free-land gate: on roulette
  // lobbies unowned land keeps existing somewhere, which silently
  // disabled the first gate variant (all 16 paired seeds tied). atomPush
  // is the gold reserve multiple — fire at costs.atomBomb x atomPush so
  // the treasury refills between bombs (income-paced, stateless).
  if (p.atomPush > 0 && me.gold >= view.costs.atomBomb * p.atomPush) {
    let t: PlayerView | null = null;
    for (const x of view.players) {
      if (x.alive && !x.isAlly && !kin.has(x.id) && x.borderTiles > 0) {
        if (!t || x.tiles > t.tiles) t = x;
      }
    }
    if (t) out.push({ targetId: t.id, kind: "atom", reason: "atomPush" });
  }

  // 2. MIRV bank vs the runaway leader.
  const leader = view.leader ? view.players.find((x) => x.id === view.leader!.id) : null;
  // `banking` == shouldBankForMirv(view, p) evaluated with the leader
  // already in hand (same conditions, no second find/kin pass below).
  let banking = false;
  if (leader && !leader.isAlly && !kin.has(leader.id) && p.mirvSave > 0) {
    const runaway = leader.tiles >= p.mirvSave * me.tiles && leader.share >= 0.35;
    if (runaway && mirvAffordableBefore(view, p, leader)) {
      const cost = view.costs.mirv + (me.silos === 0 ? view.costs.silo : 0);
      banking = me.gold < cost;
      if (me.gold >= cost) {
        const ratio = (me.gold / cost) * (leader.tiles / Math.max(1, me.tiles));
        if (!p.mirvRich || ratio >= p.mirvRich) {
          out.push({ targetId: leader.id, kind: "mirv", reason: "mirvBank" });
          return out;
        }
      }
    }
  }

  // 3. Opportunistic nukes: break a stalemate vs the strongest bordering
  //    non-ally when we can afford a hydrogen bomb (plus a keep-reserve so
  //    we don't drain the treasury every decision tick) and hold SAM cover.
  //    Also never fire while banking for a MIRV (that gold is spoken for).
  if (!banking &&
      me.gold >= view.costs.hydrogenBomb * 1.5 && me.sams > 0) {
    // Max-scan == filter + sort-descending + take[0] (strict > keeps
    // the first maximum, matching stable-sort tie order).
    let t: PlayerView | null = null;
    for (const x of view.players) {
      if (x.alive && !x.isAlly && !kin.has(x.id) && x.borderTiles > 0 && x.tiles > me.tiles) {
        if (!t || x.tiles > t.tiles) t = x;
      }
    }
    if (t && view.minute > 15) out.push({ targetId: t.id, kind: "hydrogen", reason: "stalemate" });
  }
  return out;
}

/** Should builds pause to bank gold for a MIRV? (economy.ts consults this.) */
export function shouldBankForMirv(view: GameView, p: BotParams): boolean {
  if (!p.mirvSave || !view.leader) return false;
  const leader = view.players.find((x) => x.id === view.leader!.id);
  if (!leader || leader.isAlly || kinIdsOf(p.teamIds).has(leader.id)) return false; // never bank TO nuke kin
  return leader.tiles >= p.mirvSave * view.me.tiles && leader.share >= 0.35 &&
    mirvAffordableBefore(view, p, leader) && view.me.gold < view.costs.mirv;
}
