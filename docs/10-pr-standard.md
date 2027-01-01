# 10 — PR standard (functional · safe · efficient)

Every PR — human or AI-authored — must meet this standard. It is the
bar set by the full-codebase audit that introduced this document; a PR
that weakens it (e.g. by raising the test budget or skipping a check)
must justify that change explicitly in the PR description.

## The four gates (must pass locally before requesting review)

```powershell
npm test               # unit suite, wall-clock budgeted (see below)
npm run typecheck      # tsc --noEmit, strict
npm run smoke          # one mock game + tiny paired eval + analysis (any OS)
node --check src/browser/userscript/openfront-ml.user.js  # if touched
```

CI (`.github/workflows/ci.yml`) runs the same gates on every PR.

## 1. Functional

- New policy behavior ships with a unit test in `tests/` that pins the
  behavior (not just "does not throw"). Bug fixes ship with a regression
  test that fails on the old code.
- Determinism is sacred: the policy stays pure (`GameView + params →
  Actions`); randomness lives only in adapters, keyed by seed. Mock-engine
  "nature" randomness must not consume the shared sim RNG mid-game —
  paired eval on shared seeds depends on it.
- One tick's actions never overspend `troopsHome` (counters, boats, main
  attack, dump, doomsday all draw from the single policy budget).
- Adapters (`BotExecution.ts`, mock engine) guard every engine call:
  targets can die between view and execution; a rejected order must not
  throw out of `tick()` or abort the remaining actions.
- Params changes follow `AGENTS.md` rule 2 and the adoption rule
  (paired eval, CI > 0). Unknown/invalid params fail fast at validation
  boundaries (CLI, constructors), never degrade to NaN mid-game.
- State which engine a result came from (mock vs real). Mock win rates
  do not transfer.

## 2. Safe

- No secrets, tokens, or credentials in code, configs, or results.
  `results/` stays gitignored; never commit run artifacts.
- All CLI boundaries validate inputs and exit `2` with a clear message:
  numeric ranges (`--maxMin`, `--seeds`, `--jobs`, …), JSON shapes
  (`--sets`, `--params`, `--fixed`), and file-name stems (`--tag`,
  `--name`) that are interpolated into paths. No unvalidated value may
  reach a filesystem path, a spawned process argument in shell form, or
  a cache key.
- Child processes are spawned with argument arrays (never a shell string)
  and stdout/stderr are always drained or capped so a chatty child cannot
  deadlock on a full pipe. Long-running children support `--timeoutMs`.
- Infrastructure failures (`outcome: "error"`) are never cached as
  results — transient errors must be retryable on resume.
- Browser code never fabricates input or bypasses site checks
  (`AGENTS.md` rule 9). The userscript's `innerHTML` carries only static
  strings — keep it that way (no interpolated data).

## 3. Efficient

- Hot paths (per-tick policy/adapter/mock loops) avoid repeated sorting,
  filtering, and per-player recomputation: hoist totals, compute
  border/hostile lists once per tick, gate decisions by `params.rate` /
  `snipeEvery` / `pirateEvery` instead of deciding every tick.
- Growth/IO work runs at its natural cadence (e.g. per-second, not
  per-tick) when the dynamics are unchanged.
- Analysis code avoids quadratic algorithms on unbounded inputs
  (proxy-fit AUC is rank-based O(n log n)).
- Bounded everything: capped stdout buffers, capped mock lobby size
  (`MAX_MOCK_PLAYERS`), capped bootstrap work per paired comparison.

## 4. Tests must be fast — and fail when they are not

`npm test` runs `scripts/run-tests.mjs`, which enforces a wall-clock
budget (default **10 s**, `OFML_TEST_BUDGET_MS` to override locally):

- Suite overruns the budget → the runner kills it and exits non-zero.
- The budget is ~10× the current ~1 s baseline: generous for slow CI,
  tight enough to catch accidental full-game simulations, network waits,
  or unbounded loops in unit tests.
- Raising the default budget requires a written justification here.
- Tests must be self-contained: no network, no engine checkout, no
  ordering dependence; temp files under `os.tmpdir()` and cleaned up.
- Prefer many small pure-function tests over few end-to-end ones. A mock
  game in a test stays ≤ ~12 game-minutes.

## 5. Documentation & provenance

- New knobs: `params.ts` + `docs/07-bot-parameters.md` + ranges in
  `Tune.mjs` if tunable. New behavior: relevant `docs/` page updated.
- Adapted code keeps its attribution inline (AGPL-3.0; see `NOTICE` and
  `reference/REFERENCE_INDEX.md`).
- PR description states: what changed, which gates were run and their
  results (test count + time, typecheck, smoke), and — for training-affecting
  changes — paired-eval evidence or "mock-only, no adoption claim".

## Checklist (also in `.github/pull_request_template.md`)

- [ ] `npm test` passes within budget; new behavior has tests
- [ ] `npm run typecheck` clean
- [ ] `npm run smoke` OK (or N/A with reason)
- [ ] No new platform-coupled code outside `src/platform/`; wrappers stay thin (docs/11)
- [ ] Logs/events never touch stdout's JSON contract; dashboard stays read-only + localhost-default (docs/12)
- [ ] No secrets / results committed; inputs validated at boundaries
- [ ] Hot paths not slowed down (no per-tick waste added)
- [ ] Docs updated (params/architecture/training as applicable)
- [ ] Engine provenance stated for any reported numbers
