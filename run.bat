@echo off
REM Launches Hander in development mode (no .exe needed).
setlocal
cd /d "%~dp0"
if not exist node_modules call npm install
call npm start
