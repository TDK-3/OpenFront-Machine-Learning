#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Online-FFA training vs players — stand-in simulation, no real public
# games (Linux/macOS entry point). Thin wrapper over
# scripts/run-training.mjs --mode online (Windows: .ps1 of the same name).
# Usage: bash scripts/run-online-ffa-training.sh [seeds] [maxMin]
#        OFML_JOBS=8 bash scripts/run-online-ffa-training.sh
# See docs/11-platforms.md.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
exec node "$HERE/scripts/run-training.mjs" --mode online "$@"
