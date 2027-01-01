#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Replay-driven knowledge: mine BotGame event logs into tactic checks.

Roadmap #5 first increment (review-tools pattern adapted to our data):
reads results/logs/*.events.jsonl (enable with `Eval.mjs --events` or a
plain BotGame run — eval batches default to --noEventLog), extracts
per-game behavioral features, and prints per-game rows + outcome-bucket
comparisons + rule-based findings. Answers, across the whole corpus,
the questions the per-game forensics in docs/research/*.md answered by
hand:

  - stall detection      — share plateaus + idle gold (the 8-13m stall)
  - first contact        — when the first attacker hits us, vs outcome
  - dogpile census       — distinct attackers at the end (r3fix story)
  - provocation          — multi-front attack peaks (r4wire story)
  - nuke economics       — share delta in the 2 min after each nuke
  - diplomacy waste      — alliance requests aimed at attackers
  - boat cadence         — per-target boat peaks (pre/post-r3fix chain)
  - tempo                — attacks/min, send-ratio distribution

Usage:
  python3 tools/analysis/review_tools.py results/logs tools/results/logs
  python3 tools/analysis/review_tools.py --json review.json results/logs
Pure stdlib; one game per file (actor "us"); incomplete games are skipped.
"""
import argparse
import glob
import json
import os
import statistics
import sys
from collections import Counter, defaultdict

# ---------------------------------------------------------------- loading

def load_events(path):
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


def checkpoint_share(cps):
    """minute(int) -> share, from state.checkpoint events."""
    out = {}
    for e in cps:
        m = int(e["minute"])
        out.setdefault(m, e.get("myShare", 0.0))
    return out


def share_around(cps_by_min, minute, within_before=0.5, within_after=2.5):
    """(share at/before `minute`, share at/before minute+2) for conversions."""
    def at(target):
        best = None
        for m, s in cps_by_min.items():
            if m <= target + within_before and (best is None or m > best[0]):
                best = (m, s)
        return best[1] if best else None
    return at(minute), at(minute + within_after)


# ---------------------------------------------------------------- features

def analyze_game(rows):
    g = {"source": None}
    starts = [e for e in rows if e["type"] == "game.start" and e.get("actor") == "system"]
    ends = [e for e in rows if e["type"] == "game.end"]
    if not starts or not ends:
        return None
    det = starts[0].get("details", {})
    g["seed"] = det.get("seed") or os.path.basename(str(g.get("source") or "")).split("--")[0]
    g["map"] = det.get("map")
    g["difficulty"] = det.get("difficulty")
    g["lobbyPlayers"] = det.get("players") or det.get("lobby", {}).get("players")
    g["outcome"] = ends[-1].get("details", {}).get("outcome")
    g["minutes"] = round(ends[-1]["minute"], 2)
    g["winnerId"] = ends[-1].get("details", {}).get("winnerId")

    cps = [e for e in rows if e["type"] == "state.checkpoint"]
    cps_by_min = checkpoint_share(cps)
    g["shareByMin"] = {m: round(s, 4) for m, s in sorted(cps_by_min.items())}

    # --- stall: longest run of per-minute share deltas < 0.005 (from 2m on)
    mins = sorted(cps_by_min)
    best_len = best_start = 0
    cur_len = cur_start = 0
    for i in range(1, len(mins)):
        m_prev, m = mins[i - 1], mins[i]
        if m - m_prev > 1.5:  # gap in checkpoints -> reset
            cur_len, cur_start = 0, 0
            continue
        grew = (cps_by_min[m] - cps_by_min[m_prev]) >= 0.005
        if m_prev >= 2 and not grew:
            if cur_len == 0:
                cur_start = m_prev
            cur_len += m - m_prev
            if cur_len > best_len:
                best_len, best_start = cur_len, cur_start
        else:
            cur_len, cur_start = 0, 0
    g["stallMin"] = round(best_len, 1)
    g["stallStartMin"] = best_start if best_len >= 2 else None

    golds = [(e["minute"], e.get("details", {}).get("gold") or 0) for e in cps]
    g["maxGold"] = round(max((v for _, v in golds), default=0))

    # --- tempo / provocation
    atks = [e for e in rows if e["type"] == "action.attack"]
    player_atks = [e for e in atks if e.get("targetId") and e["targetId"] != "terra-nullius"]
    g["attackEvents"] = len(atks)
    g["attacksPerMin"] = round(len(atks) / max(0.1, g["minutes"]), 1)
    g["distinctTargets"] = len({e.get("targetId") for e in player_atks})
    ratios = sorted(e.get("ratio") or 0.0 for e in player_atks)
    g["medianSendRatio"] = round(statistics.median(ratios), 3) if ratios else None
    g["maxSendRatio"] = round(max(ratios), 2) if ratios else None
    peak_fronts = 0
    for e in player_atks:
        w = {x.get("targetId") for x in player_atks if 0 <= e["minute"] - x["minute"] < 1.0}
        peak_fronts = max(peak_fronts, len(w))
    g["multiFrontPeak"] = peak_fronts
    first_by_us = min((e["minute"] for e in player_atks), default=None)
    g["firstPlayerAttackMin"] = round(first_by_us, 2) if first_by_us is not None else None

    # --- contact / dogpile
    opp = [e for e in rows if e["type"] == "opponent.attack"]
    g["firstHitMin"] = round(min((e["minute"] for e in opp), default=float("nan")), 2) if opp else None
    attackers = {e.get("actor") for e in opp}
    g["attackersTotal"] = len(attackers)
    end_m = g["minutes"]
    g["attackersLast2Min"] = len({e.get("actor") for e in opp if e["minute"] > end_m - 2.0})
    g["attackerSightings"] = len(opp)

    # --- diplomacy
    ally = [e for e in rows if e["type"] == "action.ally"]
    reqs = [e for e in ally if e.get("actionType") == "allyRequest"]
    g["allyRequests"] = len(reqs)
    g["allyRequestTargets"] = len({e.get("targetId") for e in reqs})
    hit_before = set()
    g["requestsToAttackers"] = 0
    for e in rows:
        if e["type"] == "opponent.attack":
            hit_before.add(e.get("actor"))
        elif e["type"] == "action.ally" and e.get("actionType") == "allyRequest" and e.get("targetId") in hit_before:
            g["requestsToAttackers"] += 1
    g["allyRenewals"] = sum(1 for e in ally if e.get("actionType") == "allyRenew")

    # --- boats
    boats = [e for e in rows if e["type"] == "action.boat"]
    g["boatEvents"] = len(boats)
    peak_boats = 0
    for e in boats:
        w = sum(1 for x in boats if x.get("targetId") == e.get("targetId") and 0 <= e["minute"] - x["minute"] < 1.0)
        peak_boats = max(peak_boats, w)
    g["boatPeakPerTarget"] = peak_boats

    # --- nukes
    nukes = [e for e in rows if e["type"] == "action.nuke"]
    g["nukes"] = []
    for n in nukes:
        s0, s1 = share_around(cps_by_min, n["minute"])
        g["nukes"].append({
            "minute": round(n["minute"], 2), "kind": n.get("kind"), "targetId": n.get("targetId"),
            "shareDelta2min": round(s1 - s0, 4) if (s0 is not None and s1 is not None) else None,
        })
    g["nukeCount"] = len(nukes)

    # --- builds
    builds = Counter(e.get("unit") for e in rows if e["type"] == "action.build")
    g["builds"] = dict(builds)
    return g


# ---------------------------------------------------------------- reporting

BUCKETS = ("win", "lost", "timeout", "dead")
COMPARE = (
    ("attacksPerMin", "%.1f"), ("medianSendRatio", "%.3f"), ("maxSendRatio", "%.2f"), ("multiFrontPeak", "%.1f"),
    ("firstHitMin", "%.1f"), ("attackersLast2Min", "%.1f"), ("stallMin", "%.1f"),
    ("maxGold", "%.0f"), ("allyRequests", "%.1f"), ("requestsToAttackers", "%.1f"),
    ("boatPeakPerTarget", "%.1f"), ("nukeCount", "%.1f"), ("distinctTargets", "%.1f"),
)


def fmt(v, spec):
    if v is None:
        return "  —"
    try:
        return spec % v
    except TypeError:
        return str(v)


def median(vals):
    vals = [v for v in vals if v is not None]
    return statistics.median(vals) if vals else None


def report(games, out=sys.stdout):
    w = out.write
    w(f"games: {len(games)}\n\n== per-game ==\n")
    hdr = ("source", "seed", "outcome", "min", "lobby", "atk/min", "mFR", "1stHit", "dgl2", "stall", "maxGold", "reqs", "reqHit", "boatPk", "nukes")
    w("  ".join(f"{h:>9}" for h in hdr) + "\n")
    for g in games:
        row = (os.path.basename(g.get("source") or "")[:22], str(g.get("seed"))[:9], str(g.get("outcome"))[:7],
               g.get("minutes"), g.get("lobbyPlayers"), g.get("attacksPerMin"), g.get("multiFrontPeak"),
               g.get("firstHitMin"), g.get("attackersLast2Min"), g.get("stallMin"), g.get("maxGold"),
               g.get("allyRequests"), g.get("requestsToAttackers"), g.get("boatPeakPerTarget"), g.get("nukeCount"))
        w("  ".join(f"{str(v)[:9]:>9}" for v in row) + "\n")

    w("\n== outcome buckets (medians) ==\n")
    by = defaultdict(list)
    for g in games:
        by[g.get("outcome")].append(g)
    w(f"{'metric':>18}" + "".join(f"{b:>9}" for b in BUCKETS) + "\n")
    for key, spec in COMPARE:
        w(f"{key:>18}" + "".join(f"{fmt(median([g.get(key) for g in by[b]]), spec):>9}" for b in BUCKETS) + "\n")
    w(f"{'n':>18}" + "".join(f"{len(by[b]):>9}" for b in BUCKETS) + "\n")

    w("\n== nukes ==\n")
    for g in games:
        for n in g["nukes"]:
            w(f"  {str(g.get('seed'))[:9]:>9} {n['minute']:>6}m {str(n['kind']):>8} -> {str(n['targetId'])[:8]:>8} share2m={n['shareDelta2min']}\n")
    if not any(g["nukes"] for g in games):
        w("  (none)\n")

    w("\n== findings ==\n")
    dogs = [g for g in games if (g.get("attackersLast2Min") or 0) >= 3]
    w(f"  dogpiled (>=3 attackers in last 2m): {len(dogs)}/{len(games)} — outcomes {Counter(g.get('outcome') for g in dogs)}\n")
    stalls = [g for g in games if (g.get("stallMin") or 0) >= 4]
    w(f"  stalled (>=4m plateau, from 2m): {len(stalls)}/{len(games)} — "
      f"median maxGold {fmt(median([g.get('maxGold') for g in stalls]), '%.0f')} vs "
      f"{fmt(median([g.get('maxGold') for g in games if g not in stalls]), '%.0f')} elsewhere\n")
    prov = [g for g in games if (g.get("multiFrontPeak") or 0) >= 3]
    w(f"  multi-front peaks (>=3 targets/min): {len(prov)}/{len(games)} — outcomes {Counter(g.get('outcome') for g in prov)}\n")
    wasted = [g for g in games if (g.get("requestsToAttackers") or 0) > 0]
    w(f"  alliance requests aimed at attackers: {len(wasted)}/{len(games)} "
      f"(total {sum(g.get('requestsToAttackers') or 0 for g in games)})\n")
    chain = [g for g in games if (g.get("boatPeakPerTarget") or 0) > 2]
    w(f"  boat peaks >2/target/min (legacy chain cadence): {len(chain)}/{len(games)}\n")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("dirs", nargs="+", help="directories containing *.events.jsonl")
    ap.add_argument("--json", dest="json_out", default=None, help="also write features as JSON")
    a = ap.parse_args()
    games = []
    for d in a.dirs:
        for p in sorted(glob.glob(os.path.join(d, "*.events.jsonl"))):
            g = analyze_game(load_events(p))
            if g is None:
                print(f"skip (incomplete): {p}", file=sys.stderr)
                continue
            g["source"] = p
            games.append(g)
    if not games:
        print("no complete event logs found", file=sys.stderr)
        return 1
    if a.json_out:
        with open(a.json_out, "w", encoding="utf8") as fh:
            json.dump(games, fh, indent=1)
    report(games)
    return 0


if __name__ == "__main__":
    sys.exit(main())
