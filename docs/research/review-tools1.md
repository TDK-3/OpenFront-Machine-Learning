# Review tools #1 — replay-driven knowledge, first increment (2027-01-01)

Roadmap #5 first increment: `tools/analysis/review_tools.py`, a pure-
stdlib miner that turns `results/logs/*.events.jsonl` (one game per
file, actor "us") into per-game behavioral features + outcome-bucket
comparisons + rule-based findings — the tactic checks that the per-game
forensics in `real-engine-r3fix.md`, `real-engine-r4wire.md` and
`real-engine-r5tune-r6atom.md` previously did by hand, now corpus-wide.

## Usage

```
python3 tools/analysis/review_tools.py results/logs tools/results/logs
python3 tools/analysis/review_tools.py --json review.json <dirs...>
```

Eval batches log events only with `--events` (they default to
`--noEventLog` for speed); plain BotGame runs always log. Features per
game: tempo (attacks/min, send-ratio median/max), provocation
(multi-front peak: distinct attack targets in any rolling minute),
contact (first-hit minute, attacker census, last-2-min dogpile size),
stall (longest share plateau ≥ 2m from minute 2 at < +0.005/min +
peak gold), diplomacy (requests, requests-to-past-attackers, renewals),
boats (per-target per-minute peak), nukes (per-episode share delta over
the following 2 minutes), builds.

## First pass (9 complete logs: s1 replays pre/post-r3fix, smoke,
r4wire_2, r5tune-t0_1; deterministic same-seed replays appear once per
file, so buckets over-count s1)

Findings that match the hand-done forensics (tool validates itself):

- **Dogpile census**: ≥3 attackers in the last 2 minutes in 7/9 games —
  the standard death mode; the two timeouts had 4 (survived it).
- **Stall + idle gold**: the two stalled games (≥4m plateau) carry a
  median peak gold of **1.25M** vs **120k** in the unstalled ones — the
  r6atom motivation quantified across the corpus.
- **Provocation**: r4wire_2 (rejected wiring) shows multi-front peak 8
  and 43 alliance requests aimed at nations that had attacked us — the
  rejected grab semantics in one number. Post-r3fix replays: peak 4-5,
  requests 11 (with renewals — alliances actually formed).
- **Boat cadence**: pre-r3fix s1 peaks at 11 boats/target/minute; post-
  r3fix replays sit at 6 (chainEvery cap + outstanding-wave gate).

New discovery (correction to `real-engine-r5tune-r6atom.md`):

- **Counter-nuke exchanges were already routine.** The s1 r3fix replay
  logs show 3 `opponent.nuke` episodes from `g962kkx1` → **5 counter-
  atoms fired** (counterNuke path works; Medium nations nuke from their
  war fund). All had `shareDelta2min = 0.0` — even five atoms with no
  committed follow-up push converted zero land. The r6atom2 lesson
  (atoms must pair with a pushable force) is now measured three ways:
  the successful 13m double-conversion (1.59M push behind), the 32-seed
  open verdict, and these zero-conversion counter-volleys.
- `requestsToAttackers` semantics: requests aimed at nations that
  attacked us at ANY earlier point — post-`allyNoAttack` these fire in
  the gaps between attack windows (the adapter re-asks after its 60s
  cooldown once the attacker's outgoing wave drops). Not a gate
  violation; high values still mark bad diplomatic targets (their
  relation to us just went negative).

## Next increments (roadmap #5)

1. Grow the mined corpus: run eval batches with `--events` (logs are
   ~100 KB/game; keep mining batches separate from cache-critical
   runs), then re-run the miner for stable bucket medians (current n
   is too small for per-bucket statistics).
2. Spawn atlas: aggregate `action.spawn` tiles by (map, tile bucket)
   vs share@5m from checkpoints — needs a bigger `--events` corpus.
3. Expansion sim + feint/stack tactic checks: port from the reference
   `review-tools/` pattern once the reference repo is reachable (it
   was not: `Deeznull2/openfront-bot` API 404 at review time).
4. Feed findings into param proposals: idle-gold stall → closing-lever
   redesign (atom+push pairing, r6atom2 next steps); early-hit games →
   spawn/defense weight proposals.
