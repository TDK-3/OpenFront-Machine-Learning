# SPDX-License-Identifier: AGPL-3.0-only
# Smoke test (Windows primary entry point; thin wrapper over the
# cross-platform Node core scripts/smoke.mjs — see docs/11-platforms.md).
# Usage:  .\scripts\smoke.ps1
#Requires -Version 5.1
param([string[]]$Rest = @())
$ErrorActionPreference = 'Stop'
$Here = Split-Path -Parent $PSScriptRoot
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Error "Node.js >= 20 is required but was not found in PATH. Install from https://nodejs.org then reopen PowerShell."
  exit 2
}
& node (Join-Path $Here 'scripts\smoke.mjs') @Rest
exit $LASTEXITCODE
