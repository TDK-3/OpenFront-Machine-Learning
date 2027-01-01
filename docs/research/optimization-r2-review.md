# Optimization round 2 — full review (functional · safe · efficient)

Review of PR #8 (`c88ec4a` + review follow-up) against
`docs/10-pr-standard.md`. Companion: `optimization-2027-01-01-r2.md`
(what changed and why, with the pre-review measurements).

## Verdict

Safe to merge. Every transform is behavior-preserving by construction
(each sort→scan keeps stable-sort first-extremum tie order; each cache
is keyed on immutable-per-decision inputs), and the determinism gates
below confirm it empirically. Two near-misses during development
(land-value term transcription; `units()`-derived city count) were
caught by the gates and reverted before this review — the review
re-verified both fixes are in place.

## Equivalence evidence (re-run during review)

| Check | Result |
| --- | --- |
| `npm run typecheck` | PASS |
| `npm test` (10s budget enforced) | PASS (~2s) |
| `npm run smoke` | OK (mock game + paired eval + analysis) |
| Real-engine `base1` (Medium Oceania compact 6m) | timeout, share `0.20446543580936025`, rank 2 — bit-identical |
| Real-engine `base2` | dead, `0`, rank 37, `0.9766666666666667`m — bit-identical |
| Mock `baseM` (10m) | timeout, `0.25874313278842287`, rank 0 — bit-identical |
| Bench checksums (league placements, solo share, policy actions) | identical before/after every batch |
| Eval/Tune code-hash: old join vs incremental algorithm | identical digest on current tree |
| Mock `nature()`: old vs inlined formula, 5 seeds × 7 keys | 0 mismatches |
| Mock checkpoint ticks vs original float condition | 3000/6000/9000/11999/17999 — exact first-hit ticks |

## File-by-file safety notes

- **`src/bot/types.ts`** — `borderingPlayers`/`hostiles` now return
  shared cached arrays (one pass builds both). Audit: every caller in
  `src/` only iterates or `filter`s (copy); the only `.sort` in
  `src/bot` operates on `scoreTargets`' own mapped array. Contract is
  documented at the cache. `kinIdsOf` returns frozen cached sets:
  return type narrowed `Set` → `ReadonlySet` (the PR's only type-level
  API change; internal callers use `.has`/`.size` only — audited, no
  mutation sites exist). Validation is players-array identity +
  length, matching the snapshot nature of `GameView`.
- **`src/bot/attack.ts`** — `pickTarget` best-scan tracked
  separately from `scoreTargets` (public output byte-identical,
  including `reasons` formatting and focus-anchor behavior in all
  branches). `defenseFloor` rest-sum accumulates in bordering order
  instead of descending order: integers sum exactly in f64 at these
  magnitudes; fractional (mock) differences are ~1e-9 relative and
  did not move any baseline. Land-value term verified as
  `tiles / me.tiles` (the development typo to `me.troops` is fixed).
- **`src/bot/policy.ts` / `economy.ts` / `nukes.ts` / `navy.ts`** —
  scan formulations audited branch-by-branch against the originals:
  counters/dump victim, SAM-due ⇔ max-silos comparison, MIRV
  `banking` ⇔ `shouldBankForMirv` (identical gate order/short-circuit;
  `me.silos > 0` is guaranteed by the early return, so the silo-cost
  term is inert), stalemate max-tiles, fused snipe/strike selections.
- **`src/bot/BotExecution.ts`** — hoisted getters are pure reads
  within a synchronous `buildGameView` (no ticks pass), confirmed by
  bit-identical real-engine baselines. `view.me.cities` deliberately
  remains `unitCount(City)`: iteration count over `units(City)`
  differed in the real engine and changed games (caught, reverted).
  Spawn sampling keeps the original owner-for-all-tiles neighborhood
  semantics; only rival coordinates are precomputed. Event skipping
  applies only to the exact discard sink and does not alter
  `seenAttackers`/`nukeOwnersActive` bookkeeping. Neighbor-scan
  guards (`!found`/`!near`) cannot change results. Upgrade-city
  min-scan assumes numeric `level()` (true for engine city units);
  stable-sort equivalence holds for all finite levels.
- **`src/bot/events.ts`** — circular ring verified for cap 0/1/N and
  wrap-around; single-pass aggregation is field-identical, including
  NaN propagation for minutes/ratios (`Math.min`/`Math.max`
  accumulation). Backward checkpoint search replaces a reversed copy.
- **`src/harness/mockEngine.ts`** — `nature()` proven identical over
  a seed/key matrix. Spawn coordinates are self-validating against
  `spawnTile` (external mutation refreshes the cache — exact original
  semantics restored). `idHash100` assumes player ids are immutable
  post-construction, which the pre-existing `byId` index already
  assumed. Squared-distance claim test is exact for integer offsets;
  `sqrt` in `spawnDistIdx` agrees with `hypot` on the `d<35` and
  `round(d)` thresholds for integer offsets (verified exhaustively
  over the offset range during development; `spawnAll` scoring kept
  `Math.hypot` untouched). `maxPopFor` memo keys on the exact inputs.
  Checkpoint tick table preserves the original floating-point
  first-hit ticks (20m/30m fire one tick early — preserved, not
  "fixed", because checkpoint values feed metrics).
- **`src/harness/Eval.mjs` / `Tune.mjs`** — append FDs use `O_APPEND`
  `writeSync` (same visibility/atomicity class as `appendFileSync`).
  Cache-load skip is safe both ways: current-revision lines always
  contain the hex CODE substring; stale lines that happen to contain
  it still parse into unreachable keys. Param serialization caches
  are keyed by object identity on objects the harness never mutates.
  Child stdout chunking preserves the cap and last-JSON-line parse.
- **`src/harness/eventLog.ts`** — no FD is held between flushes
  (Windows-delete safe). `writeGameSummary` flushes before the
  summary references the events file, so completed games are always
  complete on disk. Accepted residual: a hard-killed process loses
  ≤32KB of buffered tail (debug instrumentation only).
- **`src/harness/RealBotGame.ts`** — leader share from max tiles is
  identical (division by the same positive denominator is monotone);
  final ranks computed in one `players()` pass with identical counts.

## Additional optimizations implemented during review

Post-round-2 profiling (30 mock-league runs, ~3.0s sampled) showed:
`viewFor` 44%, GC 22%, `run` 7.8%, `decide` 2.9%, `borderingPlayers`
2.5%, `decideBoats` 2.1%, `viewerParams` 2.1%, `hostiles` 1.9%,
`maxPop` 1.1%. The review pass therefore also landed:

- Unified border+hostile list cache (one pass instead of two filters).
- Fused navy snipe/strike scan (one `players[]` pass instead of two).
- Precomputed per-viewer `allyMax`; memoized `maxPop` by (tiles, levels).
- Neighbor-scan early guards in the adapter; true-LRU refresh in
  `kinIdsOf`; NaN-faithful min/max in aggression aggregation.

Steady-state bench after the review pass: mock league ~57–85ms,
policy `decide` ×30k ~458ms (from 805ms pre-round-2), sink ~31ms —
all checksums/baselines unchanged.

## Remaining optimization backlog (researched, not implemented)

| Candidate | Est. gain | Why deferred |
| --- | --- | --- |
| Reuse `PlayerView` objects across mock ticks instead of allocating per view | largest mock win (`viewFor` 44% + most GC) | Breaks `GameView` snapshot immutability for any holder of a retained view (tests, recorders). Needs a contract change + consumer audit; not behavior-preserving by construction. |
| Persistent mock worker pool in Eval/Tune (amortize tsx startup) | large for mock-only sweeps | Architecture change: param-resolution equivalence with `BotGame.ts` must be re-proven; real-engine runs unaffected (startup ≪ sim time). Separate PR material. |
| Adapter: skip `incomingAttacks()`/`units()` scans for non-bordering players | small–medium real-adapter | View fields are consumed for non-bordering players too (navy snipe reads `incomingTroops`); zeroing them changes decisions. Would need per-field consumer proof. |
| Cache engine unit costs in `buildGameView` | small | Rejected: costs can depend on live player state. |
| Dashboard `newestFiles` stat-per-file per poll | negligible (interactive) | Already bounded (tail reads, capped sets, SSE). Name-sort is not chronology-equivalent across seeds. |
| Stream Eval cache load instead of whole-file read | startup only at 100MB+ caches | Current caches are ~hundreds of KB; skip-parse already applied. |
| Memoize `pairedStats` bootstrap across Eval batches | negligible vs sim time | Diffs change every batch; bootstrap is 4000×n simple ops and must stay deterministic. |

## PR-standard checklist (`docs/10-pr-standard.md`)

- **Functional**: typecheck + tests + smoke pass; determinism gates
  (above) green; no param/behavior changes (params.ts untouched);
  adapter guards unchanged in structure (per-action try/catch intact).
- **Safe**: no `tools/game` changes; no new shell spawns or path
  interpolation; CLI validation untouched; error results still never
  cached; no secrets/artifacts committed (`results/` untouched by
  this PR except ignored run output).
- **Efficient**: hot paths de-duplicated (lists, scans, getters,
  hashes); IO cadence unchanged except buffered event appends with
  summary-time flush; all buffers bounded (stdout cap, sink cap,
  kin cache cap, mock lobby cap unchanged).
- **Tests fast**: suite ~2s under the 10s budget; no new tests needed
  (behavior-preserving refactor pinned by existing suite + baselines).
- **Docs**: this file + `optimization-2027-01-01-r2.md`; no new knobs.
