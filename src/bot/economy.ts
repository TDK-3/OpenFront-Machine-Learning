// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Build policy: cities, ports, factories, silos, SAMs, warships, defense posts.
 *
 * Two archetypes (docs/02-strategy.md):
 *  - City-max: cities to max early — each city level adds troop capacity
 *    (cityPopulationIncrease = 25,000) and gold income. Best on compact,
 *    connected land maps.
 *  - Port-max / trade: ports + factories generate gold with no land
 *    commitment; hoard toward a warship + nuclear arsenal. Best on
 *    water-heavy maps where cities would be vulnerable.
 * The policy reads the map (water access via ports already built / coastal
 * share) and the clock (earlyCity rush) and picks a build order. It never
 * spends gold needed for a due SAM (samSave) or a MIRV bank (nukes.ts).
 */
import type { BotParams } from "./params.js";
import type { GameView } from "./types.js";
import { hostiles } from "./types.js";

export type BuildUnit = "city" | "port" | "factory" | "silo" | "sam" | "warship" | "defensePost" | "upgradeCity";

export interface BuildDecision {
  unit: BuildUnit;
  reason: string;
}

export function decideBuild(view: GameView, p: BotParams): BuildDecision | null {
  const me = view.me;
  const gold = me.gold;
  const c = view.costs;

  // 1. SAM due? A silo-holding non-friend with no SAM cover is a nuke
  //    delivery date. SAMs beat cities (samSave blocks other builds).
  // One pass over hostiles for both stats below (samDue + defPost threat)
  // instead of two scans (hostiles() itself is memoized per view).
  let maxSilos = 0;
  let threat = 0;
  for (const h of hostiles(view)) {
    if (h.silos > maxSilos) maxSilos = h.silos;
    threat += h.troops;
  }
  const samDue = maxSilos > 0 && me.sams < maxSilos;
  if (samDue && gold >= c.sam) return { unit: "sam", reason: "samDue" };
  if (samDue && p.samSave > 0 && gold < c.sam) return null; // save for the SAM

  // 2. Early city rush: cities (+ one port) until earlyCity, then stop.
  if (p.earlyCity > 0 && view.minute < p.earlyCityMin && me.cities < p.earlyCity) {
    if (me.ports === 0 && gold >= c.port) return { unit: "port", reason: "earlyCity:onePort" };
    if (gold >= c.city) return { unit: "city", reason: "earlyCity" };
    return null;
  }

  // 3. Defense posts on threatened fronts (defPost).
  if (p.defPost) {
    if (threat >= p.defPostK * Math.max(1, me.troops) && me.defensePosts < 3 && gold >= c.defensePost) {
      return { unit: "defensePost", reason: "threatenedFront" };
    }
  }

  // 4. Silo timing (earlySilo): first silo from earlySilo minutes, second ~3 min later.
  if (p.earlySilo > 0 && view.minute >= p.earlySilo && me.silos < 2 && gold >= c.silo) {
    return { unit: "silo", reason: "earlySilo" };
  }

  // 5. Warships for pirating (pirateMax) once trade income exists.
  if (p.pirate && me.warships < p.pirateMax && me.ports > 0 && gold >= c.warship * (1 + p.pirateKeep)) {
    return { unit: "warship", reason: "pirate" };
  }

  // 6. City/port/factory ratios. Coastal nations (ports > 0) lean trade;
  //    inland nations lean city-max. Engine defaults: 0.75 factories/city,
  //    0.75 ports/city (factories x0.33 if coastal).
  const factRatio = p.factRatio || (me.ports > 0 ? 0.25 : 0.75);
  const portRatio = p.portRatio || 0.75;
  const wantPorts = Math.ceil(me.cities * portRatio);
  const wantFacts = Math.ceil(me.cities * factRatio);
  if (me.ports < wantPorts && gold >= c.port) return { unit: "port", reason: "portRatio" };
  if (me.factories < wantFacts && gold >= c.factory) return { unit: "factory", reason: "factRatio" };
  // Upgrade before cityMax: at gold >= 1.5x city cost the upgrade check must
  // come first or it is unreachable (the cityMax branch always wins there).
  if (me.cities > 0 && me.cityLevels < me.cities * 5 && gold >= c.city * 1.5) {
    return { unit: "upgradeCity", reason: "upgrade" };
  }
  if (gold >= c.city) return { unit: "city", reason: "cityMax" };
  return null;
}

/** City placement scoring (cityPlace): deep interior + rail-connected wins. */
export function scoreCityTile(depth: number, shoreDist: number, rail: number, p: BotParams): number {
  return p.cityDeepW * Math.min(depth, p.cityDepth) + p.cityShoreW * shoreDist + p.cityRailW * rail;
}
