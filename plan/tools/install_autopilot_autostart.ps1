# Register (or refresh) the per-user logon task that restarts the channel autopilot after a host restart.
# User-approved 2026-09-26. Remove with: Unregister-ScheduledTask -TaskName "TQP Autopilot <slug>" -Confirm:$false
param([string]$Slug = "titanic-works")
$script = Join-Path $PSScriptRoot "autopilot_autostart.ps1"
$action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$script`" -Slug $Slug"
$trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 10)
Register-ScheduledTask -TaskName "TQP Autopilot $Slug" -Action $action -Trigger $trigger -Settings $settings -Description "Restarts the TQP $Slug autopilot watcher after logon (plan/tools/autopilot_autostart.ps1)" -Force | Out-Null
Get-ScheduledTask -TaskName "TQP Autopilot $Slug" | Select-Object TaskName, State
