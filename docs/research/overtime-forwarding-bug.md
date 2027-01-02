# Bug: wrapper-launched `--overtime` runs did not enable overtime

## Finding

`src/harness/BotGame.ts` (the wrapper that `Eval.mjs` and the CLI call) builds
the real-runner command from an explicit argument list. `--overtime` and
`--overtimeStart` were not in it, so the child `RealBotGame` always started
with the engine default: overtime off. Every run launched through the
wrapper with `--overtime` (including via `Eval.mjs --extra`) ran with the
plain 80% win bar, not the public FFA overtime bar.

Verified: `--overtime --overtimeStart 2` through the wrapper printed
`overtime=off` before the fix and `overtime=on@2` after it (the start line
now reports the setting).

Fix: the wrapper forwards `--overtime` and `--overtimeStart`
(`src/harness/BotGame.ts`), and the start log line reports them.

## Which results are affected

Any run through the wrapper that used `--overtime`. In this session:

| tag / record | what it claimed | status |
|---|---|---|
| `ot1` (16 seeds, 70m) | 0 wins, overtime baseline | **invalid premise** (ran with overtime off) |
| `ot2` (16 seeds, 70m) and its forensics | stall, ally lock, win-bar gap (`ot2_6` "bar ~59%") | **invalid premise**: the bar it measured against was not active |
| `bo1` (betrayOk 0.5, 16 seeds) | null | **invalid premise** (overtime-era test) |
| `surv2` (32 seeds, 30m) | death-time survival, 26 dead / 6 lost | deaths before minute 25 unaffected; lost/late outcomes **may differ** |
| `hold1` (holdMin, 32 seeds) | null | deaths before 25m unaffected |
| `def1` (defSum, 32 seeds) | open, tie-heavy | deaths before 25m unaffected; late-game outcomes **may differ** |
| `freeStall`/`frontCap` single game (`ot2_5`) | stall mechanism | **invalid premise** for the win-bar reading |
| `winsmall1_63` (60m overtime smoke) | "won by another player" | run with overtime off |

Before this fix, runs without `--overtime` were unaffected, so the
pre-overtime records (`winacc1/2`, `winsmall1/60`, `r3fix`, `r5*`, `r6atom`,
`surv1`) stand as written.

Direct RealBotGame runs (not through the wrapper) passed the flag to the
child correctly, so any overtime runs done that way are valid.

## What still holds

The death-time results (mean death ~9–10 min, the dogpile pattern, lobby
size dependence) come from minutes before the overtime window opens and are
not affected. Only claims about what happens after minute 25, and any
win-bar arithmetic, need re-checking.

## Next

- `ot3`: 16 seeds, 70 min, autoplay, overtime on, through the fixed wrapper
  (running; results to `docs/research/overtime-baseline-ot3.md`).
- Rerun `freeStall`/`frontCap` and `betrayOk` under overtime before
  treating their nulls as final.
