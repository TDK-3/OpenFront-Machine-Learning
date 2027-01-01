# freeStall + frontCap: two overtime failure-mode knobs (both NOT adopted)

Targets (from `overtime-failure-modes.md`): free-land sink (mode 1) and
multi-front dogpile (mode 5). Both knobs default 0; code in `9b5abc0`.

## Knobs

- `freeStall` (0/1) + `freeStallMin` (0.002): skip free-land (terra nullius)
  attacks while the last 2 min gained < freeStallMin of land. Needs the
  adapter's `recentGainShare` (BotExecution samples tiles each decision;
  undefined until 2 min of history → inert early).
- `frontCap` (0–8) + `frontMin` (10): from frontMin, when ≥ frontCap player
  fronts are in flight (`outgoingTroops > 0`), the main land attack may only
  continue an in-flight target.

Unit tests: 121/121 (5 new cases). Engine check: on the stalled seed `ot2_5`,
`freeStall` cut free-land attacks from 93% to 25% of attacks after minute 4,
but tiles stayed flat at 69,349 (saving troops did not create growth).

## Paired real-engine evals (overtime, Medium roulette, 70-min cap, phaseFit)

| arm | seeds | mean Δ vs control | CI | W/L/T | verdict |
|---|---|---|---|---|---|
| freeStall | 16 | +0.393 | [−0.055, +1.129] | 2/3/11 | open |
| frontCap 2 | 16 | +0.228 | [0, +0.684] | 1/0/15 | open |
| both | 16 | +0.090 | [−0.055, +0.273] | 2/3/11 | open |
| freeStall | 32 | +0.152 | [−0.103, +0.564] | 2/5/25 | open (losses 7 vs 4) |
| frontCap 2 | 32 | +0.114 | [0, +0.342] | 1/0/31 | open |
| frontCap 2 | 64 | +0.087 | [0, +0.232] | 2/0/62 | open |

Wins (win count, not phaseFit): control 2/32 and 2/64; frontCap 2/64;
freeStall 1/32. No arm gained a win over control.

## Decision

- **freeStall: rejected.** Mean positive but CI straddles 0 at 32 seeds, and
  it increased losses (7 vs 4). Flat free land is not a gain by itself.
- **frontCap: not adopted, keep 0.** The CI lower bound is exactly 0 at 32 and
  64 seeds: 2 seeds better, 0 worse, 62 identical. It almost never changes a
  game, and it does not change the win count. Not a measurable win-rate lever.
- **Both together: not pursued** (16-seed result, no CI > 0).

## Reading

The two failure modes are real but fixing them does not convert into wins.
Overtime wins are 2/64 (≈3%) for the adopted set, and the dominant ending is
an early death (median ≈ 9–10 min) in a lobby of 56–526 players. Survival
through the first ~10 minutes is the binding constraint, not free-land
waste or front count.

## Next

1. Survival in the first 10 min (dogpile census: 6/16 dead with ≥3 attackers).
   Needs an attacker-side or diplomatic mechanism, not a throttle.
2. Stop tuning on phaseFit: evaluate on wins and survival-to-25 min directly.
