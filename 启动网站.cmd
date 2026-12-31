@echo off
setlocal
cd /d "%~dp0"
set "runtime=%ProgramFiles%\SITC-JIAXIANG"
if exist "%runtime%\site.path" if exist "%runtime%\node.exe" (
  "%runtime%\node.exe" scripts\start-https.mjs --local
  if errorlevel 1 pause
  exit /b
)
node scripts\start-local.mjs --open
if errorlevel 1 pause
