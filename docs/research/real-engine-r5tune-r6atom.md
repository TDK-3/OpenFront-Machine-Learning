# Real-engine cycles `r5tune` / `r5cand` / `r6atom` — tune round 3, first win, offensive atoms (2027-01-01)

Three cycles in one record: the expanded-range Tune cycle (`r5tune`),
its candidate's adoption-check eval (`r5cand` — **rejected**, but the
control recorded the **first real-engine win**), and the offensive-atom
knob (`atomPush`) whose first gate variant was a measured null
(`r6atom` v1) and whose corrected variant is `r6atom2` (verdict below
when run). All runs: real engine `real-v0.38.2`, Medium roulette,
results in gitignored `results/` (cache rows tagged per cycle).

## Cycle `r5tune` — Tune over the expanded ranges

`Tune.mjs --name r5tune --difficulty Medium --gens 3 --pop 6 --seeds 2
--jobs 1 --maxMin 30 --extra "--roulette --bot us" --base
config/bot-params.autoplay.json` — the first Tune cycle with the r3fix
knobs in range (`commit [0,3]`, `chainEvery [0,600]`; `atomPush` added
to RANGES after this run had started). 36 games, 30m cap.

| Gen | Best fit | Wins | Deaths | Notes |
|---|---|---|---|---|
| 0 | −0.034 | 0 | 1 | best share 0.051 |
| 1 | −0.328 | 0 | 2 | both seeds died, share 0 |
| 2 | **+0.293** | 0 | 0 | best share **0.084**, 0 deaths |

Gen-2 best (tuned keys): `trigger 0.764, reserve 0.248, expand 0.037,
rate 18, wDist 1.393, wLand 0.531, wTribe 0.186, distCap 100, defK
1.197, defMin 0.215, allyRange 217, defCap 0.877, cExtra 0.522,
counterMax 0.848, cFloor 0.456, cPart 0.165, dumpAt 0.709, dumpKeep
0.435, dumpRel 2.073, commit 0.922, chainEvery 60`. Direction:
lower trigger + faster decisions (rate 30→18) + higher defK — spend
survival margin on tempo. Fitness is per-generation over 2 seeds
(noisy) — the adoption eval decides.

## Cycle `r5cand` — adoption-check eval (candidate REJECTED; first WIN)

`Eval.mjs --difficulty Medium --seeds 16 --maxMin 30 --tag r5cand
--extra "--roulette --bot us" --jobs 1`, candidate = gen-2 keys on the
adopted base vs control = adopted base as-is.

| Arm | n | win | dead | lost | timeout | final share | avg rank | phaseFit |
|---|---|---|---|---|---|---|---|---|
| CAND (gen-2) | 16 | 0 | **14** | 1 | 1 | 0.017 | 25.4 | 0.285 |
| CTRL (adopted) | 16 | **1** | 10 | 4 | 1 | **0.073** | 26.6 | **1.095** |

Paired (adopted − cand): mean +0.81, CI [−0.227, +2.199], open
(p = 0.289). Candidate CI [−2.20, +0.23] does not clear 0 → **not
adopted**. The gen-2 direction (trigger 0.764, rate 18) buys tempo
with survival and dies at 9.6m average on the bigger 30m horizon.
Tune fitness on 2 seeds does not transfer — the CI>0 rule did its job.

**First real-engine win** (control arm): `r5cand_5`, 16.3m, share
0.801, rank 1/56, SanFrancisco Medium roulette, current adopted params.
Trajectory: 0.118 @5m → 0.347 @10m → 0.736 @15m → win. This is a
post-15m win: **wins_alive progress toward the proxy-refit floor = 1/3**
(previously all 5 cached wins were pre-15m Oceania compact). What
worked: fast snowball on a smaller lobby — conquest compounding from a
strong 5m start, exactly the tempo the 16m winners show.

## Cycle `r6atom` — the offensive-atom knob

Motivation (event-log forensics, `r5tune-t0_1` replay): the bot stalls
at 8–13m with 2.5M troops, 24 cities and 0.7–1.2M **idle gold** while a
Medium AI snowballs to 80% by 16.5m. Two counter-atom bombs fired at
13.1/13.3m (`opponent.nuke` from 3rxl8d4q → atoms back → 1.59M push)
**doubled our share in one minute** (0.031 → 0.059, cities 11 → 18).
The atom+push pattern is the proven closing lever; the policy simply
had no offensive atom branch (only counter-nuke / MIRV-bank / a
stalemate-hydrogen branch that requires SAMs, which are only built
when an *enemy* has silos). (Correction from the later review-tools
pass, `docs/research/review-tools1.md`: "zero nuke events in the
cache" was an artifact — cache rows carry no events; event logs show
counter-nuke exchanges were already routine, e.g. 3 episodes → 5
counter-atoms in the s1 r3fix replay, all with **zero share
conversion** — atoms without a committed push convert nothing.)

Knob: `atomPush` (nukes.ts branch 1.5, params.ts, PARAM_RANGES
[0,5], Tune RANGES mirrored, docs/07). Semantics: with a silo and
`gold >= costs.atomBomb × atomPush`, bomb the biggest bordering
non-ally; the multiple is the gold reserve, so income paces the fire
rate (stateless). Unit-tested (116/116).

### v1 (gate `freeLandBorderTiles === 0`): measured NULL

16 paired seeds at 30m cap: **all 16 tied** (W0/L0/T16, mean 0) —
the knob never fired. On roulette lobbies unowned/fallout land keeps
existing somewhere (the same replay shows 258 terra-nullius attacks
through minute 16), so a "no free land" stall gate is dead logic.
Lesson recorded: gate offensive spend on the **flush treasury**
(the wasted resource), not on map-exhaustion proxies.

### v2 (gold-only gate): OPEN at 32 seeds — knob stays OFF

`r6atom2` (same sets, fresh code hash), extended 16 → 32 seeds after a
thin positive at 16 (candidate CI [+0.002, +0.36], W4/L0/T12):

| Seeds | CAND phaseFit | CTRL phaseFit | CAND−CTRL mean | 95% CI | W/L/T |
|---|---|---|---|---|---|
| 16 | 0.952 | 0.809 | +0.143 | [+0.002, +0.360] | 4/0/12 |
| 32 | 0.560 | 0.531 | **+0.029** | **[−0.169, +0.194]** | 5/1/26 |

Survival identical both sizes (same dead/lost/timeout counts,
avgRank delta < 0.1); the whole effect is share drift (+0.003 final
share at 32 seeds). Direction never negative across both batch sizes,
but the CI straddles 0 → **verdict: open, NOT adopted** (rule: adopt
only on CI > 0). `atomPush` stays implemented + default 0 (knob-off =
legacy, verified); Tune may explore it in future cycles.

Why it underdelivers: in the motivating replay the atoms converted
because we were ALREADY committed (counter target, 1.59M army at
war) — the offensive branch nukes a nation we have no committed force
against, and the commit-gated push often can't follow through on a
still-larger peer. A working variant likely needs target selection
that pairs the atom with a pushable force (e.g., biggest peer we can
out-commit after a garrison break) or lobby-size stratification
(the one win came on a 56-player lobby; 300+ lobbies die early
regardless).

## Next steps (feeds TODO #1)

1. Accumulate post-15m wins (1/3 done): 30m-cap batches with the
   adopted set; the first win suggests smaller lobbies + strong early
   tempo are the win recipe — consider lobby-size-stratified evals.
2. When wins_alive ≥ 3: `python3 tools/analysis/proxy_fit.py
   results/games_cache.jsonl 15`.
3. Closing-lever redesign (r6atom2 lesson): pair offensive atoms with
   a pushable force, or gate them on "we would out-commit the target
   after a garrison break"; tune `atomPush` only inside such a pair.
4. Tuner hygiene: r5tune mutated `rate` down to 18 and died for it;
   consider clamping `rate` to ≥ 24 in PARAM_RANGES (decision cadence
   below 2.5s starves budgets) — or let Tune explore it with more
   seeds per generation (seeds 2 → 4) once CPU allows.
