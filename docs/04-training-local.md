# 04 — Training locally (vs bots)

## Setup

```powershell
# Windows (primary) — PowerShell. Linux/macOS: same npm commands;
# bash scripts/setup-engine.sh instead of the .ps1 (see docs/11-platforms.md).
npm install
npm run smoke                  # mock engine: instant sanity check
.\scripts\setup-engine.ps1     # real engine (OpenFrontIO v0.38.2, ~1 GB)
```

## One game

```bash
# Mock engine (CI / iteration):
node --import tsx src/harness/BotGame.ts --seed s1 --difficulty Impossible --maxMin 10 --fast

# Real engine (after setup-engine.mjs + a real BotGame runner install,
# which also creates tests/bot/OFML_REAL_RUNNER — see docs/09-roadmap.md):
cd tools/game && npx tsx tests/bot/BotGame.ts --seed s1 --difficulty Impossible --maxMin 40 --fast
# NOTE: until that runner lands, tests/bot/BotGame.ts is the mock-engine
# copy installed by setup-engine.mjs, and the adapter in
# packages/engine/src/execution/bot/ is verified by `npx tsc --noEmit`
# inside tools/game, not by headless real games.
```

Flags: `--seed` (map/spawn RNG), `--difficulty` (Easy/Medium/Hard/
Impossible), `--maxMin` (game length cap), `--params '{"trigger":0.55}'`,
`--map World`, `--players 30`, `--fast` (headless stepping, skips
render-only work), `--autoplay` (bot plays the human slot),
`--hopeless --earlyMin 10 --earlyShare 0.01` (stop hopeless games),
`--snapAt 20 --snapOut g.snap` / `--fromSnap g.snap` (branching).

Output: one JSON line — `{seed, outcome, finalShare, maxShare,
finalRank, minutes, deathMin, hopelessAt, checkpoints, lobby, nations,
params}`. `outcome` ∈ `win | dead | timeout | lost | snap | error`.

## Paired eval

```bash
node src/harness/Eval.mjs --difficulty Impossible --seeds 64 --maxMin 45 \
  --jobs 14 --tag local --metric phaseFit \
  --sets '[{},{"trigger":0.7,"defK":0.75,"defMin":0.15}]'
```

- **Same seeds for every set** (common random numbers) → per-seed
  differences vs the control (`--control 0`).
- **Racing** (`--batch 16`): after each batch, sets whose CI upper bound
  is < 0 are dropped; the run stops when every set is decided.
- **Cache** (`results/games_cache.jsonl`): keyed by (code hash, params,
  seed, difficulty, maxMin, flags, cut). Re-runs play only missing
  games. Code edits change the hash — stale games never mix in.
- **Branching** (`--branchAt 20`): play each seed once to minute 20,
  snapshot, resume every set from the shared state. Removes early-game
  noise from mid/late-game tests.
- **Hopeless + audit** (`--hopeless --audit 4`): games with share <
  `earlyShare` at `earlyMin` stop early (counted as losses); every 4th
  seed still plays uncut and `badCuts` (wins the rule would have cut)
  must stay 0, else loosen the rule.

## Evolutionary tuning

```bash
node src/harness/Tune.mjs --name imp1 --difficulty Impossible \
  --gens 10 --pop 12 --seeds 4 --maxMin 45 --jobs 14
```

- Population of param sets over `PARAM_RANGES` (~20 knobs, same ranges
  as the reference tuner). Fresh seeds per generation (no overfitting
  to maps/spawns), shared by all candidates in that generation.
- Fitness: win = `3 + (maxMin − minutes)/maxMin`; else
  `2·finalShare + maxShare + share10 − 0.5·dead`. Wins dominate.
- Resumable: results append to `results/tune_<name>.jsonl`;
  already-played (params, seed) games are reused.
- Start from a saved best: `--base best.json`. Fix knobs:
  `--fixed '{"ally":1,"betray":0}'`.

## Mock vs real engine

| | Mock (`mockEngine.ts`) | Real (`tools/game`) |
|---|---|---|
| Setup | `npm install` | `setup-engine.ps1` (~1 GB, Node 24) |
| Speed | ~ms/game | seconds–minutes/game (CPU) |
| Fidelity | Formulas + simplified combat | Exact deterministic sim |
| Win rates | **Do not transfer** | The real objective |
| Use for | CI, smoke, API iteration | All serious training |

**Rule:** iterate on the mock, decide on the real engine. A change that
wins on the mock but loses on the real engine is rejected.

## Recommended local schedule

1. `npm run smoke` — mock sanity.
2. Short phase tests on the real engine: `--maxMin 12` (early),
   `--maxMin 30` (mid) with `phaseFit`.
3. Full games `--maxMin 45–75` for finalists; refit the value proxy
   (`proxy_fit.py`) on the cache.
4. `analyze_runs.py` to summarize; adopt per `06-evaluation.md`.
