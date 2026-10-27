@echo off
setlocal
cd /d "%~dp0"
set "REEL_DATA_DIR=%~dp0data"
if not exist "node_modules\electron\dist\electron.exe" (
  call npm.cmd run setup
  if errorlevel 1 goto failed
)
call npm.cmd start
if errorlevel 1 goto failed
exit /b 0
:failed
echo.
echo The app could not start. See README.md for setup and troubleshooting.
pause
exit /b 1
