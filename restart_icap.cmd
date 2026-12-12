@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo Running scripts\restart_icap.ps1 ... log file: log\restart.log
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\restart_icap.ps1
echo.
echo Finished. Log saved to log\restart.log
pause
