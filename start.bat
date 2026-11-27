@echo off
title X-TOOLS Recruiting Workstation
cd /d "%~dp0"
echo ========================================
echo   X-TOOLS Workstation Starting...
echo   Frontend: http://localhost:5173
echo   Backend:  http://localhost:3100
echo ========================================
where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js not found. Please install Node.js 22+.
  pause
  exit /b 1
)
if not exist "node_modules" (
  echo Installing dependencies...
  call npm.cmd install
)
start "" cmd /c "timeout /t 3 /nobreak >nul & start http://localhost:5173"
call npm.cmd run dev
pause