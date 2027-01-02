// SPDX-License-Identifier: AGPL-3.0-only
// Aggregate a V8 .cpuprofile by source file / function and by package group.
// Usage: node tools/analysis/cpuprofile_agg.mjs <file.cpuprofile> [topN]
// Profile a real game with:
//   NODE_OPTIONS="--cpu-prof --cpu-prof-dir=/tmp/prof" node --import tsx src/harness/BotGame.ts ...
// (BotGame delegates to a child process; NODE_OPTIONS reaches the child.)
import fs from "node:fs";

const [file, topArg] = process.argv.slice(2);
if (!file) { console.error("usage: cpuprofile_agg.mjs <file.cpuprofile> [topN]"); process.exit(2); }
const top = Number(topArg ?? 25);
const p = JSON.parse(fs.readFileSync(file, "utf8"));
const byId = new Map(p.nodes.map((n) => [n.id, n]));
const counts = new Map();
p.samples.forEach((id, i) => counts.set(id, (counts.get(id) ?? 0) + (p.timeDeltas[i] ?? 0)));

const byFile = new Map();
const byFn = new Map();
const byGroup = new Map();
let total = 0;
for (const [id, t] of counts) {
  const cf = byId.get(id).callFrame;
  total += t;
  let f = cf.url.replace(/^file:\/\/\/.*?\/OpenFront-Machine-Learning\//, "") || `(${cf.functionName || "native"})`;
  if (f.includes("node_modules")) f = "node_modules:" + f.split("node_modules/").pop().split("/")[0];
  byFile.set(f, (byFile.get(f) ?? 0) + t);
  const fnKey = `${cf.functionName || "(anon)"} @ ${f}:${cf.lineNumber + 1}`;
  byFn.set(fnKey, (byFn.get(fnKey) ?? 0) + t);
  const group = f.startsWith("tools/game/packages/engine-lib") ? "engine-lib (tiles/config/map)"
    : f.startsWith("tools/game/packages/engine/src/execution/bot") || f.startsWith("tools/game/tests/bot") ? "bot adapter"
    : f.startsWith("tools/game/packages/engine") ? "engine (execution/game/pathfinding)"
    : f.startsWith("node:") || f.startsWith("(") || f.startsWith("node_modules") ? "runtime / node_modules / idle"
    : "other";
  byGroup.set(group, (byGroup.get(group) ?? 0) + t);
}
const pct = (t) => ((100 * t) / total).toFixed(1).padStart(5) + "%";
console.log(`total sampled ms: ${(total / 1000).toFixed(0)}`);
console.log("\n## by group");
[...byGroup].sort((a, b) => b[1] - a[1]).forEach(([g, t]) => console.log(pct(t), g));
console.log("\n## by file");
[...byFile].sort((a, b) => b[1] - a[1]).slice(0, top).forEach(([f, t]) => console.log(pct(t), f));
console.log("\n## by function");
[...byFn].sort((a, b) => b[1] - a[1]).slice(0, top).forEach(([f, t]) => console.log(pct(t), f));
