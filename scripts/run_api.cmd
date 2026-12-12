@echo off
chcp 65001 >nul
cd /d "%~dp0.."
echo starting icap-api ... > log\api.log
call pnpm --filter @icap/api dev >> log\api.log 2>&1
echo icap-api exited with code %ERRORLEVEL% >> log\api.log
rem no pause here: this launcher runs in a hidden window (see scripts\restart_icap.ps1),
rem and a pause would leave an invisible stuck cmd.exe after the service exits.
