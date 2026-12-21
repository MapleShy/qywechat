@echo off
setlocal EnableExtensions
chcp 65001 >nul
cd /d "%~dp0"
title WeCom Reminder Hub

set "PY=.venv\Scripts\python.exe"

if not exist "%PY%" (
  echo [1/3] Creating Python virtual environment .venv ...
  where py >nul 2>nul
  if errorlevel 1 (
    where python >nul 2>nul
    if errorlevel 1 (
      echo.
      echo Python 3.10+ was not found.
      echo Install Python from https://www.python.org/downloads/ and tick "Add python.exe to PATH".
      pause
      exit /b 1
    )
    python -m venv .venv
  ) else (
    py -3 -m venv .venv
  )
  if not exist "%PY%" (
    echo Failed to create virtual environment.
    pause
    exit /b 1
  )
  echo [2/3] Installing Python dependencies ...
  "%PY%" -m pip install --upgrade pip
  "%PY%" -m pip install -r requirements.txt
  if errorlevel 1 (
    echo.
    echo Dependency installation failed. Check your network or configure a pip mirror, then run start.bat again.
    pause
    exit /b 1
  )
)

if not exist "frontend\dist\index.html" (
  echo [build] frontend\dist not found, trying to build the web UI with npm ...
  where npm >nul 2>nul
  if errorlevel 1 (
    echo.
    echo frontend\dist is missing and npm was not found.
    echo Install Node.js 18+ then run inside the frontend folder: npm install, then npm run build.
    pause
    exit /b 1
  )
  pushd frontend
  call npm install
  call npm run build
  popd
  if not exist "frontend\dist\index.html" (
    echo Frontend build failed.
    pause
    exit /b 1
  )
)

if not defined REMINDER_OPEN_BROWSER set "REMINDER_OPEN_BROWSER=1"
if "%PORT%"=="" set "PORT=8765"
echo.
echo Starting WeCom Reminder Hub at http://127.0.0.1:%PORT% ...
echo Your browser will open automatically. Press Ctrl+C in this window to stop the service.
echo.
"%PY%" -m app.main
echo.
echo Service stopped.
pause
