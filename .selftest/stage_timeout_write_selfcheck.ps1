# M6 超时规则写链路自检：非法入参必须 400 且不落库；合法保存即生效并回显 8 行当前阈值。
# 用法：powershell -NoProfile -ExecutionPolicy Bypass -File .\.selftest\stage_timeout_write_selfcheck.ps1
$ErrorActionPreference = 'Stop'
$base = 'http://127.0.0.1:3001/api'
$b = @{ username = 'zhangsan'; password = 'Demo@2026' } | ConvertTo-Json
$null = Invoke-WebRequest "$base/auth/login" -Method Post -ContentType 'application/json' -Body $b -SessionVariable s -UseBasicParsing

function Try-Patch([string]$path, [hashtable]$obj) {
  try {
    $r = Invoke-WebRequest "$base$path" -Method Patch -ContentType 'application/json' -Body ($obj | ConvertTo-Json) -WebSession $s -UseBasicParsing
    return "OK $($r.StatusCode)"
  } catch {
    $resp = $_.Exception.Response
    if (-not $resp) { return "ERR(no response) " + $_.Exception.Message }
    $code = [int]$resp.StatusCode
    $sr = New-Object System.IO.StreamReader($resp.GetResponseStream())
    return "ERR $code " + $sr.ReadToEnd()
  }
}

Write-Host '--- 非法：预警时间不短于完成时间 ---'
Write-Host (Try-Patch '/rules/stage-timeout/S1' @{ completeValue = 4; completeUnit = 'work_hours'; warnValue = 6; warnUnit = 'work_hours' })

Write-Host '--- 非法：阶段不存在 ---'
Write-Host (Try-Patch '/rules/stage-timeout/S9' @{ completeValue = 4; completeUnit = 'work_hours'; warnValue = 1; warnUnit = 'work_hours' })

Write-Host '--- 非法：未设完成时间却单独设预警 ---'
Write-Host (Try-Patch '/rules/stage-timeout/S1' @{ warnValue = 1; warnUnit = 'work_hours' })

Write-Host '--- 成功：S1 保存为当前默认口径（4 工作小时 / 1 工作小时） ---'
$ok = Invoke-RestMethod "$base/rules/stage-timeout/S1" -Method Patch -ContentType 'application/json' -Body (@{ completeValue = 4; completeUnit = 'work_hours'; warnValue = 1; warnUnit = 'work_hours' } | ConvertTo-Json) -WebSession $s
$ok | Where-Object { $_.stage -eq 'S1' } | ForEach-Object { "{0} | {1} | {2} | {3} | {4}" -f $_.stage, $_.complete_text, $_.warn_text, $_.source_text, $_.updated_at }

Write-Host '--- 保存后 M2/M3 列表仍按配置输出 ---'
$raw = Invoke-RestMethod "$base/triplegate/inquiries?limit=3" -WebSession $s
if ($raw -is [array]) { $rows = $raw } elseif ($raw.rows) { $rows = $raw.rows } elseif ($raw.items) { $rows = $raw.items } else { $rows = @($raw) }
$rows | ForEach-Object { "{0} | {1} | {2} | {3}" -f $_.id, $_.funnel_stage, $_.stage_timeout, $_.stage_timeout_level }
