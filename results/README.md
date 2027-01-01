# results/ (gitignored)

Eval/tune outputs live here and are **not committed**:

- `eval_<tag>.jsonl` — per-game results + per-set summaries.
- `tune_<name>.jsonl` / `tune_<name>_gens.jsonl` — tuner history.
- `games_cache.jsonl` — every game, keyed by (code hash, params, seed,
  flags). Re-runs play only missing games.
- `snaps/` — branching snapshots (regenerable cache).

Summarize with `python3 tools/analysis/analyze_runs.py results/*.jsonl`.
Refit the value proxy with `python3 tools/analysis/proxy_fit.py results/games_cache.jsonl`.
