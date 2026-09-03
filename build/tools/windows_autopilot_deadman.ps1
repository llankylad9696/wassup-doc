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

function Write-Result([object]$Value) { $Value | ConvertTo-Json -Depth 9 -Compress }
function Same-Path([string]$Left, [string]$Right) {
  if ([string]::IsNullOrWhiteSpace($Left) -or [string]::IsNullOrWhiteSpace($Right)) { return $false }
  try { return [string]::Equals([IO.Path]::GetFullPath($Left).TrimEnd('\'), [IO.Path]::GetFullPath($Right).TrimEnd('\'), [StringComparison]::OrdinalIgnoreCase) } catch { return $false }
}
function Is-CurrentUser([string]$Value) {
  if ([string]::IsNullOrWhiteSpace($Value)) { return $false }
  if ([string]::Equals($Value,$currentSid,[StringComparison]::OrdinalIgnoreCase) -or [string]::Equals($Value,$currentName,[StringComparison]::OrdinalIgnoreCase)) { return $true }
  try { $account=New-Object System.Security.Principal.NTAccount($Value); return [string]::Equals($account.Translate([System.Security.Principal.SecurityIdentifier]).Value,$currentSid,[StringComparison]::OrdinalIgnoreCase) } catch { return $false }
}
function Get-OwnedTask { return Get-ScheduledTask -TaskPath $taskPath -TaskName $actualTaskName -ErrorAction SilentlyContinue }
function Quote-TaskArg([string]$Value) { if ($Value -match '[\x00\r\n"]') { throw 'dead-man task argument contains unsafe characters' }; return '"' + $Value + '"' }

if ([string]::IsNullOrWhiteSpace($Workspace) -or $Workspace.StartsWith('\\') -or -not [IO.Path]::IsPathRooted($Workspace)) { throw 'dead-man workspace must be an absolute local Windows path' }
if (-not (Test-Path -LiteralPath $Workspace -PathType Container)) { throw 'dead-man workspace does not exist' }
$canonicalWorkspace=(Resolve-Path -LiteralPath $Workspace).Path.TrimEnd('\')
if (-not (Same-Path $canonicalWorkspace $Workspace)) { throw 'dead-man workspace resolves through a reparse/foreign path' }
# Reconstruct every ownership identity from the validated workspace. Caller values are only
# compared with this reconstruction; they never choose which scheduler entry belongs to the repo.
$sha=[Security.Cryptography.SHA256]::Create()
try { $bytes=[Text.Encoding]::UTF8.GetBytes($canonicalWorkspace.ToLowerInvariant()); $actualWorkspaceId=([BitConverter]::ToString($sha.ComputeHash($bytes))).Replace('-','').ToLowerInvariant() } finally { $sha.Dispose() }
$actualTaskName="WassupDoc-Deadman-$($actualWorkspaceId.Substring(0,16))"
$actualDescription="Wassup Doc repo-owned hourly dead-man v2; workspaceId=$actualWorkspaceId; workspace=$canonicalWorkspace"
$actualLauncher=Join-Path $canonicalWorkspace 'build\tools\windows_autopilot_deadman_watch.ps1'
$actualHelper=Join-Path $canonicalWorkspace 'build\tools\windows_autopilot_deadman.ps1'
$actualPowerShell=Join-Path ([string]$env:SystemRoot) 'System32\WindowsPowerShell\v1.0\powershell.exe'
if ($WorkspaceId -ne $actualWorkspaceId -or $TaskName -ne $actualTaskName -or $Description -ne $actualDescription) { throw 'dead-man caller identity does not match independently reconstructed workspace/task/description' }
if (-not (Same-Path $LauncherPath $actualLauncher) -or -not (Same-Path $PSCommandPath $actualHelper)) { throw 'dead-man helper/launcher identity does not match workspace-owned source' }
if (-not (Same-Path $PowerShellPath $actualPowerShell)) { throw 'dead-man PowerShell runtime does not match the system-owned executable' }
foreach($file in @($actualLauncher,$actualHelper,$NodePath,$NpmPath,$actualPowerShell)) { if(-not (Test-Path -LiteralPath $file -PathType Leaf)){throw "dead-man required executable/file is missing: $file"} }
if ([IO.Path]::GetFileName($NodePath) -ine 'node.exe' -or [IO.Path]::GetFileName($NpmPath) -ine 'npm.cmd' -or -not [string]::Equals([IO.Path]::GetDirectoryName($NodePath),[IO.Path]::GetDirectoryName($NpmPath),[StringComparison]::OrdinalIgnoreCase)) { throw 'dead-man Node/npm runtime identity is invalid' }

$reconstructedActionArguments = @(
  '-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-WindowStyle','Hidden',
  '-File',(Quote-TaskArg $actualLauncher),
  '-Workspace',(Quote-TaskArg $canonicalWorkspace),
  '-NodePath',(Quote-TaskArg $NodePath),
  '-NpmPath',(Quote-TaskArg $NpmPath),
  '-WorkspaceId',(Quote-TaskArg $actualWorkspaceId),
  '-TaskName',(Quote-TaskArg $actualTaskName)
) -join ' '
if ($ExpectedActionArguments -ne $reconstructedActionArguments) { throw 'dead-man scheduled action arguments do not match independently reconstructed launcher contract' }

function Get-Snapshot([object]$Task) {
  if ($null -eq $Task) { return [ordered]@{installed=$false;taskName=$actualTaskName} }
  $actions=@($Task.Actions); $triggers=@($Task.Triggers); $action=if($actions.Count -eq 1){$actions[0]}else{$null}; $trigger=if($triggers.Count -eq 1){$triggers[0]}else{$null}
  $info=$null; try{$info=Get-ScheduledTaskInfo -TaskPath $taskPath -TaskName $actualTaskName -ErrorAction Stop}catch{}
  $principalUser=[string]$Task.Principal.UserId
  $triggerKind=if($null -ne $trigger -and $trigger.CimClass.CimClassName -eq 'MSFT_TaskTimeTrigger' -and [string]$trigger.Repetition.Interval -eq 'PT1H'){'Hourly'}else{[string]$trigger.CimClass.CimClassName}
  $logonTypeRaw=[string]$Task.Principal.LogonType; $logonType=if($logonTypeRaw -match 'Interactive'){'Interactive'}else{$logonTypeRaw}
  $runLevelRaw=[string]$Task.Principal.RunLevel; $runLevel=if($runLevelRaw -match 'Limited'){'Limited'}else{$runLevelRaw}
  return [ordered]@{
    installed=$true; taskName=$actualTaskName; description=[string]$Task.Description; state=[string]$Task.State; actionCount=$actions.Count; triggerCount=$triggers.Count
    action=[ordered]@{execute=[string]$action.Execute;arguments=[string]$action.Arguments;workingDirectory=[string]$action.WorkingDirectory}
    trigger=[ordered]@{kind=$triggerKind;interval=if($null -ne $trigger){[string]$trigger.Repetition.Interval}else{''};startBoundary=if($null -ne $trigger){[string]$trigger.StartBoundary}else{''}}
    principal=[ordered]@{userId=$principalUser;currentUser=(Is-CurrentUser $principalUser);logonType=$logonType;runLevel=$runLevel}
    settings=[ordered]@{
      multipleInstances=[string]$Task.Settings.MultipleInstances; startWhenAvailable=[bool]$Task.Settings.StartWhenAvailable; wakeToRun=[bool]$Task.Settings.WakeToRun
      executionTimeLimit=[string]$Task.Settings.ExecutionTimeLimit; restartCount=[int]$Task.Settings.RestartCount; restartInterval=[string]$Task.Settings.RestartInterval
      disallowStartIfOnBatteries=[bool]$Task.Settings.DisallowStartIfOnBatteries; stopIfGoingOnBatteries=[bool]$Task.Settings.StopIfGoingOnBatteries
    }
    lastRunTime=if($null -ne $info){$info.LastRunTime.ToString('o')}else{$null}; lastTaskResult=if($null -ne $info){$info.LastTaskResult}else{$null}
    nextRunTime=if($null -ne $info -and $info.NextRunTime.Year -gt 1){$info.NextRunTime.ToString('o')}else{$null}; missedRuns=if($null -ne $info){$info.NumberOfMissedRuns}else{$null}
  }
}

function Test-Healthy([object]$Snapshot) {
  if(-not $Snapshot.installed){return $false}
  return $Snapshot.description -eq $actualDescription -and $Snapshot.actionCount -eq 1 -and $Snapshot.triggerCount -eq 1 -and
    (Same-Path $Snapshot.action.execute $actualPowerShell) -and $Snapshot.action.arguments -eq $reconstructedActionArguments -and (Same-Path $Snapshot.action.workingDirectory $canonicalWorkspace) -and
    $Snapshot.trigger.kind -eq 'Hourly' -and $Snapshot.trigger.interval -eq 'PT1H' -and
    $Snapshot.principal.currentUser -eq $true -and $Snapshot.principal.logonType -eq 'Interactive' -and $Snapshot.principal.runLevel -eq 'Limited' -and
    $Snapshot.settings.multipleInstances -eq 'IgnoreNew' -and $Snapshot.settings.startWhenAvailable -eq $true -and $Snapshot.settings.wakeToRun -eq $true -and
    $Snapshot.settings.executionTimeLimit -eq 'PT10M' -and $Snapshot.settings.restartCount -eq 3 -and $Snapshot.settings.restartInterval -eq 'PT5M' -and
    $Snapshot.settings.disallowStartIfOnBatteries -eq $false -and $Snapshot.settings.stopIfGoingOnBatteries -eq $false
}

$snapshot=Get-Snapshot (Get-OwnedTask)
if($Operation -eq 'status'){$snapshot['owned']=$snapshot.installed -and $snapshot.description -eq $actualDescription;$snapshot['healthy']=Test-Healthy $snapshot;Write-Result $snapshot;exit 0}
if($Operation -eq 'uninstall'){
  if(-not $snapshot.installed){Write-Result ([ordered]@{installed=$false;status='not-installed';taskName=$actualTaskName});exit 0}
  if($snapshot.description -ne $actualDescription -or $snapshot.principal.currentUser -ne $true){throw "refusing to uninstall a foreign Task Scheduler entry named $actualTaskName"}
  $recheck=Get-Snapshot (Get-OwnedTask); if(-not $recheck.installed -or $recheck.description -ne $actualDescription -or $recheck.principal.currentUser -ne $true){throw 'dead-man task ownership changed during uninstall; refusing deletion'}
  Unregister-ScheduledTask -TaskPath $taskPath -TaskName $actualTaskName -Confirm:$false -ErrorAction Stop
  Write-Result ([ordered]@{installed=$false;status='uninstalled';taskName=$actualTaskName});exit 0
}
if($snapshot.installed){
  if(Test-Healthy $snapshot){$snapshot['owned']=$true;$snapshot['healthy']=$true;$snapshot['status']='already-installed';Write-Result $snapshot;exit 0}
  if($snapshot.description -ne $actualDescription -or $snapshot.principal.currentUser -ne $true){throw "refusing to overwrite a foreign Task Scheduler entry named $actualTaskName"}
  throw 'repo-owned dead-man task exists but its contract drifted; inspect status and uninstall explicitly before reinstalling'
}

$action=New-ScheduledTaskAction -Execute $actualPowerShell -Argument $reconstructedActionArguments -WorkingDirectory $canonicalWorkspace
$trigger=New-ScheduledTaskTrigger -Once -At ((Get-Date).AddMinutes(1)) -RepetitionInterval (New-TimeSpan -Hours 1)
$principal=New-ScheduledTaskPrincipal -UserId $currentSid -LogonType Interactive -RunLevel Limited
$settings=New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -StartWhenAvailable -WakeToRun -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 10) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 5)
$definition=New-ScheduledTask -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description $actualDescription
try{Register-ScheduledTask -TaskPath $taskPath -TaskName $actualTaskName -InputObject $definition -ErrorAction Stop | Out-Null}catch{$raced=Get-Snapshot (Get-OwnedTask);if(Test-Healthy $raced){$raced['owned']=$true;$raced['healthy']=$true;$raced['status']='already-installed';Write-Result $raced;exit 0};throw}
$created=Get-Snapshot (Get-OwnedTask);if(-not(Test-Healthy $created)){throw 'Task Scheduler registration completed but the persisted dead-man contract does not verify'}
$created['owned']=$true;$created['healthy']=$true;$created['status']='installed';Write-Result $created
