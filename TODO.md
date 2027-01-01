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

- [ ] **Mock-engine multi-policy league (recommended first step).**
      `mockEngine.ts` currently runs ONE `BotPolicy` against simplified
      Nation-AI stubs. Generalize: N policy-controlled players with
      distinct `BotParams` in the same sim (round-robin pairings and
      free-for-all mixers), each sinking events with its own actor id.
      Pros: zero engine checkout, fast, deterministic seeds; reuses the
      existing Eval paired-stats machinery. Cons: mock fidelity limits
      what transfers (same caveat as all mock results).
- [ ] **Real-engine multi-bot game.** Needs the real BotGame runner
      (roadmap #8): spawn several `BotExecution`s with different params
      as the human slots of one solo game (`--bot us` × N), or a league
      mode in the runner. Pros: exact sim. Cons: blocked on the runner
      port + ~1 GB checkout per machine; slower per game.
- [ ] **Local dev-server browser bots.** Run the local OpenFront dev
      server and drive 2+ browser tabs/userscripts (one param set per
      tab). Pros: exercises the real client path. Cons: slowest,
      flakiest, hardest to automate — only worth it to validate the
      userscript/shadow-engine path.
- [ ] Decide based on a spike: prototype the mock league behind a flag
      (`--league '[{...},{...}]'`) and record games/agent diversity;
      only invest in the real runner if mock self-play shows signal.

## Logging / debugging follow-ups

- [ ] Dashboard push updates (SSE/WebSocket) instead of 1s polling;
      per-game drill-down: click a recent game → its event timeline +
      share-over-time chart from the events file.
- [ ] Start/stop Eval/Tune runs from the dashboard (still localhost-only,
      still read-only by default — any control endpoint needs the
      threat model in `docs/12` revisited first).
- [ ] Loss-reason taxonomy tuning: fit aggression/loss codes against a
      large cached dataset; add codes for nuke deaths (SAM/silo state),
      betrayal losses, and boat-snipe losses once the real engine
      exposes that state in the view.
- [ ] `analyze_runs.py`: summarize `results/logs/*.summary.json`
      (aggression histograms, primary-reason breakdown) alongside JSONL.
- [ ] Optional log shipping: `OFML_LOG_FILE` append mode for long
      training sessions (one file per session instead of stderr only).

## Engine / training (from docs/09-roadmap.md, next priority order)

- [ ] Verify the real-engine adapter against `tools/game` (`tsc` + one
      headless game + hash sync) — roadmap #1.
- [ ] Port a genuine real-engine BotGame runner (+ `OFML_REAL_RUNNER`
      marker, real `--fromSnap` branching) — roadmap #8. Unblocks the
      real-engine option for bot-vs-bot above.
- [ ] Full shadow engine in the userscript (re-simulate + hash-compare,
      stop on desync) — roadmap #2.
- [ ] Full online-FFA mix (`ffa_cells_v035.json`) for `--roulette` —
      roadmap #3.
- [ ] First real training runs (local Impossible eval → tune → online
      eval → refit proxy), recorded in `docs/research/` — roadmap #4.
- [ ] Finish `teamSpawn` ring logic in the adapter — roadmap #7.
- [ ] Value net / RL over the `GameView` seam (after params settle) —
      roadmap #6.
