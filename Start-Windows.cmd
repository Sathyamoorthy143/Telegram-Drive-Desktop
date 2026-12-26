@echo off
setlocal
cd /d "%~dp0app" || exit /b 1
echo Telegram Drive - Windows development setup
echo Close any running copy of Telegram Drive, including its tray icon.
echo This installs locked dependencies and tests a temporary drive without Telegram.
where node.exe >nul 2>nul || goto missing
where npm.cmd >nul 2>nul || goto missing
where cargo.exe >nul 2>nul || goto missing
where git.exe >nul 2>nul || goto missing
call npm ci || goto failed
call npm run drive:setup || goto failed
call npm run drive:smoke || goto failed
echo Starting the desktop app. The first Rust build can take several minutes.
call npm run tauri dev || goto failed
exit /b 0
:missing
echo Install Git, Node.js with npm, Rust, MSVC Build Tools, WinFsp and rclone first.
:failed
echo Read docs\Unified_Drive_Guide.md from the repository root for troubleshooting.
pause
exit /b 1
