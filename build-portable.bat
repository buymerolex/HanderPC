@echo off
REM Tries the single-file portable exe (dist\Hander.exe). Uses the NSIS compiler, which can
REM fail with "Internal compiler error #12345: error creating mmap" on some PCs.
REM If this fails, use build.bat instead: dist\win-unpacked\Hander.exe works on its own.
setlocal
cd /d "%~dp0"
call npm install
if errorlevel 1 goto fail
call npm run dist:portable
if errorlevel 1 goto fail
if not exist "dist\Hander.exe" goto fail
echo.
echo Done. Your app is at %~dp0dist\Hander.exe
pause
exit /b 0
:fail
echo.
echo The portable build FAILED (NSIS). Use build.bat instead - dist\win-unpacked\Hander.exe is already usable.
pause
exit /b 1
