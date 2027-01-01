# SPDX-License-Identifier: AGPL-3.0-only
# Local training vs bots (Windows primary entry point; thin wrapper over
# scripts/run-training.mjs --mode local — see docs/11-platforms.md).
# Usage:  .\scripts\run-local-training.ps1 [-Seeds 64] [-MaxMin 45]
#         $env:OFML_JOBS = 8   # optional: cap parallel games for this machine
#Requires -Version 5.1
param(
  [int]$Seeds = 64,
  [int]$MaxMin = 45
)
$ErrorActionPreference = 'Stop'
$Here = Split-Path -Parent $PSScriptRoot
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Error "Node.js >= 20 is required but was not found in PATH. Install from https://nodejs.org then reopen PowerShell."
  exit 2
}
& node (Join-Path $Here 'scripts\run-training.mjs') --mode local --seeds $Seeds --maxMin $MaxMin
exit $LASTEXITCODE
