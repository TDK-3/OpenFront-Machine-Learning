# 08 — Browser automation (website interactions)

Reference patterns for interacting with openfront.io, gathered from
Deeznull2/openfront-bot (`userscript-source/`) and adapted into
`src/browser/`. See `reference/REFERENCE_INDEX.md` for provenance.

## Principle: drive the engine, don't click

The bot does **not** synthesize mouse clicks. It runs the deterministic
engine's autoplay execution (`BotExecution`) for the human slot, so
browser play and headless training make identical decisions. DOM
interaction (`src/browser/page.ts`) is only for tests, screenshots and
driving a local dev server.

## Userscript architecture (reference pattern)

| Piece | Reference file | Ours |
|---|---|---|
| Panel (Start bot, modes, aids) | `userscript-source/src/page.ts` (~107 kB) | `userscript/openfront-ml.user.js` (panel + trained-params loader prototype: URL/paste → validate → `window.__OFML_PARAMS__` + localStorage; consumption blocked on shadow engine) |
| Shadow engine (re-sim + hash-compare) | `userscript-source/src/shadow.ts` (~52 kB) | headless core done (`src/harness/ShadowCheck.mjs`); browser port pending a live page — see below |
| Turn feed (server → bot) | `userscript-source/src/feed.ts` | stub |
| Mirror (bot → engine) | `userscript-source/src/mirror.ts` | stub |
| Farm plan (solo XP games) | `userscript-source/src/farm-plan.ts` + `farm-params.ts` | stub |
| FFA claim (which lobby to join) | `userscript-source/src/ffa-claim.ts` | stub |
| Hunt (target selection aids) | `userscript-source/src/hunt.ts` + `huntLogic.ts` | stub |
| Build (bundle userscript) | `userscript-source/build.mjs` | manual (paste file) |

The reference userscript is ~1.3 MB bundled. Ours is a skeleton that
proves the panel + log-export path; the full shadow engine requires
the engine checkout (`scripts/setup-engine.mjs (wrapped by setup-engine.ps1/.sh)`) and is tracked in
`09-roadmap.md`.

## Page snippets (`src/browser/page.ts`)

- `waitForGame(page)` — wait for the game canvas.
- `openSinglePlayer(page)` — open the single-player modal.
- `enableAutoplay(page)` — click the `bot_autoplay` toggle (requires
  `engine-patch/autoplay.patch` applied; the toggle is `labelKey`-
  driven: `game_settings.bot_autoplay`).
- `startGame(page)` — click Start/Play, wait for boot.
- `exportGameLog(page)` — trigger the panel's log export.

Selectors are v0.38-specific and will break first when the site
changes — that is expected and contained to this file.

## Per-game log (what to record)

From the reference bot's export format (see its
`userscript-source/README.md` for the full field list):

- Bot settings at start + every change.
- Checkpoints every 5 s: time, share, rank, troops, gold; ticks the
  bot's copy trails the real game.
- Every attack/boat sent: when, target type, troops, ticks to come
  back in a turn, result (turn / dropped / none).
- Boats: launch time, time at sea, distance, troops, target, result
  (landed / sunk / lost / called back).
- Alliances made/ended (incl. betrayals), asks/refusals per player.
- A sample every 5 s of the 60 s before death, incl. bombs heading
  for our land.

Our skeleton records checkpoints + start/stop; extend it as the shadow
engine lands. **A log names the other players — check before sharing.**

## Local dev server (for testing without the live site)

```bash
.\scripts\setup-engine.ps1
cd tools/game && npm run dev   # client + server, live reload
# open the printed URL, enable Autoplay in Single Player, Start
```

Replay a production game locally: check out the same commit the game
ran on (`gitCommit` via `https://api.openfront.io/game/[gameId]`);
unfinished games cannot be replayed on localhost.

### Runbook status (items 6–7, updated after the temp-kit Windows run)

First probe run (2027-01-01, `temp/results/browser/probe.json` +
screenshots): home loads; **userscript verified on the real client**
(#ofml-panel present, params loaded from localStorage into
`window.__OFML_PARAMS__`, summary renders). Flow corrections learned:

- The home screen's solo entry is a big **"SOLO"** button (exact
  text, no testid) — there is no "Single Player" label. The top-nav
  **PLAY** opens the multiplayer lobby browser, not a solo game.
  `page.ts` selectors updated accordingly (`button:text-is("SOLO")`).
- The dev client also fetches `http://localhost:8787/...`
  (cluster/auth/streams/cosmetics). `:8787` is the stub API
  (`npm run replay:api` in tools/game; 404s harmless, missing server
  = console noise only). The driver now spawns it best-effort.
- A `ContextualEngine` global exists on the page; what it exposes
  for shadow sync is still unexplored (not in engine src greps —
  likely client bundle internals). Probe v2 (SOLO flow) is in
  `temp/browser/probe.mjs`; re-run browser-only with
  `node temp/driver.mjs --browser-only` (or `.	empun.ps1` — see
  `temp/README.md`) to capture the modal (toggle DOM + start label)
  and the in-game canvas/globals.

Validation order once probe v2 confirms the modal:

1. `node scripts/setup-engine.mjs`, then in `tools/game`:
   `npm run dev` (client :9000, server :3000) + `npm run replay:api`
   (:8787 stub, optional).
2. Inject `src/browser/userscript/openfront-ml.user.js`; confirm the
   panel loads params (`window.__OFML_PARAMS__`) and log export works.
   (**Done** — probe v1.)
3. Shadow sync check: run solo autoplay; compare shadow vs live
   share/rank at 5 s checkpoints (log format above). Headless
   tolerance from `ShadowCheck` (snap→restore diverges 0.006–0.027
   final share within minutes, outcomes match): **hard-stop the bot
   if same-tick share divergence exceeds 0.05**; below that is
   expected ephemeral-state noise (fresh bot instances lose
   seen-attacker sets, alliance cooldowns, decision timers).
4. Desync drill: perturb the shadow (wrong params) and confirm the
   stop triggers and no further actions are sent.
5. Only then: item 7 solo play on openfront.io under the scope
   guards in `05-training-online.md` (solo/private only, no fake
   input, stop on desync).
