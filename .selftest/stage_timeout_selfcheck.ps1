# M6 超时规则端到端自检：登录 → 读 8 级漏斗阈值 → M2/M3 列表超时预警列 → M1 预警队列。
# 用法：powershell -NoProfile -ExecutionPolicy Bypass -File .\.selftest\stage_timeout_selfcheck.ps1
$ErrorActionPreference = 'Stop'
$base = 'http://127.0.0.1:3001/api'
$body = @{ username = 'zhangsan'; password = 'Demo@2026' } | ConvertTo-Json
$login = Invoke-WebRequest -Uri "$base/auth/login" -Method Post -ContentType 'application/json' -Body $body -SessionVariable s -UseBasicParsing
Write-Host ("login: " + $login.StatusCode)

Write-Host '--- GET /rules/stage-timeout ---'
$rules = Invoke-RestMethod -Uri "$base/rules/stage-timeout" -WebSession $s
$rules | ForEach-Object { "{0} | {1} | {2} | {3} | {4}" -f $_.stage, $_.stage_label, $_.complete_text, $_.warn_text, $_.source_text }

Write-Host '--- GET /triplegate/inquiries?limit=8 ---'
$raw = Invoke-RestMethod -Uri "$base/triplegate/inquiries?limit=8" -WebSession $s
if ($raw -is [array]) { $rows = $raw } elseif ($raw.rows) { $rows = $raw.rows } elseif ($raw.items) { $rows = $raw.items } else { $rows = @($raw) }
$rows | ForEach-Object { "{0} | {1} | {2} | {3}" -f $_.id, $_.funnel_stage, $_.stage_timeout, $_.stage_timeout_level }

Write-Host '--- GET /workbench/today?view=sales (alerts) ---'
$wb = Invoke-RestMethod -Uri "$base/workbench/today?view=sales" -WebSession $s
$zones = $wb.zones
if (-not $zones) { $zones = $wb }
$alerts = $zones.alerts
if ($alerts) { $alerts | Select-Object -First 8 | ForEach-Object { "{0} | {1} | {2} | {3}" -f $_.refId, $_.stage, $_.alert, $_.timeoutText } } else { Write-Host 'no alerts' }

Write-Host '--- ruleHints ---'
$zones.ruleHints | ForEach-Object { "{0} = {1}" -f $_.label, $_.value }
