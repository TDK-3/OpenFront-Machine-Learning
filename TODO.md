# TODO — next updates

Running list for the next update(s). Shipped QoL work (leveled logging,
event/loss logging, tracking dashboard) is in `docs/12-logging-dashboard.md`;
the long-range list lives in `docs/09-roadmap.md`. This file is the
near-term, actionable queue.

## Bots vs bots in a locally hosted game (investigate first)

Goal: our bot(s) play **each other** (different param sets) in one local
game — self-play leagues are the fastest way to find counters and to
train vs player-like aggression without waiting for online data.

Options to evaluate, in the order we'd try them:

- [x] **Mock-engine multi-policy league (shipped 2027-01-01).**
      `runMockLeague(seed, paramSets, maxMin)`: N policy bots in one mock
      game, per-bot placements, events under `league-<i>` actors;
      `BotGame --league` uses it when no engine checkout is present, and
      `Eval.mjs --league '[...]'` aggregates placements over seeds on
      either engine. Solo mock results are bit-identical to before
      (verified seed-by-seed). Mock fidelity caveat unchanged.
- [x] **Real-engine multi-bot game (shipped 2027-01-01).**
      `BotGame.ts --league '[{...},{...}]'` seats 1–16 `BotExecution`s
      with distinct params in one real-engine solo game
      (`src/harness/RealBotGame.ts`, `engine:"real-v0.38.2"`, per-bot
      placements + event logs). First league recorded in
      `docs/research/real-engine-eval.md`. League training cycles
      shipped: `Eval.mjs --league '[...]'` round-robin aggregation
      (tag `reallgcycle` recorded in the research doc).
- [ ] **Local dev-server browser bots.** Run the local OpenFront dev
      server and drive 2+ browser tabs/userscripts (one param set per
      tab). Pros: exercises the real client path. Cons: slowest,
      flakiest, hardest to automate — only worth it to validate the
      userscript/shadow-engine path.
- [x] Decide based on a spike: the real runner shipped first; the mock
      league followed the same day for fast agent-diversity sweeps.

## Logging / debugging follow-ups

- [x] Dashboard push updates + per-game drill-down (shipped
      2027-01-01): SSE `/api/events` (fs.watch → broadcast, 3s polling
      fallback) replaces 1s polling; clicking a summary-backed game
      opens its event timeline + share-over-time sparkline +
      loss-reason list from bounded head/tail event reads.
- [x] Start/stop Eval/Tune runs from the dashboard (shipped
      2027-01-01): opt-in `--control`, loopback-only, per-process token
      (anti-drive-by, not local auth), argv allowlist validation, no
      shell, one run at a time. Threat model in `docs/12`. Read-only
      remains the default.
- [x] Loss-reason taxonomy tuning (shipped 2027-01-01): `betrayed`,
      `nuked`, `boat_snipe` codes (adapter stamps `opponent.nuke`
      episodes, `details.viaBoat` on source-tile landings, SAM/silo
      checkpoint state). Fitted against the 41 real logged summaries
      (4 genuine betrayals; requests alone don't count). Ongoing:
      refit thresholds as the corpus grows.
- [x] `analyze_runs.py`: summarize `results/logs/*.summary.json`
      (outcome/reason breakdowns, aggression histogram) alongside JSONL.
- [x] Optional log shipping: `OFML_LOG_FILE` append mode (same level
      filtering/format as stderr; failures never break the tool).

## Engine / training (from docs/09-roadmap.md, next priority order)

- [x] Verify the real-engine adapter against `tools/game` (`tsc` + one
      headless game + hash sync) — roadmap #1. Done 2027-01-01.
- [x] Port a genuine real-engine BotGame runner (+ `OFML_REAL_RUNNER`
      marker) — roadmap #8. Done 2027-01-01 (`src/harness/RealBotGame.ts`;
      `--fromSnap` branching exercised end-to-end after registering
      `BotExecutionSnapshot` in the engine patch — snapshots previously
      threw "not registered for snapshots").
      Unblocks the real-engine option for bot-vs-bot above.
- [x] **Tampermonkey bridge+params prototype (shipped 2027-01-01).**
      The userscript loads a trained param set (URL fetch or paste,
      validated + summarized in-panel, persisted in localStorage,
      published as `window.__OFML_PARAMS__`, recorded in the game log).
- [ ] **Tampermonkey script playing solo games on the real
      openfront.io site with the trained model.** Consume the loaded
      params (and eventually the value net, roadmap #6) through the
      shadow engine (roadmap #2) and play **solo** games on the actual
      openfront.io website — the same `BotPolicy` seam, fed by a live
      page-side view, with actions dispatched through the game's own
      execution path. Scope guards (non-negotiable, see
      `docs/08-browser-automation.md` + AGENTS.md ethics): solo/private
      games only, never undisclosed public games, no fake human input,
      and it stops cleanly (shadow-engine desync check) if the live
      game diverges from the local sim. Blocked on roadmap #2.
- [ ] Full shadow engine in the userscript (re-simulate + hash-compare,
      stop on desync) — roadmap #2. Prerequisite for the Tampermonkey
      trained-model item above.
- [ ] Full online-FFA mix (`ffa_cells_v035.json`) for `--roulette` —
      roadmap #3.
- [ ] First real training runs (local Impossible eval → tune → online
      eval → refit proxy) — roadmap #4. Progress: local real-engine
      eval + adoption recorded (`docs/research/real-engine-eval.md`),
      mock tune loop exercised end-to-end; remaining: a real-engine
      Tune cycle, online eval, proxy refit.
- [x] Finish `teamSpawn` ring logic in the adapter — roadmap #7.
      Done 2027-01-01: `resolveTeamRingTile` (anchor spawn + N/E/S/W
      slot offset, expanding legal-tile search), anchor-wait +
      `teamLead` hold in the spawn branch, `candidates[0]` injection so
      the policy seam decides; kin (`teamIds`) never attacked/betrayed
      and auto-allied across attack/diplomacy/navy/nukes/counters;
      `focus` anchor override in `pickTarget`.
- [ ] Value net / RL over the `GameView` seam (after params settle) —
      roadmap #6.
