@echo off
chcp 65001 >nul
setlocal EnableDelayedExpansion
cd /d "%~dp0"
if not exist log mkdir log
set OUT=log\apply_comments.log

echo [1/2] Applying migrations 0021-0028 ...
echo       log file: %OUT%
(
  echo ==== pnpm db:migrate ====
  pnpm --filter @icap/db db:migrate
  echo ==== migrate exit code: !ERRORLEVEL! ====
) > "%OUT%" 2>&1

echo [2/2] Checking comments actually stored in database ...
(
  echo ==== comments coverage check ====
  node packages\db\sql\check_comments.mjs
  echo ==== check exit code: !ERRORLEVEL! ====
) >> "%OUT%" 2>&1

echo.
type "%OUT%"
echo.
echo Finished. Everything above is saved in %OUT%
echo Just tell the assistant "ran it" and it will read that file and verify.
pause
