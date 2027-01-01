# 06 — Evaluation (how we know a change is better)

## Metrics (`src/harness/stats.mjs`)

Per-game metrics (one number per game; summaries average them):

| Metric | Formula | Use |
|---|---|---|
| `fit` | win + finalShare + 0.2·survived | Full games; win dominates |
| `phaseFit` | alive · (finalShare·10 + 1 − rankPct) | Short phase tests (12/30 min) |
| `win` | outcome == win | Headline win rate |
| `alive` | outcome != dead | Survival |
| `finalShare` / `share10` | land share at end / at 10 min | Progress |
| `rankFit` | alive · (1 − rankPct) | Placement |
| `pwin15` | logistic P(win \| 15-min state) | Cheap value proxy (see below) |

`rankPct = finalRank / majors`, `majors = nations + lobby.players`.
Dead games score 0 on `phaseFit`/`rankFit` — dying is the worst outcome.

## Paired comparison (the adoption rule)

Every set after the control gets the **per-seed difference** of the
metric vs the control (same seeds, common random numbers):

- **Mean** difference + **95% bootstrap CI** (4000 resamples,
  deterministic PRNG → reproducible CIs).
- **Sign test** (exact, two-sided): W/L/T counts and p-value.

> **Adopt a change only when the CI is above 0 (or p < 0.05), never on
> the raw mean alone.**

Racing (`--batch`): after each batch, sets whose CI upper bound is < 0
are dropped; the run stops early when every remaining set is decided.
This spends CPU on contenders, not on losers.

## Cache, branching, hopeless audit

- **Cache:** every game stored in `results/games_cache.jsonl`, keyed by
  (code hash, params, seed, difficulty, maxMin, flags, cut). Code edits
  change the hash — stale games never mix in. Re-runs are free.
- **Branching:** snapshot at minute M, resume every set from the shared
  state. Removes early-game noise from late-game tests.
- **Hopeless cut:** stop games that can't win (share < earlyShare at
  earlyMin). Every K-th seed plays uncut; `badCuts` (wins the rule
  would have cut) must stay 0, else loosen the rule.

## Value proxy

`tools/analysis/proxy_fit.py` fits logistic `P(win | log share,
log(share/leader), log(players/50))` on cached full games (CV AUC
~0.91). Eval's `pwin15` applies it to 15-minute checkpoints. Use it
for fast ranking; confirm finalists on full games.

## Reporting

Eval prints one JSON summary per set: `{set, n, win, dead, timeout,
lost, avgDeathMin, share10, finalShare, maxShare, avgRank, rankPct,
phaseFit, badCuts, fit, cached, vsControl: {metric, n, mean, lo, hi,
W, L, T, p, verdict}}`. Summarize with:

```bash
npm run analyze -- results/eval_local.jsonl   # platform-resolved Python (docs/11)
```

Always report: engine (mock vs real + version), seeds, maxMin,
metric, and the paired CI — not just the mean.
