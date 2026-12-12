@echo off
chcp 65001 >nul
cd /d "%~dp0.."
echo starting icap-web ... > log\web.log
call pnpm --filter @icap/web dev >> log\web.log 2>&1
echo icap-web exited with code %ERRORLEVEL% >> log\web.log
rem no pause here: this launcher runs in a hidden window (see scripts\restart_icap.ps1),
rem and a pause would leave an invisible stuck cmd.exe after the service exits.
