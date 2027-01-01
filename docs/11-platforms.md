# 11 — Platforms (Windows primary, Linux/macOS supported)

This project is developed **Windows-first**: the primary developer
experience is PowerShell on Windows, and Windows is a first-class CI
target. Linux (and macOS) are fully supported. The game/bot core runs
identically everywhere — only the thin host-interaction layer differs
per machine.

## The rule

> **Core code is platform-agnostic. System-coupled code lives in exactly
> one place and is switched per machine there.**

| Layer | Files | Platform knowledge |
|---|---|---|
| Bot brain | `src/bot/*.ts` (policy, params, adapter) | **None.** No `process.platform`, no Node OS APIs, no imports from the platform layer (enforced by a test in `tests/platform.test.ts`). Runs in browser, engine, and headless alike. |
| Mock engine / harness logic | `src/harness/mockEngine.ts`, `stats.mjs` | None beyond Node itself (paths via `node:path`, RNG via seed) |
| Host layer | `src/platform/platform.mjs`, `src/harness/{BotGame,Eval,Tune}`, `scripts/*.mjs` | All of it — interpreters, processes, job counts, npm/git invocation |
| Entry points | `scripts/*.{ps1,cmd,sh}` | Shell syntax only; every wrapper delegates to the same Node core |

## The platform seam: `src/platform/platform.mjs`

One module owns every OS difference. Nothing else in the repo branches
on `process.platform` (grep for it — only this file and its tests do).

| Concern | Windows | Linux / macOS | API |
|---|---|---|---|
| Python | `py -3` → `python` → `python3` | `python3` → `python` | `resolvePythonCommand()`, `pythonCandidates()` |
| npm/npx | `node <npm-cli.js>` (no `.cmd` shell spawn) | `node <npm-cli.js>` | `npmSpawnSpec()`, `npxSpawnSpec()` |
| Parallel jobs | CPUs − 2, capped (laptop-safe) | same | `defaultJobs()`, `capJobs()` |
| Killing timed-out games | `SIGKILL` (TerminateProcess) | `SIGKILL` | `killChild()` |
| No console flash for children | `windowsHide: true` | no-op | `childSpawnOptions()` |
| Task wrappers | `scripts/<task>.ps1` (+ `.cmd`) | `scripts/<task>.sh` | `wrapperScript()`, `wrapperInvocation()` |
| git missing hint | Git for Windows | package manager | `gitHint()` |

### Per-machine overrides (the "switch")

No code edit is ever needed to move between machines:

```text
OFML_PLATFORM   windows | linux | darwin | macos   force OS detection
OFML_PYTHON     /full/path/to/python[.exe]         preferred interpreter
OFML_JOBS       8                                  cap parallel games
OFML_TEST_BUDGET_MS  10000                         test-suite time budget
```

PowerShell: `$env:OFML_JOBS = 8` · bash: `OFML_JOBS=8 npm run train:local`.

### Adding a platform

1. Add/adjust its row in `PLATFORMS` in `src/platform/platform.mjs`.
2. Add thin wrappers `scripts/<task>.ps1` / `.sh` that only preflight
   Node and delegate to `scripts/<task>.mjs` (copy an existing pair).
3. Add the OS to the CI matrix (`.github/workflows/ci.yml`).
4. Extend `tests/platform.test.ts` with the new row's pure-logic cases
   (they run on every host via injected platform values).

## Entry points (same task, every OS)

| Task | Windows (primary) | Linux/macOS | Any OS (npm) |
|---|---|---|---|
| Smoke | `.\scripts\smoke.ps1` or double-click `smoke.cmd` | `./scripts/smoke.sh` | `npm run smoke` |
| Engine setup | `.\scripts\setup-engine.ps1` | `bash scripts/setup-engine.sh` | `npm run setup-engine` |
| Train vs bots | `.\scripts\run-local-training.ps1` | `bash scripts/run-local-training.sh` | `npm run train:local` |
| Train vs players | `.\scripts\run-online-ffa-training.ps1` | `bash scripts/run-online-ffa-training.sh` | `npm run train:online` |
| Analysis | `npm run analyze -- results/eval_local.jsonl` | same | `node scripts/run-python.mjs <script.py> [...]` |

All wrappers are **thin**: they check Node exists and exec the shared
Node core (`scripts/*.mjs`). Logic lives exactly once, in JavaScript
that runs identically on every OS. The engine-version pin lives only
in `scripts/setup-engine.mjs` (`DEFAULT_COMMIT`).

`.cmd` files are double-click helpers: they run the `.ps1` via
`powershell -ExecutionPolicy Bypass` and pause on failure so the error
stays readable.

## Requirements per OS

**Windows (primary)**
- Node.js ≥ 20 (nodejs.org installer; puts `node`/`npm` on PATH)
- Git for Windows (https://git-scm.com/download/win) — for engine setup
- Python 3 from python.org (includes the `py -3` launcher). **Avoid the
  Microsoft Store `python3` stub** — it opens the Store instead of
  running; the resolver probes candidates and skips stubs automatically,
  but a real install is the fix.
- PowerShell 5.1+ (built in). If script execution is blocked:
  `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once, or just
  use the `.cmd` double-click wrappers.
- Long paths: the `tools/game` clone has deep paths. If you hit
  `The specified path is too long`, enable long paths
  (gpedit → Computer Configuration → Administrative Templates → System →
  Filesystem → *Enable Win32 long paths*) or clone into a short path.

**Linux / macOS**
- Node.js ≥ 20, Git, Python 3 (`python3`), bash (for the `.sh` wrappers;
  the `.mjs` cores and npm scripts need only Node).

## Diagnostics

```bash
node scripts/run-python.mjs --list     # shows platform + Python resolution
node scripts/setup-engine.mjs --dry-run # shows the setup plan for this OS
OFML_PLATFORM=windows node scripts/run-python.mjs --list  # simulate Windows resolution anywhere
```

CI runs the full gate suite on **both** `windows-latest` and
`ubuntu-latest` (`.github/workflows/ci.yml`), so a Windows regression
fails the build even if the change was authored on Linux.
