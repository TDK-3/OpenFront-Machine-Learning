@echo off
rem TEMP HAND-OFF KIT — double-click entry point (see README.md).
cd /d "%~dp0"
node driver.mjs %*
echo.
echo === driver finished (exit %ERRORLEVEL%) ===
echo Push back temp\results and temp\logs (plus results\games_cache.jsonl
echo and src\harness\stats.mjs if the summary says weights were applied).
pause
