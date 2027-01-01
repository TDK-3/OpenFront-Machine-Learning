@echo off
rem SPDX-License-Identifier: AGPL-3.0-only
rem Double-click entry point (Windows): runs dashboard.ps1 in PowerShell.
rem All logic lives in src/dashboard/server.mjs - see docs/12-logging-dashboard.md.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0dashboard.ps1" %*
set EXITCODE=%ERRORLEVEL%
if not "%EXITCODE%"=="0" pause
exit /b %EXITCODE%
