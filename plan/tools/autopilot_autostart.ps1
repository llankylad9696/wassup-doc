# Start the channel autopilot watcher at Windows logon (user-approved 2026-09-26: "yes all is approved").
# Registered as the per-user scheduled task "TQP Autopilot titanic-works" by plan/tools/install_autopilot_autostart.ps1.
# A host restart used to leave production idle until someone restarted it by hand. The supervisor's lease
# and stale-owner liveness checks make a second start harmless (it defers to a live owner).
param([string]$Slug = "titanic-works", [int]$DelaySeconds = 90)
$ErrorActionPreference = "Stop"
$engine = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$channel = Join-Path (Split-Path -Parent $engine) "channels\$Slug"
$log = Join-Path $engine ".tmp\autopilot_autostart.log"
New-Item -ItemType Directory -Force (Split-Path -Parent $log) | Out-Null
Start-Sleep -Seconds $DelaySeconds   # let the network and user environment settle after logon
# The node child's command line has no channel name; the launcher cmd.exe line carries the channel path.
$running = Get-CimInstance Win32_Process | Where-Object { ($_.CommandLine -match 'npm\.cmd run autopilot' -and $_.CommandLine -match [regex]::Escape("channels\$Slug")) -or ($_.CommandLine -match 'autopilot\.mjs --watch' -and (Get-CimInstance Win32_Process -Filter "ProcessId=$($_.ParentProcessId)" -ErrorAction SilentlyContinue)) }
if ($running) { Add-Content $log "$(Get-Date -Format s) autopilot already running for $Slug; nothing to do"; exit 0 }
# W590: rotate oversized watcher logs before the new watcher opens them (never blocks the start).
try { $rot = & node (Join-Path $engine "plan\tools\rotate_autopilot_logs.mjs") --channel $channel 2>&1; Add-Content $log "$(Get-Date -Format s) $rot" } catch { Add-Content $log "$(Get-Date -Format s) log rotation failed: $_" }
$codex = Join-Path $engine "build\runtime\tools\codex-cli\node_modules\@openai\codex-win32-x64\vendor\x86_64-pc-windows-msvc\bin\codex.exe"
$cmd = "cmd.exe /c `"cd /d `"$channel`" && set PRODUCTION_AGENT=agent&& set `"CODEX_CLI_PATH=$codex`"&& npm.cmd run autopilot -- --watch 1>>build\runtime\autopilot_watch.stdout.log 2>>build\runtime\autopilot_watch.stderr.log`""
$si = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ShowWindow = [uint16]0}
$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{CommandLine = $cmd; ProcessStartupInformation = $si}
Add-Content $log "$(Get-Date -Format s) started autopilot for $Slug pid=$($r.ProcessId) rc=$($r.ReturnValue)"
