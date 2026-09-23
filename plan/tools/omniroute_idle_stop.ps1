# Stop the local OmniRoute server (http://localhost:20128) when the engine has not needed it recently.
# OmniRoute runs on demand only: the engine starts it right before routing a request through it and
# refreshes build/runtime/omniroute_lease.json (lastUsedAt). This script, scheduled every 15 minutes by
# the "WassupDoc OmniRoute idle stop" task, stops the server once the lease is older than the idle
# window (default 30 minutes) or missing. It never starts OmniRoute.
# Log: %LOCALAPPDATA%\omniroute-lifecycle.log
param([int]$IdleMinutes = 30)
$ErrorActionPreference = 'SilentlyContinue'
$log = Join-Path $env:LOCALAPPDATA 'omniroute-lifecycle.log'
$lease = Join-Path (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)) 'build\runtime\omniroute_lease.json'
function Test-OmniRoute {
  try { Invoke-WebRequest -Uri 'http://localhost:20128/' -UseBasicParsing -TimeoutSec 5 -MaximumRedirection 0 | Out-Null; return $true }
  catch { return ($null -ne $_.Exception.Response) }
}
if (-not (Test-OmniRoute)) { exit 0 }
$lastUsed = $null
if (Test-Path -LiteralPath $lease) {
  try { $lastUsed = [datetime]::Parse((Get-Content -LiteralPath $lease -Raw | ConvertFrom-Json).lastUsedAt).ToUniversalTime() } catch { $lastUsed = $null }
}
$idle = if ($lastUsed) { ((Get-Date).ToUniversalTime() - $lastUsed).TotalMinutes } else { [double]::PositiveInfinity }
if ($idle -lt $IdleMinutes) { exit 0 }
$cmd = Join-Path $env:APPDATA 'npm\omniroute.cmd'
Add-Content $log ("{0} idle {1} min (lease {2}) - stopping OmniRoute" -f (Get-Date -Format s), [math]::Round([math]::Min($idle, 99999)), $(if ($lastUsed) { $lastUsed.ToString('s') } else { 'none' }))
Start-Process -FilePath $cmd -ArgumentList 'stop' -WindowStyle Hidden -Wait -WorkingDirectory $env:USERPROFILE
exit 0
