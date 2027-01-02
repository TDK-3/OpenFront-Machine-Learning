# Engine perf steps 1–2: state digests and the first native kernel

Branch `arena/a095ef25-openfront-machine-learning`. Plan and profile are in
`docs/research/engine-perf-profile.md`. Kernel and contract are in `native/README.md`.

## What was built

1. **Per-tick state digest** (`RealBotGame --digestEvery N --digestOut f`).
   SHA-256 over the raw tile-state buffer plus each player's id, troops, gold,
   alive flag, and tile count. Forwarded through `BotGame`.
2. **First native kernel: `floodComponent`** (`native/flood_kernel.cc`,
   N-API, built with `g++`). It is a literal port of the territory scanline
   fill in `PlayerExecution`. The engine hook is `engine-patch/native-flood.patch`
   and runs only when the harness sets `--native`. `setup-engine.mjs` now
   applies both engine patches in order.

## Equivalence

- `tests/native-flood.test.ts`: 300 random grids, comparing size, fallout,
  and the full visited array against a line-for-line JS reference. Also covers
  offset typed-array views. Passes.
- End-to-end digests, with and without `--native`, same seed:

| run | minutes | digest interval | checkpoints | native calls | digests |
|---|---|---|---|---|---|
| dig1 | 5 | 50 ticks | 60 | 5,601 | identical |
| L1 | 15 (ended at ~3.5 s) | 300 ticks | 7 | 1,497 | identical |
| L2 | 15 | 300 ticks | 19 | 40,425 | identical |

## Speed

Wall time for a full process, including about 2 s of tsx startup:

| run | TypeScript | native | change |
|---|---|---|---|
| L2 (15 min) | 26.18 s | 24.02 s | −8.2% |

The L1 timing is not meaningful because that game ended early. This matches the
profile: `floodComponent` self time was 6.5% of game time, so one kernel can
only help by a few percent. The whole territory family (`floodComponent`,
`floodFillWithGen`, `removeClusters`, cluster recomputation) is about 18%, so a
full port of that family is capped near 1.2×.

## Checks

- `npm test`: 124/124 (122 existing + 2 new).
- `npm run typecheck`: clean. Engine `tsc --noEmit`: clean.
- `npm run smoke`: OK.
- `engine-patch` applies cleanly to a fresh export of the pinned commit `e836a9b05`.

## Notes and gaps

- `BotGame` (the wrapper) does not forward `--overtime`. Runs through the
  wrapper have been using the default win bar. Separate issue; not changed here.
- The default path is unchanged. Without `--native`, the engine runs the
  TypeScript code.
- Next candidates, in priority order: `floodFillWithGen` (used for cluster
  recomputation, about 3.8%), and the `AttackExecution` neighbor expansion
  (`addNeighbors`, about 5.8%, plus `tick`, about 6.6%). `TileSet.add`
  (about 8%) is already typed-array based, so gains there are harder.

## Status

Steps 1 and 2 as scoped: digests are in place and verified. One kernel is
ported, bit-exact, and measured at about 8% faster on a 15-minute game. The full
port is not started.
