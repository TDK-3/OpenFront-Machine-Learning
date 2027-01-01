# 00 — Overview

## Goal

Learn to play [OpenFront.io](https://openfront.io/) — against bots and
against players — with the highest possible win percentage. Win = first
side to hold **strictly more than 80% of the map's land** (80.00% has not
won; 80.01% has). Lose = eliminated (0% land).

## The core loop

```
  hypothesize a change (edit params / policy)
        │
        ▼
  run headless games on CPU ──► paired eval on shared seeds
        │                              │
        │                              ▼
        │                    adopt only if 95% CI > 0 (or p < 0.05)
        ▼                              │
  evolutionary tuning over ~20 params ◄┘
        │
        ▼
  validate on the online-FFA mix (stand-ins) ──► play in browser
```

Games run on CPU; an agent (human or AI) only plans, reads results and
edits the bot. That keeps token/cost use low and makes every change
measurable. This is the reference bot's method, adopted wholesale.

## Two training regimes

| | Local (vs bots) | Online (vs players) |
|---|---|---|
| Opponents | Impossible nations (real engine) / mock bots (CI) | Stand-ins: human-type players driven by Impossible AI |
| Lobbies | Fixed maps, seeded | `--roulette`: real public-FFA (map, players) mix drawn by seed |
| Bot slot | Human slot via autoplay patch | Human slot via autoplay patch (`--bot us`) |
| Length | 45 min default | 75 min default |
| Metric | `phaseFit` (short games) | `fit` (win-dominated) + `pwin15` proxy |
| Doc | `04-training-local.md` | `05-training-online.md` |

## What "good" looks like

- **Opening (0–5 min):** scored spawn (far from rivals, land-rich,
  tribe-rich, water access), grab free land + tribes, first cities.
- **Early-mid (5–20 min):** defense floor holds, ratio-gated attacks
  (≥30% floor, ~2x comfortable), city-max *or* port-max archetype
  committed by map shape, alliances with threats only.
- **Late (20 min+):** MIRV bank vs the runaway leader, SAM cover before
  silos matter, nukes to break stalemates, land push behind them to
  cross 80%.

Full strategy: `02-strategy.md`. Mechanics + formulas: `01-game-mechanics.md`
and `research/`.

## Repo map

See `README.md` (layout) and `AGENTS.md` (contributor/AI contract).
Reference provenance: `reference/REFERENCE_INDEX.md`.
