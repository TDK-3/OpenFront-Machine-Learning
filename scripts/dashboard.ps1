# SPDX-License-Identifier: AGPL-3.0-only
# Tracking dashboard (Windows primary entry point; thin wrapper over
# src/dashboard/server.mjs — see docs/12-logging-dashboard.md).
# Usage:  .\scripts\dashboard.ps1 [-Port 4173] [-HostAddress 127.0.0.1]
#Requires -Version 5.1
param(
  [int]$Port = 4173,
  [string]$HostAddress = '127.0.0.1',
  [string[]]$Rest = @()
)
$ErrorActionPreference = 'Stop'
$Here = Split-Path -Parent $PSScriptRoot
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Error "Node.js >= 20 is required but was not found in PATH. Install from https://nodejs.org then reopen PowerShell."
  exit 2
}
& node (Join-Path $Here 'src\dashboard\server.mjs') --port $Port --host $HostAddress @Rest
exit $LASTEXITCODE
