# Engine performance: profile, determinism, and port feasibility

Branch `arena/a095ef25-openfront-machine-learning`. Engine: OpenFront
v0.38.2 checkout at `tools/game` (commit `e836a9b05`, with autoplay patch).

## Request

Rewrite the core engine for 1:1 emulation with maximum performance, in
another language if needed.

## Measurements

One Medium roulette game, 5 simulated minutes (`--seed prof1`, bot `us`,
autoplay). Wall time 17–19 s. Game process sampled with `--cpu-prof`
(`tools/analysis/cpuprofile_agg.mjs`).

| group | share of game process |
|---|---|
| engine (execution, game, pathfinding) | 74.5% |
| engine-lib (TileSet, map, config) | 16.2% |
| runtime / GC / idle | 6.7% |
| bot adapter (`BotExecution`) | 2.5% |

Top functions by self time:

| share | function |
|---|---|
| 8.2% | `TileSet.add` (engine-lib) |
| 6.6% | `AttackExecution.tick` |
| 6.5% | `PlayerExecution.floodComponent` |
| 5.8% | `AttackExecution.addNeighbors` |
| 3.8% | `PlayerExecution.floodFillWithGen` |
| 2.6% | `TileSet.delete` |
| 2.4% | `EngineConfig.largeTerritoryBonus` |
| 2.3% | `PlayerImpl` (units, troops, toUpdate) |
| 2.3% | `GameImpl.updateBorders` |

Territory flood fills and cluster recomputation (`PlayerExecution`, about
18% total) plus attack neighbor expansion (`AttackExecution`, about 14%)
are the two largest pieces of engine logic. The bot is not the
bottleneck.

## Determinism

Two runs of the same seed and params (`det1`, 5 min) gave identical
results, including `finalShare` to full double precision. The engine is
deterministic per seed, so outcome-level comparison is a valid
equivalence test. A stronger per-tick digest is still needed before any
port (see stage 1).

## Feasibility

- No Rust, Go, Java, or Clang in the sandbox. `g++` 12 and `make` are
  available.
- Node headers are installed (N-API version 10), so a native C++ addon
  can be compiled with `g++` and loaded from Node. No crates or Go
  modules are needed.
- Crates.io, Go proxy, and Maven are not on the network allowlist, so
  any language whose build needs its own package registry is out.

## Amdahl bound

Moving the top five engine functions (about 50% of game time) to zero
cost would give at most a 2× speed-up overall. A realistic native port of
those kernels would give about 1.3–1.6×. A full port of the 47k-line
engine could go much further, but 1:1 equivalence would have to be
proven for every execution type: nations, navy, rails, water, nukes, and
trade.

## Plan

0. **Done.** Profile, determinism check, profile tooling.
1. **Equivalence harness (done, see engine-native-flood.md).** Per-tick digest of game state (tile
   owners, player troops and gold, unit lists) emitted from the real
   runner. Compare the original engine against any candidate tick by
   tick over several seeds. Without this, 1:1 cannot be claimed.
2. **Native kernels (N-API C++; `floodComponent` done, see engine-native-flood.md).** Port the flood fill and cluster
   recomputation in `PlayerExecution` first, then `addNeighbors` and the
   attack tick in `AttackExecution`. Gate behind an env flag. Require
   identical digests and measure wall time for each kernel.
3. **Full port (only if stage 2 pays off).** Port the whole tick loop.
   That is a multi-session project with a high 1:1 risk.

## Open decision

Stage 1 plus stage 2 is about a session of work and yields roughly
1.3–1.6×. A full port is a much larger commitment and could give more,
but only if 1:1 can be verified per tick.
