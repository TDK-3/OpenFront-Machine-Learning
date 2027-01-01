# Reference index — where this project came from

This project is a clean-room re-implementation of the *patterns* proven by
the reference bot, with its own code, docs and training loop. Nothing here
is a copy of the reference bot's 264 kB `BotExecution.ts`; where a small
snippet is adapted verbatim (Eval/Tune/stats/proxy_fit/StandIn/setup/patch),
it is credited inline and covered by the AGPL-3.0 license in `../NOTICE`.

## Primary reference: Deeznull2/openfront-bot

- **Repo:** https://github.com/Deeznull2/openfront-bot (AGPL-3.0)
- **What it is:** a client-side code bot for OpenFront, trained by running
  many headless games on CPU and keeping only the changes that win more.
  Ships a Tampermonkey userscript that plays in the browser.
- **Pinned engine:** OpenFrontIO `v0.38.2` (commit `e836a9b05`).
  Release 0.6.3.8 targets exactly this version; the shadow engine must
  match the server version or it desyncs within seconds of spawn.

### What we took (pattern → our file)

| Reference file | Pattern | Our file |
|---|---|---|
| `setup.sh` | clone engine at pinned tag, apply patch, copy bot+harness, `npm ci` | `scripts/setup-engine.mjs` (+ `.ps1`/`.sh` wrappers; docs/11) |
| `engine-patch/autoplay.patch` | `botAutoplay` config + `autoplayExecutions()` in GameRunner | `engine-patch/autoplay.patch` (+ README) |
| `bot/BotExecution.ts` (`BotParams`, `DEFAULT_PARAMS`, `AUTOPLAY_PARAMS`, `BotExecution extends NationExecution`) | tunable params, engine adapter seam | `src/bot/params.ts`, `src/bot/BotExecution.ts` (minimal adapter; policy split into `policy/spawn/attack/economy/diplomacy/navy/nukes.ts`) |
| `bot/harness/BotGame.ts` | headless CLI: `--seed --difficulty --maxMin --params --fast --roulette --bot us --autoplay --hopeless --snapAt/--fromSnap --earlyMin/--earlyShare` | `src/harness/BotGame.ts` (same flags; mock engine, marker-gated real-engine delegation) |
| `bot/harness/Eval.mjs` | paired eval, racing, cache, branching, hopeless audit | `src/harness/Eval.mjs` (adapted; paths changed) |
| `bot/harness/Tune.mjs` | evolutionary tuner, RANGES, fitness | `src/harness/Tune.mjs` (adapted; same ranges/fitness) |
| `bot/harness/stats.mjs` | `METRICS`, `pairedStats` (bootstrap CI + sign test) | `src/harness/stats.mjs` (adapted) |
| `bot/harness/StandIn.ts` | human-type player driven by Impossible Nation AI; `view()` helper; `withDifficulty()` | `src/harness/StandIn.ts` (adapted) |
| `bot/harness/proxy_fit.py` | logistic P(win\|state) fit, CV AUC | `tools/analysis/proxy_fit.py` (adapted) |
| `userscript-source/` (`page.ts`, `shadow.ts`, `farm-plan.ts`, `ffa-claim.ts`, `hunt.ts`) | browser panel, shadow sim, XP farm plan, FFA claim | `src/browser/` (skeleton + page snippets; full shadow engine is future work — see `docs/09-roadmap.md`) |
| `results/online-ffa-mix/` (`ffa_cells*.json`) | real public-FFA (map, players, compact) mix for roulette lobbies | `config/training.online-ffa.json` + `BotGame.ts --roulette` (draws from the same idea; re-export the cells from the reference repo for the full mix) |
| `review-tools/` (replay analysis, spawn analysis, expansion sim) | offline study of replays/spawns | `tools/analysis/` (proxy_fit, analyze_runs, spawn_analysis) |
| `bot/tests/*.test.ts` | unit tests for attack sizing, caps, kin, spawns | `tests/` (node:test, mock-engine based) |

### Key ideas worth stealing (documented in docs/)

1. **Headless CPU training, LLM only plans.** Games run on CPU; an agent
   only reads results and edits the bot. Keeps token use low and makes
   every change measurable. (`docs/04-training-local.md`)
2. **Paired comparison, never raw means.** Same seeds for every param set
   (common random numbers); adopt a change only when the 95% bootstrap CI
   is above 0 (or sign-test p < 0.05). (`docs/06-evaluation.md`)
3. **Racing + cache + branching.** Drop clearly-worse sets early; cache
   every game keyed by (params, seed, flags, code hash); snapshot at
   minute M and resume with different params to remove early-game noise.
4. **Hopeless cut with audit.** Stop games that can't win (share <
   earlyShare at earlyMin); every K-th seed still plays uncut and
   `badCuts` (wins the rule would have cut) must stay 0.
5. **Stand-ins for online play.** Simulate public FFA with human-type
   players driven by the Impossible AI — train against "players" without
   playing real public games. (`docs/05-training-online.md`)
6. **Shadow engine.** Re-simulate the live game and hash-compare; the
   bot's view is only trusted while hashes match. Version must match
   the server exactly.
7. **Value proxy.** Logistic P(win | share, share/leader, players) fit
   on cached full games (CV AUC ~0.91) lets 15-minute games rank param
   sets almost as well as 75-minute games.

## Game reference: openfrontio/OpenFrontIO

- **Repo:** https://github.com/openfrontio/OpenFrontIO (AGPL-3.0)
- **Wiki:** https://openfront.miraheze.org/wiki/OpenFront.io
  (Combat, Attacking Guide, economy pages — formulas in `docs/research/`)
- **Guide:** https://openfront.fyi/guides/how-to-win-openfront/
  (archetypes: city-max vs port-max/trade — `docs/02-strategy.md`)
- **Layout (v0.38):** `packages/engine` (deterministic sim),
  `packages/engine-api` (contract), `packages/engine-lib` (map grid/rules),
  `packages/shared`, `packages/zbin`, `src/client`, `src/server`.
  Requires Node.js v24.15+ and `npm run inst` (not `npm install`).

## Snippets

`reference/snippets/` holds the small adapted snippets with attribution
headers (setup, autoplay patch explanation, Eval cache key, StandIn view,
proxy_fit). They are reference material — the live versions are in
`scripts/`, `engine-patch/` and `src/harness/`.
