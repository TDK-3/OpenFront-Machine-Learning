# Overtime failure modes: event-log forensics and a null betrayal test

> **Correction (2027-01-02):** ot2 ran through the wrapper without `--overtime` (see `overtime-forwarding-bug.md`). The stall and ally-lock observations are about plain 70-minute games; the win-bar reading is invalid and the freeStall/frontCap and betrayOk nulls need rerunning under overtime.


Setup: adopted autoplay set, Medium roulette, `--overtime --maxMin 70`,
`--events` for logs. Games: `ot2` (16 seeds, logs in `tools/results/logs/ot2_*`,
review output `results/ot2-review.txt`), `bo1` (16 seeds, paired control vs
`betrayOk` 0.5, `results/eval_bo1.jsonl`).

## Outcomes (ot2)

12 dead (median death ≈ 9.5 min), 4 lost (rival reached the bar), 0 wins.

## Failure modes found

1. **Free-land sink (stall).** 11/16 games plateau for ≥4 min. In the flat
   games 70–93% of attacks after minute 4 target `terra-nullius`, sent at a
   30% ratio, and tile count does not move. Example `ot2_5`: tiles flat at
   69,349 (3.2%) from minute 3 to minute 20 while troops grew 2M → 6.7M and gold
   reached 2.5M. Attacks were still sent every tick. Free land exists but
   yields nothing, and the free-land branch (`policy.ts` step 7, else-if
   `freeLandBorderTiles > 0`) has no tile-gain feedback.
2. **Ally lock.** The bot holds renewed alliances with its only neighbours
   (`ot2_5`: two allies renewed 15 times), and `allyNoAttack` keeps them off
   the target list. Nothing else is eligible, so the bot never fights its
   neighbours.
3. **Gold hoarding.** Stalled games pile up gold (median peak 2.5M vs 120k
   unstalled). Gold went into cities, ports and silos, not into territory.
4. **Nuke waste.** 16 nukes in the corpus, most with share2m ≈ 0 (atom → 0.0,
   hydrogen → −0.002 to +0.05). Consistent with earlier atomPush findings.
5. **Multi-front and dogpile.** 11/16 had ≥3 targets/min; 6/16 had ≥3
   attackers in the last 2 min (all dead). Lost games had more distinct targets
   (median 10.5 vs 5.5 in dead games).
6. **Alliance spam.** 1,056 alliance requests across 16 games, 101 median in
   lost games, and most aimed at bordering attackers.

## Test: betrayOk 0.5 (ally break when weaker) — NULL

Paired vs control, 16 seeds, phaseFit: mean −0.046, CI [−0.457, +0.345],
W3/L3/T10, p = 1, verdict open. Wins 0 vs 0. Average death fell 9.3 → 7.3 min
(not significant). The betrayal trigger did not change outcomes. Failure
mode 2 is not fixed by breaking alliances as currently triggered. Do not
re-run this knob setting.

## Next candidates (ranked by evidence)

- **Stall-aware free-land** (mode 1): the adapter exposes tile gain over the
  last 2–3 min; stop sending free-land attacks when gain ≈ 0. Needs a
  `view` field, so it is a source change with its own paired eval.
- **Early multi-front cap** (mode 5): the dogpile is the death mode in the
  majority of games. Earlier r3fix/r4wire work did not cap target count.
