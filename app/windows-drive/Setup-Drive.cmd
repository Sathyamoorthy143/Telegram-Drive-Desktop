@echo off
setlocal EnableExtensions DisableDelayedExpansion
title Telegram Drive Unified - Windows drive setup
cd /d "%~dp0" || exit /b 1
set "NODE_OPTIONS="
set "NODE_PATH="
set "PATH=%PATH%;%ProgramFiles%\nodejs;%LOCALAPPDATA%\Microsoft\WinGet\Links;%ProgramFiles%\WinGet\Links"
echo Telegram Drive Unified - optional Windows drive
echo.
echo Setup uses Node.js, WinFsp and rclone, installs the pinned Tele2Drive
echo engine for this Windows user and tests a temporary drive letter.
echo Internet access is required. No Telegram login is used during setup.
echo Use the drive only for personal use. Close standalone Tele2Drive first.
echo.
if /i "%~1"=="--verify" goto prerequisites
choice /C YN /N /M "Install missing tools with Windows Package Manager and continue? [Y/N] "
if errorlevel 2 exit /b 2
if errorlevel 1 goto prerequisites
exit /b 2

:prerequisites
node.exe -e "process.exit(process.arch === 'x64' && parseInt(process.versions.node) >= 20 ? 0 : 1)" >nul 2>&1
if errorlevel 1 call :install OpenJS.NodeJS.LTS %1
if errorlevel 1 goto failed
where npm.cmd >nul 2>&1 || goto failed
if exist "%ProgramFiles(x86)%\WinFsp\bin\winfsp-x64.dll" goto rclone
if exist "%ProgramFiles%\WinFsp\bin\winfsp-x64.dll" goto rclone
call :install WinFsp.WinFsp %1
if errorlevel 1 goto failed

:rclone
if defined TD_RCLONE goto prepare
where rclone.exe >nul 2>&1 && goto prepare
call :install Rclone.Rclone %1
if errorlevel 1 goto failed

:prepare
echo Preparing your local drive and checking a test file...
call npm.cmd run setup
if errorlevel 1 goto failed
echo Setup passed. You can now connect your Telegram account.
exit /b 0

:install
echo Missing requirement - %1
if /i "%~2"=="--verify" exit /b 1
where winget.exe >nul 2>&1 || exit /b 1
winget.exe install --exact --id %1 --source winget
exit /b %errorlevel%

:failed
echo.
echo Setup could not finish. Check the message above.
echo Install Node.js LTS x64 with npm, WinFsp x64 and rclone x64, then
echo restart Telegram Drive Unified and retry Windows drive setup.
echo https://nodejs.org/   https://winfsp.dev/   https://rclone.org/downloads/
if /i not "%~1"=="--verify" pause
exit /b 1
