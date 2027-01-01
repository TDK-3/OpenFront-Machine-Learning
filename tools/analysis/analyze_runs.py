#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Summarize Eval/Tune JSONL results and per-game BotGame summaries.

Usage:
  python3 tools/analysis/analyze_runs.py results/eval_smoke.jsonl
  python3 tools/analysis/analyze_runs.py results/tune_imp1_gens.jsonl
  python3 tools/analysis/analyze_runs.py                  # everything under results/
  python3 tools/analysis/analyze_runs.py results/logs     # just the game summaries

For JSONL files: prints win rate, survival, mean share/rank, and (for
tune gens) the fitness trajectory. For results/logs/*.summary.json
(per-game records with aggression + win/loss analysis): outcome counts,
primary-reason breakdown, and an aggression histogram. Pure stdlib.
"""
import glob
import json
import os
import sys
from collections import Counter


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


def load_summaries(logs_dir):
    out = []
    for p in sorted(glob.glob(os.path.join(logs_dir, "*.summary.json"))):
        try:
            with open(p, encoding="utf8") as fh:
                s = json.load(fh)
            if isinstance(s, dict) and "result" in s:
                out.append(s)
        except (OSError, json.JSONDecodeError):
            pass
    return out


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


def summarize_summaries(summaries, label="results/logs/*.summary.json"):
    if not summaries:
        print(f"== {label} ==\n(no per-game summaries found)")
        return
    n = len(summaries)
    outcomes = Counter(s.get("outcome") or (s.get("result") or {}).get("outcome", "?") for s in summaries)
    reasons = Counter((s.get("analysis") or {}).get("primaryReason", "?") for s in summaries)
    aggr = [(s.get("analysis") or {}).get("aggression", {}).get("index") for s in summaries]
    aggr = [a for a in aggr if isinstance(a, (int, float))]
    buckets = Counter(min(int(a * 4), 3) for a in aggr)  # device-neutral quartiles 0-.25-.5-.75-1
    print(f"== {label} ==")
    print(f"games: {n} outcomes={dict(outcomes.most_common())}")
    print("primary reasons: " + ", ".join(f"{k}={v} ({v/n:.0%})" for k, v in reasons.most_common()))
    if aggr:
        hist = " ".join(f"{['0-.25','.25-.5','.5-.75','.75-1'][i]}:{buckets.get(i,0)}" for i in range(4))
        print(f"aggression mean={sum(aggr)/len(aggr):.3f} histogram {hist}")
    # Secondary reason codes (everything beyond the headline) — the long tail
    # of *how* games were lost, not just the primary label.
    secondary = Counter()
    for s in summaries:
        for r in ((s.get("analysis") or {}).get("reasons") or [])[1:]:
            secondary[r.get("code", "?")] += 1
    if secondary:
        print("secondary reasons: " + ", ".join(f"{k}={v}" for k, v in secondary.most_common(8)))


def main():
    paths = sys.argv[1:]
    if not paths:
        paths = sorted(glob.glob("results/*.jsonl"))
        logs_dir = "results/logs"
        for p in paths:
            print(f"== {p} ==")
            rows = load(p)
            if any("gen" in r and "best" in r for r in rows):
                summarize_tune(rows)
            else:
                summarize_eval(rows)
        summarize_summaries(load_summaries(logs_dir))
        return
    for p in paths:
        if os.path.isdir(p):
            summarize_summaries(load_summaries(p), label=f"{p}/*.summary.json")
            continue
        print(f"== {p} ==")
        rows = load(p)
        if any("gen" in r and "best" in r for r in rows):
            summarize_tune(rows)
        else:
            summarize_eval(rows)


if __name__ == "__main__":
    main()
