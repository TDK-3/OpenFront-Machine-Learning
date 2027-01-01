# Research — spawn selection

## Why spawn matters most

The spawn tile fixes your early food (tribes), distance from rivals,
water access (ports/boats/trade) and expansion corridors for the first
minutes. A bad spawn can't be fixed; a good one compounds.

## Scoring (src/bot/spawn.ts)

```
score = wDist * min(distToRival, distCap)/distCap
      + wLand * landDensity
      + wTribe * min(tribesNearby, 20)/20
      + wWater * waterScore
```

- **Distance** capped at `distCap` (default 120): "far enough" stops
  paying — beyond that, land/tribes matter more.
- **Tribes** capped at 20: one tribe cluster shouldn't dominate.
- **Water** (ocean 1, lake 0.5): ports, boats, trade. On a map without
  water every score is 0 and the term vanishes — no free points.
- **Land density**: expansion room + city sites.

## What to study (tools/analysis/spawn_analysis.py)

Export candidates from a replay/map, rank them under different
weights, and compare against where winning players actually spawned.
The reference bot's `review-tools/misc/spawn_analysis.py` +
`spawn_atlas.py` do this at scale (spawn atlas = win rate by tile).

## Team spawns

Fixed ring offset around the anchor: two radius-4 spawn blobs 7 tiles
apart overlap by one tile, so teammates border each other at tick 0.
Place at the last legal tick (`teamLead`), ring N/E/S/W by `teamSlot`.

## Open questions

- Optimal `distCap` per map size (currently fixed 120).
- Tribe weight vs distance on tribe-dense maps.
- Water weight on archipelago maps (ports = economy + navy).
