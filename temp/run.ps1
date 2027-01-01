# SPDX-License-Identifier: AGPL-3.0-only
# TEMP HAND-OFF KIT — Windows entry point (see README.md in this folder).
# Runs the whole driver: engine setup -> survival tune -> adoption eval
# -> long corpus -> proxy refit -> browser install/dev-server/probe.
# Usage (from the repo root, PowerShell):
#   .\temp\run.ps1
#   .\temp\run.ps1 -DryRun
#Requires -Version 5.1
param([switch]$DryRun)
$ErrorActionPreference = 'Stop'
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Error "Node.js >= 20 is required but was not found in PATH. Install from https://nodejs.org then reopen PowerShell."
  exit 2
}
$nodeArgs = @((Join-Path $PSScriptRoot 'driver.mjs'))
if ($DryRun) { $nodeArgs += '--dry-run' }
& node @nodeArgs
exit $LASTEXITCODE
