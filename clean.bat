@echo off
REM Frees space used by old Hander build output so build.bat can run on a nearly full disk.
REM Only deletes build artifacts (dist folder, old NSIS cache, temp electron-builder files) - not your app data or source.
setlocal
cd /d "%~dp0"
echo Removing old build output (dist) ...
if exist "dist" rmdir /s /q "dist"
echo Removing old NSIS compiler cache (not needed for the zip build) ...
if exist "%LOCALAPPDATA%\electron-builder\Cache\nsis" rmdir /s /q "%LOCALAPPDATA%\electron-builder\Cache\nsis"
echo Removing leftover electron-builder temp files ...
for %%F in ("%TEMP%\*.tmp") do del /q /f "%%F" >nul 2>&1
echo.
echo Free space on your drives:
powershell -NoProfile -Command "Get-PSDrive -PSProvider FileSystem | Where-Object {$_.Free -ne $null} | ForEach-Object { '{0}:  {1:N2} GB free' -f $_.Name, ($_.Free/1GB) }"
echo.
echo You need about 2 GB free on the drive holding handir before running build.bat.
pause
