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
| Shadow engine (re-sim + hash-compare) | `userscript-source/src/shadow.ts` (~52 kB) | stub — see roadmap |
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
