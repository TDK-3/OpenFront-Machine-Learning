# Research — economy & builds

## Buildings

| Building | Effect |
|---|---|
| City | +25k max pop per level + gold income (city-max archetype) |
| Port | Trade ships (gold), boats, warships (port-max archetype) |
| Factory | Gold income (0.75/city default, ×0.33 if coastal) |
| Missile silo | Launches atom/hydrogen/MIRV nukes |
| SAM launcher | Shoots down incoming nukes |
| Warship | Captures trade ships, shells landings, patrols |
| Defense post | ×6 attacker losses in range 40 (one per tile) |

## Archetypes

- **City-max:** cities to max early → bigger army + faster economy by
  mid-game. Best on compact, connected land.
- **Port-max/trade:** ports + factories → gold with no land
  commitment; hoard ~500k → warship + nukes. Best on water-heavy maps
  where cities would be vulnerable.

Our policy (`src/bot/economy.ts`): coastal → trade bias, inland →
city bias; `earlyCity` rushes cities (+ one port) first. SAMs beat
cities when a silo-holding non-friend has no cover (`samSave` pauses
other builds while a SAM is due).

## Trade & piracy

Trade ships auto-path between ports. Warships capture them (gold).
Ports near the fight = fast warship repair/redeploy — build dispersed
ports near the battle zone, then unleash a fleet at once rather than
trickling warships.

## Nukes

- Atom (~200k) / hydrogen (~1M) / MIRV (~5M) gold costs (adapter
  constants; verify against `DefaultConfig.ts`).
- Nukes destroy ships, buildings, units; land → fallout.
- Nuking an ally (≥100 tiles) = traitor.
- **MIRV bank:** vs a runaway leader (≥ `mirvSave`× our land, ≥1.5×
  power, wins in ~20 min or holds ≥35%), stop builds, bank gold —
  only while income affords MIRV before its win ETA. Fire at once,
  land-push within 10 s if troops ≥1.22× its remaining.
- **Counter-nuke:** enemy nuke aimed near our land → nuke back at its
  owner within 30 s.

## City placement (cityPlace)

Deep interior (distance from land front), distance from coast (halved
when we own warships), rail-cluster connectivity (ally stations 35k/
stop, other 25k, self 10k). Engine scores 25 candidates; ours scores
`citySamples`.
