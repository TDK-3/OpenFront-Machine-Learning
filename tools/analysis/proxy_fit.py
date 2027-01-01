#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Fit P(win | state at minute M) on cached full games (pure python logistic regression).

Usage: python3 tools/analysis/proxy_fit.py results/games_cache.jsonl [M=20] [maxMin=]
  -> prints coefficients + CV AUC.

Adapted from the reference harness (Deeznull2/openfront-bot,
bot/harness/proxy_fit.py). The fitted proxy is used by Eval.mjs as the
`pwin15` metric: a cheap value estimate that lets short (15 min) games
rank param sets almost as well as full games, at a fraction of the cost.

The optional third argument pins the cache-key maxMin field (reference
runs used 75-minute full games). Omit it to fit on every cached game
that has a checkpoint at M and a terminal/long outcome.
"""
import json
import math
import os
import random
import sys

def sigmoid(z):
    z = max(-30.0, min(30.0, z))  # clip: exp() overflows on extreme logits
    return 1 / (1 + math.exp(-z))


def fit(D, l2=0.01, it=None, lr=0.1):
    if it is None:  # env override lets tests run a shortened fit (default 3000)
        try:
            it = max(10, int(os.environ.get("OFML_PROXY_ITERS", "3000")))
        except ValueError:
            it = 3000
    if not D:
        return [0.0] * 4
    w = [0.0] * len(D[0][0])
    for _ in range(it):
        g = [0.0] * len(w)
        for x, y in D:
            p = sigmoid(sum(a * b for a, b in zip(w, x)))
            for i in range(len(w)):
                g[i] += (p - y) * x[i]
        for i in range(len(w)):
            w[i] -= lr * (g[i] / len(D) + l2 * w[i] * (i > 0))
    return w


def pred(w, x):
    return sigmoid(sum(a * b for a, b in zip(w, x)))


def auc(ps):
    # Mann-Whitney rank AUC in O(n log n) (was O(n_pos * n_neg) pairwise).
    if not ps:
        return 0.0
    ordered = sorted(ps, key=lambda t: t[0])
    ranks = {}
    i = 0
    while i < len(ordered):
        j = i
        while j + 1 < len(ordered) and ordered[j + 1][0] == ordered[i][0]:
            j += 1
        avg_rank = (i + j) / 2 + 1  # 1-based average rank for ties
        for k in range(i, j + 1):
            ranks[id(ordered[k])] = avg_rank
        i = j + 1
    pos = [p for p, y in ps if y]
    n_pos, n_neg = len(pos), len(ps) - len(pos)
    if n_pos == 0 or n_neg == 0:
        return 0.0
    rank_sum_pos = sum(ranks[id(t)] for t in ps if t[1])
    return (rank_sum_pos - n_pos * (n_pos + 1) / 2) / (n_pos * n_neg)




if "--views" in sys.argv:
    # Per-minute value buckets (roadmap #6 increment): join sampled-view
    # rows (BotGame --recordViews) to terminal outcomes by seed (last
    # cache row per seed wins), bucket by sample minute, fit the same
    # logistic form per bucket. Buckets with <30 samples or <3 wins /
    # losses are reported as insufficient rather than fitted.
    _vi = sys.argv.index("--views")
    _views_path = sys.argv[_vi + 1] if _vi + 1 < len(sys.argv) else ""
    _cache_path = "results/games_cache.jsonl"
    if "--cache" in sys.argv:
        _ci = sys.argv.index("--cache")
        _cache_path = sys.argv[_ci + 1] if _ci + 1 < len(sys.argv) else _cache_path
    def _bucket(minute):
        for hi, label in [(5, "0-5m"), (10, "5-10m"), (15, "10-15m"), (20, "15-20m")]:
            if minute < hi:
                return label
        return "20m+"
    try:
        _view_lines = open(_views_path, encoding="utf8")
    except FileNotFoundError:
        print(f"no views file at {_views_path} -- record one with BotGame --recordViews <path>")
        sys.exit(1)
    _outcomes = {}
    try:
        with open(_cache_path, encoding="utf8") as _f:
            for _l in _f:
                try:
                    _d = json.loads(_l)
                except json.JSONDecodeError:
                    continue
                _r = _d.get("r", _d)
                if _r.get("outcome") in ("error", "snap", None) or not _r.get("seed"):
                    continue
                _outcomes[_r["seed"]] = _r
    except FileNotFoundError:
        print(f"no cache at {_cache_path} -- outcomes unavailable")
        sys.exit(1)
    _buckets = {}
    _joined = 0
    with _view_lines as _f:
        for _l in _f:
            try:
                _row = json.loads(_l)
            except json.JSONDecodeError:
                continue
            _r = _outcomes.get(_row.get("seed"))
            if not _r:
                continue
            _joined += 1
            _s = max(float(_row.get("share") or 0), 1e-4)
            _sl = max(float(_row.get("shareOfLeader") or 0), 1e-4)
            _x = [1.0, math.log(_s), math.log(_sl), math.log(max(float(_row.get("playerCount") or 50), 2) / 50)]
            _buckets.setdefault(_bucket(float(_row.get("minute") or 0)), []).append((_x, 1 if _r.get("outcome") == "win" else 0, _row.get("seed")))
    print(f"joined view samples: {_joined} (outcomes by seed from {_cache_path})")
    random.seed(1)
    for _label in ["0-5m", "5-10m", "10-15m", "15-20m", "20m+"]:
        _D = _buckets.get(_label, [])
        _wins = sum(_y for _, _y, _s in _D)
        print(f"bucket {_label}: n={len(_D)} wins={_wins}")
        if len(_D) < 30 or _wins < 3 or len(_D) - _wins < 3:
            print("  insufficient data (need >=30 samples and >=3 wins/losses)")
            continue
        # Group CV by seed: samples from one game are correlated, so
        # row-wise folds leak (seen AUC 1.0). Fold = polynomial hash of
        # the seed mod 5 — deterministic across runs/machines.
        def _fold(seed):
            _h = 0
            for _ch in str(seed):
                _h = (_h * 31 + ord(_ch)) & 0xFFFFFFFF
            return _h % 5
        _out = []
        for _k in range(5):
            _tr = [(x, y) for x, y, s in _D if _fold(s) != _k]
            _te = [(x, y) for x, y, s in _D if _fold(s) == _k]
            if not _tr or not _te:
                continue
            _w = fit(_tr)
            _out += [(pred(_w, x), y) for x, y in _te]
        _w = fit([(x, y) for x, y, _s in _D])
        print("  cv AUC", round(auc(_out), 3), "w =", [round(v, 4) for v in _w], "(bias, log share, log share/leader, log players/50)")
    sys.exit(0)


path = sys.argv[1] if len(sys.argv) > 1 else "results/games_cache.jsonl"
M = sys.argv[2] if len(sys.argv) > 2 else "20"
MAXMIN_FILTER = sys.argv[3] if len(sys.argv) > 3 else ""




rows = []
try:
    lines = open(path, encoding="utf8")
except FileNotFoundError:
    print(f"no cache at {path} — run an eval first (node src/harness/Eval.mjs ...)")
    sys.exit(1)

with lines:
    for l in lines:
        try:
            d = json.loads(l)
        except json.JSONDecodeError:
            continue
        r = d.get("r", d)
        # Cache key format: CODE|params|seed|difficulty|maxMin|... — full games only.
        parts = d.get("k", "").split("|")
        if MAXMIN_FILTER and len(parts) > 4 and parts[4] != MAXMIN_FILTER:
            continue
        if r.get("outcome") == "error":
            continue
        if r.get("minutes", 0) < 30 and r.get("outcome") not in ("win", "lost", "dead"):
            continue
        if r.get("outcome") == "snap":
            continue
        cp = (r.get("checkpoints") or {}).get(M + "m")
        y = 1 if r.get("outcome") == "win" else 0
        players = (r.get("lobby") or {}).get("players", 50)
        rows.append((cp, y, players, r))


def feats(cp, players):
    s = max(cp["share"], 1e-4)
    L = max(cp.get("L", s), 1e-4)
    return [1.0, math.log(s), math.log(s / L), math.log(players / 50)]


data = [(feats(cp, p), y) for cp, y, p, r in rows if cp]
dead = sum(1 for cp, y, p, r in rows if not cp)
deadw = sum(y for cp, y, p, r in rows if not cp)
print(f"games {len(rows)} alive@{M}m {len(data)} wins_alive {sum(y for _, y in data)} dead_before {dead} (wins {deadw})")

if len(data) < 10:
    print("not enough games with checkpoints — run longer evals first (>=10 alive games at the checkpoint minute)")
    sys.exit(0)


random.seed(1)
idx = list(range(len(data)))
random.shuffle(idx)
out = []
for k in range(5):
    te = set(idx[k::5])
    w = fit([data[i] for i in idx if i not in te])
    out += [(pred(w, data[i][0]), data[i][1]) for i in te]
w = fit(data)
print("cv AUC among alive", round(auc(out), 3))
allps = out + [(0.0, y) for cp, y, p, r in rows if not cp]
print("cv AUC all games", round(auc(allps), 3))
print("w =", [round(v, 4) for v in w], "(bias, log share, log share/leader, log players/50)")
print("-> paste w into src/harness/stats.mjs METRICS.pwin15")
