# AGENTS.md — for AI models working on this repo

Read this first. It is the contract for how to change the bot without
breaking training.

## What this repo is

A trainable OpenFront.io bot. The bot is **parameters + policy**, not a
neural net (yet — see `docs/09-roadmap.md`). Training = run headless games
on CPU, compare param sets on shared seeds, keep what wins more.

## Where things live

- Bot brain: `src/bot/` — `params.ts` (all knobs), `policy.ts`
  (orchestrator), one file per concern (`spawn/attack/economy/diplomacy/
  navy/nukes.ts`), `types.ts` (GameView/Action seam), `BotExecution.ts`
  (real-engine adapter — the ONLY file that knows engine internals).
- Training: `src/harness/` — `BotGame.ts` (single game CLI),
  `Eval.mjs` (paired eval), `Tune.mjs` (evolutionary tuner),
  `stats.mjs` (metrics + pairedStats), `StandIn.ts`, `mockEngine.ts`.
- Browser: `src/browser/` (userscript + page snippets).
- Analysis: `tools/analysis/*.py` (pure stdlib).
- Docs: `docs/` — start at `00-overview.md`; research in `docs/research/`.
- Reference: `reference/REFERENCE_INDEX.md` — what was adapted from
  Deeznull2/openfront-bot (AGPL-3.0). Credit adaptations inline.

## Rules

1. **Never touch the policy from the adapter.** `BotExecution.ts` only
   builds a `GameView` and executes `Action`s. All decisions live in
   `policy.ts` + concern files, which are engine-agnostic and unit-tested.
2. **New knobs go in `params.ts`** (interface + DEFAULT + docs in
   `docs/07-bot-parameters.md`). If it should be tunable, add it to
   `PARAM_RANGES` + `Tune.mjs` RANGES. Unknown keys must throw
   (`validateParams`).
3. **Determinism:** the policy is pure (same view + params → same
   actions). Randomness lives in adapters. Paired eval depends on it.
4. **Adoption rule:** a param change is adopted only when paired eval
   shows the 95% bootstrap CI above 0 (or sign-test p < 0.05) on shared
   seeds. Never adopt on raw means. See `docs/06-evaluation.md`.
5. **Mock ≠ real.** `mockEngine.ts` is for CI/smoke. Win rates there do
   not transfer. Real training needs `scripts/setup-engine.mjs`
   (OpenFrontIO v0.38.2). Say which engine a result came from.
6. **Engine pin:** v0.38.2. The shadow engine must match the server
   version exactly or it desyncs in seconds. Bumping the pin means
   updating `DEFAULT_COMMIT` in `scripts/setup-engine.mjs` (the single
   source — wrappers delegate to it), `BotExecution.ts` header, and
   `engine-patch/README.md` together.
7. **Tests:** `npm test` (node:test via tsx, wall-clock budgeted by
   `scripts/run-tests.mjs` — overruns FAIL) and `npm run typecheck`
   must pass. Add a test for every new policy behavior and a regression
   test for every bug fix. Tests must be fast: no network, no engine
   checkout, mock games ≤ ~12 game-minutes. See the PR standard,
   `docs/10-pr-standard.md` — it is the bar for every PR.
8. **Results are gitignored** (`results/*.jsonl`, cache, snaps). Never
   commit them. Commit configs (`config/*.json`) and docs.
9. **PR standard:** every PR must be functional, safe, and efficient —
   gates, input validation, hot-path discipline, test-speed budget, and
   docs/provenance rules are in `docs/10-pr-standard.md` (checklist in
   `.github/pull_request_template.md`). Do not weaken the test budget
   or skip a gate without written justification there.
10. **Platforms (Windows-first):** the bot/game core (`src/bot/`) is
    platform-agnostic and must never import the platform layer. ALL
    host-OS differences (Python resolution, npm invocation, job counts,
    process killing, wrapper scripts) live in `src/platform/platform.mjs`
    behind its documented overrides (`OFML_PLATFORM`, `OFML_PYTHON`,
    `OFML_JOBS`). New OS-specific behavior goes there + thin
    `.ps1`/`.sh` wrappers over a Node core in `scripts/` — never as
    duplicated logic. See `docs/11-platforms.md`.
11. **Logging/events:** stdout is machine-readable only (BotGame JSON
    line, Eval/Tune summaries) — human logs go to stderr via
    `src/harness/log.mjs` (levels: error/warn/info/debug/trace,
    `OFML_LOG_LEVEL`). Game actions/events flow through the pure
    `EventSink` seam in `src/bot/events.ts`; adapters record, the
    harness persists (`eventLog.ts`). The dashboard
    (`src/dashboard/`) is read-only and localhost-by-default — never
    add write endpoints or non-localhost binding without updating
    `docs/12-logging-dashboard.md`. See `TODO.md` for the next-update queue.
12. **Ethics:** do not add code that plays real public games without
   disclosure, bypasses anti-bot checks, or fakes input. Stand-in
   simulation (`--roulette --bot us`) is the sanctioned way to train
   "vs players". See `src/browser/README.md`.

## Commands

```powershell
# Windows (primary) — PowerShell; Linux/macOS: same npm/node commands
npm test && npm run typecheck
npm run smoke                       # or .\scripts\smoke.ps1 (bash: ./scripts/smoke.sh)
node --import tsx src/harness/BotGame.ts --seed s1 --maxMin 10 --fast
node src/harness/Eval.mjs --seeds 12 --maxMin 30 --sets '[{},{"trigger":0.7}]'
node src/harness/Tune.mjs --name imp1 --gens 10 --pop 12 --seeds 4 --maxMin 45
npm run analyze -- results/eval_local.jsonl
.\scripts\dashboard.ps1    # tracking UI at http://127.0.0.1:4173 (docs/12)
```
