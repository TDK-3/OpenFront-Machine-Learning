# Snippet — eval cache key (adapted)

Source: Deeznull2/openfront-bot `bot/harness/Eval.mjs` (AGPL-3.0).
Live version: `src/harness/Eval.mjs`.

Every game is cached in `results/games_cache.jsonl`, keyed by:

```
CODE | sorted(params) | seed | difficulty | maxMin | early flags | extra flags | cut | snap basename
```

`CODE` is a sha1 of the bot/policy/harness files that decide the
outcome. Consequences:

- Re-runs (control reused across evals, interrupted runs) play only
  missing games — free.
- Code edits change the hash — stale games never mix in.
- Torn JSONL lines are skipped on load.

Paired stats: per-seed metric differences vs the control → mean +
95% bootstrap CI (4000 resamples, deterministic PRNG) + exact sign
test. Adopt only if CI > 0 (or p < 0.05). See `docs/06-evaluation.md`.
