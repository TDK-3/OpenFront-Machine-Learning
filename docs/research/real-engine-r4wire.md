# Real-engine cycle `r4wire` — wiring grab + navyFreeze (REJECTED, 2027-01-01)

The adopted `surv1` param set shipped with `grab: 1` and `navyFreeze: 1`
set while both knobs were **inert** (declared + documented but never
read by the policy — the r3fix doc's next-steps note). This cycle wired
them per their documented semantics, unit-tested them, and ran the
paired adoption eval. Verdict: **rejected** — the knobs stay
implemented but explicitly 0 in `AUTOPLAY_PARAMS`. This record exists
so nobody re-flips them without changing the semantics first.

## What was wired

- **`grab`** (`attack.ts` `evaluateCandidate`, early candidate before
  the trigger/commit gates): bordering Nation with border-adjacent
  structures (`structuresNearBorder > 0`), troops ≤ `grabRel × ours`
  (×2 when others hit them), while `minute < grabUntil` and
  `grabDist > 0` — score 9.5, sends `grabK × t.troops` (spare-capped).
  Gate bypass is by design ("cheap opportunistic strike").
- **`navyFreeze`** (`attack.ts` `freezeTarget` + `policy.ts` step 7.5):
  1-troop land attack per decision tick on the boat-richest bordering
  non-ally Nation (coastalStructures proxy, then troops), skipped when
  that id is already attacked this tick. Engine fact verified in
  `NationAttackBehavior.holdsBoatsUnderAttack()`: nations hold boat
  launches while ANY incoming attack exists (Medium: 50% of decisions,
  Hard/Impossible: always) — so the pin genuinely suppresses boats.

Unit tests: 3 new cases (grab sizing/window/off; freeze pin fires on
too-strong coastal Nations, off by default; no pin on inland/tribes).
`npm test` 113/113, `tsc --noEmit` clean.

## Eval: wired vs inert (knob-off = exact prior behavior)

`Eval.mjs --difficulty Medium --seeds 16 --maxMin 10 --tag r4wire
--extra "--roulette --bot us" --jobs 1`, both arms running the new
code; control arm sets `grab: 0, navyFreeze: 0` (knob-off reproduces
legacy exactly), candidate arm = adopted set as-is (1/1).

| Arm | n | dead | alive@10m | final share | avg rank | phaseFit |
|---|---|---|---|---|---|---|
| CAND (wired 1/1) | 16 | 9 | 7 | 0.023 | 39.4 | 0.605 |
| CTRL (inert 0/0) | 16 | **5** | **11** | **0.043** | **30.2** | **1.039** |

Paired (harness convention: the `vsControl` line on set[1] shows
arm[1] − arm[0], so here inert − wired): mean **+0.434**, CI
**[+0.128, +0.788]**, sign W8/L1/T7, **p = 0.039** — the wired knobs
are significantly worse. Per-seed: 8 identical, and on 4 seeds the
wired arm died where the inert arm survived (r4wire_2: dead 7.2m vs
alive with 11.5% share; r4wire_1: dead 9.5m vs alive 8.0%; r4wire_8:
dead 6.5m vs alive; r4wire_12: dead 1.8m vs alive).

## Mechanism (seed r4wire_2 event log, wired arm)

The bot carried **five simultaneous small wars** against coastal
nations from minute 3–4: 41 attacks at `14jm1igs` (avg 30k — pecks,
it had 174k–318k counters), 14 at `hqdplcym`, 13 at `e9ifq4nl`, 13 at
`getl2dge`, 12 at `2zdnvo0h`. Grab's gate bypass made every coastal
neighbor with structures and troops ≤ 0.8× ours a permanent peck
target on a crowded map — the exact undercommitted-war pattern the
r3fix `commit` gate exists to prevent, reintroduced through a new
door and now on five fronts at once. Provoked counterattacks began at
4.2m (14jm1igs 174k, 2zdnvo0h 319k), escalated to a seven-nation
dogpile (5epbiei8 291k, o56e8ly3 182k, tc1apga1 665k, e5o65gfj
1.22M); share collapsed 2.6% → 0.3% and the bot died at 7.2m.

The freeze pin compounds it: the engine's defenders cancel opposing
attacks 1:1 and counter-push (`NationAttackBehavior` troop-cancel +
push logic), so a token attack on a strong coastal nation invites a
real counterattack for a 1-troop investment.

## Disposition

- `AUTOPLAY_PARAMS` + `config/bot-params.autoplay.json`: `grab: 0`,
  `navyFreeze: 0` (explicit off; verified key-by-key equal). The
  wiring stays: knob-off reproduces the legacy behavior bit-for-bit
  by construction (every new code path is behind the knob), so the
  adopted r3fix behavior is unchanged.
- Retry criteria (only with changed semantics, then CI>0 adoption
  eval): grab as a **score bonus inside the gated attack path** (no
  gate bypass, no peck sizing — prefer structure-rich targets the
  commit gate already allows us to hit properly); freeze restricted
  to nations weaker than us or already under attack by others.
- `capBot` / `capPush` remain unwired (inert); not in `PARAM_RANGES`,
  so they cost no tune-search budget. Wire them only with the same
  discipline: implement → unit-test → paired eval → adopt/reject.

Harness note (correction to the r3fix doc): `Eval.mjs` prints one
summary line per set; only set[1] carries `vsControl`, and it is
**set[1] − set[0]** (set[0] is labeled `"control": true` regardless of
role). In r3fix the candidate was set[0], so its line showed
CTRL−CAND = −0.34 ("worse" = the control lost); in r4wire the
candidate was again set[0], so inert−wired = +0.434 ("better" = the
control won). Read the raw aggregates alongside.
