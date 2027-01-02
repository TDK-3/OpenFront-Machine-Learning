# Engine patch — autoplay

`autoplay.patch` adds a `botAutoplay` game-config flag: when set (singleplayer
only), the engine spawns a `BotExecution` for each human player, so the code
bot plays the human slot in solo games. It touches four files:

- `packages/engine-api/src/Schemas.ts` — the `botAutoplay` config field.
- `packages/engine/src/GameRunner.ts` — `autoplayExecutions()`: one
  `BotExecution` per human, constructed with `AUTOPLAY_PARAMS`.
- `resources/lang/en.json` — the "Autoplay (my bot plays for me)" label.
- `src/client/SinglePlayerModal.ts` — the toggle in the single-player menu.

**Attribution:** the patch pattern and hunks follow the reference bot
(Deeznull2/openfront-bot `engine-patch/autoplay.patch`, AGPL-3.0, for
OpenFrontIO v0.38.2). The engine itself is AGPL-3.0
(openfrontio/OpenFrontIO). See `../NOTICE` and
`../reference/REFERENCE_INDEX.md`.

**Applying:** `scripts/setup-engine.mjs` runs `git apply` after checking out
the pinned tag `v0.38.2`. If the engine moves to a new version, re-merge
the hunks by hand (the `Schemas.ts` and `GameRunner.ts` hunks are the ones
that usually need re-applying; `en.json` and `SinglePlayerModal.ts` tend to
apply clean). Then update `DEFAULT_COMMIT` in `scripts/setup-engine.mjs` and the pin in
`src/bot/BotExecution.ts`.

## native-flood.patch

`native-flood.patch` makes `PlayerExecution.floodComponent` call the native
kernel in `native/flood_kernel.cc` when `globalThis.__OFML_NATIVE__` is set,
which the harness does for `--native` runs only. The TypeScript path is the
default and is unchanged. It applies after `autoplay.patch`; `setup-engine`
applies both in order and skips any that are already applied. Equality is
checked by per-tick digests and by `tests/native-flood.test.ts`. See
`native/README.md`.
