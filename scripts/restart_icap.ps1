# Restart ICAP locally: stop old listeners, rebuild, run funnel tests, start api + web, probe health.
# Kept ASCII-only so Windows PowerShell 5.1 parses it regardless of file encoding.
# All progress goes to log\restart.log (UTF-8) so it can be verified from disk, not from a screenshot.

$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot
if (-not (Test-Path (Join-Path $root 'package.json'))) { $root = $PSScriptRoot }
Set-Location $root

$logDir = Join-Path $root 'log'
if (-not (Test-Path $logDir)) { New-Item -ItemType Directory -Path $logDir | Out-Null }
$log = Join-Path $logDir 'restart.log'

function Log([string]$msg) {
  $line = "[{0}] {1}" -f (Get-Date -Format 'HH:mm:ss'), $msg
  Write-Host $line
  [System.IO.File]::AppendAllText($log, $line + [Environment]::NewLine, [System.Text.Encoding]::UTF8)
}

"==== ICAP restart $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') ====" | Set-Content -Path $log -Encoding UTF8
Log "repo root: $root"

# ── 0/5 load repo .env into this session ───────────────────────────────────
# Required: ownerPool falls back to PGSQL_PASSWORD which is empty by default, so
# without it any test hitting the owner connection dies on "SASL: client password must be a string".
$envFile = Join-Path $root '.env'
if (Test-Path $envFile) {
  $loaded = 0
  foreach ($line in Get-Content -Path $envFile) {
    if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$') {
      $k = $Matches[1]
      $v = $Matches[2].Trim()
      if (($v.StartsWith('"') -and $v.EndsWith('"')) -or ($v.StartsWith("'") -and $v.EndsWith("'"))) {
        $v = $v.Substring(1, $v.Length - 2)
      }
      if (-not (Test-Path "env:$k")) { Set-Item -Path "env:$k" -Value $v; $loaded++ }
    }
  }
  Log "step 0/5 : loaded $loaded keys from .env (values not echoed)"
} else {
  Log 'step 0/5 : no .env found, relying on code defaults'
}

# ── 1/5 stop anything holding the app ports, plus our own node children ──────
Log 'step 1/5 : stop existing icap processes'
foreach ($p in 3001, 5173) {
  $conns = @(Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue)
  if ($conns.Count -eq 0) { Log "  port $p : no listener" }
  foreach ($c in $conns) {
    try {
      Stop-Process -Id $c.OwningProcess -Force -ErrorAction Stop
      Log "  killed pid $($c.OwningProcess) holding port $p"
    } catch { Log "  could not kill pid $($c.OwningProcess) : $($_.Exception.Message)" }
  }
}
# node --watch respawns its child, so the watcher parent must go too.
# Pattern must stay narrow: matching on the workspace path alone would also hit the IDE's own
# node processes (their command line contains E:\0-Qoder\0-ICAP) and kill the assistant's tooling.
$pattern = 'icap-api[\\/]+dist[\\/]+main\.js|apps[\\/]+icap-api|apps[\\/]+web[\\/]+node_modules|[\\/]+vite[\\/]'
$guard = 'Qoder|qoder'
$nodes = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
           Where-Object { $_.CommandLine -and $_.CommandLine -match $pattern -and $_.CommandLine -notmatch $guard })
if ($nodes.Count -eq 0) { Log '  no matching node.exe processes' }
foreach ($n in $nodes) {
  try {
    Stop-Process -Id $n.ProcessId -Force -ErrorAction Stop
    Log "  killed node pid $($n.ProcessId)"
  } catch { Log "  could not kill node pid $($n.ProcessId) : $($_.Exception.Message)" }
}
Start-Sleep -Seconds 2

# ── 2/5 build every workspace package (this is also the tsc check for src) ───
Log 'step 2/5 : pnpm turbo build'
& pnpm turbo build 2>&1 | ForEach-Object {
  [System.IO.File]::AppendAllText($log, "$_`r`n", [System.Text.Encoding]::UTF8)
}
Log "  turbo build exit code: $LASTEXITCODE"

# ── 3/5 integration test for the funnel reconcile time window ───────────────
Log 'step 3/5 : vitest funnel.service.test.ts (against real DB)'
& pnpm --filter @icap/api exec vitest run src/funnel/funnel.service.test.ts 2>&1 | ForEach-Object {
  [System.IO.File]::AppendAllText($log, "$_`r`n", [System.Text.Encoding]::UTF8)
}
Log "  funnel test exit code: $LASTEXITCODE"

# ── 4/5 start api + web in their own windows so they outlive this script ─────
# Invoke-CimMethod Win32Process Create is unavailable here (0x80041010 invalid class),
# so use Start-Process on the two launcher batch files.
# WindowStyle Hidden: launcher output is fully redirected to log\api.log / log\web.log,
# so a visible window would only be a blank console (and node/vite could restore it to
# the foreground). The two run_*.cmd files have no trailing pause for the same reason.
Log 'step 4/5 : start icap-api (:3001) and web (:5173)'
$launchers = @(
  @{ name = 'api'; file = (Join-Path $PSScriptRoot 'run_api.cmd') },
  @{ name = 'web'; file = (Join-Path $PSScriptRoot 'run_web.cmd') }
)
foreach ($l in $launchers) {
  if (-not (Test-Path $l.file)) { Log "  launcher missing: $($l.file)"; continue }
  try {
    $p = Start-Process -FilePath $l.file -WorkingDirectory $root -WindowStyle Hidden -PassThru
    Log "  started $($l.name) pid=$($p.Id)"
  } catch { Log "  start $($l.name) failed : $($_.Exception.Message)" }
}

# ── 5/5 wait for the ports and probe them ───────────────────────────────────
Log 'step 5/5 : waiting up to 120s for services to come up'
$deadline = (Get-Date).AddSeconds(120)
$apiUp = $false
$webUp = $false
while ((Get-Date) -lt $deadline) {
  if (-not $apiUp) { $apiUp = [bool](Get-NetTCPConnection -LocalPort 3001 -State Listen -ErrorAction SilentlyContinue) }
  if (-not $webUp) { $webUp = [bool](Get-NetTCPConnection -LocalPort 5173 -State Listen -ErrorAction SilentlyContinue) }
  if ($apiUp -and $webUp) { break }
  Start-Sleep -Seconds 3
}
Log "  port 3001 listening : $apiUp"
Log "  port 5173 listening : $webUp"

if ($apiUp) {
  try {
    $h = Invoke-WebRequest -Uri 'http://127.0.0.1:3001/api/health' -UseBasicParsing -TimeoutSec 15
    Log "  GET /api/health => $($h.StatusCode) $($h.Content)"
  } catch { Log "  GET /api/health FAILED : $($_.Exception.Message)" }
}
try {
  $w = Invoke-WebRequest -Uri 'http://localhost:5173/' -UseBasicParsing -TimeoutSec 15
  Log "  GET web index => $($w.StatusCode)"
} catch { Log "  GET web index FAILED : $($_.Exception.Message)" }

Log 'restart script finished'
