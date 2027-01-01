#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Tracking dashboard (Linux/macOS entry point). Thin wrapper over
# src/dashboard/server.mjs (Windows: dashboard.ps1).
# Usage: ./scripts/dashboard.sh [--port 4173] [--host 127.0.0.1]
# See docs/12-logging-dashboard.md.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
exec node "$HERE/src/dashboard/server.mjs" "$@"
