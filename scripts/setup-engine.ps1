# SPDX-License-Identifier: AGPL-3.0-only
# Engine setup (Windows primary entry point; thin wrapper over the
# cross-platform Node core scripts/setup-engine.mjs — see docs/11-platforms.md).
# Downloads OpenFrontIO at the pinned version into tools\game\, applies the
# autoplay patch, copies the bot + harness in, installs dependencies.
# Usage:  .\scripts\setup-engine.ps1 [-Commit v0.38.2] [-DryRun]
#Requires -Version 5.1
param(
  # Empty = the Node core's pinned default (single source of truth in
  # scripts/setup-engine.mjs — bump the engine pin there, not here).
  [string]$Commit = '',
  [switch]$DryRun
)
$ErrorActionPreference = 'Stop'
$Here = Split-Path -Parent $PSScriptRoot
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Error "Node.js >= 20 is required but was not found in PATH. Install from https://nodejs.org then reopen PowerShell."
  exit 2
}
$nodeArgs = @((Join-Path $Here 'scripts\setup-engine.mjs'))
if ($Commit) { $nodeArgs += @('--commit', $Commit) }
if ($DryRun) { $nodeArgs += '--dry-run' }
& node @nodeArgs
exit $LASTEXITCODE
