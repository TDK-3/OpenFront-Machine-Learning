# Survival: dogpile reserve floor (defSum) and community-strategy backlog

Branch `arena/a095ef25-openfront-machine-learning`, base `f63b31f`.
Question: does a larger home-troop reserve against multiple hostiles
(the `defSum` term in `defenseFloor`, `src/bot/attack.ts`) delay the
~10-minute dogpile death on Medium roulette with overtime?

## Setup

- Eval: `Eval.mjs --difficulty Medium --seeds 32 --maxMin 30 --tag def1 --events`
  with `--extra "--roulette --bot us --autoplay --overtime"`.
- Arms: control (autoplay, `defSum` 0), `defSum` 0.5, `defSum` 1.
- Metric: `phaseFit` (dead = 0, so survival is in the score).
- Code: unchanged from `f63b31f` (no `src/bot` edits during the batch).

## Results (32 seeds, paired vs control)

| arm | dead | lost | timeout | win | avg death | share@10m | phaseFit | vs control mean | 95% CI | W/L/T | p |
|---|---|---|---|---|---|---|---|---|---|---|---|
| control | 28 | 1 | 3 | 0 | 10.2m | 0.018 | 0.280 | — | — | — | — |
| defSum 0.5 | 26 | 2 | 3 | 1 | 9.9m | 0.029 | 0.627 | +0.347 | [−0.029, +0.776] | 5/2/25 | 0.453 |
| defSum 1.0 | 25 | 4 | 2 | 1 | 9.8m | 0.028 | 0.483 | +0.203 | [−0.047, +0.482] | 6/2/24 | 0.289 |

Verdict: **open, not adopted; default stays 0.** Both CIs cross zero,
and the paired result is tie-heavy (about 75% ties). Average death moves
by less than 0.5 minutes in either direction. Both arms produced one
win, against zero in control, but one win per arm is not evidence.

Extending to 64 seeds is the next step if this line is pursued. That
costs about 40 minutes of one eval job for a two-arm comparison.

## Reading

- The existing `defSum` term counts the current snapshot of hostile
  troops inside the `defK` branch. It does not react to recent
  dogpiles, so it only helps when the attackers are already
  visible. Early deaths seem to start before that snapshot becomes
  informative.
- The surv2 forensics (`survival-early-dogpile.md`) show that early
  deaths and survivors have similar attacker counts. A reserve that
  scales only with current attackers is unlikely to separate them.
  A recency-based reserve (distinct hostiles over the last 2–3
  minutes) is a different signal and is not yet tested.

## Strategy backlog (community guides, unverified hypotheses)

Sources are in the session log. Each item is a hypothesis to test,
not an engine fact. The guides conflict in places.

1. **Recency-based dogpile reserve.** Scale the reserve with the
   number of distinct hostiles that attacked in the last 2–3 minutes,
   not the current snapshot. Default-off knob. Not yet implemented.
2. **Home-troop send cap near the ~42% band.** Cap sends so home
   troops stay near the growth band after attacks (guide claim: growth
   peaks near 42% of cap). Default-off knob. Not yet implemented.
3. **Send about 25–50% against equal-size targets, never the max.**
   Partly covered by `spareTroops` and `attackRatio` already; not
   tested as a separate knob.
4. **Do not ally Nation bots except when desperate.** Partly in
   diplomacy; not tested as a separate change.

## Next

- Implement knob 1 (and knob 2 if time allows) with default 0, unit
  tests, `PARAM_RANGES`, and a `Tune.mjs` mirror if tuned.
- Any code change invalidates the games cache, so the next paired
  batch has to re-run control. Budget about 60 minutes for 3 arms ×
  32 seeds.
