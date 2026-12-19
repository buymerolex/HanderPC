@echo off
REM Builds dist\Hander.exe (single portable file).
REM Works from any window (normal or administrator): it always starts in its own folder.
setlocal
cd /d "%~dp0"
call npm install
if errorlevel 1 goto fail
call npm run dist
if errorlevel 1 goto fail
if not exist "dist\Hander.exe" goto fail
echo.
echo Done. Your app is at %~dp0dist\Hander.exe
pause
exit /b 0
:fail
echo.
echo The build FAILED - read the messages above. No exe was produced.
pause
exit /b 1
