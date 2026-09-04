param(
  [Parameter(Mandatory=$true)][ValidateSet('install','status','uninstall')][string]$Operation,
  [Parameter(Mandatory=$true)][string]$TaskName,
  [Parameter(Mandatory=$true)][string]$Description,
  [Parameter(Mandatory=$true)][string]$Workspace,
  [Parameter(Mandatory=$true)][string]$WorkspaceId,
  [Parameter(Mandatory=$true)][string]$LauncherPath,
  [Parameter(Mandatory=$true)][string]$NodePath,
  [Parameter(Mandatory=$true)][string]$NpmPath,
  [Parameter(Mandatory=$true)][string]$PowerShellPath,
  [Parameter(Mandatory=$true)][string]$ExpectedActionArguments
)

$ErrorActionPreference = 'Stop'
$identity = [System.Security.Principal.WindowsIdentity]::GetCurrent()
$currentSid = $identity.User.Value
$currentName = $identity.Name
$taskPath = '\'
$eventLogName = 'Microsoft-Windows-TaskScheduler/Operational'

function Write-Result([object]$Value) {
  $Value | ConvertTo-Json -Depth 8 -Compress
}

function Same-Path([string]$Left, [string]$Right) {
  if ([string]::IsNullOrWhiteSpace($Left) -or [string]::IsNullOrWhiteSpace($Right)) { return $false }
  try {
    return [string]::Equals([IO.Path]::GetFullPath($Left).TrimEnd('\'), [IO.Path]::GetFullPath($Right).TrimEnd('\'), [StringComparison]::OrdinalIgnoreCase)
  } catch { return $false }
}

function Is-CurrentUser([string]$Value) {
  if ([string]::IsNullOrWhiteSpace($Value)) { return $false }
  if ([string]::Equals($Value, $currentSid, [StringComparison]::OrdinalIgnoreCase) -or [string]::Equals($Value, $currentName, [StringComparison]::OrdinalIgnoreCase)) { return $true }
  try {
    $account = New-Object System.Security.Principal.NTAccount($Value)
    $resolvedSid = $account.Translate([System.Security.Principal.SecurityIdentifier]).Value
    return [string]::Equals($resolvedSid, $currentSid, [StringComparison]::OrdinalIgnoreCase)
  } catch { return $false }
}

function Get-OwnedTask {
  return Get-ScheduledTask -TaskPath $taskPath -TaskName $TaskName -ErrorAction SilentlyContinue
}

function Quote-TaskArg([string]$Value) {
  if ($Value -match '[\x00\r\n"]') { throw 'startup task argument contains unsafe characters' }
  return '"' + $Value + '"'
}

function Get-EventLogOwnership {
  if (-not (Test-Path -LiteralPath $ownershipMarker -PathType Leaf)) { return [ordered]@{present=$false;valid=$true;doc=$null} }
  try { $doc = Get-Content -LiteralPath $ownershipMarker -Raw -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop }
  catch { return [ordered]@{present=$true;valid=$false;doc=$null} }
  $valid = $doc.schemaVersion -eq 1 -and $doc.kind -eq 'windows-task-scheduler-operational-log-ownership' -and
    [string]$doc.workspaceId -eq $WorkspaceId -and [string]$doc.taskName -eq $TaskName -and
    [string]$doc.eventLogName -eq $eventLogName -and $doc.previousEnabled -eq $false
  return [ordered]@{present=$true;valid=[bool]$valid;doc=$doc}
}

function Get-StartupEventLogSnapshot {
  $ownership = Get-EventLogOwnership
  $available = $false; $enabled = $false
  try { $config = Get-WinEvent -ListLog $eventLogName -ErrorAction Stop; $available=$true; $enabled=[bool]$config.IsEnabled } catch {}
  return [ordered]@{
    name=$eventLogName; available=$available; enabled=$enabled
    ownershipMarker=$ownershipMarker; ownershipPresent=[bool]$ownership.present; ownershipValid=[bool]$ownership.valid
    ownedByStartup=([bool]$ownership.present -and [bool]$ownership.valid)
  }
}

function Write-EventLogOwnership {
  $parent = Split-Path -Parent $ownershipMarker
  New-Item -ItemType Directory -Path $parent -Force | Out-Null
  $doc = [ordered]@{schemaVersion=1;kind='windows-task-scheduler-operational-log-ownership';workspaceId=$WorkspaceId;taskName=$TaskName;eventLogName=$eventLogName;previousEnabled=$false}
  $json = $doc | ConvertTo-Json -Depth 4 -Compress
  $utf8 = New-Object System.Text.UTF8Encoding($false)
  $stream = New-Object System.IO.FileStream($ownershipMarker,[System.IO.FileMode]::CreateNew,[System.IO.FileAccess]::Write,[System.IO.FileShare]::None)
  try { $writer = New-Object System.IO.StreamWriter($stream,$utf8); try { $writer.Write($json); $writer.Write("`n"); $writer.Flush() } finally { $writer.Dispose() } } finally { if($null-ne$stream){$stream.Dispose()} }
}

function Set-StartupEventLogEnabled([bool]$Enabled) {
  $config = Get-WinEvent -ListLog $eventLogName -ErrorAction Stop
  $config.IsEnabled = $Enabled
  $config.SaveChanges()
  $verify = Get-WinEvent -ListLog $eventLogName -ErrorAction Stop
  if ([bool]$verify.IsEnabled -ne $Enabled) { throw "Task Scheduler Operational event log state did not persist" }
}

function Ensure-StartupEventLog {
  $snapshot = Get-StartupEventLogSnapshot
  if (-not $snapshot.available) { throw 'Task Scheduler Operational event log is unavailable; startup provenance cannot be installed' }
  if (-not $snapshot.ownershipValid) { throw 'startup event-log ownership marker is invalid; refusing provenance-channel mutation' }
  if ($snapshot.enabled) { return Get-StartupEventLogSnapshot }
  if (-not $snapshot.ownershipPresent) { Write-EventLogOwnership }
  try { Set-StartupEventLogEnabled $true }
  catch {
    $ownership = Get-EventLogOwnership
    if ($ownership.present -and $ownership.valid -and -not (Get-OwnedTask)) { Remove-Item -LiteralPath $ownershipMarker -Force -ErrorAction SilentlyContinue }
    throw
  }
  return Get-StartupEventLogSnapshot
}

function Restore-StartupEventLogIfOwned {
  $ownership = Get-EventLogOwnership
  if (-not $ownership.valid) { throw 'startup event-log ownership marker is invalid; refusing provenance-channel cleanup' }
  if (-not $ownership.present) { return Get-StartupEventLogSnapshot }
  $snapshot = Get-StartupEventLogSnapshot
  if ($snapshot.available -and $snapshot.enabled) { Set-StartupEventLogEnabled $false }
  Remove-Item -LiteralPath $ownershipMarker -Force -ErrorAction Stop
  return Get-StartupEventLogSnapshot
}

if ([string]::IsNullOrWhiteSpace($Workspace) -or $Workspace.StartsWith('\\') -or -not [IO.Path]::IsPathRooted($Workspace)) { throw 'startup workspace must be an absolute local Windows path' }
if (-not (Test-Path -LiteralPath $Workspace -PathType Container)) { throw 'startup workspace does not exist' }
$canonicalWorkspace = (Resolve-Path -LiteralPath $Workspace).Path.TrimEnd('\')
$ownershipMarker = Join-Path $canonicalWorkspace 'build\runtime\host_start_eventlog_ownership.json'
if (-not (Same-Path $canonicalWorkspace $Workspace)) { throw 'startup workspace resolves through a reparse/foreign path' }
$sha = [Security.Cryptography.SHA256]::Create()
try {
  $actualWorkspaceId = ([BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($canonicalWorkspace.ToLowerInvariant())))).Replace('-', '').ToLowerInvariant()
} finally { $sha.Dispose() }
if ($actualWorkspaceId -ne $WorkspaceId) { throw 'startup workspace identity does not match the requested task contract' }
$expectedTaskName = "WassupDoc-Autopilot-$($WorkspaceId.Substring(0,16))"
$expectedDescription = "Wassup Doc repo-owned autopilot startup v1; workspaceId=$WorkspaceId; workspace=$canonicalWorkspace"
if ($TaskName -ne $expectedTaskName -or $Description -ne $expectedDescription) { throw 'startup task name/description is not canonical for this workspace' }
$expectedLauncher = Join-Path $canonicalWorkspace 'build\tools\windows_autopilot_watch.ps1'
if (-not (Same-Path $LauncherPath $expectedLauncher) -or -not (Test-Path -LiteralPath $LauncherPath -PathType Leaf)) { throw 'startup launcher is outside or missing from the canonical workspace' }
if (-not (Test-Path -LiteralPath $NodePath -PathType Leaf) -or [IO.Path]::GetFileName($NodePath) -ine 'node.exe') { throw 'pinned node.exe is unavailable' }
if (-not (Test-Path -LiteralPath $NpmPath -PathType Leaf) -or [IO.Path]::GetFileName($NpmPath) -ine 'npm.cmd') { throw 'pinned npm.cmd is unavailable' }
if (-not [string]::Equals([IO.Path]::GetDirectoryName($NodePath), [IO.Path]::GetDirectoryName($NpmPath), [StringComparison]::OrdinalIgnoreCase)) { throw 'pinned node.exe and npm.cmd do not share one installation directory' }
$currentPowerShell = Join-Path $PSHOME 'powershell.exe'
if (-not (Same-Path $PowerShellPath $currentPowerShell)) { throw 'pinned Windows PowerShell does not match the helper runtime' }
$reconstructedActionArguments = @(
  '-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-WindowStyle','Hidden',
  '-File',(Quote-TaskArg $LauncherPath),
  '-Workspace',(Quote-TaskArg $canonicalWorkspace),
  '-NodePath',(Quote-TaskArg $NodePath),
  '-NpmPath',(Quote-TaskArg $NpmPath),
  '-WorkspaceId',(Quote-TaskArg $WorkspaceId)
) -join ' '
if ($ExpectedActionArguments -ne $reconstructedActionArguments) { throw 'scheduled action arguments do not match the canonical hidden launcher contract' }

function Get-Snapshot([object]$Task) {
  if ($null -eq $Task) { return [ordered]@{ installed = $false; taskName = $TaskName; eventLog = (Get-StartupEventLogSnapshot) } }
  $actions = @($Task.Actions)
  $triggers = @($Task.Triggers)
  $action = if ($actions.Count -eq 1) { $actions[0] } else { $null }
  $trigger = if ($triggers.Count -eq 1) { $triggers[0] } else { $null }
  $info = $null
  try { $info = Get-ScheduledTaskInfo -TaskPath $taskPath -TaskName $TaskName -ErrorAction Stop } catch {}
  $principalUser = [string]$Task.Principal.UserId
  $triggerUser = if ($null -ne $trigger) { [string]$trigger.UserId } else { '' }
  $triggerKind = if ($null -ne $trigger -and $trigger.CimClass.CimClassName -eq 'MSFT_TaskLogonTrigger') { 'AtLogOn' } else { [string]$trigger.CimClass.CimClassName }
  $logonTypeRaw = [string]$Task.Principal.LogonType
  $logonType = if ($logonTypeRaw -match 'Interactive') { 'Interactive' } else { $logonTypeRaw }
  $runLevelRaw = [string]$Task.Principal.RunLevel
  $runLevel = if ($runLevelRaw -match 'Limited') { 'Limited' } else { $runLevelRaw }
  return [ordered]@{
    installed = $true
    taskName = $TaskName
    description = [string]$Task.Description
    state = [string]$Task.State
    actionCount = $actions.Count
    triggerCount = $triggers.Count
    action = [ordered]@{ execute = [string]$action.Execute; arguments = [string]$action.Arguments; workingDirectory = [string]$action.WorkingDirectory }
    trigger = [ordered]@{ kind = $triggerKind; userId = $triggerUser; userScoped = (Is-CurrentUser $triggerUser) }
    principal = [ordered]@{ userId = $principalUser; currentUser = (Is-CurrentUser $principalUser); logonType = $logonType; runLevel = $runLevel }
    settings = [ordered]@{
      multipleInstances = [string]$Task.Settings.MultipleInstances
      startWhenAvailable = [bool]$Task.Settings.StartWhenAvailable
      executionTimeLimit = [string]$Task.Settings.ExecutionTimeLimit
      disallowStartIfOnBatteries = [bool]$Task.Settings.DisallowStartIfOnBatteries
      stopIfGoingOnBatteries = [bool]$Task.Settings.StopIfGoingOnBatteries
    }
    lastRunTime = if ($null -ne $info) { $info.LastRunTime.ToString('o') } else { $null }
    lastTaskResult = if ($null -ne $info) { $info.LastTaskResult } else { $null }
    nextRunTime = if ($null -ne $info -and $info.NextRunTime.Year -gt 1) { $info.NextRunTime.ToString('o') } else { $null }
    missedRuns = if ($null -ne $info) { $info.NumberOfMissedRuns } else { $null }
    eventLog = Get-StartupEventLogSnapshot
  }
}

function Test-TaskContractHealthy([object]$Snapshot) {
  if (-not $Snapshot.installed) { return $false }
  return $Snapshot.description -eq $Description -and
    $Snapshot.actionCount -eq 1 -and
    $Snapshot.triggerCount -eq 1 -and
    (Same-Path $Snapshot.action.execute $PowerShellPath) -and
    $Snapshot.action.arguments -eq $ExpectedActionArguments -and
    (Same-Path $Snapshot.action.workingDirectory $Workspace) -and
    $Snapshot.trigger.kind -eq 'AtLogOn' -and $Snapshot.trigger.userScoped -eq $true -and
    $Snapshot.principal.currentUser -eq $true -and $Snapshot.principal.logonType -eq 'Interactive' -and $Snapshot.principal.runLevel -eq 'Limited' -and
    $Snapshot.settings.multipleInstances -eq 'IgnoreNew' -and $Snapshot.settings.startWhenAvailable -eq $true -and
    $Snapshot.settings.executionTimeLimit -eq 'PT0S' -and
    $Snapshot.settings.disallowStartIfOnBatteries -eq $false -and $Snapshot.settings.stopIfGoingOnBatteries -eq $false
}
function Test-Healthy([object]$Snapshot) {
  return (Test-TaskContractHealthy $Snapshot) -and $Snapshot.eventLog.name -eq $eventLogName -and $Snapshot.eventLog.available -eq $true -and $Snapshot.eventLog.enabled -eq $true -and $Snapshot.eventLog.ownershipValid -eq $true
}

$existing = Get-OwnedTask
$snapshot = Get-Snapshot $existing

if ($Operation -eq 'status') {
  $snapshot['owned'] = $snapshot.installed -and $snapshot.description -eq $Description
  $snapshot['healthy'] = Test-Healthy $snapshot
  Write-Result $snapshot
  exit 0
}

if ($Operation -eq 'uninstall') {
  $ownership = Get-EventLogOwnership
  if (-not $ownership.valid) { throw 'startup event-log ownership marker is invalid; refusing uninstall cleanup' }
  if ($snapshot.installed) {
    if ($snapshot.description -ne $Description -or $snapshot.principal.currentUser -ne $true) { throw "refusing to uninstall a foreign Task Scheduler entry named $TaskName" }
    $recheck = Get-Snapshot (Get-OwnedTask)
    if (-not $recheck.installed -or $recheck.description -ne $Description -or $recheck.principal.currentUser -ne $true) { throw "startup task ownership changed during uninstall; refusing deletion" }
    Unregister-ScheduledTask -TaskPath $taskPath -TaskName $TaskName -Confirm:$false -ErrorAction Stop
  }
  $eventLog = Restore-StartupEventLogIfOwned
  Write-Result ([ordered]@{installed=$false; status=if($snapshot.installed){'uninstalled'}else{'not-installed'}; taskName=$TaskName; eventLog=$eventLog})
  exit 0
}

if ($snapshot.installed) {
  if (-not (Test-TaskContractHealthy $snapshot)) {
    if ($snapshot.description -ne $Description -or $snapshot.principal.currentUser -ne $true) { throw "refusing to overwrite a foreign Task Scheduler entry named $TaskName" }
    throw "repo-owned startup task exists but its contract drifted; inspect status and uninstall explicitly before reinstalling"
  }
  Ensure-StartupEventLog | Out-Null
  $snapshot = Get-Snapshot (Get-OwnedTask)
  if (-not (Test-Healthy $snapshot)) { throw 'repo-owned startup task could not establish the required Task Scheduler Operational provenance channel' }
  $snapshot['owned']=$true; $snapshot['healthy']=$true; $snapshot['status']='already-installed'; Write-Result $snapshot; exit 0
}

Ensure-StartupEventLog | Out-Null

$action = New-ScheduledTaskAction -Execute $PowerShellPath -Argument $ExpectedActionArguments -WorkingDirectory $Workspace
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $currentSid
$principal = New-ScheduledTaskPrincipal -UserId $currentSid -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero)
$definition = New-ScheduledTask -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description $Description
try {
  Register-ScheduledTask -TaskPath $taskPath -TaskName $TaskName -InputObject $definition -ErrorAction Stop | Out-Null
} catch {
  $raced = Get-Snapshot (Get-OwnedTask)
  if (Test-TaskContractHealthy $raced) {
    Ensure-StartupEventLog | Out-Null
    $raced = Get-Snapshot (Get-OwnedTask)
    if (Test-Healthy $raced) { $raced['owned']=$true; $raced['healthy']=$true; $raced['status']='already-installed'; Write-Result $raced; exit 0 }
  }
  if (-not (Get-OwnedTask)) { try { Restore-StartupEventLogIfOwned | Out-Null } catch {} }
  throw
}
$created = Get-Snapshot (Get-OwnedTask)
if (-not (Test-Healthy $created)) { throw "Task Scheduler registration completed but the persisted startup contract does not verify" }
$created['owned']=$true
$created['healthy']=$true
$created['status']='installed'
Write-Result $created
