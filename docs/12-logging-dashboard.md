# 12 — Logging, events & tracking dashboard

Debugging/QoL layer: leveled logs, per-game event streams with
aggression + win/loss analysis, and a live browser dashboard. Design
rule: **stdout stays machine-readable** (BotGame's single JSON line,
Eval/Tune JSON summaries); everything human-facing goes to stderr,
files, or the dashboard.

## Verbosity levels

`error < warn < info < debug < trace`, set by `--logLevel <level>`,
`--verbose` (=debug), `--quiet` (=warn), or `OFML_LOG_LEVEL` (the env
var is read dynamically, so a flag in a parent process applies to
loggers created at import time in children, which inherit the env).
`OFML_LOG_FORMAT=json` switches to one JSON object per line;
`OFML_LOG_COLOR=0` disables ANSI colors on TTYs.

```powershell
# Windows (primary) — same flags work in bash on Linux/macOS
node --import tsx src/harness/BotGame.ts --seed s1 --maxMin 10 --fast --verbose
$env:OFML_LOG_LEVEL = "debug"; npm run train:local
node src/harness/Eval.mjs --seeds 12 --maxMin 30 --quiet
```

## Events, aggression & why we lost

Adapters (mock engine, `BotExecution`) translate every policy action
and lifecycle moment into typed events (`src/bot/events.ts` — pure, no
IO) and hand them to an `EventSink`. Production play uses a no-op sink;
debugging attaches:

- `MemoryEventSink` (tests, summaries — bounded ring + full retained stream)
- `FileEventSink` (`results/logs/<seed>--<time>.events.jsonl`, one event/line)

On game end (`BotGame`, on by default for single games;
`--noEventLog`/`OFML_EVENT_LOG=0` disables, Eval/Tune pass it by
default and accept `--events` to opt in), a summary is written next to
the stream (`<seed>--<time>.summary.json`) containing the result plus:

- **Aggression** — attacks/min, troops committed, mean attack ratio,
  first/last attack minute, builds by unit, boats, nukes, diplomacy
  actions, opponent attacks faced, and a 0–1 index with auditable
  components (tempo/commitment/reach).
- **Win/loss analysis** (`analyzeGame`) — evidence-coded reasons with
  values, e.g. `eliminated` (minute, peak share), `never_expanded`,
  `passive_opening`, `no_builds`, `runaway_leader` (leader ≥50% at last
  checkpoint while we were <20%), `over_aggressive`,
  `timeout_below_win_line`, `hopeless_cut`. Only game-exposed state is
  used — no invented causes.

```powershell
Get-Content results\logs\<seed>--<time>.summary.json   # bash: cat results/logs/...
```

## Tracking dashboard

Dark-mode-first, responsive (desktop table → mobile cards), zero
dependencies, read-only, localhost by default:

```powershell
.\scripts\dashboard.ps1                 # or: double-click scripts\dashboard.cmd
npm run dashboard                       # any OS
./scripts/dashboard.sh --port 4173    # Linux/macOS
```

Open http://127.0.0.1:4173/ in any browser. Features: KPI cards
(games/wins/win-rate/deaths/timeouts/avg share/avg aggression), live-run
panel, recent games with outcome badges + primary loss reason, recent
events feed, tuner generations. **Toggles:** "Pause/Resume updates"
(stops polling — the togglable tracking switch) and dark/light theme
(persisted; defaults to dark or your OS preference). For LAN/preview
access only: `--host 0.0.0.0` (trusted networks only).

Live data flow (no IPC — training can never be broken by the UI):
Eval/Tune with `--live` (or `OFML_LIVE=1`) atomically rewrite
`results/live/status.json` as games finish; the dashboard polls
`/api/status`, which aggregates summaries → eval rows → live status
from `results/` (torn JSONL lines are skipped). The server serves only
a fixed allowlist of static files and three GET endpoints — no writes,
no path traversal surface, POST rejected.

Hardening/perf (2027-01-01): security headers (CSP `default-src 'self'`,
`nosniff`, no-referrer) on every response; static assets get ETag/304
revalidation with a short private cache; the store tails large eval
JSONL files with a bounded 256 KB chunked read instead of loading
whole files on every 1s poll (verified by tests: favicon/headers/304,
chunked-tail window).

## Bot-vs-bot self-play

Shipped on the real engine (2027-01-01): `BotGame.ts --league
'[{...},{...}]'` seats up to 16 param sets in one actual-engine solo
game with per-bot placements and event logs; see
`docs/research/real-engine-eval.md`. The mock-engine multi-policy
league and the future Tampermonkey trained-model script for the real
openfront.io site are tracked in `TODO.md`.
