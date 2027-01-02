# Survival in the first ~10 minutes: dogpile forensics and holdMin (NOT adopted)

Goal (roadmap from `freestall-frontcap.md`): survival to ~10-25 min, where
our 0–3% share games end. Corpus: `surv2` (32 seeds, Medium roulette,
overtime on, 30-min cap, event logs in `tools/results/logs/surv2_*`;
summary `results/eval_surv2.jsonl`). Note: the earlier ot2 event logs were
lost in a workspace reset, so this batch is the corpus for this cycle.

## Outcomes (surv2)

26 dead, 6 lost (rival won), 0 wins. Dead median ≈ 9.5 min.
By lobby size (players incl. nations): 56p dead 5/5 (median 7.5 min);
76p 3 dead / 4 lost (median 18.7); 126p 11 dead / 1 lost (13.7);
226p 1/1 (20.8); 526p 6/6 dead (7.1).

## Findings

1. **Dogpile is universal.** In games dead by 10 min we were hit by a median of
   5 distinct attackers. Every early-dead game had 2–12 attackers in the first
   10 min, and one victim id per game (us).
2. **Lobby size is the strongest structural factor.** 526-player lobbies died at
   a median of 7 min in 6/6 games; 76-player lobbies mostly survived (4 of 7
   were lost to a rival's win rather than dead). Consistent with the winacc
   split (≤100p ~2× longer survival).
3. **Attacker strength is not the separator.** Median attacker/our-troops
   ratio at the attack moment: 0.22 in dead games vs 0.10 in lost games —
   a weak signal, and the wrong direction for the "overcommit" story.
4. **Our commitment is not the separator.** Troops we had out in the 2 min
   before the first incoming attack, as a share of home troops: median 0.66
   (dead) vs 1.2 (survived). Survivors committed more, not less.
5. **Retaliation ≈ 50% in both groups.** The first nation we attacked hit us
   back within 3 min in about half the games, early-dead or survived alike.
   Early provocation alone does not separate the groups.

## Test: holdMin (retaliation-only player attacks before a minute) — NULL

Paired vs control, 32 seeds, 30-min cap, phaseFit (`results/eval_hold1.jsonl`):

| arm | mean Δ | CI | W/L/T | verdict |
|---|---|---|---|---|
| holdMin 4 | +0.098 | [−0.339, +0.549] | 7/3/22 | open |
| holdMin 8 | −0.011 | [−0.704, +0.708] | 5/5/22 | open |

Average death barely moved (9.5 → 9.1 / 9.2 min). Wins 1/1/0 vs control 1.
Not adopted; `holdMin` stays 0.

## Reading

Self-initiated early fights are not what kills us. The dogpile arrives
regardless of our early behaviour, and its rate depends mostly on lobby size.
The bot cannot change lobby size, so survival in 526-player lobbies needs a
defensive mechanism that the current knobs (defK, defMin, counters,
alliances) do not provide — or those games are simply not winnable.

## Next

1. Lobby-size stratified policy: evaluate knobs separately on ≤126p and
   ≥226p lobbies, since the win mass sits in the small ones.
2. Defence under a 5+ attacker dogpile: measure home troops at the moment the
   fifth distinct attacker appears, and test a reserve floor that scales with
   incoming attackers (knob candidate).
