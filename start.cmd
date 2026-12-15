@echo off
setlocal
set "ELECTRON_RUN_AS_NODE="
cd /d "%~dp0desktop"
if not exist "node_modules\electron\dist\electron.exe" (
  echo [gang] electron runtime missing
  pause
  exit /b 1
)
start "" "node_modules\electron\dist\electron.exe" .
