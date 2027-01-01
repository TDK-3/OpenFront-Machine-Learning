# Snippet — autoplay patch (adapted)

Source: Deeznull2/openfront-bot `engine-patch/autoplay.patch`
(AGPL-3.0). Live version: `engine-patch/autoplay.patch`.

Adds a `botAutoplay` config flag (singleplayer only). When set,
`GameRunner.createGameRunner` calls `autoplayExecutions(gameStart,
humans)`, which constructs one `BotExecution` per human player with
`AUTOPLAY_PARAMS`. The client exposes it as the "Autoplay (my bot
plays for me)" toggle in `SinglePlayerModal`.

```ts
// packages/engine/src/GameRunner.ts (essence)
export function autoplayExecutions(gameStart, humans) {
  if (!gameStart.config.botAutoplay || gameStart.config.gameType !== GameType.Singleplayer) return [];
  return humans.map((h) => new BotExecution(`${gameStart.gameID}:${h.id}`, new Nation(undefined, h), AUTOPLAY_PARAMS));
}
```

This is how the bot plays the human slot headlessly (`--autoplay`)
and in the browser — same execution, same params, no fake input.
