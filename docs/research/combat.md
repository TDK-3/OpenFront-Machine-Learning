# Research — combat math

Sources: OpenFront wiki (Combat, Attacking Guide). Paraphrased.

## Troop growth

```
maxPop = 2*(tiles^0.6*1000 + 50000) + cityLevels*25000
growth/tick = (10 + pop^0.734) * (1 - pop/maxPop)
```

Growth peaks near half of max pop. Attacking at ~50% of max pop
maximizes growth; sending 100% collapses it. Workers reproduce ~30%
faster than defenders and generate gold but don't defend.

## Land combat resolution

- Defender loses `shield/10` per tile.
- Attacker losses scale with defender losses × terrain:
  Plains −10%, Highlands +10%, Mountains +30%.
- **Defense post** (range 40, one per tile): attacker losses ×6,
  speed −66%, 2× losses per unit time.
- **Traitor:** attackers take 0.5× losses for 30 s after a betrayal.
- **Surround:** fully surround (or split off a part with no coastal
  border) → instant take, 0 defender loss.
- **Retreat:** 25% penalty on surviving troops.
- **Attack speed:** base by terrain (Plains +10%, Mountains −25%) ×
  elasticity (attacker size vs defender: +0.5%/1% between 5%–10×,
  +0.1%/1% beyond 10×, none below 5%).

## The ratio rule

- Floor: attack at ≥30% of defender troops.
- Comfortable: ~2× wins almost every border fight.
- Our `trigger` (default 0.55) is the tuned floor; `reserve` (0.35)
  is what we keep home. The mock engine implements the formulas with
  simplified resolution; the real engine is exact.

## Advanced: boat stacking (v26.16+)

Troops in boats don't count toward max pop. Retreat a boat to
effectively exceed your cap, then send with more troops than your max.
Counterplay: warships shell landing forces (one shot wipes them) —
send 1%, land, then reinforce.

## Advanced: Big Mama (conditioning)

~10 small attacks at 5–10% train a low-threat response, then a 45%
attack they don't defend. Naval/nuclear variants exist (see
`02-strategy.md`). Our defense floor + counters make feints expensive
for the feinter; the bot does not (yet) feint.
