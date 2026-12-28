@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul || (
  echo Node.js 20 or newer is required. Install it, then run this shortcut again.
  pause
  exit /b 1
)
if not exist node_modules (
  echo Preparing AI Sign ^& Ad Studio for its first run...
  call npm install || (pause & exit /b 1)
)

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-ai-studio.ps1"
for /l %%I in (1,1,30) do (
  powershell -NoProfile -Command "if (Test-NetConnection 127.0.0.1 -Port 5391 -InformationLevel Quiet) { exit 0 } else { exit 1 }" >nul 2>nul && goto open_app
  timeout /t 1 /nobreak >nul
)
echo AI Sign ^& Ad Studio did not start.
echo See ai-studio-error.log in this folder for the reason.
pause
exit /b 1

:open_app
start "" http://127.0.0.1:5391
exit /b 0
