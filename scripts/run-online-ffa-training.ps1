# SPDX-License-Identifier: AGPL-3.0-only
# Online-FFA training vs players — stand-in simulation, no real public
# games (Windows primary entry point; thin wrapper over
# scripts/run-training.mjs --mode online — see docs/11-platforms.md).
# Usage:  .\scripts\run-online-ffa-training.ps1 [-Seeds 64] [-MaxMin 75]
#         $env:OFML_JOBS = 8   # optional: cap parallel games for this machine
#Requires -Version 5.1
param(
  [int]$Seeds = 64,
  [int]$MaxMin = 75
)
$ErrorActionPreference = 'Stop'
$Here = Split-Path -Parent $PSScriptRoot
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Error "Node.js >= 20 is required but was not found in PATH. Install from https://nodejs.org then reopen PowerShell."
  exit 2
}
& node (Join-Path $Here 'scripts\run-training.mjs') --mode online --seeds $Seeds --maxMin $MaxMin
exit $LASTEXITCODE
