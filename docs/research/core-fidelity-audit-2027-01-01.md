# Core-game fidelity audit vs OpenFront v0.38.2 (2027-01-01)

Question: after all changes, is core game functionality still 1:1 with
the original game (`tools/game` @ `e836a9b05`, the v0.38.2 pin in
`scripts/setup-engine.mjs`)?

## Verdict

**Yes — for all stock gameplay.** With autoplay/bot unused, the patched
engine produces bit-identical trajectories to a pristine v0.38.2
checkout (per-minute state fingerprints and snapshot bytes, §3). Every
deviation is opt-in and confined to bot/autoplay paths that stock games
cannot reach. The only user-visible stock difference is one extra
*disabled-by-default* toggle row in the single-player settings UI.

## 1. What differs from pristine upstream

Tracked diff in `tools/game`: **5 files, 56 insertions, 1 deletion**
(exactly `engine-patch/autoplay.patch`; `git apply --reverse --check`
passes, i.e. the applied patch round-trips to the repo patch).

| File | Change | Stock effect |
| --- | --- | --- |
| `packages/engine-api/src/Schemas.ts` (+2) | optional `botAutoplay?: boolean` in `GameConfigSchema` | none: absent in all stock configs; parsing of existing configs unchanged |
| `packages/engine/src/GameRunner.ts` (+34/−1) | import bot; `createGameRunner` calls `autoplayExecutions(...)` after `init()`; new exported helper returns `[]` unless `config.botAutoplay && gameType === Singleplayer` | none when flag absent/false or type is multiplayer. `createGameRunnerFromSnapshot` untouched (no executions added on restore) |
| `packages/engine/src/snapshot/ExecutionRegistry.ts` (+7) | register `BotExecutionSnapshot` *before* `NationExecutionSnapshot`, both named `"Nation"` | none for stock games (details §2) |
| `resources/lang/en.json` (+1) | `"bot_autoplay"` label | UI text only |
| `src/client/SinglePlayerModal.ts` (+12) | toggle state, default `false`; config spread only when true (`...(botAutoplay ? {botAutoplay:true} : {})`) | one extra settings row; default-off, stock config byte-identical |

Untracked additions (installed by setup, never upstream edits):
`packages/engine/src/execution/bot/` (14 files),
`tests/bot/` (runner/harness copies), `tests/platform/`.
Import audit inside the engine tree: only the two patched files above
reference `execution/bot` (plus `StandIn.ts` inside that dir). Installed
copies are hash-identical to repo sources (`cmp` over all `BOT_FILES`,
`StandIn.ts`, and `RealBotGame.ts` → `tests/bot/BotGame.ts`).
`BotExecution.ts` has no import-time side effects beyond definitions
(one `WeakMap`, cost tables, class/function declarations).

Callers of `createGameRunner` (`Worker.worker.ts` client+server path,
`WinnerReplay`, `SnapshotExtractor`) inherit the same gate: multiplayer
configs can never gain a `BotExecution`, even if `botAutoplay:true` is
smuggled into a config.

## 2. Snapshot registry subtlety (verified in code)

`GameSnapshot.ts` builds `execTypes = new Map(EXEC_TYPES.map(t => [t.name, t]))`
— last entry wins for duplicate keys — and restore uses
`execTypes.get(rec.t)`. Because `BotExecutionSnapshot` is inserted
*before* `NationExecutionSnapshot`, `"Nation"` resolves to the stock
`NationExecutionSnapshot` on restore (version 1). The by-prototype map
used at serialize time keeps distinct keys per class, and both report
name `"Nation"`, so the registration check passes for both classes.
Consequence: a snapshot containing a `BotExecution` restores that slot
as a plain `NationExecution` (documented in `BotExecution.ts`; the
headless runner swaps in a fresh bot). Stock games contain no
`BotExecution`, so no stock snapshot/replay is affected. The only
consumers of `EXECUTION_SNAPSHOT_TYPES` are `GameSnapshot.ts` and the
upstream `FullGameSnapshot.test.ts` (passes, §3).

## 3. Empirical proof (pristine vs patched, same probe)

Probe: `scripts/stock-fidelity-probe.ts` (stock APIs only, no bot
imports). Identical copies were run in a pristine `git archive HEAD`
extract (`npm ci --ignore-scripts --engine-strict=false`) and in the
setup-applied `tools/game`. Each minute it SHA-256-fingerprints every
player (id, smallID, type, tiles, troops, gold, alive, spawned, unit
counts per `UnitType`) plus the ordered execution-class list.

Scenario A — Oceania Compact, 100 nations + 25 tribes, Medium, 6 min
(126 players, 252 executions):

| minute | pristine == patched |
| --- | --- |
| t0 | `325793c98489…` ✓ |
| 1m | `b65c0e4ebc16…` ✓ |
| 2m | `3711d454ca44…` ✓ |
| 3m | `dabc9f367ab1…` ✓ |
| 4m | `0bc9197bc685…` ✓ |
| 5m | `da67616e6057…` ✓ |
| 6m | `46db41d5f851…` ✓ |

Execution list identical (252 entries, no `BotExecution`); final counts
identical (126 all / 124 alive / 100 nations).

Scenario B — Australia Compact, 50 + 50, Impossible: t0–4m fingerprints
identical; patched run extended to 6m for the snapshot tests below.

Snapshot cross-compatibility (scenario B):

- Patched engine restoring a *pristine* 4m snapshot resumes
  bit-identically (5m/6m hashes equal the uninterrupted patched run).
- Both engines restoring a *patched* 6m snapshot produce identical
  7m/8m hashes (`cd0a845d…` / `77f738bb…`), identical execution lists
  (205), and a **byte-identical re-snapshot** (SHA-256
  `bbb8dc5af13f…`, 62,939 bytes).

Upstream gates on the patched tree: `npm run typecheck` PASS; snapshot
suite `vitest run --project node tests/core/snapshot` — **14 files,
100 passed, 1 skipped**.

## 4. Surfaces outside `tools/game`

- **`src/browser/userscript/openfront-ml.user.js`** — panel, param
  loading (`window.__OFML_PARAMS__`), log export only. Its checkpoint
  is a wall-clock stub and "Start bot" starts logging; it does not read
  or drive the official site's engine (that is TODO item 7, still
  blocked). Zero effect on game simulation anywhere.
- **`src/browser/page.ts`** — Playwright driver for the *patched local*
  client (uses the `game_settings.bot_autoplay` toggle); cannot affect
  the stock client.
- Everything else (`src/bot`, `src/harness`, dashboard, analysis) is
  our code; it can touch the game only via the installed copies in §1.

## 5. Intentional deviations (opt-in only)

1. Single-player "Autoplay" toggle (default off) — extra UI row.
2. `botAutoplay:true` single-player configs seat one `BotExecution`
   per human (with `nationFallback`).
3. `BotExecution` snapshots restore as `NationExecution` (§2) — only
   reachable in games created under (2), which stock cannot create.
4. A patched-client build bundles the bot code (size only; no import
   side effects).

## 6. Remaining-task disposition (see TODO.md)

- **Proxy refit (TODO #1): still blocked, one floor now cleared.**
  Two fresh Medium-roulette batches with current params
  (`audit15`: 16 seeds × 20m; `audit30`: 12 seeds × 30m) moved
  fit-eligible alive@15m from 8 → **12** (floor 10 ✓), but wins_alive
  remains **0** (all 5 cached wins end <15m, Oceania compact).
  `pwin15` weights therefore stay unchanged — fitting on an
  all-negative class (CV AUC 0.0 among alive) would be meaningless.
  Next step is policy work (spawn/early-defense + late-game closing on
  roulette lobbies), not more same-policy games.
- **Browser items (TODO #6/#7): still blocked.** Re-checked
  2027-01-01: no browser binary (`chromium`/`firefox`/Playwright cache
  all absent) and browser CDNs remain off the network allowlist.
- **Optimization backlog** (`optimization-r2-review.md`): PlayerView
  reuse, persistent mock worker pool, adapter scan narrowing — each
  deferred there with a concrete reason (contract break / architecture
  change / consumer-proof needed); none blocks correctness.

## 7. Reproduce

```bash
node scripts/setup-engine.mjs            # patched tree (tools/game)
mkdir /tmp/stocktest && git -C tools/game archive HEAD | tar -x -C /tmp/stocktest
(cd /tmp/stocktest && npm ci --ignore-scripts --engine-strict=false)
cp scripts/stock-fidelity-probe.ts /tmp/stocktest/stockprobe.ts
cp scripts/stock-fidelity-probe.ts tools/game/stockprobe.ts
(cd /tmp/stocktest && node --import tsx stockprobe.ts --seed stockA --map Oceania --compact --players 100 --bots 25 --difficulty Medium --maxMin 6)
(cd tools/game && node --import tsx stockprobe.ts --seed stockA --map Oceania --compact --players 100 --bots 25 --difficulty Medium --maxMin 6)
# compare the "hashes" objects; delete stockprobe.ts afterwards
python3 tools/analysis/proxy_fit.py results/games_cache.jsonl 15
```
