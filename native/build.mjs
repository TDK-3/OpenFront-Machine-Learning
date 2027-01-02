// SPDX-License-Identifier: AGPL-3.0-only
// Builds native/build/flood_kernel.node with g++ against the Node N-API
// headers. No package registry is needed. Usage: node native/build.mjs
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, "build", "flood_kernel.node");

function nodeInclude() {
  const candidates = [
    path.join(path.dirname(path.dirname(fs.realpathSync(process.execPath))), "include", "node"),
    "/usr/include/node",
    "/usr/local/include/node",
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "node_api.h"))) return dir;
  }
  throw new Error(`node_api.h not found; looked in ${candidates.join(", ")}`);
}

export function buildFloodKernel({ force = false } = {}) {
  const src = path.join(here, "flood_kernel.cc");
  if (!force && fs.existsSync(out) && fs.statSync(out).mtimeMs >= fs.statSync(src).mtimeMs) return out;
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const r = spawnSync(
    "g++",
    ["-std=c++17", "-O3", "-DNDEBUG", "-shared", "-fPIC", `-I${nodeInclude()}`, src, "-o", out],
    { stdio: "pipe", encoding: "utf8" },
  );
  if (r.status !== 0) throw new Error(`g++ failed:\n${r.stderr}`);
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(buildFloodKernel({ force: true }));
}
