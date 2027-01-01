# Real-engine fix cycle `r3fix` — anti-doom-loop gates (2027-01-01)

Records the first diagnosis-driven policy fix cycle on the real engine
(OpenFrontIO v0.38.2): forensics on a full Medium-roulette loss, three
new policy knobs, unit tests, and the paired adoption eval. All runs:
real engine `real-v0.38.2`, results in gitignored `results/`
(`games_cache.jsonl` rows tagged `r3fix`), console logs
`results/r3fix-eval-console*.log`.

## Diagnosis: how the s1 loss died at 8.6m with 1.17M troops

Seed `s1`, TwoLakes, 76-player Medium roulette, adopted `surv1` params
(`--autoplay`, event log `results/logs/s1--*.events.jsonl`). Timeline:

- 0–3m: healthy expansion — 31 tiles → 9.6k → 25k → 30k (free land
  gone by ~3m on a full map).
- 1.04–8m: **the doom loop**. Main attacks into bordering nation
  `7q7yu6ye` every decision tick (~3 s) at `max(eff*1.2, 22% troops)`
  with zero conquests (share stuck at 0.9%). Defender kills feed the
  defender: it counter-attacked with 130k–287k from 3.9m. Our defense
  floor (`defK × strongest hostile`) rose with THEIR troops, spare
  shrank, attacks became pecks (37k, 30k, 21k…), relations tanked.
- 5.8–8.2m: **dogpile** — `pcnemxg7` (788k, 1.05M), `6x73hlqq`,
  `fildg7fl`, `pbk18j9z`, `xa2plwy2` (766k) hit within 2 minutes;
  share 0.88% → 0.06% in 40 s → dead 8.62m.
- **Alliance-attack incoherence**: 245 `allyRequest` events, all to the
  7 bordering nations, including **101 requests to `7q7yu6ye` while
  attacking it**. The engine's alliance decision rejects hostile
  requestors out of hand (`NationAllianceBehavior.getAllianceDecision`:
  relation < Neutral → reject), so zero alliances formed. On Medium the
  earlygame window (< 3m, 70% accept) and the threat rule (our troops >
  2.5× theirs → accept) made allies available — we only ever asked
  nations we were actively attacking.
- **Boat meat grinder**: `boatChain` fired **every decision tick** while
  `troopsOut > 0` — a fresh 15%-of-troops transport wave every ~3 s
  (5 × 175k troops into one defended coast in a single minute).

Root cause class: attacks that cannot break through still spend troops,
provoke, and feed defenders — survival failure on crowded lobbies is
self-inflicted before the first foreign attack lands.

## Fixes (three param-gated policy knobs)

Contract-compliant: decisions stay in `src/bot/policy.ts` +
concern modules; knobs live in `params.ts` (`BotParams` + `DEFAULT_PARAMS`
+ `PARAM_RANGES` + `docs/07-bot-parameters.md`); zero adapter-side logic.

| Knob | Default / adopted | Range | Behavior |
|---|---|---|---|
| `commit` | 1.2 | 0–3 | `evaluateCandidate` (attack.ts): a Nation target is skipped unless `spare >= commit × eff` (×0.6 relaxed when `underAttackByOthers`, mirroring the trigger gate); send floor becomes `commit × eff` (old hardcoded 1.2). Kills undercommitted wars; tribes and team-focus are exempt. |
| `chainEvery` | 100 | 0–600 | navy.ts `boatChain` cadence gate (`tick % chainEvery < rate`, mirroring `snipeEvery`); when > 0 also refuses a target already receiving a comparable outstanding wave (`t.incomingBoatTroops >= 0.15 × troops`, includes our own ferries). 0 = legacy every-tick launches. |
| `allyNoAttack` | 1 | 0/1 | diplomacy.ts: never `allyRequest` a Nation with `outgoingTroops > 0` (we are attacking it → relation hostile → engine rejects every request and burns the 60 s adapter cooldown). |

Unit tests: `tests/bot.test.ts` "commitment / chain cadence /
no-attack-ally gates" (4 cases: gate blocks undercommitted, ×0.6
relaxation, cadence + outstanding-wave cap + legacy 0, allyNoAttack
skip). `npm test` 110/110, `tsc --noEmit` clean.

## Paired adoption eval (candidate = new gates vs control = legacy)

`node src/harness/Eval.mjs --difficulty Medium --seeds N --maxMin 10
--sets "$(cat results/r3fix-sets.json)" --tag r3fix --extra "--roulette
--bot us" --jobs 1` with `r3fix-sets.json` = adopted `surv1` params ±
`{commit:1.2, chainEvery:100, allyNoAttack:1}` vs
`{commit:0, chainEvery:0, allyNoAttack:0}` (exact legacy behavior;
common random numbers, same 32 roulette seeds).

| Arm | n | dead | alive@10m | avg death | final share | rank pct | phaseFit |
|---|---|---|---|---|---|---|---|
| CAND (gates on) | 32 | 15 | **16** | 7.3m | 0.029 | 0.166 | **0.778** |
| CTRL (legacy) | 32 | **21** | 11 | 5.1m | 0.013 | 0.287 | 0.438 |

Paired phaseFit (candidate − control): mean **+0.340**, bootstrap 95%
CI **[+0.016, +0.676] > 0**, sign W14/L6/T12 (p = 0.115). The 16-seed
first pass was directionally identical but open (mean +0.368, CI
[−0.08, +0.80], p = 0.146) — extended to the protocol's 32 seeds
(`survadopt2` precedent) and the CI cleared 0.

**Adopted** into `AUTOPLAY_PARAMS` (+ `config/bot-params.autoplay.json`,
verified key-by-key equal): `commit 1.2`, `chainEvery 100`,
`allyNoAttack 1`. Eval harness note: only set[1]'s summary line
carries `vsControl`, and it is set[1] − set[0] (set[0] is labeled
`"control": true` regardless of role) — with the candidate first it
shows CTRL−CAND (−0.34, "worse"); the candidate's CI is mirrored
(+0.34, [+0.016, +0.676]). See also real-engine-r4wire.md.

Mechanism check: the candidate's wins come from survival, not
aggression — 5 fewer deaths, deaths 43% later, 2.2× final share, and
better rank percentile across 32 roulette lobbies (226- and 526-player
lobbies included). Zero wins either arm at the 10m cap, as expected
(this cycle targeted early/mid survival; closing is next).

### Same-seed before/after (s1, TwoLakes 76p Medium roulette)

Replay of the exact diagnostic seed with the adopted set
(`--autoplay`, event logs `results/logs/s1--*.events.jsonl`):

| | legacy (pre-r3fix) | r3fix adopted |
|---|---|---|
| outcome | dead 8.62m | **alive@10m** |
| share @5m / final | 0.0096 / 0.0 (eaten) | 0.0395 / **0.078** |
| rank | 34 | **2** of 76 |
| ally actions | 245 requests, 0 alliances | 11 requests + **10 renewals** (alliances exist) |
| attacks | 173, one doomed target | spread across expansion + viable targets |
| dogpile | 5 nations in 2 min | 8 sightings from 7 nations, no collapse |

The doom loop is gone: share grows monotonically (0.005 → 0.088 peak)
instead of plateauing at 0.9%, and the game ends at the 10m cap with a
top-2 position instead of an 8-minute elimination.

## Next steps (feeds TODO #1)

1. Real-engine Tune cycle over the expanded range set (now includes
   `commit [0,3]`, `chainEvery [0,600]`) — `Tune.mjs --difficulty
   Medium --extra "--roulette --bot us" --maxMin 30`, jobs ≤ cores−1
   (2-CPU sandbox: ≤ 1).
2. Stalemate retirement: policy-level war budget/retreat needs a
   view fact (e.g. `warMinutes` per target) — adapter-owned telemetry,
   policy decides; not in this cycle.
3. Post-15m wins ≥ 3 remain the proxy-refit precondition (unchanged).
4. ~~Dead knobs~~ — resolved in `r4wire`
   (docs/research/real-engine-r4wire.md): `grab` + `navyFreeze` were
   wired per documented semantics and **rejected** by the paired eval
   (multi-front provocation); both are now implemented but explicitly
   0 in `AUTOPLAY_PARAMS`. `capBot`/`capPush` remain unwired (they are
   not in `PARAM_RANGES`, so they cost no tune-search budget).
