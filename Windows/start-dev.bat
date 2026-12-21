@echo off
setlocal EnableExtensions
chcp 65001 >nul
cd /d "%~dp0"
title WeCom Reminder Hub (dev)

if not exist ".venv\Scripts\python.exe" (
  echo Please run start.bat once to create .venv and install backend dependencies.
  pause
  exit /b 1
)

where npm >nul 2>nul
if errorlevel 1 (
  echo Node.js / npm was not found. Install Node.js 18+ first.
  pause
  exit /b 1
)

if not exist "frontend\node_modules" (
  echo Installing frontend dependencies ...
  pushd frontend
  call npm install
  popd
)

echo Starting backend with auto-reload on http://127.0.0.1:8765 ...
start "rb-backend" cmd /k ".venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8765 --reload"

echo Starting Vite dev server on http://localhost:5173 ...
start "" "http://localhost:5173/"
pushd frontend
call npm run dev
popd
