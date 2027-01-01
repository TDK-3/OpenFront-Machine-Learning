#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Engine setup (Linux/macOS entry point). Thin wrapper over the
# cross-platform Node core scripts/setup-engine.mjs — all logic lives
# there exactly once (Windows uses scripts/setup-engine.ps1).
# Usage: bash scripts/setup-engine.sh [--commit v0.38.2] [--dry-run]
# See docs/11-platforms.md.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
exec node "$HERE/scripts/setup-engine.mjs" "$@"
