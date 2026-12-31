@echo off
setlocal
cd /d "%~dp0"
set "nodebin=%ProgramFiles%\SITC-JIAXIANG\node.exe"
if not exist "%nodebin%" set "nodebin=node.exe"
"%nodebin%" scripts\start-https.mjs --stop
if errorlevel 1 pause
