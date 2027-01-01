#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Local training vs bots (Linux/macOS entry point). Thin wrapper over
# scripts/run-training.mjs --mode local (Windows: run-local-training.ps1).
# Usage: bash scripts/run-local-training.sh [seeds] [maxMin]
#        OFML_JOBS=8 bash scripts/run-local-training.sh   # optional job cap
# See docs/11-platforms.md.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
exec node "$HERE/scripts/run-training.mjs" --mode local "$@"
