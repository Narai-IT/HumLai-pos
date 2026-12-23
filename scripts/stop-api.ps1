# Stops THIS folder's API Server (watchdog + node). Used by update-api.bat and
# uninstall-api-autostart.bat.
#
# Other POS systems on the same machine (for example GolfPlanet in another
# folder) use the same file names - api-server-daemon.vbs / sql-api-server.js -
# so matching on the file name alone stops them too. Only processes whose
# command line (or parent's) points into this folder are stopped.
#
# Exit codes: 0 = stopped something, 1 = nothing of ours was running,
#             2 = the API port is held by another program (left alone)

$dir = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path.TrimEnd('\') + '\'
$d = [regex]::Escape($dir)

# API_PORT from .env, default 8080 (same as sql-api-server.js)
$port = 8080
$envFile = Join-Path $dir '.env'
if (Test-Path -LiteralPath $envFile) {
  foreach ($line in Get-Content -LiteralPath $envFile) {
    if ($line -match '^\s*API_PORT\s*=\s*["'']?(\d+)') { $port = [int]$Matches[1] }
  }
}

function Get-Procs {
  $map = @{}
  Get-CimInstance Win32_Process | ForEach-Object { $map[[int]$_.ProcessId] = $_ }
  return $map
}
# start-api.bat runs "node sql-api-server.js" with a relative path: then the
# folder is only in the parent cmd.exe's command line
function Test-Ours($p, $map) {
  if (-not $p) { return $false }
  if ([string]$p.CommandLine -match $d) { return $true }
  $parent = $map[[int]$p.ParentProcessId]
  return ($parent -and ([string]$parent.CommandLine -match $d))
}

$map = Get-Procs
$kill = @()
# watchdog first (otherwise it starts a new node right away), then start-api.bat windows, then node
$kill += $map.Values | Where-Object { $_.Name -eq 'wscript.exe' -and ([string]$_.CommandLine -match ($d + 'api-server-daemon\.vbs')) }
$kill += $map.Values | Where-Object { $_.Name -eq 'cmd.exe' -and ([string]$_.CommandLine -match ($d + '(api-server-daemon\.vbs|sql-api-server\.js|start-api\.bat)')) }
$kill += $map.Values | Where-Object { $_.Name -eq 'node.exe' -and ([string]$_.CommandLine -match 'sql-api-server\.js') -and (Test-Ours $_ $map) }

$stopped = 0
foreach ($p in $kill) {
  Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
  $stopped++
}
if ($stopped) { Start-Sleep -Seconds 2 }

# still someone on our port? stop it only if it belongs to this folder
$m = netstat -ano | Select-String -Pattern (':' + $port + '\s+\S+\s+LISTENING\s+(\d+)') | Select-Object -First 1
if ($m) {
  $owner = [int]$m.Matches[0].Groups[1].Value
  $map = Get-Procs
  $p = $map[$owner]
  if (Test-Ours $p $map) {
    Stop-Process -Id $owner -Force -ErrorAction SilentlyContinue
    $stopped++
    Start-Sleep -Seconds 1
  } else {
    $cmd = if ($p) { [string]$p.CommandLine } else { "PID $owner" }
    Write-Output "    port $port : $cmd"
    exit 2
  }
}

if ($stopped) { exit 0 } else { exit 1 }
