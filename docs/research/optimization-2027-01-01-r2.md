# Optimization round 2 (2027-01-01) — research notes

> Reviewed end-to-end after landing: see
> [`optimization-r2-review.md`](optimization-r2-review.md) for the
> safety audit, equivalence evidence, and remaining backlog.

Scope rule (unchanged): **own code only**. `tools/game` is never
modified — it must stay 1:1 with the official OpenFront v0.38.2.
That bounds what is achievable: in real-engine games the wall time is
dominated by engine ticks inside worker threads (out of scope), so
this round targets (a) our adapter + policy share of each decision,
(b) the mock engine (CI/smoke/tune-iteration speed), and (c) harness
I/O and process overhead around games.

## Method

- CPU profiling (`--cpu-prof`) is misleading on the real path: the
  wrapper profile is ~98% `spawnSync` (child process), the direct
  runner profile is ~90% idle (workers). So decisions were based on
  empirical A/B (decision-rate throttling, wrapper-vs-direct timing)
  plus an in-process benchmark (`runMockLeague`/`BotPolicy.decide`/
  `FileEventSink` loops) with outcome checksums.
- Every change had to be **behavior-identical**: same actions from
  the same view. Min/max scans replace sort+take[0] only where strict
  inequality preserves the stable-sort first-extremum tie order.
- Determinism gates after the change: `npm run typecheck`,
  `npm test`, and three baselines re-run bit-identical —
  real-engine `base1` (timeout, share 0.20446543580936025, rank 2),
  `base2` (dead, 0, rank 37, 0.9767m), mock `baseM`
  (timeout, 0.25874313278842287, rank 0).

## Measured results (same machine, in-process bench)

| workload | before | after | note |
| --- | --- | --- | --- |
| mock league 8 bots × 20m × 100 players | ~207ms median (160ms 3rd run) | ~118ms median (80ms 3rd) | ~1.8–2×, placement shares identical |
| mock solo 10m × 100 players | ~35ms | ~21–29ms | share/rank identical |
| policy `decide()` ×30k, synthetic 500-player views | 805ms | ~525ms | −35%, action checksum identical |
| `FileEventSink` 30k events | 137ms | ~31ms | −77%, byte-identical file |

## What changed

Policy (`src/bot/`):
- `hostiles()` memoized per GameView (like `borderingPlayers`);
  `strongestHostile` is a single scan. Shared arrays are documented
  read-only — the one in-place sort (in `defenseFloor`) was removed.
- `defenseFloor`: single-pass top + rest-sum (was sort + slice +
  reduce). Rest-sum order changed (bordering order); difference is
  floating-point rounding only.
- `pickTarget`: best-scan with lazy reasons instead of building and
  sorting every candidate score; `scoreTargets` API/output unchanged.
- `kinIdsOf`: parsed sets cached (bounded, frozen) instead of
  re-splitting the team string in every module on every tick.
- Policy counters/dump, economy SAM/threat scan, nuke banking +
  stalemate target: fused single passes / min-max scans.

Real adapter (`BotExecution.ts`):
- Per-player loop: player id fetched once; attacker comparisons use
  the hoisted id; coastal-structure count without a filtered array.
- `me.troops()`/`numTilesOwned()` fetched once (was called in the
  return block repeatedly); income sampler mutates its WeakMap
  entry instead of allocating per call.
- Event objects are no longer built when the discard sink is active
  (production default).
- Build-tile fallback fetches the tile set once; city upgrade picks
  the min-level city by scan instead of filter+sort.
- Spawn sampling: rival coordinates precomputed once per sample
  batch instead of per candidate.

Mock engine (`mockEngine.ts`):
- `nature()` inlines the FNV-1a prefix hash + mulberry32 first output
  (identical values; no string concat/closure per call).
- Per-player id-hash and spawn coordinates precomputed;
  `spawnDist` reads coordinates and uses sqrt (identical on the
  `d<35`/`round(d)` thresholds for integer offsets); spawn claims
  use squared-distance tests; weakest-target is a min-scan.
- `viewFor` is one indexed pass (players + leader + ally count);
  checkpoint recording uses an exact tick→label table (preserving
  the original floating-point first-hit ticks, incl. 20m/30m firing
  one tick early); per-tick shares computed once for max/hopeless/win.
- Discard sink skips event construction; build-cost table is a
  module constant; league decision rates precomputed.

Harness (`Eval.mjs`/`Tune.mjs`/`RealBotGame.ts`/`eventLog.ts`):
- Result/cache JSONL appends go through held-open FDs (`writeSync`)
  instead of open/append/close per game.
- Eval cache load skips `JSON.parse` for lines from older code-hash
  revisions; param-set serialization and Tune cache keys are cached
  by object identity; code hashing is incremental (same digest).
- Child stdout accumulated as chunks, parsed once at close.
- `FileEventSink` buffers ~32KB between appends and flushes in
  `writeGameSummary` (completed games always complete on disk).
- RealBotGame checkpoint leader/rank and final ranks use single
  `players()` passes instead of per-checkpoint/per-bot rescans.

## Deliberately NOT changed (researched, rejected)

- **Engine tick cost / `tools/game`** — out of scope by rule; it is
  the dominant real-game cost and must stay 1:1 official.
- **Unit-cost caching in `buildGameView`** — `unitInfo(type).cost`
  can depend on live player state; caching risks stale prices.
- **`view.me.cities` from `units()` iteration** — tried, reverted:
  in the real engine the `units(City)` iteration count does NOT
  always equal `unitCount(City)`, and the difference changed games.
  `unitCount` stays authoritative. (This was caught by the base1
  determinism gate — the gate works; keep using it.)
- **Spawn neighborhood shortcuts** — counting tribes only on land
  tiles changed candidates (water tiles' owners can report as
  Bot-type), so the original owner-for-all-tiles loop stays; only
  the rival-distance precompute was kept.
- **Per-game child processes in Eval/Tune** — for real-engine games
  the ~0.45s startup is noise next to multi-minute sims, and process
  isolation + job parallelism are load-bearing. A persistent mock
  worker pool would speed mock-only sweeps but is a larger
  architecture change with cache/param-resolution equivalence risks;
  deferred, not bundled into a behavior-preserving pass.
- **Dashboard** — already bounded (tail-chunk JSONL reads, capped
  files/summaries, SSE watch instead of polling). The per-poll
  `statSync` over the logs directory is the only unbounded-ish scan;
  at dashboard scale it is acceptable and left alone.
