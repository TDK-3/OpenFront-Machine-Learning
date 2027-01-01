// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Sampled GameView features for value learning (roadmap #6 first
 * increment, TODO item 5). Pure extraction from the policy's GameView:
 * both adapters (BotExecution real, MockEngine) call this at decision
 * ticks when a recorder is attached, and the harness appends one
 * JSONL row per sample ({seed, engine, actor, ...features}). Outcomes
 * are joined later by seed (results/games_cache.jsonl) — see
 * tools/analysis/proxy_fit.py --views.
 *
 * No RNG, no I/O: recording can never perturb a game (paired-eval
 * determinism), and every field is a finite number so downstream
 * fits never see NaN/Infinity.
 */
import type { GameView } from "./types.js";

export interface ViewFeatures {
  tick: number;
  minute: number;
  share: number;
  /** 1 + number of alive opponents ahead of us by share. */
  rankByShare: number;
  leaderShare: number;
  shareOfLeader: number;
  tiles: number;
  troops: number;
  maxTroops: number;
  troopsHome: number;
  troopsOut: number;
  gold: number;
  goldIncomePerSecond: number;
  cities: number;
  ports: number;
  factories: number;
  silos: number;
  sams: number;
  warships: number;
  defensePosts: number;
  freeLandBorderTiles: number;
  aliveOpponents: number;
  incomingNukeCount: number;
  /** Soonest incoming nuke impact, seconds; -1 when none. */
  minSecondsToImpact: number;
  allianceUsed: number;
  allianceMax: number;
  playerCount: number;
  winShare: number;
  doomsdaySeconds: number;
}

export type ViewRecorder = (features: ViewFeatures, botIndex?: number) => void;

const num = (v: number, fallback = 0): number => (Number.isFinite(v) ? v : fallback);

export function sampleViewFeatures(view: GameView): ViewFeatures {
  const me = view.me;
  const leaderShare = num(view.leader?.share ?? 0);
  const share = num(me.share);
  let rankByShare = 1;
  let aliveOpponents = 0;
  for (const p of view.players) {
    if (p.alive) aliveOpponents++;
    if (p.alive && num(p.share) > share) rankByShare++;
  }
  let minSecondsToImpact = -1;
  for (const n of view.incomingNukes) {
    const s = num(n.secondsToImpact, -1);
    if (s >= 0 && (minSecondsToImpact < 0 || s < minSecondsToImpact)) minSecondsToImpact = s;
  }
  return {
    tick: num(view.tick),
    minute: num(view.minute),
    share,
    rankByShare,
    leaderShare,
    shareOfLeader: leaderShare > 0 ? share / leaderShare : share > 0 ? 1 : 0,
    tiles: num(me.tiles),
    troops: num(me.troops),
    maxTroops: num(me.maxTroops),
    troopsHome: num(me.troopsHome),
    troopsOut: num(me.troopsOut),
    gold: num(me.gold),
    goldIncomePerSecond: num(view.goldIncomePerSecond),
    cities: num(me.cities),
    ports: num(me.ports),
    factories: num(me.factories),
    silos: num(me.silos),
    sams: num(me.sams),
    warships: num(me.warships),
    defensePosts: num(me.defensePosts),
    freeLandBorderTiles: num(view.freeLandBorderTiles),
    aliveOpponents,
    incomingNukeCount: view.incomingNukes.length,
    minSecondsToImpact,
    allianceUsed: num(view.allianceCap.used),
    allianceMax: num(view.allianceCap.max),
    playerCount: num(view.playerCount),
    winShare: num(view.winShare),
    doomsdaySeconds: num(view.doomsdaySeconds, -1),
  };
}
