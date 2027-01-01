#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Summarize Eval/Tune JSONL results (results/eval_*.jsonl, tune_*.jsonl).

Usage:
  python3 tools/analysis/analyze_runs.py results/eval_smoke.jsonl
  python3 tools/analysis/analyze_runs.py results/tune_imp1_gens.jsonl

Prints win rate, survival, mean share/rank, and (for tune gens) the
fitness trajectory. Pure stdlib — no pandas needed.
"""
import glob
import json
import sys


def load(path):
    rows = []
    with open(path, encoding="utf8") as fh:
        for line in fh:
            line = line.strip()
            if not line:
                continue
            try:
                rows.append(json.loads(line))
            except json.JSONDecodeError:
                pass
    return rows


def summarize_eval(rows):
    # Eval output lines are summaries (have "set" + "n"); game lines have "seed".
    summaries = [r for r in rows if "set" in r and "n" in r]
    games = [r for r in rows if "seed" in r]
    if summaries:
        for s in summaries:
            print(f"set={json.dumps(s['set'])[:80]} n={s['n']} win={s.get('win')} "
                  f"dead={s.get('dead')} lost={s.get('lost')} share={s.get('finalShare')} "
                  f"rank={s.get('avgRank')} phaseFit={s.get('phaseFit')} "
                  f"vsControl={json.dumps(s.get('vsControl', {}))[:120]}")
    if games:
        n = len(games)
        wins = sum(1 for g in games if g.get("outcome") == "win")
        dead = sum(1 for g in games if g.get("outcome") == "dead")
        share = sum(g.get("finalShare", 0) for g in games) / n
        print(f"games: {n} win_rate={wins/n:.2%} dead={dead/n:.2%} mean_share={share:.3f}")
        by_seed = {}
        for g in games:
            by_seed.setdefault(g.get("seed"), []).append(g.get("outcome"))
        print(f"seeds: {len(by_seed)}")


def summarize_tune(rows):
    gens = [r for r in rows if "gen" in r and "best" in r]
    games = [r for r in rows if "seed" in r]
    for g in gens:
        b = g["best"] or {}
        fit = b.get("fit", 0)
        print(f"gen {g['gen']}: fit={fit:.3f} wins={b.get('wins')} deaths={b.get('deaths')} share={b.get('share')} ({g.get('minutes')}m)")
    if games:
        n = len(games)
        wins = sum(1 for g in games if g.get("outcome") == "win")
        print(f"games: {n} win_rate={wins/n:.2%}")


def main():
    paths = sys.argv[1:] or sorted(glob.glob("results/*.jsonl"))
    if not paths:
        print("no results/*.jsonl found — run an eval or tune first")
        return
    for p in paths:
        print(f"== {p} ==")
        rows = load(p)
        if any("gen" in r and "best" in r for r in rows):
            summarize_tune(rows)
        else:
            summarize_eval(rows)


if __name__ == "__main__":
    main()
