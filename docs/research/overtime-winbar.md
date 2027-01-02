# Overtime win bar: engine mechanics, harness fidelity gap, baseline

> **Correction (2027-01-02):** the wrapper did not forward `--overtime`, so the ot1 runs below ran with overtime off. See `overtime-forwarding-bug.md`; the ot3 baseline replaces them.


Question: how is a *win* decided in the real engine, and does our harness
measure it the way a public FFA game does?

## Engine rules (tools/game/packages/engine)

- `WinCheckExecution.checkWinnerFFA`: every 10 ticks, the player with the most
  tiles wins when `tiles * 1000 > nonFalloutLand * bar_tenths`. For casual FFA
  (not ranked) the contenders are **all** players, nations included.
- `Config.percentageTilesOwnedToWinTenths`: bar = 80% (`winThresholdTenths`
  override). When `overtime.enabled`, it drops 2 percentage points per minute
  after `startMinutes`, floor 0 (≈ 65 min from a 25-min start).
- `hasWon` also fires at `maxTimerValue` (largest **human** wins) and at the
  170-min hard limit. Roulette/harness configs set neither.
- Public FFA (`tools/game/src/server/MapPlaylist.ts`): `overtime: {enabled:
  true, startMinutes: 25}`. Engine default is **disabled**.

## Harness fidelity gap (fixed in this change)

`src/harness/RealBotGame.ts` never set `overtime`, so every eval so far ran
with a bar that never falls. Public FFA lobbies do. Fix: opt-in flag
`--overtime` (`--overtimeStart`, default 25) → `config.overtime`. Opt-in keeps
every existing result and cache key comparable. Use `--overtime --maxMin 70`
(bar reaches 0 by ~65 min, so every game ends).

## Baseline under overtime (adopted autoplay set)

`results/eval_ot1.jsonl`, 16 seeds, Medium roulette, `--overtime`, 70-min cap:

- 0 wins: 12 dead, 4 lost. Dead median death ≈ 7.7 min.
- Lost: ot1_5 (17.3m, a nation reached 80% before overtime — 53% share at
  15m), ot1_8 (14.0m), ot1_10 (24.9m, share .072), ot1_15 (28.7m, share .103).
- Survivors past 25m: 3 of 16; their shares at death were 1–12%.
- A 63-seed rerun under overtime ended at 59.5 min: a rival won with the bar
  at ≈11%, so the largest player at low bar is enough to win.

## Reading

- Early losses are the nation snowball (one AI at 50%+ by 15 min), not late
  games. Late wins need survival first, then being the largest player when
  the bar falls below their share.
- The bot's `winShare` is a static 0.8 in the adapter (`BotExecution.ts`).
  With overtime the true bar is lower; `holdWin` (off by default), the
  doomsday grab and the nuke ETA read it. Fixing the adapter is a fidelity
  change: it needs its own paired eval (overtime on) before adoption.
- A pushWin/"all-in near the bar" knob would act only in the 2–3 of 16 games
  that reach the window. Not worth a cycle on its own.

## Next

1. Survival to 25 min on overtime lobbies (the gating metric; baseline 3/16).
2. Adapter `winShare` = true bar (fidelity; eval with `--overtime`).
3. Re-measure wins with `--overtime --maxMin 70`; 16-game baseline recorded above.
