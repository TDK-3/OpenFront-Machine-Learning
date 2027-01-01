#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Spawn scoring analysis helper.

Given a list of spawn candidates (JSON: [{tile, distanceToRival,
landDensity, tribesNearby, waterScore}]), score them with the same
formula as src/bot/spawn.ts and print the ranking. Use it to study
real maps offline: export candidates from a replay or a map file,
then compare weight settings (wDist/wLand/wTribe/wWater) before
committing them to a training run.

Usage:
  python3 tools/analysis/spawn_analysis.py candidates.json \
      [--wDist 1 --wLand 1 --wTribe 0.5 --wWater 0.5 --distCap 120]
"""
import argparse
import json


def score(c, a):
    dist = min(c["distanceToRival"], a.distCap) / max(1, a.distCap)
    land = c["landDensity"]
    tribe = min(c["tribesNearby"], 20) / 20
    water = c["waterScore"]
    return a.wDist * dist + a.wLand * land + a.wTribe * tribe + a.wWater * water


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("file")
    ap.add_argument("--wDist", type=float, default=1)
    ap.add_argument("--wLand", type=float, default=1)
    ap.add_argument("--wTribe", type=float, default=0.5)
    ap.add_argument("--wWater", type=float, default=0.5)
    ap.add_argument("--distCap", type=float, default=120)
    a = ap.parse_args()
    with open(a.file, encoding="utf8") as fh:
        cands = json.load(fh)
    if not isinstance(cands, list):
        ap.error("candidate file must contain a JSON list")
    required = {"tile", "distanceToRival", "landDensity", "tribesNearby", "waterScore"}
    for i, c in enumerate(cands):
        missing = required - set(c) if isinstance(c, dict) else required
        if missing:
            ap.error(f"candidate {i} missing keys: {sorted(missing)}")
    ranked = sorted(cands, key=lambda c: score(c, a), reverse=True)
    for c in ranked[:10]:
        print(f"tile={c['tile']} score={score(c, a):.3f} dist={c['distanceToRival']} "
              f"land={c['landDensity']:.2f} tribes={c['tribesNearby']} water={c['waterScore']:.2f}")


if __name__ == "__main__":
    main()
