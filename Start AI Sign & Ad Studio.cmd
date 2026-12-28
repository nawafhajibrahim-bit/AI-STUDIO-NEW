@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul || (
  echo Node.js is required. Install Node.js 20 or newer, then run this shortcut again.
  pause
  exit /b 1
)
if not exist node_modules (
  echo Preparing AI Sign ^& Ad Studio for its first run...
  call npm install || (pause & exit /b 1)
)
start "AI Sign & Ad Studio" http://127.0.0.1:5173
call npm run dev
