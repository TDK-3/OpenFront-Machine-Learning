# Browser layer — playing on openfront.io

Two ways to play the bot in a real browser game:

1. **Userscript (recommended)** — `userscript/openfront-ml.user.js`:
   a Tampermonkey script that injects a control panel into the game page,
   runs the bot through the engine's own autoplay execution (same
   `BotExecution` as headless training), and exports a per-game log.
   This is the pattern used by the reference bot
   (Deeznull2/openfront-bot `userscript-source/`): the bot does not
   synthesize mouse clicks — it drives the deterministic engine directly,
   so its decisions are identical to headless training.

2. **Page automation (DOM snippets)** — `page.ts`: small, adapted
   snippets for interacting with the site's UI (opening the single-player
   modal, toggling autoplay, starting a game, exporting logs). Use these
   for testing, screenshots, or driving a local `npm run dev` server with
   Playwright/Puppeteer. They are *not* a substitute for the userscript
   in live games.

## Shadow simulation (why the bot must match the server version)

The userscript runs a *shadow engine*: a second copy of the deterministic
simulation that replays every server turn and compares hashes with the
real game. If the hashes diverge, the bot's view of the game is wrong and
it stops. Because the simulation is deterministic, the shadow engine
**must be the exact same engine version as the server** — a version gap
desyncs within seconds of the spawn phase. The reference bot pins
`GAME_COMMIT=v0.38.2` for exactly this reason (see
`reference/REFERENCE_INDEX.md`). Our pin is the same; see
`scripts/setup-engine.mjs`.

## Ethics / terms

Automating play in public games may violate openfront.io's terms of
service and can ruin other players' games. Use this project for:

- **local games** (`npm run dev` in `tools/game`) — always fine;
- **private lobbies with consenting players** — fine;
- **public FFA** — only if you accept the risk (account action) and
  disclose that you're running a bot. The training pipeline is designed
  so public-FFA *data* can be collected via stand-in simulation
  (`--roulette --bot us`) without ever playing a real public game.

See `docs/05-training-online.md` § Ethics.
