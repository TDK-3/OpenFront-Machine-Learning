# OpenFront Machine Learning

A trainable bot for [OpenFront.io](https://openfront.io/) — designed to learn
how to win (first to **>80% of the land**) against bots *and* against
players, and to keep getting better at it. The project is built around one
idea, proven by the reference bot
([Deeznull2/openfront-bot](https://github.com/Deeznull2/openfront-bot)):

> **Run many headless games on CPU, keep only the changes that win more.**
> The bot is a set of tunable parameters; training is paired evaluation +
> evolutionary tuning; every change is adopted only when it measurably
> wins more on the same seeds.

## Quickstart

**Windows-first** (PowerShell); Linux/macOS equivalent commands in
`docs/11-platforms.md` — the Node/npm entry points below work on every OS.

```powershell
npm install            # tsx + typescript only (Node >= 20)
npm test               # 79 unit tests, time-budgeted (fails if abnormally slow)
npm run typecheck      # tsc --noEmit
npm run smoke          # one headless game + tiny paired eval (mock engine, no download)
```

Linux/macOS: same `npm` commands; `./scripts/smoke.sh` instead of the
`.ps1` wrappers.

Train against bots (mock engine — instant, for iteration):

```bash
node --import tsx src/harness/BotGame.ts --seed s1 --difficulty Impossible --maxMin 10 --fast
node src/harness/Eval.mjs --seeds 12 --maxMin 30 --sets '[{},{"trigger":0.7,"defK":0.75}]'
node src/harness/Tune.mjs --name imp1 --gens 10 --pop 12 --seeds 4 --maxMin 45
```

Train against the **real engine** (OpenFrontIO v0.38.2, ~1 GB checkout):

```powershell
.\scripts\setup-engine.ps1   # clones engine, applies autoplay patch, copies bot+harness
cd tools\game; npx tsc --noEmit   # verify the adapter against the real engine API
```
(Linux/macOS: `bash scripts/setup-engine.sh` — same Node core underneath.)

(A genuine real-engine headless BotGame runner is future work — see
`docs/09-roadmap.md`. Until it lands, headless training runs on the mock
engine and the adapter is verified by typecheck inside `tools/game`.)

Watch training live (dark-mode dashboard, desktop + mobile):

```powershell
.\scripts\dashboard.ps1   # http://127.0.0.1:4173 — or: npm run dashboard
```

Train against **players** (stand-in simulation — no real public games):

```powershell
.\scripts\run-online-ffa-training.ps1 -Seeds 64 -MaxMin 75
# or play in a browser: install src/browser/userscript/openfront-ml.user.js in Tampermonkey
```

## Layout

```
src/bot/        the bot brain (engine-agnostic policy + engine adapter)
  params.ts     every tunable knob (BotParams, DEFAULT/AUTOPLAY, ranges)
  policy.ts     orchestrator: one decide(view) -> actions per tick
  spawn/attack/economy/diplomacy/navy/nukes.ts   one concern per file
  BotExecution.ts  real-engine adapter (extends NationExecution, v0.38.2)
  types.ts      GameView + Action vocabulary (the seam)
src/harness/    training loop
  BotGame.ts    headless single-game CLI (same flags as the reference bot)
  Eval.mjs      paired eval: racing, cache, branching, hopeless audit
  Tune.mjs      evolutionary tuner (same ranges/fitness as reference)
  stats.mjs     metrics + pairedStats (bootstrap CI + sign test)
  StandIn.ts    online-human stand-in (Impossible AI, human rules)
  mockEngine.ts deterministic mock simulator (CI/smoke; NOT the real engine)
src/browser/    userscript panel + page-interaction snippets (openfront.io)
src/dashboard/  live tracking UI (read-only server + store; docs/12)
src/harness/log.mjs + live.mjs + eventLog.ts  leveled logging, live status, per-game event logs
tools/analysis/ proxy_fit.py (P(win|state)), analyze_runs.py, spawn_analysis.py
config/         bot-params + training configs (local vs online-FFA)
scripts/        .ps1/.cmd (Windows) + .sh (POSIX) wrappers over shared Node cores (*.mjs)
src/platform/   the ONE platform seam: Python/npm/jobs/process rules per OS (docs/11)
engine-patch/   autoplay.patch (bot plays the human slot in solo games)
reference/      REFERENCE_INDEX.md — what was taken from openfront-bot, with links
docs/           research + strategy + architecture + training + evaluation
tests/          node:test suites (79 tests, budgeted — see docs/10-pr-standard.md; platform rules in docs/11)
results/        eval/tune outputs + games cache (gitignored)
```

## How it learns

1. **Local (vs bots):** headless games vs Impossible nations on real maps.
   Paired eval on shared seeds → adopt only if the 95% CI is above 0.
   Evolutionary tuning over ~20 params. Branching snapshots remove
   early-game noise from late-game tests.
2. **Online (vs players):** public-FFA lobbies simulated with *stand-ins*
   (human-type players driven by the Impossible AI) drawn from the real
   online map/player mix (`--roulette --bot us`). A value proxy
   (logistic P(win | 15-min state), CV AUC ~0.91) lets short games rank
   param sets. Browser play uses the same `BotExecution` via a
   Tampermonkey userscript + shadow-engine sync check.

See `docs/04-training-local.md`, `docs/05-training-online.md` and
`docs/06-evaluation.md`.

## Status

- ✅ Bot brain (spawn/attack/economy/diplomacy/navy/nukes), mock engine,
  BotGame/Eval/Tune/stats/StandIn, userscript skeleton, analysis tools,
  tests, docs + research.
- ⚠️ Real-engine adapter (`BotExecution.ts`) is written against the
  v0.38.2 API and verified by `tsc` only via stubs here — run
  `setup-engine.ps1` + `tsc --noEmit` inside `tools/game` to verify
  against the real engine (see `docs/03-architecture.md`).
- 🔜 Full shadow engine in the userscript, RL/value-net training,
  replay-driven knowledge extraction (`docs/09-roadmap.md`).

## License

AGPL-3.0. The OpenFront engine is AGPL-3.0 (openfrontio/OpenFrontIO) and
the reference bot is AGPL-3.0 (Deeznull2/openfront-bot) — see `NOTICE`.
Automating public games may violate openfront.io's terms; see
`src/browser/README.md` § Ethics.
