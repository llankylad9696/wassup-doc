param(
  [Parameter(Mandatory=$true)][string]$Workspace,
  [Parameter(Mandatory=$true)][string]$NodePath,
  [Parameter(Mandatory=$true)][string]$NpmPath,
  [Parameter(Mandatory=$true)][string]$WorkspaceId,
  [Parameter(Mandatory=$true)][string]$TaskName
)

$ErrorActionPreference = 'Stop'
function Fail([string]$Message) { [Console]::Error.WriteLine("Wassup Doc dead-man refused: $Message"); exit 78 }
function Same-Path([string]$Left,[string]$Right) {
  if([string]::IsNullOrWhiteSpace($Left)-or[string]::IsNullOrWhiteSpace($Right)){return $false}
  try{return [string]::Equals([IO.Path]::GetFullPath($Left).TrimEnd('\'),[IO.Path]::GetFullPath($Right).TrimEnd('\'),[StringComparison]::OrdinalIgnoreCase)}catch{return $false}
}
function Quote-Arg([string]$Value) { if($Value -match '[\x00\r\n"]'){Fail 'detached watcher argument contains unsafe characters'}; return '"'+$Value+'"' }

if ([string]::IsNullOrWhiteSpace($Workspace) -or $Workspace.StartsWith('\\') -or -not [IO.Path]::IsPathRooted($Workspace)) { Fail 'workspace must be an absolute local Windows path' }
if (-not (Test-Path -LiteralPath $Workspace -PathType Container)) { Fail 'workspace does not exist' }
$resolvedWorkspace=(Resolve-Path -LiteralPath $Workspace).Path.TrimEnd('\')
if(-not(Same-Path $resolvedWorkspace $Workspace)){Fail 'workspace resolves through a foreign/reparse path'}

$sha=[Security.Cryptography.SHA256]::Create()
try{$bytes=[Text.Encoding]::UTF8.GetBytes($resolvedWorkspace.ToLowerInvariant());$actualId=([BitConverter]::ToString($sha.ComputeHash($bytes))).Replace('-','').ToLowerInvariant()}finally{$sha.Dispose()}
$expectedTaskName="WassupDoc-Deadman-$($actualId.Substring(0,16))"
$expectedSelf=Join-Path $resolvedWorkspace 'build\tools\windows_autopilot_deadman_watch.ps1'
$watcher=Join-Path $resolvedWorkspace 'build\tools\windows_autopilot_watch.ps1'
$deadmanScript=Join-Path $resolvedWorkspace 'build\tools\windows_autopilot_deadman.mjs'
if($actualId -ne $WorkspaceId -or $TaskName -ne $expectedTaskName){Fail 'workspace/task identity does not reconstruct locally'}
if(-not(Same-Path $PSCommandPath $expectedSelf)){Fail 'scheduled evaluator launcher is not the workspace-owned dead-man launcher'}
foreach($file in @($NodePath,$NpmPath,$watcher,$deadmanScript)){if(-not(Test-Path -LiteralPath $file -PathType Leaf)){Fail "required file is missing: $file"}}
if([IO.Path]::GetFileName($NodePath) -ine 'node.exe' -or [IO.Path]::GetFileName($NpmPath) -ine 'npm.cmd'){Fail 'pinned Node/npm runtime identity is invalid'}
if(-not [string]::Equals([IO.Path]::GetDirectoryName($NodePath),[IO.Path]::GetDirectoryName($NpmPath),[StringComparison]::OrdinalIgnoreCase)){Fail 'node.exe and npm.cmd are not from one installation'}
$systemRoot=[string]$env:SystemRoot
$powershellPath=Join-Path $systemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
if(-not(Test-Path -LiteralPath $powershellPath -PathType Leaf)){Fail 'system PowerShell is unavailable'}

# This hourly evaluator is never AtLogOn authority. Do not let inherited provenance reach any child.
Get-ChildItem Env: | Where-Object { $_.Name -like 'WASSUP_DOC_HOST_START_*' } | ForEach-Object { Remove-Item -LiteralPath ("Env:"+$_.Name) -ErrorAction SilentlyContinue }
$env:WASSUP_DOC_DEADMAN_TASK_NAME=$TaskName
$env:WASSUP_DOC_DEADMAN_WORKSPACE_ID=$WorkspaceId

Set-Location -LiteralPath $resolvedWorkspace
$raw=(& $NodePath $deadmanScript check --workspace $resolvedWorkspace --scheduled --task-name $TaskName --workspace-id $WorkspaceId | Out-String).Trim()
if($LASTEXITCODE -ne 0){Fail 'dead-man decision check failed closed'}
try{$decision=$raw|ConvertFrom-Json -ErrorAction Stop}catch{Fail 'dead-man decision output was not valid JSON'}
if($decision.action -ne 'start-watch'){Write-Output $raw;exit 0}
$head=[string]$decision.head
if($head -notmatch '^[a-f0-9]{40}$'){Fail 'dead-man decision did not return an exact HEAD'}

$argumentLine=@(
  '-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-WindowStyle','Hidden',
  '-File',(Quote-Arg $watcher),'-Workspace',(Quote-Arg $resolvedWorkspace),'-NodePath',(Quote-Arg $NodePath),'-NpmPath',(Quote-Arg $NpmPath),
  '-WorkspaceId',(Quote-Arg $actualId),'-LaunchKind','Deadman','-ExpectedHead',(Quote-Arg $head)
) -join ' '
try{Start-Process -FilePath $powershellPath -ArgumentList $argumentLine -WorkingDirectory $resolvedWorkspace -WindowStyle Hidden -ErrorAction Stop | Out-Null}catch{Fail "detached canonical watcher launch failed: $($_.Exception.Message)"}
Write-Output (ConvertTo-Json ([ordered]@{action='detached-watch-started';head=$head;taskName=$TaskName;workspaceId=$actualId}) -Compress)
exit 0
