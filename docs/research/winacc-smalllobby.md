# Win accumulation: winacc1, winacc2, small-lobby stratum (winsmall1/60)

Goal: find post-15m real-engine wins for the proxy refit floor (wins_alive ≥ 3;
had 1 from `r5cand_5`). Params: adopted autoplay set (`trigger` 0.891 etc.),
Medium roulette, `--extra "--roulette --bot us --autoplay"`, no `--hopeless`.

## Batches

| batch | seeds | cap | outcomes | wins |
|---|---|---|---|---|
| winacc1 | 24 (roulette 0..23) | 30m | 20 dead, 3 timeout, 1 lost | 0 |
| winacc2 | 24 (roulette 0..23, tag winacc2) | 30m | 20 dead, 2 timeout, 2 lost | 0 |
| winsmall1 | 40 (stratum: draw players ∈ {30,50}, i.e. lobby 56/76) | 30m | 26 dead, 8 timeout, 6 lost | 0 |
| winsmall60 | 14 = the 8 timeout + 6 lost from winsmall1 | 60m | 9 lost, 4 timeout, 1 dead | 0 |

Totals: 88 game-runs at the adopted set, **0 wins**. The only real-engine
win so far remains `r5cand_5` (control arm of the r5cand eval, 56p, 16.3m).

## Why the small-lobby stratum

- Roulette draw `p` maps to lobby size `p + 26` (eval `lobby.players`):
  30→56, 50→76, 100→126, 200→226, 500→526. Seed→draw is unchanged
  (no code edit: the stratum is a `--seedList` chosen from the draw
  table, scanned with `rouletteLobby("winsmall1_<i>")`; 210 of 400 seeds
  are 56/76 lobbies).
- winacc1 had shown ≤100p lobbies survive longer (median death 9.6m vs
  4.8m), so they were the best bet for wins.

## Findings

- Small lobbies did not convert: 0/40 at 30m. Dead median death 8.3m.
- Timeouts at 30m were not stuck games. Extending 14 non-dead games to
  60m: 9 became `lost` (a rival won while we were alive; ends 14–55m),
  4 stayed `timeout` at 60m, 1 died at 48.6m. E.g. seed 63: timeout
  at 30m with share 0.552, rank 1; lost at 59.5m with share 0.008.
  So the 30m cap measures "alive at 30m", not outcome.
- `lost` is the dominant late failure: a nation or rival completes
  victory. Our late-game share is not holding to the end.
- Determinism check: 30m outcomes of the non-dead games stay consistent
  with the 60m extension (same trajectory, later end).

## Decision

Win accumulation for the refit is not converging: observed rate is
below 1 win per 88 games on the adopted set. Two more post-15m wins by
sampling would cost thousands of games. Not continuing sampling.
Refit floor (wins_alive ≥ 3) stays unmet; the proxy is NOT refit.
Needs a user decision (see TODO #1): change the floor / data source,
or pursue a policy change that raises late-game win rate first.
