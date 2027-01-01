#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Smoke test (Linux/macOS entry point). Thin wrapper over the cross-platform
# Node core scripts/smoke.mjs — the logic lives there exactly once
# (Windows uses scripts/smoke.ps1). See docs/11-platforms.md.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
exec node "$HERE/scripts/smoke.mjs" "$@"
