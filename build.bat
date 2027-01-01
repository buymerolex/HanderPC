@echo off
REM Builds Hander as a portable folder + ZIP (dist\win-unpacked\Hander.exe and dist\Hander-*-win-x64.zip).
REM The single-file portable exe (NSIS) is skipped because it fails on some PCs; run build-portable.bat to try it.
REM Works from any window (normal or administrator): it always starts in its own folder.
setlocal
cd /d "%~dp0"
call npm install
if errorlevel 1 goto fail
call npm run dist
if errorlevel 1 goto fail
if not exist "dist\win-unpacked\Hander.exe" goto fail
echo.
echo Done. Run your app at %~dp0dist\win-unpacked\Hander.exe
for %%Z in ("dist\Hander-*-win-x64.zip") do echo Shareable ZIP: %%~fZ
pause
exit /b 0
:fail
echo.
echo The build FAILED - read the messages above.
pause
exit /b 1
