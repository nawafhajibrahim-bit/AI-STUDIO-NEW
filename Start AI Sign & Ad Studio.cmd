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
rem Close only the old application server that used port 5173.
for /f "tokens=5" %%P in ('netstat -ano ^| findstr ":5173" ^| findstr "LISTENING"') do taskkill /PID %%P /F >nul 2>nul

rem The new application always uses a dedicated port, so it cannot open an older project.
start "AI Sign & Ad Studio Server" /b cmd /c "npm run dev > ""%~dp0ai-studio.log"" 2>&1"
for /l %%I in (1,1,25) do (
  powershell -NoProfile -Command "if ((Test-NetConnection 127.0.0.1 -Port 5191 -InformationLevel Quiet)) { exit 0 } else { exit 1 }" >nul 2>nul && goto open_app
  timeout /t 1 /nobreak >nul
)
echo The application did not start. Open ai-studio.log for details.
pause
exit /b 1

:open_app
start "AI Sign & Ad Studio" http://127.0.0.1:5191
exit /b 0
