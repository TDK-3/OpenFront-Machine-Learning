# 03 — Architecture

## Diagram

```
┌──────────────────────────────────────────────────────────────┐
│  TRAINING (CPU)                                              │
│  Eval.mjs ──spawns──► BotGame.ts ──► MockEngine (CI)         │
│     │                      │          or Real Engine (tools/ │
│     │                      │          game, via setup)      │
│     │                      ▼                                │
│     │                 BotPolicy.decide(view) ──► Actions    │
│     │                      ▲                                │
│  Tune.mjs ──evolves params─┘                                │
│  stats.mjs (pairedStats, METRICS)                           │
│  results/games_cache.jsonl (every game, keyed by code hash) │
└──────────────────────────────────────────────────────────────┘
┌──────────────────────────────────────────────────────────────┐
│  BROWSER (openfront.io / local dev server)                   │
│  userscript panel ──► BotExecution (same policy)             │
│  shadow engine: re-simulate + hash-compare (sync check)      │
│  per-game log export ──► tools/analysis/*.py                 │
└──────────────────────────────────────────────────────────────┘
```

## The seam: GameView + Action

The bot brain never touches engine internals. It reads a `GameView`
snapshot (`src/bot/types.ts`) and returns `Action`s. Two adapters feed
it:

| Adapter | File | Used for |
|---|---|---|
| Real engine | `src/bot/BotExecution.ts` | `tools/game` headless + browser userscript |
| Mock engine | `src/harness/mockEngine.ts` | CI, smoke, fast iteration (no download) |

That seam is what makes the policy unit-testable (`tests/bot.test.ts`
builds `GameView`s by hand) and the training loop runnable without a
1 GB checkout. **Rule: all decisions in the policy; the adapter only
translates.** See `AGENTS.md` rule 1.

## BotExecution (real-engine adapter)

`BotExecution extends NationExecution` (the game's Impossible AI) and
delegates every decision to `BotPolicy`. One `tick()` = build view →
`decide()` → execute actions (`spawn/attack/boat/build/ally*/nuke`).
`buildGameView()` is the only place that knows engine internals.

**Engine pin: OpenFrontIO v0.38.2** (commit `e836a9b05`), the version
the reference bot's 0.6.3.8 release targets. The shadow engine
re-simulates the game and compares hashes, so the bot **must** run the
same version as the server — a version gap desyncs within seconds of
the spawn phase.

**Verification status:** in this repo the adapter type-checks against
stubs (`src/bot/engine-stubs.d.ts`, `src/NationExecution.ts`). After
`scripts/setup-engine.mjs`, run `npx tsc --noEmit` inside `tools/game`
to verify against the real engine. If the engine renames a hook, the
fix is local to `BotExecution.ts` — the policy never changes.

## Autoplay patch

`engine-patch/autoplay.patch` adds a `botAutoplay` config flag: in
singleplayer, the engine spawns a `BotExecution` (with
`AUTOPLAY_PARAMS`) for each human player. That is how the bot plays
the human slot headlessly (`--autoplay`) and in the browser. See
`engine-patch/README.md`.

## Platform layer (Windows-first, portable core)

`src/platform/platform.mjs` is the single seam between the repo and the
host OS — Python/npx resolution, parallel-job defaults, child-process
killing, task-wrapper selection. The bot core (`src/bot/`) never imports
it (test-enforced purity); only host-side harness runners and
`scripts/*.mjs` do. Per-machine switching is via env overrides
(`OFML_PLATFORM`, `OFML_PYTHON`, `OFML_JOBS`), never code edits.
Full design: `docs/11-platforms.md`.

## Harness

- `BotGame.ts` — single-game CLI. Flags mirror the reference harness
  (`--seed --difficulty --maxMin --params --fast --roulette --bot us
  --autoplay --hopeless --snapAt/--fromSnap --earlyMin/--earlyShare`).
  Prints one JSON line on stdout; Eval/Tune parse the last `{` line.
  It delegates to a real-engine BotGame only when one is actually
  installed and marked (`tools/game/tests/bot/OFML_REAL_RUNNER`);
  `setup-engine.mjs` currently copies this mock BotGame into
  `tests/bot/` (no marker), so delegation stays off and the mock runs.
  A real runner is future work — see `docs/09-roadmap.md`. (Set
  `OFML_USE_MOCK=1` to force the mock even if a marker appears.)
- `Eval.mjs` — paired eval with racing, cache, branching, hopeless
  audit. `Tune.mjs` — evolutionary tuner. `stats.mjs` — metrics +
  pairedStats. `StandIn.ts` — online-human stand-in.
- `mockEngine.ts` — deterministic grid sim implementing the troop/max
  formulas with simplified combat. **Not the real engine.**
- `log.mjs` — leveled stderr logging (`OFML_LOG_LEVEL`); `live.mjs` —
  atomic `results/live/status.json` for the dashboard; `eventLog.ts` —
  per-game event files + win/loss summaries under `results/logs/`.
- `src/dashboard/` — read-only tracking UI server + store (dark mode,
  mobile-responsive, localhost default). See `docs/12-logging-dashboard.md`.

## Data flow (one game)

```
seed ──► BotGame ──► Mock/Real engine ──► GameView (per decision tick)
                                                    │
                                              BotPolicy.decide
                                                    │
                                              Actions ──► engine applies
                                                    │
result JSON {outcome, finalShare, maxShare, finalRank, checkpoints,
             deathMin, hopelessAt, lobby, params}
                                                    │
                              Eval/Tune ──► results/*.jsonl + games_cache
                                                    │
                              analyze_runs.py / proxy_fit.py ──► adopt / refit
```

## Why TypeScript + Python?

- **TypeScript/Node** for the bot + harness: the engine is TypeScript,
  so the adapter is native and `tsx` runs the harness with zero build.
- **Python (stdlib only)** for analysis: `proxy_fit.py` (logistic fit),
  `analyze_runs.py`, `spawn_analysis.py` — no pandas/numpy needed, so
  analysis works anywhere Python 3 exists.
