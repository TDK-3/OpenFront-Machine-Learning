# 07 — Bot parameters

Every knob lives in `src/bot/params.ts` (`BotParams`). Names/ranges
follow the reference bot so configs and tuner ranges stay
interchangeable. Defaults: `config/bot-params.default.json`;
autoplay: `config/bot-params.autoplay.json`. Tunable subset:
`PARAM_RANGES` (also in `Tune.mjs` RANGES).

## Core attack / expansion

| Param | Default | Range | Meaning |
|---|---|---|---|
| `trigger` | 0.55 | 0.3–0.95 | Troop/max ratio needed to start an attack (the tuned 30% floor) |
| `commit` | 1.2 | 0–3 | Attack a Nation only when spare ≥ commit × its effective troops (relaxed ×0.6 when others hit it); send floor = commit × eff. 0 = off (old hardcoded 1.2 send floor, no gate) |
| `reserve` | 0.35 | 0.05–0.6 | Ratio kept home when attacking players |
| `expand` | 0.15 | 0–0.45 | Ratio kept home when expanding into neutral/tribes |
| `rate` | 40 | 5–60 | Ticks between decisions (Impossible: 30–50) |

## Spawn

| Param | Default | Meaning |
|---|---|---|
| `spawnDelay` | 20 | Ticks to wait so nations are placed first |
| `spawnSamples` | 300 | Candidate spawn tiles scored |
| `wDist` / `wLand` / `wTribe` / `wWater` | 1 / 1 / 0.5 / 0 | Weights: rival distance, land density, tribes, water |
| `distCap` | 120 | Distance beyond which a rival is "far enough" |

## Defense

| Param | Default | Range | Meaning |
|---|---|---|---|
| `defK` | 0 | 0–1.5 | Keep troops ≥ defK × strongest bordering hostile |
| `defMin` | 0 | 0–0.4 | Keep troops ≥ defMin × own max |
| `defCap` | 0.9 | 0.3–0.9 | Max defense floor (ratio of own max) |
| `defSum` | 0 | open | Multi-attacker waves: also count defSum × other hostiles. def1 (32 seeds): defSum 0.5 +0.347 CI [−0.029, +0.776]; defSum 1 +0.203 CI [−0.047, +0.482]; both tie-heavy, not adopted. See docs/research/survival-reserve-floor.md |
| `openCap` | 0 | — | While free land borders us, cap the floor here (land grab) |
| `counter` | 0 | 0/1 | Counter incoming land attacks (opposing attacks cancel 1:1) |
| `cExtra` | 0.5 | 0–1.5 | Counter sends incoming + cExtra × attacker's home troops |
| `counterMax` | 0.6 | 0.3–0.9 | Never send more than this ratio in a counter |
| `cFloor` | 0 | 0.1–0.6 | After counters, keep troops ≥ cFloor × max |
| `cPart` | 0 | 0–1.5 | If unaffordable, cancel cPart × incoming instead |

## Economy / builds

| Param | Default | Meaning |
|---|---|---|
| `econ` | 0 | 1 = don't hoard gold for nukes, don't block builds on failed posts |
| `factRatio` / `portRatio` | 0 | Factories/ports per city (0 = engine default 0.75) |
| `earlyCity` / `earlyCityMin` | 0 | Before earlyCityMin, build only cities (+1 port) until this many |
| `cityPlace` | 0 | 1 = human-style city placement (deep interior, rail-connected) |
| `cityDepth` / `cityDeepW` / `cityShoreW` / `cityRailW` / `citySamples` | 30 / 1 / 0.5 / 1 / 25 | City placement scoring |

## Diplomacy

| Param | Default | Meaning |
|---|---|---|
| `ally` | 0 | 1 = actively request alliances with nearby nations, renew, accept all |
| `allyRange` | 250 | Request alliances with nations spawning within this range (+ all bordering) |
| `betray` | 1 | 1 = allow betrayal when "safe", 0 = never |
| `allyHumans` | 0 | 1 = also request alliances with nearby Humans |
| `allyNoAttack` | 1 | 1 = never request an alliance from a Nation we are currently attacking (hostile relation ⇒ the engine rejects every request; 0 = old behavior) |
| `allySelect` | 0 | 1 = choosy: ally threats, keep weak neighbors as food |
| `allyStrong` | 0.8 | Troops ≥ allyStrong × ours = threat: always accept/renew/ask |
| `betrayOk` / `betrayMin` | 0 / 5 | Situational betrayal: victim troops < betrayOk × ours, from betrayMin |
| `lapseStrike` | 0 | >0 = when an alliance lapses, attack the ex-ally if weaker than lapseStrike × ours |

## Boats / navy

| Param | Default | Meaning |
|---|---|---|
| `boatPick` | 0 | 1 = random boats: free land first, then tribes; a player only when weak |
| `snipe` / `snipeK` / `snipeMax` / `snipeRange` / `snipeEvery` / `snipeHome` / `snipeWeak` | 0 / 1 / 0.3 / 400 / 100 / 0.5 / 1 | Boat-snipe enemy coastal structures (captured structures flip) |
| `pirate` / `pirateMax` / `pirateRange` / `pirateMin` / `pirateKeep` / `pirateEvery` | 0 / 3 / 300 / 3 / 0.5 / 100 | Warships patrol enemy trade lanes, capture trade ships (gold) |
| `boatStrike` | 0 | 1 = overseas strike at traitors/disconnected, 2 = at any player (risky) |
| `boatChain` | 0 | 1 = 10–30 s after a land attack, boat 10–20% to a reachable coast |
| `chainEvery` | 100 | 0–600 | Ticks between boatChain launches; >0 also caps one outstanding wave per target (0 = legacy every-decision-tick launches) |
| `sailMax` | 0 | >0 = no boat whose water path exceeds this many tiles (0 = off) |

## Nukes

| Param | Default | Meaning |
|---|---|---|
| `mirvSave` | 0 | >0 = graded MIRV bank vs a runaway leader (see `02-strategy.md`) |
| `mirvRich` | 0 | >0 (needs mirvSave) = MIRV when (gold/cost)×(its land/ours) ≥ mirvRich |
| `mirvBank` | 0 | 1 = bank gold for a MIRV, then MIRV the rival + land-attack within 10 s |
| `earlySilo` | 0 | >0 = first missile silo from this minute |
| `counterNuke` | 0 | 1 = enemy nuke aimed near our land gets a nuke back within 30 s |
| `atomPush` | 0 | 0–5 | >0 = offensive atoms: with gold ≥ atomBomb × atomPush, bomb the biggest bordering non-ally (garrison break + land push behind it); the multiple is the gold reserve, so income paces the fire rate. 0 = off |
| `freeStall` | 0 | 0/1 | 1 = skip free-land (terra nullius) attacks while the last 2 min gained less than `freeStallMin` of the land (needs the adapter's `recentGainShare`; inert until 2 min of history exist). Targets the overtime stall where troops fed flat free land. |
| `freeStallMin` | 0.002 | 0–0.05 | Recent tile gain (share of land per 2 min) below which free land counts as stalled. |
| `frontCap` | 0 | 0–8 | >0 = from `frontMin`, once this many player fronts are in flight (`outgoingTroops > 0`), the main land attack may only continue one of them — no new front opens. Targets the multi-front dogpile. 0 = off. |
| `frontMin` | 10 | 0–60 | Minute from which `frontCap` applies. |
| `holdMin` | 0 | 0–30 | >0 = before this minute, player land attacks only retaliate (targets already attacking us); free-land expansion continues. Tests whether early self-initiated fights provoke the early dogpile. |
| `nukeRisk` | 0 | >0 = attacks on a nuke-armed player need a bigger edge |
| `samSave` | 0 | >0 = while a SAM is due but gold is short, other builds wait |

## Endgame / misc

| Param | Default | Meaning |
|---|---|---|
| `dump` / `dumpAt` / `dumpKeep` / `dumpRel` | 0 / 0.9 / 0.5 / 2 | At the troop cap, dump surplus on a neighbor |
| `grab` / `grabUntil` / `grabRel` / `grabK` / `grabDist` | 0 / 10 / 0.8 / 1 / 40 | Wired (r4wire): early-game candidate bypassing trigger/commit — bordering Nation with border-adjacent structures and troops ≤ grabRel × ours (×2 when others hit it), sends grabK × its troops (spare-capped). **Kept 0**: 16-seed paired eval rejected it (multi-front provocation; see `research/real-engine-r4wire.md`) |
| `defPost` / `defPostK` | 0 / 1 | Preemptive defense posts on threatened fronts |
| `richTarget` / `richW` | 0 / 1 | From 5:00, score rich targets higher; veto ≥10M-gold silo owners |
| `doomAware` | 0 | Doomsday lobbies: grab land with troops the drain would take anyway |
| `holdWin` / `holdGap` | 0 / 5 | No new land attacks before holdWin minutes once within holdGap of the win line |
| `capBot` / `capPush` | 0 | Stalled at the troop cap: barbarian sends / pvp ratio adjustments |
| `medBreak` / `medR` | 0 / 0.3 | Easy/Medium lobbies: hit a Nation under medR × its max (can't retaliate) |
| `navyFreeze` / `navyFreezeK` | 0 | Wired (r4wire): 1-troop land pin each decision tick on the boat-richest bordering Nation (coastalStructures proxy; engine nations hold boat launches while under attack). **Kept 0**: rejected in the same eval — pins invite the defender's counter-push |
| `teamSpawn` / `teamLead` / `teamSlot` / `teamAnchor` / `teamHot` / `teamIds` / `focus` | 0 / 10 / 0 / "" / 0 / "" / 0 | Team games: fixed ring spawn around the anchor; kin never attacked |

## How to change a param

1. Edit `config/bot-params.*.json` or pass `--params '{"key":value}'`.
2. Eval paired (`Eval.mjs --sets '[control, candidate]'`).
3. Adopt only if CI > 0 (`06-evaluation.md`). Then update the JSON
   default and this doc.
