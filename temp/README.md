# Temp hand-off kit — run on an unrestricted Windows machine

This folder is a self-contained kit built by the agent (which runs in a
sandbox **without a browser** and **without download access** to most
hosts). You run it on your machine; it attacks the two open blockers
below, logs everything into this folder, and you **push the outputs
back to the repo** for the agent to read and act on.

| # | Blocker | What the kit does about it |
|---|---|---|
| 1 | Proxy refit blocked: roulette bots die before 15m, ~0 wins in cache | Survival-focused **real-engine Tune** on roulette lobbies → adoption-check paired eval → 30-min corpus evals (Oceania compact + roulette, with `--recordViews`) → `proxy_fit.py` refit. New `pwin15` weights are written into `src/harness/stats.mjs` **only if** the floors clear (alive@15m ≥ 10 **and** wins_alive ≥ 3); otherwise it reports exactly what's missing. |
| 2 | Browser items (dev-server bots, userscript shadow validation) blocked: no browser available to the agent | Installs **Playwright Chromium**, starts the local dev server (`tools/game`: Vite :9000 + game server :3000), and runs `browser/probe.mjs`: loads the client, injects the userscript (params from `config/bot-params.autoplay.json`), drives Single Player → `bot_autoplay` toggle → Start, screenshots every phase, dumps the button inventory and window globals (what a shadow engine could sync against), and records console/page/network errors. |

## How to run

Prerequisites: Windows, Node.js ≥ 20 in PATH, git. First run needs
internet (engine clone, npm deps, Chromium download ~150 MB).

```powershell
# 1) Get the latest main (this kit lives in temp/)
git pull

# 2) Optional preview of every command that will run (nothing executes):
.\temp\run.ps1 -DryRun

# 3) Run it (or just double-click temp\run.cmd):
.\temp\run.ps1
```

If PowerShell blocks the script, run once per session:
`Set-ExecutionPolicy -Scope Process Bypass`.

**Runtime:** roughly 20–60 minutes depending on your CPU (engine setup
~5 min first time, tune+adoption ~15 min, corpora ~15 min, browser
install ~2 min). Machine is never left running anything afterwards:
the dev server is stopped by the driver. Optional env knobs (set
before running, e.g. `$env:TEMP_SKIP_BROWSER=1`):

| Knob | Effect |
|---|---|
| `TEMP_SKIP_TUNE=1` | skip tune + adoption eval |
| `TEMP_SKIP_CORPUS=1` | skip the 30-min corpus evals |
| `TEMP_SKIP_BROWSER=1` | skip Chromium install + dev server + probe |
| `TEMP_SKIP_SETUP=1` | skip root deps + engine setup (tools/game already current) |
| `TEMP_JOBS=8` | harness parallelism (default: CPUs−2) |
| `TEMP_TUNE_GENS/POP/SEEDS/MAXMIN` | tune size (default 5 / 8 / 3 / 10) |
| `TEMP_ADOPT_SEEDS=16` | adoption eval seeds |
| `TEMP_CORPUS_OC_SEEDS=24`, `TEMP_CORPUS_ROU_SEEDS=16` | corpus sizes |

## What to push back

After the run finishes, commit and push **all** of:

- `temp/results/` — `SUMMARY.md` (start here), `summary.json`,
  adoption/proxy outputs, candidate params, browser `probe.json`
  into `results/browser/`, screenshots, copied eval/tune JSONL + views.
- `temp/logs/` — one log per step (`tune-*.log`, `devserver.log`, …).
- `results/games_cache.jsonl` — the grown corpus (tracked file).
- `src/harness/stats.mjs` — **only if** `SUMMARY.md` says proxy
  weights were applied.

Do **not** push `temp/node_modules/`, `tools/game/`, or the Chromium
binaries — they're gitignored already. If `git status` shows anything
else unexpected under `temp/`, include it too; disk-cheap logs beat
missing evidence.

## Reading the outputs (for the agent)

- `results/SUMMARY.md` — step table + key numbers (tune fit, adoption
  CI verdict, corpus W/D/L, proxy floors, probe ok-count).
- `results/proxy15.txt` / `proxy-views.txt` — refit attempts verbatim.
- `results/browser/probe.json` — per-step results, DOM button dumps
  per phase, window-globals scan, userscript panel/params verdict,
  console errors, failed requests; screenshots alongside in
  `results/browser/*.png`. This is what lets the agent fix
  `src/browser/page.ts` selectors and design the shadow sync.
- Failures anywhere are non-fatal by design: later steps still run
  and the failing step's log explains why.

## Files

| File | Purpose |
|---|---|
| `run.ps1` / `run.cmd` | entry points (thin wrappers) |
| `driver.mjs` | orchestrates all steps, writes logs + summary |
| `browser/probe.mjs` | Playwright exploration of the dev client |
| `package.json` | Playwright dependency for the probe |
| `results/`, `logs/` | outputs (committed back) |
