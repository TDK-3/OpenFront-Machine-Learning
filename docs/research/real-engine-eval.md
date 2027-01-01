# Real-engine eval record (2027-01-01)

The QoL round rewrote `BotExecution` against the actual OpenFrontIO v0.38.2
engine API and added a headless real-engine runner (`src/harness/RealBotGame.ts`,
installed by `scripts/setup-engine.mjs` as `tests/bot/BotGame.ts`). This file is
the adoption record required by AGENTS.md rule 4 for the `AUTOPLAY_PARAMS`
change that shipped with it. **Mock-engine results never justified this
change** — every number below is from the real engine
(`engine:"real-v0.38.2"` in the run summaries).

## Setup

- Engine: OpenFrontIO v0.38.2 (`e836a9b05`), `tools/game/` checkout,
  `engine-patch/autoplay.patch` applied by `scripts/setup-engine.mjs`.
- Scenario: compact Oceania, Medium difficulty, 15-min cap, paired seeds
  (`Eval.mjs` runs both sets on identical seeds; adoption needs the phaseFit
  bootstrap 95% CI > 0).
- Variant (candidate): `{"trigger":0.85,"defK":1.1,"defCap":0.75,"defMin":0.25,"counterMax":0.75,"cExtra":1}`
  vs control `{}` (previous `AUTOPLAY_PARAMS`).

## Results

| Eval | Regime | n | Control fit (phaseFit) | Variant fit (phaseFit) | Verdict |
|---|---|---|---|---|---|
| `realmed` (6 seeds) | pure policy, no fallback | 6 | 0.265 | 0.292 | open (CI crosses 0) |
| `realmedfb24` (24 seeds) | `--nationFallback` on | 24 | 0.074 | 0.581 | **better** — CI [0.033, 1.226], W6/L1/T17 |

Adopted: the variant became `AUTOPLAY_PARAMS` (`src/bot/params.ts`) and
`config/bot-params.autoplay.json`, and the solo patch
(`GameRunner.ts`) now constructs the bot with `{ nationFallback: true }` so
the inherited `NationExecution` behaviors (structures/warships/nukes) run
alongside the policy overlay in actual solo games. League training via the
headless runner leaves the fallback off so param differences stay measurable.

Common-seed comparison of the adopted params with vs without the fallback
(pure eval `realpure` second set vs `realmedfb24` variant, 16 shared seeds):
mean peak share 0.169 (fallback) vs 0.100 (pure), wins 1 vs 0 — the fallback
stays on for solo play.

## Genuine real-engine wins demonstrated

- Solo Medium Oceania seed `real1`, defensive variant, pure policy:
  **win, 81.1% at 11.8 min, rank 1** (30-min cap).
- Longer Medium Oceania runs: seed `s2` lost at 29.2 min with 46.3% peak
  (rank 2); seed `s3` died at 4.9 min from a 26.6% peak — late-game closing
  and mid-game collapse remain the open weaknesses.
- Bot-vs-bot league on the real engine (`league1`, Medium Oceania, 10.2 min):
  both bots placed rank 3 at death (peaks 25.8% / 5.5%); per-bot event logs
  under `results/logs/*-bot{0,1}.events.jsonl`.

## Known hard case (open)

Impossible difficulty remains unsolved: nations dogpile the small human slot
early (fastest kills ≈ 0.6–1 min on compact World seeds). Spawn-position and
spawn-distance param changes did not fix it; this is recorded as a known
limitation, not a regression — base params die the same way.

Artifacts: `results/eval_realmed*.jsonl`, `results/eval_realmedfb24.jsonl`,
`results/logs/real1--*.summary.json`, `results/logs/league1--*.summary.json`
(all under gitignored `results/`).


## Follow-ups (same day)

- **League training cycle** (`Eval.mjs --league`, tag `reallgcycle`):
  3 sets × 2 seeds, Medium Oceania compact, 10-min cap. The adopted
  defensive set again leads (avgRank 10.5, peak 17.7%, one `lost`
  placement) vs old defaults (avgRank 14, died both games) and an
  aggressive set (avgRank 14). n=2 — cycle plumbing evidence, not an
  adoption test.
- **Snapshot branching exercised + fixed**: `--snapAt/--snapOut`
  initially failed on the real engine ("execution BotExecution is not
  registered for snapshots as Nation"). Fix shipped in
  `autoplay.patch`: `BotExecutionSnapshot` registered under name
  `"Nation"` *before* `NationExecutionSnapshot` (restore still yields
  `NationExecution`; `RealBotGame --fromSnap` swaps in fresh
  `BotExecution`s with the resume run's params). Verified: snap at
  1 min (138 KB, peak 19.6%) → resume with `trigger:0.9` continued
  from the restored state (peak 20.1%).
- **Loss taxonomy v2**: `betrayed` / `nuked` / `boat_snipe` primary
  codes added to `analyzeGame` (adapter stamps `opponent.nuke`
  episodes, `details.viaBoat` on boat-origin landings — attacks whose
  `sourceTile()` is non-null — and SAM/silo counts in checkpoints).
  Fitted against the 41 logged real summaries: 4 primary `betrayed`
  (accepted allies finishing us in the final 2 min); no false
  positives from mere alliance *requests* (replay counts only
  accept/renew confirmations).
