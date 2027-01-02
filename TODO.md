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

## Remaining — sorted by importance (2027-01-01)

Order rationale: expected impact on the core goal (a bot that wins real
games) × feasibility with the infrastructure that now exists. Items are
worked top-down; each notes its blockers/feed-ins.

1. [ ] **Roadmap #4 remainder — real training runs + proxy refit.**
      *Status 2027-01-01:* bounded cycles done — `realmed1` gen-2
      candidate **rejected** (paired CI [−1.634, +0.733]); temp-kit
      `surv1` candidate **adopted** after the 32-seed Medium-roulette
      paired eval `survadopt2` (mean +0.394, CI [+0.127, +0.684],
      W12/L7/T13; now `AUTOPLAY_PARAMS`). Long-corpus follow-up done
      (`long1/long2/oc1`, 30m caps; roulette draw defects fixed).
      *Fix cycle `r3fix` (2027-01-01)*: event-log forensics on a full
      Medium-roulette loss (died 8.6m with 1.17M troops) identified the
      doom loop — undercommitted attacks that never break through but
      provoke defenders (defender kills raise our own defense floor),
      alliance requests aimed at nations we were attacking (101 to one
      target, zero alliances — engine rejects hostile requestors), and
      `boatChain` launching a 15% boat wave every decision tick. Three
      policy knobs shipped and **adopted** via 32-seed paired eval
      (mean +0.340, CI [+0.016, +0.676] > 0; alive@10m 16/32 vs 11/32,
      deaths 15 vs 21, death minute 7.3 vs 5.1, share 2.9% vs 1.3%):
      `commit` (skip attacks we cannot size to commit × eff),
      `chainEvery` (boat-chain cadence + one outstanding wave per
      target), `allyNoAttack` (never befriend a target we are
      attacking). Record: `docs/research/real-engine-r3fix.md`.
      *Fix cycle `r4wire` (2027-01-01)*: wired the inert `grab` /
      `navyFreeze` knobs per documented semantics — **rejected** by
      the 16-seed paired eval (inert arm better by 0.434 phaseFit,
      CI [+0.128, +0.788], p = 0.039; wired died 9/16 vs 5/16 — grab
      bypasses the commit gate and pecks many coastal nations at
      once, provoking a seven-nation dogpile). Both knobs stay
      implemented but explicitly 0; retry only with gate-compliant
      semantics. Record: `docs/research/real-engine-r4wire.md`.
      *Cycles `r5tune`/`r5cand`/`r6atom` (2027-01-01)*: expanded-range
      Tune (incl. `commit`/`chainEvery`) gen-2 best (trigger .764,
      rate 18) **rejected** by the 16-seed 30m paired eval (died
      14/16 vs 10/16, share 1.7% vs 7.3%) — 2-seed tune fitness does
      not transfer. The control arm recorded the **first real-engine
      win** (`r5cand_5`, 16.3m, 80.1% share, rank 1/56, 56-player
      lobby): post-15m, so **wins_alive = 1/3** toward the proxy-refit
      floor. New knob `atomPush` (offensive atoms on a flush treasury
      + silo): v1's `freeLandBorderTiles === 0` gate was dead logic
      (all 16 seeds tied — unowned land keeps existing on roulette),
      v2 (gold-only) gave +0.143 CI>0 at 16 seeds but washed out at
      32 (+0.029, CI open, W5/L1/T26) → stays implemented, **off**
      until atoms pair with a pushable force. Record:
      `docs/research/real-engine-r5tune-r6atom.md`.
      *Win accumulation* (record: `docs/research/winacc-smalllobby.md`):
      `winacc1` 0/24, `winacc2` 0/24, `winsmall1` (40 small-lobby
      seeds, 56/76p, 30m) 0/40, `winsmall60` (14 non-dead extended to
      60m) 0/14 → 0 wins in 88 game-runs on the adopted set. The only
      real-engine win remains `r5cand_5`. Sampling is not converging;
      stopped. Needs a decision: change the refit floor/data source,
      or first raise the late-game win rate (policy work).
      *Overtime win-bar (2027-01-01, `docs/research/overtime-winbar.md`)*:
      public FFA lobbies enable overtime from 25 min (bar −2 pts/min);
      our harness never did. Added opt-in `--overtime` (RealBotGame).
      Baseline under overtime (16 seeds, 70m): 0 wins, 12 dead, 4 lost;
      3/16 survive past 25 min. Next: survival to 25 min, then adapter
      `winShare` = true bar (eval with `--overtime`).
      *Overtime failure modes (2027-01-01, `docs/research/overtime-failure-modes.md`,
      `docs/research/freestall-frontcap.md`)*: ally-lock betrayOk 0.5 null;
      freeStall rejected (losses 7 vs 4 at 32 seeds); frontCap not adopted
      (CI lower bound 0 at 64 seeds, 2 better / 0 worse, no win change).
      Both default 0. Binding constraint = survival in the first ~10 min.
      *Survival (2027-01-01, `docs/research/survival-early-dogpile.md`)*:
      dogpile is universal (median 5 attackers in 10 min); lobby size is
      the strongest structural factor (526p dead 6/6 at ~7 min); the
      early-provocation hypothesis is NULL (`holdMin` 4/8: CI straddles 0,
      avg death unchanged). Next: lobby-size-stratified evals and a
      reserve floor that scales with incoming attackers.
      Proxy refit dry-run on the current cache: games 221, alive@15m
      44 (floor 10 ✓), **wins_alive 1** (floor 3), CV AUC 0.884/0.977.
      Proxy refit **still blocked, precisely**: two fresh
      Medium-roulette batches with the adopted params (`audit15`:
      16×20m, W0 D12 T4, avg death 9.8m; `audit30`: 12×30m, W0 D10
      T1 L1) lifted fit-eligible alive@15m 8 → **12** (floor 10 ✓),
      but wins_alive is now **1** of the 3 needed (the `r5cand_5`
      first real-engine win, 16.3m; previously wins_alive = 0 — all
      5 cached wins were Oceania
      compact ending <15m, so the alive@15m class is all-negative
      (CV AUC 0.0). `pwin15` weights therefore stay unchanged — do
      not refit until wins_alive ≥ 3 in the fit-eligible cache
      (`python3 tools/analysis/proxy_fit.py results/games_cache.jsonl 15`).
      Views buckets remain preliminary (group-CV AUC 0.85–0.96,
      10–15m on 3 games). Binding blocker is now late-game closing on
      roulette lobbies (survival to 15m improved post-`surv1`+`r3fix`;
      wins after 15m have not happened yet), not corpus length.
      Remaining, in order: (a) a real-engine Tune cycle over the
      expanded ranges (now incl. `commit`, `chainEvery`) targeting
      roulette survival/closing (`Tune.mjs --difficulty Medium --extra
      "--roulette --bot us" --maxMin 30`, jobs ≤ cores−1), (b)
      adoption-check paired eval for any candidate (CI>0 rule, never
      adopt on tune fitness alone), (c) accumulate ≥3 post-15m wins,
      then (d) proxy refit. Records:
      `docs/research/real-engine-tune1.md`,
      `docs/research/real-engine-r3fix.md`,
      `docs/research/core-fidelity-audit-2027-01-01.md` §6.
2. [x] **Adapter fidelity quick wins** (done 2027-01-01; feeds #1):
      real incoming-nuke ETA from `nukeSpeed(type)` (15s fallback) and
      tunable `allyMax` param (default 5) wired in both adapters,
      validated + unit-tested.
3. [x] **Shadow-engine determinism core (roadmap #2, headless stage)**
      — done 2027-01-01: `ShadowCheck.mjs` (3 seeds, all DIVERGED
      0.006–0.027 final-share, outcomes match; leader diverges too).
      Findings + desync tolerance in `docs/research/real-engine-tune1.md`.
      Browser-side port remains under items 6–7.
      Measure snap→restore→continue vs uninterrupted runs (same seed/
      params): outcome/share divergence quantifies what the browser
      shadow engine must tolerate (adapter ephemeral state — alliance
      cooldowns, seen-attacker sets — legitimately diverges). Deliver
      a `shadow-check` harness run + findings in `docs/research/`.
      Prerequisite for items 4–5; the userscript-side port still needs
      a browser to validate against the live page API.
4. [x] **Online-FFA roulette mix (roadmap #3)** — done 2027-01-01:
      `config/ffa_cells.json` generated from the engine map list
      (154 maps, 1,232 cells, labelled synthetic; generator:
      `scripts/generate-ffa-cells.mjs`); shared `src/harness/roulette.ts`
      draw with inline fallback, applied in both runners (mock-verified
      + real smoke). Real v0.35 playlist weights remain unavailable.
5. [x] **Value-net instrumentation (roadmap #6, first increment)** —
      done 2027-01-01: `--recordViews` sampled-feature JSONL on both
      engines (`src/bot/recordViews.ts`, pure-read) +
      `proxy_fit.py --views` per-minute-bucket fits with sufficiency
      floors. Full RL/policy net still gated on params settling.
      Record sampled `GameView` features + outcomes during BotGame runs
      (`--recordViews`) into a JSONL dataset; extend `proxy_fit.py`
      into per-minute value checkpoints (`pwin15` metric already
      consumed by Eval). Full RL/policy net only after params settle
      (roadmap non-goal: no net before tuning).
      *Related, roadmap #5 first increment (done 2027-01-01):*
      `tools/analysis/review_tools.py` mines `results/logs/*.events.jsonl`
      into outcome-bucketed tactic checks (stall/idle-gold, dogpile,
      multi-front provocation, nuke conversions, diplomacy waste, boat
      cadence) — see `docs/research/review-tools1.md`. Grow its corpus
      with `Eval.mjs --events` batches; spawn atlas next.
6. [ ] **Local dev-server browser bots.** Run the local OpenFront dev
      server and drive 2+ browser tabs/userscripts (one param set per
      tab). Pros: exercises the real client path. Cons: slowest,
      flakiest, hardest to automate — only worth it to validate the
      userscript/shadow-engine path. *Blocker precisely identified
      2027-01-01:* no browser binary in this environment and
      browser CDNs are off the network allowlist; dev topology is
      client :9000 / server :3000 and a step-by-step validation
      runbook (incl. ShadowCheck-derived 0.05 desync hard-stop) is
      in `docs/08-browser-automation.md`. Unblocked the moment a
      browser-test environment exists.
7. [ ] **Tampermonkey script playing solo games on the real
      openfront.io site with the trained model.** Consume the loaded
      params (bridge+params prototype shipped 2027-01-01; eventually
      the value net, #5) through the shadow engine (#3) and play
      **solo** games on the actual openfront.io website — the same
      `BotPolicy` seam, fed by a live page-side view, actions through
      the game's own execution path. Scope guards (non-negotiable, see
      `docs/08-browser-automation.md` + AGENTS.md ethics): solo/private
      games only, never undisclosed public games, no fake human input,
      clean stop on shadow desync. Blocked on the browser-side port
      of #3 (headless stage done; needs a live page to validate).
      *Re-audited 2027-01-01:* the shipped userscript is still
      panel/params/logging only ("Start bot" starts the logger; it
      does not drive the official engine), so there is no page-side
      behavior to validate until the shadow-engine port exists — and
      no browser here to validate it with. See
      `docs/research/core-fidelity-audit-2027-01-01.md` §4.

## Engine / training (from docs/09-roadmap.md, status)
- [x] **Overtime wrapper bug (2027-01-02):** `BotGame` did not forward
      `--overtime`, so wrapper-launched overtime evals (ot1, ot2, bo1, and the
      surv2/hold1/def1 arms that used `--overtime`) ran with overtime off.
      Fixed and verified. Records corrected: `docs/research/overtime-forwarding-bug.md`.
      Open: rerun freeStall/frontCap and betrayOk under overtime; ot3 baseline running.
- [x] **Engine perf steps 1–2 (2027-01-02):** per-tick state digests
      (`--digestEvery`), and a bit-exact native `floodComponent`
      (`native/flood_kernel.cc`, `--native`, `engine-patch/native-flood.patch`).
      Digests identical on 5- and 15-minute games; about 8% faster on a
      15-minute game. Next kernels: `floodFillWithGen`, `AttackExecution`
      neighbor expansion. Record: `docs/research/engine-native-flood.md`.

- [x] Verify the real-engine adapter against `tools/game` (`tsc` + one
      headless game + hash sync) — roadmap #1. Done 2027-01-01.
- [x] Port a genuine real-engine BotGame runner (+ `OFML_REAL_RUNNER`
      marker) — roadmap #8. Done 2027-01-01 (`src/harness/RealBotGame.ts`;
      `--fromSnap` branching exercised end-to-end after registering
      `BotExecutionSnapshot` in the engine patch — snapshots previously
      threw "not registered for snapshots").
- [x] **Tampermonkey bridge+params prototype (shipped 2027-01-01).**
      The userscript loads a trained param set (URL fetch or paste,
      validated + summarized in-panel, persisted in localStorage,
      published as `window.__OFML_PARAMS__`, recorded in the game log).
- [x] Finish `teamSpawn` ring logic in the adapter — roadmap #7.
      Done 2027-01-01: `resolveTeamRingTile` (anchor spawn + N/E/S/W
      slot offset, expanding legal-tile search), anchor-wait +
      `teamLead` hold in the spawn branch, `candidates[0]` injection so
      the policy seam decides; kin (`teamIds`) never attacked/betrayed
      and auto-allied across attack/diplomacy/navy/nukes/counters;
      `focus` anchor override in `pickTarget`.
