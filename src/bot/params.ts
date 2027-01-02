// SPDX-License-Identifier: AGPL-3.0-only
/**
 * BotParams — every tunable knob of the bot, in one place.
 *
 * Parameter names and ranges follow the reference bot
 * (Deeznull2/openfront-bot, bot/BotExecution.ts `BotParams` + Tune.mjs RANGES)
 * so that configs, eval sets and tuner ranges stay interchangeable with that
 * project's tooling. See docs/07-bot-parameters.md for what each knob does
 * and reference/REFERENCE_INDEX.md for attribution.
 *
 * A param set is a plain JSON object: it can be passed on the CLI
 * (--params '{"trigger":0.55}'), stored in config/*.json, or evolved by
 * src/harness/Tune.mjs. Unknown keys are rejected by validateParams().
 */

export interface BotParams {
  // --- core attack / expansion -------------------------------------------
  trigger: number; // troop/max ratio needed to start an attack
  commit: number; // attack a nation only when spare >= commit x its effective troops (0 = off)
  reserve: number; // ratio kept home when attacking players
  expand: number; // ratio kept home when expanding into neutral land/tribes
  rate: number; // ticks between decisions (Impossible nations: 30-50)
  // --- spawn ---------------------------------------------------------------
  spawnDelay: number; // ticks to wait so nations are placed first
  spawnSamples: number; // candidate spawn tiles scored
  wDist: number; // weight: distance to nearest rival spawn
  wLand: number; // weight: land density around the tile
  wTribe: number; // weight: tribes nearby (easy early food)
  wWater: number; // weight: ocean/lake near spawn (ports, boats, trade)
  distCap: number; // distance (tiles) beyond which a rival is "far enough"
  // --- defense -------------------------------------------------------------
  defK: number; // keep troops >= defK x strongest bordering hostile
  defMin: number; // keep troops >= defMin x own max troops
  defCap: number; // max defense floor (ratio of own max troops)
  defSum: number; // multi-attacker waves: also count defSum x other hostiles
  openCap: number; // while free land borders us, cap the defense floor here
  counter: number; // 1 = counter incoming land attacks (opposing attacks cancel 1:1)
  cExtra: number; // counter sends incoming + cExtra x attacker's home troops
  counterMax: number; // never send more than this ratio of own troops in a counter
  cFloor: number; // after all counters this tick, keep troops >= cFloor x own max
  cPart: number; // if the full counter is unaffordable, cancel cPart x incoming
  // --- economy / builds ------------------------------------------------------
  econ: number; // 1 = don't hoard gold for nukes, don't block builds on failed defense posts
  factRatio: number; // factories per city (0 = engine default 0.75, x0.33 if coastal)
  portRatio: number; // ports per city (0 = engine default 0.75)
  earlyCity: number; // before earlyCityMin, build only cities (+1 port) until this many
  earlyCityMin: number; // minutes the early-city rush lasts
  cityPlace: number; // 1 = human-style city placement (deep interior, rail-connected)
  cityDepth: number; // distance (tiles) to nearest land front that counts fully
  cityDeepW: number; // weight per tile of distance from the land front
  cityShoreW: number; // weight per tile of distance from our coast
  cityRailW: number; // weight of rail-cluster connectivity
  citySamples: number; // candidate tiles scored per city placement (engine: 25)
  // --- diplomacy -------------------------------------------------------------
  ally: number; // 1 = actively request alliances with nearby nations, renew, accept all
  allyMax: number; // max simultaneous alliances (adapter-fed view cap; engine itself has none)
  allyRange: number; // request alliances with nations spawning within this range (+ all bordering)
  betray: number; // 1 = allow betrayal when "safe", 0 = never
  allyHumans: number; // 1 = also request alliances with nearby Human players
  allyNoAttack: number; // 1 = never request an alliance from a nation we are currently attacking
  allySelect: number; // 1 = choosy diplomacy: ally threats, keep weak neighbors as food
  allyStrong: number; // a player with troops >= allyStrong x ours is a threat: always accept/renew/ask
  betrayOk: number; // >0 = situational betrayal: victim troops < betrayOk x ours (needs betray 0)
  betrayMin: number; // minutes before betrayOk may fire
  lapseStrike: number; // >0 = when an alliance lapses, attack the ex-ally if its troops < lapseStrike x ours
  // --- boats / navy ------------------------------------------------------------
  boatPick: number; // 1 = random boats: free land first, then tribes; a player only when weak
  snipe: number; // 1 = boat-snipe enemy coastal structures (captured structures flip to tile owner)
  snipeK: number; // send snipeK x defender troops-per-tile x 40 (~3-4 tile radius)
  snipeMax: number; // never send more than this ratio of own troops in one snipe
  snipeRange: number; // max boat distance (tiles) launch -> landing
  snipeEvery: number; // ticks between snipe checks
  snipeHome: number; // only snipe when troops >= snipeHome x max troops
  snipeWeak: number; // only snipe "losing" players: under attack, or troops < snipeWeak x their max
  pirate: number; // 1 = warships patrol enemy trade lanes and capture trade ships (gold)
  pirateMax: number; // max warships built for pirating
  pirateRange: number; // hotspot must be within this many tiles of one of our ports
  pirateMin: number; // min non-friendly trade ships near a hotspot to act
  pirateKeep: number; // gold left after buying a warship (ratio of its cost)
  pirateEvery: number; // ticks between pirate decisions
  boatStrike: number; // 1 = overseas strike at traitors/disconnected players, 2 = at any player
  boatChain: number; // 1 = 10-30 s after opening a land attack, boat 10-20% to a reachable coast
  chainEvery: number; // ticks between boatChain launches; >0 also caps one outstanding wave per target (0 = every decision tick)
  sailMax: number; // >0 = no boat whose water path is longer than this many tiles (0 = off)
  // --- nukes -------------------------------------------------------------------
  mirvSave: number; // >0 = graded MIRV bank vs a runaway leader (see docs/02-strategy.md)
  mirvRich: number; // >0 (needs mirvSave) = MIRV when (gold/cost) x (its land/ours) >= mirvRich
  mirvBank: number; // 1 = bank gold for a MIRV, then MIRV the rival and land-attack within 10 s
  earlySilo: number; // >0 = first missile silo from this minute (gold saved once half-affordable)
  counterNuke: number; // 1 = an enemy nuke aimed near our land gets a nuke back at its owner within 30 s
  atomPush: number; // >0 = offensive atoms: with no free land and gold >= atomBomb x atomPush, bomb the biggest bordering non-ally (0 = off)
  nukeRisk: number; // >0 = AI attacks on a nuke-armed player need a bigger edge
  samSave: number; // >0 = while a SAM is due but gold is short, other builds wait (max samSave min/SAM)
  // --- stall / front control (overtime failure modes) ----------------------------
  freeStall: number; // 1 = no free-land attacks while tiles gained in the last 2 min < freeStallMin x land
  freeStallMin: number; // recent tile gain (share of land per 2 min) below which free-land stalls
  frontCap: number; // >0 = at most this many player fronts in flight (in-flight targets only) from frontMin
  frontMin: number; // minute from which frontCap applies
  holdMin: number; // >0 = before this minute, player land attacks only retaliate (incomingTroops > 0); free land continues
  // --- endgame / misc ------------------------------------------------------------
  dump: number; // 1 = at troop cap, dump surplus on a neighbor (engine send cap stalls small players)
  dumpAt: number; // troops/max ratio that triggers a dump
  dumpKeep: number; // keep this ratio of max troops home after a dump
  dumpRel: number; // only dump on players with troops <= dumpRel x ours
  grab: number; // 1 = land-attack weak bordering players whose structures sit near our border
  grabUntil: number; // minutes the grab behavior is active (early game)
  grabRel: number; // target troops <= grabRel x ours (x2 if someone else already hits it)
  grabK: number; // send grabK x target troops (capped by our defense floor)
  grabDist: number; // structures within this many tiles of our border count
  defPost: number; // 1 = preemptive defense posts on fronts facing a strong non-ally
  defPostK: number; // threat ratio (x ours) that triggers a defense post
  richTarget: number; // 1 = from 5:00, score rich targets (gold) higher; veto >=10M-gold silo owners
  richW: number; // weight for rich-target scoring
  doomAware: number; // 1 = Doomsday Clock lobbies: grab land with troops the drain would take anyway
  holdWin: number; // >0 = no new land attacks/boats before this many minutes once within holdGap of the win line
  holdGap: number; // percentage points under the win line where holdWin stops taking land
  capBot: number; // >0 = stalled at troop cap: sends at barbarians may use up to this fraction of troops
  capPush: number; // >0 = stalled at troop cap: pvpRatio drops to this vs a human others already hit
  medBreak: number; // >0 = Easy/Medium lobbies: hit a bordering Nation under 30% of its max with up to medBreak x its troops
  medR: number; // medBreak target: a Nation under medR x its max troops
  navyFreeze: number; // >0 = keep a 1-troop land attack alive on the boat-richest non-ally Nation (holds its boats)
  navyFreezeK: number; // only freeze Nations with >= navyFreezeK x our troops worth of boats
  teamSpawn: number; // 1 = fixed ring offset from teamAnchor at the last legal spawn tick (Team games)
  teamLead: number; // ticks to wait after the anchor spawns before placing the ring (adapter-enforced)
  teamSlot: number; // 0-3 = ring offset N, E, S, W (7 tiles out: two radius-4 blobs border at tick 0)
  teamAnchor: string; // player id to ring around; empty = fall back to chooseSpawn()
  teamHot: number; // tile ref to ring when the anchor has not spawned (learned hot spot), 0 = chooseSpawn()
  teamIds: string; // comma-joined player ids treated as kin (never attacked, allied at 1 s)
  focus: number; // 1 = attack teamAnchor whenever we border him, ignoring every other target
}

export const DEFAULT_PARAMS: BotParams = {
  trigger: 0.55, commit: 1.2, reserve: 0.35, expand: 0.15, rate: 40,
  spawnDelay: 20, spawnSamples: 300, wDist: 1, wLand: 1, wTribe: 0.5, wWater: 0, distCap: 120,
  defK: 0, defMin: 0, defCap: 0.9, defSum: 0, openCap: 0,
  counter: 0, cExtra: 0.5, counterMax: 0.6, cFloor: 0, cPart: 0,
  econ: 0, factRatio: 0, portRatio: 0, earlyCity: 0, earlyCityMin: 0,
  cityPlace: 0, cityDepth: 30, cityDeepW: 1, cityShoreW: 0.5, cityRailW: 1, citySamples: 25,
  ally: 0, allyMax: 5, allyRange: 250, betray: 1, allyHumans: 0, allyNoAttack: 1, allySelect: 0, allyStrong: 0.8,
  betrayOk: 0, betrayMin: 5, lapseStrike: 0,
  boatPick: 0, snipe: 0, snipeK: 1, snipeMax: 0.3, snipeRange: 400, snipeEvery: 100,
  snipeHome: 0.5, snipeWeak: 1, pirate: 0, pirateMax: 3, pirateRange: 300, pirateMin: 3,
  pirateKeep: 0.5, pirateEvery: 100, boatStrike: 0, boatChain: 0, chainEvery: 100, sailMax: 0,
  mirvSave: 0, mirvRich: 0, mirvBank: 0, earlySilo: 0, counterNuke: 0, atomPush: 0, nukeRisk: 0, samSave: 0,
  dump: 0, dumpAt: 0.9, dumpKeep: 0.5, dumpRel: 2,
  freeStall: 0, freeStallMin: 0.002, frontCap: 0, frontMin: 10, holdMin: 0,
  grab: 0, grabUntil: 10, grabRel: 0.8, grabK: 1, grabDist: 40,
  defPost: 0, defPostK: 1, richTarget: 0, richW: 1,
  doomAware: 0, holdWin: 0, holdGap: 5, capBot: 0, capPush: 0,
  medBreak: 0, medR: 0.3, navyFreeze: 0, navyFreezeK: 0,
  teamSpawn: 0, teamLead: 10, teamSlot: 0, teamAnchor: "", teamHot: 0, teamIds: "", focus: 0,
};

/** Autoplay = the params the bot uses when it plays a solo human slot (engine patch). */
export const AUTOPLAY_PARAMS: BotParams = {
  ...DEFAULT_PARAMS,
  // Adopted 2027-01-01 (round 2) via paired REAL-engine adoption evals on
  // Medium roulette (10m cap): surv1 Tune candidate (temp-kit run) beat
  // the previous defensive set with phaseFit mean +0.394, bootstrap CI
  // [+0.127, +0.684] > 0, W12/L7/T13 over 32 seeds (deaths 14 vs 25) —
  // docs/research/real-engine-tune1.md. Supersedes the earlier Oceania
  // defensive set (CI [0.033, 1.226], real-engine-eval.md), whose tuned
  // keys are overridden below where the candidate differs.
  trigger: 0.891, reserve: 0.221, expand: 0.161, rate: 30,
  spawnDelay: 20, spawnSamples: 300, wDist: 1.159, wLand: 0.538, wTribe: 0.412, wWater: 0.5, distCap: 100,
  defK: 1.123, defMin: 0.179, ally: 1, allyRange: 248, betray: 0, econ: 1,
  defCap: 0.813, counter: 1, cExtra: 0.683, counterMax: 0.893, cFloor: 0.322, cPart: 0.073,
  dump: 1, dumpAt: 0.763, dumpKeep: 0.554, dumpRel: 2.649,
  boatPick: 1, snipe: 1, pirate: 1, boatStrike: 1, boatChain: 1,
  mirvSave: 1, mirvRich: 1, mirvBank: 1, earlySilo: 8, counterNuke: 1,
  grab: 0, defPost: 1, richTarget: 1, doomAware: 1, capBot: 0.5, capPush: 0.5,
  medBreak: 1, navyFreeze: 0, cityPlace: 1, earlyCity: 3, earlyCityMin: 5,
  // Adopted 2027-01-01 (round 3 "r3fix") via paired REAL-engine eval on
  // Medium roulette (10m cap, 32 seeds): anti-doom-loop gates beat the
  // legacy behavior with phaseFit mean +0.340, bootstrap CI [+0.016,
  // +0.676] > 0 (sign W14/L6/T12) — alive@10m 16/32 vs 11/32, deaths 15
  // vs 21, avg death minute 7.3 vs 5.1, final share 2.9% vs 1.3%. See
  // docs/research/real-engine-r3fix.md. Defaults also carried by
  // DEFAULT_PARAMS; listed here to keep the adopted set explicit.
  commit: 1.2, chainEvery: 100, allyNoAttack: 1,
  // Round 4 ("r4wire") REJECTED wiring grab=1 / navyFreeze=1 (the surv1
  // set enabled them while they were still inert): 16-seed paired eval,
  // inert arm better by 0.434 phaseFit, CI [+0.128, +0.788], p = 0.039
  // (wired died 9/16 vs 5/16). Mechanism (seed r4wire_2 event log):
  // grab bypasses the commit gate and pecks MANY coastal nations at
  // once — simultaneous provoked counterattacks from minute 4, seven
  // distinct dogpile attackers (two waves of 665k and 1.22M), dead
  // 7.2m vs inert alive with 11.5% share. 1-troop freeze pins invite
  // the defender's counter-push (engine cancels opposing attacks 1:1
  // and pushes). Both knobs stay implemented but OFF — retry only
  // with gate-compliant semantics (grab as a score bonus inside the
  // gated attack path; freeze restricted to weaker nations). See
  // docs/research/real-engine-r4wire.md.
};

/** Tunable ranges for Tune.mjs (same keys/ranges as the reference tuner). */
export const PARAM_RANGES: Partial<Record<keyof BotParams, [number, number]>> = {
  trigger: [0.3, 0.95], commit: [0, 3], reserve: [0.05, 0.6], expand: [0.0, 0.45], rate: [5, 60],
  wDist: [0, 2], wLand: [0, 2], wTribe: [0, 2], distCap: [100, 600],
  defK: [0, 1.5], defMin: [0, 0.4], allyRange: [80, 500], defCap: [0.3, 0.9],
  cExtra: [0, 1.5], counterMax: [0.3, 0.9], cFloor: [0.1, 0.6], cPart: [0, 1.5],
  dumpAt: [0.6, 1], dumpKeep: [0.2, 0.7], dumpRel: [0.3, 4],
  chainEvery: [0, 600], atomPush: [0, 5],
  freeStall: [0, 1], freeStallMin: [0, 0.05], frontCap: [0, 8], frontMin: [0, 60], holdMin: [0, 30],
};

/** String-valued keys (everything else must be a finite number). */
const STRING_KEYS = new Set(["teamAnchor", "teamIds"]);
/** Integer-valued keys (tick/sample counts — fractional values break tick gating). */
const INT_KEYS = new Set(["rate", "spawnSamples", "citySamples", "teamSlot", "teamHot", "allyMax", "chainEvery", "frontCap"]);
/** Keys that are fractions of a max/troop ratio and must stay in [0,1]. */
const UNIT_INTERVAL_KEYS = [
  "defCap", "defMin", "openCap", "counterMax", "cFloor",
  "dumpAt", "dumpKeep", "snipeMax", "snipeHome", "pirateKeep",
] as const;

export function mergeParams(overrides: Partial<BotParams> = {}): BotParams {
  if (!overrides || typeof overrides !== "object" || Array.isArray(overrides)) {
    throw new Error("BotParams overrides must be a plain object");
  }
  const { _comment: _ignored, ...rest } = overrides as Partial<BotParams> & { _comment?: unknown };
  void _ignored;
  const merged = { ...DEFAULT_PARAMS, ...rest };
  return validateParams(merged);
}

export function validateParams(p: BotParams): BotParams {
  if (!p || typeof p !== "object" || Array.isArray(p)) {
    throw new Error("BotParams must be a plain object");
  }
  const known = new Set(Object.keys(DEFAULT_PARAMS));
  for (const k of Object.keys(p)) {
    // config/*.json files carry a "_comment" key; it is documentation, not a param.
    if (k === "_comment") continue;
    if (!known.has(k)) throw new Error(`unknown BotParams key: ${k}`);
  }
  const rec = p as unknown as Record<string, unknown>;
  for (const k of Object.keys(DEFAULT_PARAMS) as (keyof BotParams)[]) {
    const v = rec[k];
    if (STRING_KEYS.has(k)) {
      if (typeof v !== "string") throw new Error(`BotParams.${k} must be a string`);
      continue;
    }
    if (typeof v !== "number" || !Number.isFinite(v)) {
      throw new Error(`BotParams.${k} must be a finite number, got ${JSON.stringify(v)}`);
    }
    if (INT_KEYS.has(k) && !Number.isInteger(v)) {
      throw new Error(`BotParams.${k} must be an integer, got ${v}`);
    }
  }
  if (p.trigger <= 0 || p.trigger > 1) throw new Error("trigger must be in (0,1]");
  if (p.reserve < 0 || p.reserve >= 1) throw new Error("reserve must be in [0,1)");
  if (p.expand < 0 || p.expand >= 1) throw new Error("expand must be in [0,1)");
  if (p.rate < 1) throw new Error("rate must be >= 1 tick");
  if (p.spawnSamples < 1) throw new Error("spawnSamples must be >= 1");
  if (p.citySamples < 1) throw new Error("citySamples must be >= 1");
  if (p.distCap <= 0) throw new Error("distCap must be > 0");
  if (p.teamSlot < 0 || p.teamSlot > 3) throw new Error("teamSlot must be in [0,3]");
  if (p.allyMax < 0 || p.allyMax > 50) throw new Error("allyMax must be in [0,50]");
  for (const k of UNIT_INTERVAL_KEYS) {
    if (p[k] < 0 || p[k] > 1) throw new Error(`${k} must be in [0,1], got ${p[k]}`);
  }
  return p;
}

export function paramsToJSON(p: BotParams): string {
  return JSON.stringify(p);
}

export function paramsFromJSON(s: string): BotParams {
  const parsed: unknown = JSON.parse(s);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("BotParams JSON must be an object");
  }
  return mergeParams(parsed as Partial<BotParams>);
}
