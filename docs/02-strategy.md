# 02 — Strategy (how to win games)

## The two archetypes

Read the spawn + map shape in the first two minutes, commit to one
archetype, play it consistently. Mixing halfway loses to both.

### City-max (compact, connected land maps)

- Cities to max as early as the map allows — each city raises troop
  capacity *and* gold income, so a city-max nation has a bigger army
  and a faster economy by mid-game.
- Expand and attack with a high troop ratio (~5× the enemy on your
  border is the classic advice; our tuned `trigger`/`reserve` find the
  real number).
- Best where expansion corridors are short and cities can sit on
  high-value interior land (`cityPlace`: deep interior, rail-connected).

### Port-max / trade (water-heavy, fragmented maps)

- Skip most cities; spam ports + factories (gold, no land commitment).
- Hoard gold (~500k) → warship → nuclear arsenal. Nuke into a winning
  share.
- Best where early cities would be vulnerable: the economy sits
  offshore and the enemy must cross water to reach it.
- Warships patrol enemy trade lanes (pirating) for extra gold.

**Our policy** (`src/bot/economy.ts`): coastal nations (ports > 0) lean
trade, inland nations lean city-max; `earlyCity` rushes cities (+ one
port) for the first minutes. The archetype is a build-order bias, not a
hard switch — tuning decides the mix per map.

## Opening (0–5 min)

1. **Spawn** (`src/bot/spawn.ts`): score = `wDist·min(dist,distCap)/distCap
   + wLand·landDensity + wTribe·min(tribes,20)/20 + wWater·waterScore`.
   Far from rivals, land-rich, tribe-rich, water access. Tribes are
   early food; water is ports/boats/trade. See `research/spawn.md`.
2. **Grab free land + tribes** before fighting anyone. While free land
   borders us, cap the defense floor (`openCap`) — land grab beats
   paranoia.
3. **First cities** (`earlyCity`), one port if coastal.
4. **Alliances:** ask threats early (they can't be food); keep weak
   neighbors as food. Nations accept early, then get choosy.

## Mid game (5–20 min)

- **Defense floor** (`src/bot/attack.ts`): keep
  `max(defMin·max, defK·strongest hostile, defSum·others)` home, capped
  at `defCap·max`. Everything above is spare and may be sent out.
- **Ratio gate:** attack only at `troops/defender ≥ trigger`
  (floor ~30%, comfortable ~2×). Prefer weak, rich (structures flip),
  close, already-being-hit, AFK and traitor targets.
- **Counters:** opposing attacks cancel 1:1 (`counter` + `cExtra`).
- **Boats:** snipe coastal structures (small boat *on* the tile steals
  it), chain a boat behind a land attack (double pressure), strike
  traitors overseas. Never send a boat that sails forever (`sailMax`).
- **Defense posts** on threatened fronts; **SAMs** before silos matter
  (`samSave` pauses other builds while a SAM is due).
- **Easy/Medium nations** below their own trigger can't retaliate —
  free food (`medBreak`).

## Late game (20 min+)

- The map is full; land is too expensive by ground. **Nukes break the
  stalemate**, then land-push behind them to cross 80%.
- **MIRV bank** (`src/bot/nukes.ts`): if a non-ally holds ≥ `mirvSave`×
  our land, is ≥1.5× our power and wins within ~20 min (or holds ≥35%),
  stop other builds and bank gold — only while income affords MIRV
  before its win ETA. Fire at once when affordable, land-attack within
  10 s if troops ≥1.22× its remaining.
- **Counter-nuke:** an enemy nuke aimed near our land gets a nuke back
  at its owner within 30 s.
- **Dump at the cap:** surplus troops that would stall the engine's
  send cap go on the weakest neighbor (`dump`).
- **Hold-win:** once within `holdGap` of the line, stop taking land
  early (solo XP pays per minute alive; an early win forfeits it).

## Diplomacy

- Ally **threats** (`troops ≥ allyStrong × ours`), never feed them.
- Keep **weak neighbors as food** — don't waste the alliance cap.
- Renew by value; a **lapsed alliance** with a weak ex-ally is a free
  strike (`lapseStrike`) — never against a nuke-armed ex-ally.
- **Betrayal** is a 30 s window (attackers take 0.5× losses against the
  traitor). Only betray a weaker victim (`betrayOk`) while not under
  attack. See `src/bot/diplomacy.ts`.

## Psychology (advanced, from the wiki)

"Big Mama" strategies condition the opponent: ~10 small attacks at
5–10% to train a low-threat response, then a 45% attack they don't
defend. Naval version: hit with warships, place a boat next to it,
repeat, finish with a 1% boat + 45% ground attack while they're
watching the sea. Nuclear version: spam small nukes to drain their
gold, then H-bombs on the main stack. These are *not* in the policy
yet — see `09-roadmap.md`. The policy's job is to be un-conditionable:
defense floor + counters + SAM cover make feints expensive for the
feinter.
