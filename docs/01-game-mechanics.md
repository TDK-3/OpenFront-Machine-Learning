# 01 — Game mechanics (what the bot must know)

Sources: [OpenFront wiki](https://openfront.miraheze.org/wiki/OpenFront.io)
(Combat, Attacking Guide), [How to Win OpenFront](https://openfront.fyi/guides/how-to-win-openfront/),
OpenFrontIO `DefaultConfig.ts`. Paraphrased; see `research/` for detail.

## Win / lose

- **Win:** one side's share of usable land crosses the live threshold —
  **>80%** in almost every public FFA (strictly greater-than check).
- **Lose:** eliminated (0% land). AFK/disconnected players count as
  eliminated for the attacker (no troop loss attacking them).

## Troops (population)

```
maxPop = 2 * (basePop) + cityBonus
  basePop   = numTilesOwned^0.6 * 1000 + 50000
  cityBonus = sumOfCityLevels * 25000        (cityPopulationIncrease = 25,000)
growth/tick = (10 + currentPop^0.734) * (1 - currentPop/maxPop)
```

- More tiles → higher max pop. Higher city levels → +25k each.
- Growth is fastest near **half of max pop**; attacking with ~50% of max
  maximizes growth. Sending 100% of troops into an attack collapses your
  growth rate and invites a third-party attack — never do it.
- Population splits between **defending troops** and **workers**.
  Workers reproduce ~30% faster and generate gold, but don't defend.
  Troops committed to an attack (land or boat) don't defend or grow.
- Difficulty scales bot/nation max pop (Easy 50%, Normal 75% of player).

## Combat (land)

- Attack by clicking bordering enemy territory; the **Attack Ratio**
  slider sets what fraction of troops you send. Clicking again adds more.
- Defender loses `shield/10` per tile. Attacker losses scale with
  defender losses, modified by terrain:
  **Plains −10% losses > Highlands +10% > Mountains +30%**.
- **Defense posts** (range 40 tiles, one per tile, no stacking):
  attacker losses ×6, attack speed −66%, 2× losses per unit time.
- **Traitor debuff:** betraying an ally → attackers take **0.5× losses**
  against you for 30 s. Betrayal is a free-kill window — if you're the
  attacker.
- **Surround bonus:** fully surround a territory (or split it so a part
  has no coastal border) → take it instantly with 0 defender loss.
- **Retreat penalty:** 25% of surviving troops lost on retreat.
- **Boat stacking (v26.16+):** troops in boats don't count toward max
  pop — retreat a boat to effectively exceed your cap. (Advanced; see
  `research/combat.md`.)

### The ratio rule

Community rule of thumb, from the weighted attack resolution:

- **Floor:** attack when your troops ≥ **30%** of the defender's.
- **Comfortable:** ~**2×** the defender wins almost every border fight.
- Our `trigger` param is the tuned version of the floor; `reserve` is
  what we keep home. See `src/bot/attack.ts`.

## Economy

- **Cities:** +troop capacity (25k/level) and gold income. City-max
  archetype: max cities early.
- **Ports + factories:** gold with no land commitment. Port-max/trade
  archetype: spam ports/factories, hoard gold (~500k) → warship + nukes.
- **Trade ships** auto-path between ports; **warships** capture them
  (pirating = gold). Ports near the fight = fast warship repair/redeploy.
- **Missile silos** launch nukes (atom / hydrogen / MIRV); **SAM
  launchers** defend. Nukes destroy ships, buildings, units and turn
  land to fallout. Nuking an ally (≥100 tiles destroyed) = traitor.
- **Alliances:** 5 min, then renew or it lapses. Betrayal = traitor
  debuff (defense −50% for 30 s in the wiki's terms; attackers take
  0.5× losses — same window, two descriptions).

## Navy

- **Transport ships** carry troops to land (amphibious assaults, snipes).
  Landing forces are fragile: one warship shot wipes them. Send 1%,
  land, then reinforce.
- **Warships** patrol, capture trade ships, shell landings.
- Captured structures flip to the tile owner — a boat landing *on* an
  enemy port/city tile steals it.

## Doomsday Clock

Some lobbies drain land after a timer. When your land is (or soon will
be) under the bar and you're not the leader, grab land with the troops
the drain would take anyway (`doomAware`).

## What the bot models vs ignores

| Modeled in policy | Ignored / simplified (mock) |
|---|---|
| Troop/max formulas, defense floor, ratio gate | Exact per-tile combat resolution |
| Terrain (via target scoring) | Fallout, rail networks (scored, not simulated) |
| Defense posts, traitor window, AFK | Boat stacking, navyFreeze (param exists, mock ignores) |
| City/port/factory ratios, SAM/silo timing | Trade-ship pathing (pirate = hotspot heuristic) |
| MIRV bank, counter-nuke | MIRV trajectories (adapter maps kind → engine call) |

The mock engine (`src/harness/mockEngine.ts`) implements the formulas
above with simplified resolution. The real engine implements all of it —
which is why mock win rates don't transfer (`04-training-local.md`).
