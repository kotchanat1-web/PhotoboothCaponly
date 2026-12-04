@echo off
rem Opens the booth program with the settings in app\config\local.json
cd /d "%~dp0app"
call npx electron-vite build
if errorlevel 1 (
  pause
  exit /b 1
)
start "" "node_modules\electron\dist\electron.exe" .
