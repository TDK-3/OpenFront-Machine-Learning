# 05 — Training online (vs players)

## The problem

Bots trained only against bots overfit to bot behavior. Real players
feint, betray, snipe, stack boats and condition you (see
`02-strategy.md` § Psychology). We need player-like opponents — without
playing real public games.

## Stand-ins (the sanctioned solution)

`src/harness/StandIn.ts`: a **Human-type player** (human troop/gold
rules, no Nation bonuses) whose decisions are the **Impossible Nation
AI**. The game's global difficulty stays Medium (the real public-FFA
setting), so the stand-in sees the game through a view whose
`gameConfig().difficulty` reads Impossible (`withDifficulty()`).

- Params: same ranges as an Impossible `NationExecution` (trigger
  50–60%, reserve 30–40%, expand 10–20%, attack every 30–50 ticks);
  everything else is plain Nation AI (`DEFAULT_PARAMS`).
- Spawns like a human: scored spot (free land, tribes, away from
  others) at a random moment of the spawn phase.
- **Fair comparisons:** `ignoreSpawnOf(ourBotId)` — enemy spawns are
  identical for every param set, so differences come from play, not
  spawn luck.
- The `view()` helper (pre-bound methods + forwarding accessors) avoids
  a Proxy trap on every property read (~7% of a roulette game's CPU).

## Roulette lobbies

`--roulette` draws (map, players, compact) by seed from
`config/ffa_cells.json` — a **synthetic** mix generated from the
v0.38.2 engine's own map list (150 maps, land-scaled player tiers ×
Normal/Compact = 1,193 cells; `scripts/generate-ffa-cells.mjs`). It is a
coverage mix, not the reference v0.35 live-playlist weighting
(`ffa_cells_v035.json` is absent from this repo). The draw lives in
`src/harness/roulette.ts` (shared by mock + real runners; inline
8-map fallback when the file is missing; `OFML_FFA_CELLS` override).
`--bot us` puts our bot in the human slot; everyone else is a
stand-in. `--autoplay` uses `AUTOPLAY_PARAMS`.

```powershell
# Windows/PowerShell (bash: same command with \ continuations).
# --jobs defaults to CPUs-2 via the platform layer; OFML_JOBS overrides.
node src/harness/Eval.mjs --difficulty Medium --seeds 64 --maxMin 75 `
  --tag online --metric fit --hopeless `
  --extra "--roulette --bot us --autoplay" `
  --sets '[{},{"trigger":0.55,"defK":0.75}]'
```

To use the real playlist mix later, drop `ffa_cells_v035.json` into
`config/` as `ffa_cells.json` (same `{cells:[{map,players,compact}]}`
schema) — no code change needed.

## Value proxy (short games, long-game decisions)

Fit logistic `P(win | state at minute M)` on cached full games
(`tools/analysis/proxy_fit.py`): features = log share, log
(share/leader), log (players/50). CV AUC ~0.91 in the reference
project. Eval's `pwin15` metric uses the fitted weights, so 15-minute
games rank param sets almost as well as 75-minute games — at ~1/5 the
CPU. Refit whenever the cache grows; paste the new `w` into
`src/harness/stats.mjs`.

## Playing in a real browser (userscript)

`src/browser/userscript/openfront-ml.user.js` (Tampermonkey):

1. Injects a panel: Start/Stop bot, mode, Export game log.
2. Drives the engine's autoplay execution — **the same `BotExecution`
   as headless training**, not synthesized clicks. Browser play and
   headless training make identical decisions.
3. Records a per-game log (checkpoints + every action) for offline
   analysis (`tools/analysis/`).

**Shadow engine:** the full implementation re-simulates the live game
and hash-compares with the real one; the bot only trusts its view
while hashes match. It **must be the exact engine version as the
server** (pin: v0.38.2) or it desyncs within seconds of spawn. The
reference implementation is `userscript-source/src/shadow.ts`; ours
is a skeleton (see `09-roadmap.md`).

**Farm mode:** solo Easy games held to 30+ minutes for XP, then public
FFA. The reference bot's `farm-plan.ts` / `farm-params.ts` are the
pattern; ours is stubbed in the userscript panel.

## Ethics / terms

Automating play in public games may violate openfront.io's terms of
service and can ruin other players' games. This project trains
"vs players" via **stand-in simulation** — no real public games
needed. If you play in a real browser:

- Prefer **local games** (`npm run dev` in `tools/game`) and
  **private lobbies with consenting players**.
- In public FFA, disclose that you're running a bot and accept the
  risk of account action.
- Never bypass the site's checks (multi-tab, anti-AFK, captchas) —
  answer any check yourself. The bot drives the engine; it does not
  fake input or hide itself.
