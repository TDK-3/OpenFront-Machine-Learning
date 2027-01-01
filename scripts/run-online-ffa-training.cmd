@echo off
rem SPDX-License-Identifier: AGPL-3.0-only
rem Double-click entry point (Windows): runs run-online-ffa-training.ps1 in PowerShell.
rem All logic lives in the cross-platform Node core - see docs/11-platforms.md.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0run-online-ffa-training.ps1" %*
set EXITCODE=%ERRORLEVEL%
if not "%EXITCODE%"=="0" pause
exit /b %EXITCODE%
