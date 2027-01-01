# 09 — Roadmap

## Done (this version)

- [x] Bot brain: spawn / attack / economy / diplomacy / navy / nukes
      (`src/bot/`), engine-agnostic policy + `BotExecution` adapter.
- [x] Training loop: `BotGame` / `Eval` (paired, racing, cache,
      branching, hopeless audit) / `Tune` (evolutionary) / `stats`
      (bootstrap CI + sign test) / `StandIn`.
- [x] Mock engine for CI/smoke; 79 unit tests (time-budgeted runner,
      fails on overrun); `tsc` clean.
- [x] PR standard (`docs/10-pr-standard.md`): functional/safe/efficient
      gates for every PR, enforced by CI + the test time budget.
- [x] Windows-first platform layer (`docs/11-platforms.md`): single
      `src/platform/` seam, PowerShell/cmd wrappers over shared Node
      cores, Linux/macOS `.sh` wrappers, Windows+Ubuntu CI matrix.
- [x] QoL/debugging: leveled logging, per-game event streams +
      aggression/win-loss analysis (`src/bot/events.ts`), live tracking
      dashboard (`src/dashboard/`, docs/12); near-term queue in `TODO.md`.
- [x] Browser skeleton: userscript panel + log export + page snippets.
- [x] Analysis: `proxy_fit.py`, `analyze_runs.py`, `spawn_analysis.py`.
- [x] Docs + research (`docs/`, `docs/research/`), reference index,
      configs, scripts, autoplay patch.

## Next (in priority order)

1. **Verify the real-engine adapter.** Run `setup-engine.mjs`, then
   `npx tsc --noEmit` in `tools/game`; fix any v0.38.2 API drift in
   `BotExecution.ts` only. Run one headless game
   (`--seed s1 --roulette --bot us --autoplay`) and confirm the JSON
   result + hash sync.
2. **Full shadow engine in the userscript** (port the pattern from
   `userscript-source/src/shadow.ts`): re-simulate + hash-compare,
   stop the bot on desync. Without it, browser play is untrusted.
   **Headless stage done 2027-01-01:** `ShadowCheck.mjs`
   snap→restore→continue vs uninterrupted diverges 0.006–0.027 final
   share (outcomes match) — quantified tolerance in
   `docs/research/real-engine-tune1.md`. Browser port still needs a
   live page to validate against.
3. **Full online-FFA mix:** copy `ffa_cells_v035.json` from the
   reference repo into `config/`; make `--roulette` draw from it
   (map, players, compact) instead of the built-in list.
   **Synthetic fallback done 2027-01-01:** `config/ffa_cells.json`
   (1,232 cells from the engine map list, labelled synthetic) +
   shared `src/harness/roulette.ts` draw with inline fallback
   (see `docs/research/real-engine-tune1.md`).
4. **First real training runs:** local Impossible eval (64 seeds,
   phaseFit) → tune (10 gens) → online-FFA eval (fit) → refit
   `proxy_fit.py` on the cache. Record results in `docs/research/`.
   **First bounded cycle done 2027-01-01** (Medium, 3-gen tune +
   adoption-check paired eval): candidate **rejected** (CI crossed
 0); proxy refit blocked on corpus (0 alive@15m, 2 wins). See
   `docs/research/real-engine-tune1.md`. Larger/longer cycles remain.
5. **Replay-driven knowledge:** port the reference `review-tools/`
   pattern (spawn atlas, expansion sim, tactic checks) to study real
   replays and extract new params (e.g. Big Mama feints, boat
   stacking, navyFreeze tuning). **First increment done 2027-01-01:**
   `tools/analysis/review_tools.py` mines `results/logs/*.events.jsonl`
   into per-game features + outcome-bucket comparisons + findings
   (stall/idle-gold, dogpile census, multi-front provocation, nuke
   conversion deltas, diplomacy waste, boat cadence); first pass
   validated the hand forensics and found routine zero-conversion
   counter-nuke exchanges — see `docs/research/review-tools1.md`.
   Spawn atlas + expansion sim need a bigger `--events` corpus
   (reference repo itself was unreachable: API 404).
6. **Value net / RL:** replace the logistic proxy with a learned
   value function over richer state (borders, income, nuke armament);
   consider a small policy net over the same `GameView`. The
   `GameView`/`Action` seam already supports this — the policy becomes
   one implementation of `decide(view)`.
   **Instrumentation increment done 2027-01-01:** `BotGame
   --recordViews` sampled-feature JSONL (both engines, pure-read) +
   `proxy_fit.py --views` per-minute-bucket fits with sufficiency
   floors. Net itself still gated on params settling.
7. **Team games:** finish `teamSpawn` ring logic in the adapter — **done 2027-01-01** (`resolveTeamRingTile` + anchor-wait/`teamLead` in `BotExecution`, kin/focus in the policy; see TODO.md)
   (currently policy-side only).
8. **Real-engine BotGame runner:** port a genuine headless runner
   (the reference `bot/harness/BotGame.ts` pattern) that plays on the
   real engine via `BotExecution`, installs the `OFML_REAL_RUNNER`
   marker `src/harness/BotGame.ts` delegation keys on, and makes
   `--fromSnap` branching real. Until then `setup-engine.mjs` installs
   the mock BotGame into `tests/bot/` and the adapter is verified by
   typecheck only. (CI itself is done: `.github/workflows/ci.yml`.)

## Non-goals

- Playing real public games without disclosure (see
  `05-training-online.md` § Ethics).
- Vendoring the engine or the reference bot's code.
- A neural net before the param policy is tuned — params first,
  learning second.
