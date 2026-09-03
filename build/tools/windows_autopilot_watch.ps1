param(
  [Parameter(Mandatory=$true)][string]$Workspace,
  [Parameter(Mandatory=$true)][string]$NodePath,
  [Parameter(Mandatory=$true)][string]$NpmPath,
  [Parameter(Mandatory=$true)][string]$WorkspaceId,
  [ValidateSet('AtLogOn','Deadman')][string]$LaunchKind='AtLogOn',
  [string]$ExpectedHead=''
)

$ErrorActionPreference = 'Stop'
$expectedAutopilot = 'node build/tools/stage_runner.mjs production-autopilot --next "persistent supervisor reconciles the next job" -- node build/tools/autopilot.mjs'
function Fail([string]$Message) { [Console]::Error.WriteLine("Wassup Doc startup refused: $Message"); exit 78 }
function Same-Path([string]$Left,[string]$Right) { if([string]::IsNullOrWhiteSpace($Left)-or[string]::IsNullOrWhiteSpace($Right)){return $false};try{return [string]::Equals([IO.Path]::GetFullPath($Left).TrimEnd('\'),[IO.Path]::GetFullPath($Right).TrimEnd('\'),[StringComparison]::OrdinalIgnoreCase)}catch{return $false} }

if ([string]::IsNullOrWhiteSpace($Workspace) -or $Workspace.StartsWith('\\')) { Fail 'workspace is not a local Windows path' }
if (-not (Test-Path -LiteralPath $Workspace -PathType Container)) { Fail 'workspace is unavailable' }
if (-not (Test-Path -LiteralPath $NodePath -PathType Leaf) -or [IO.Path]::GetFileName($NodePath) -ine 'node.exe') { Fail 'pinned node.exe is unavailable' }
if (-not (Test-Path -LiteralPath $NpmPath -PathType Leaf) -or [IO.Path]::GetFileName($NpmPath) -ine 'npm.cmd') { Fail 'pinned npm.cmd is unavailable' }
if (-not [string]::Equals([IO.Path]::GetDirectoryName($NodePath), [IO.Path]::GetDirectoryName($NpmPath), [StringComparison]::OrdinalIgnoreCase)) { Fail 'node.exe and npm.cmd no longer resolve from the same installation' }

$resolvedWorkspace = (Resolve-Path -LiteralPath $Workspace).Path.TrimEnd('\')
$sha = [Security.Cryptography.SHA256]::Create()
try { $bytes=[Text.Encoding]::UTF8.GetBytes($resolvedWorkspace.ToLowerInvariant()); $actualId=([BitConverter]::ToString($sha.ComputeHash($bytes))).Replace('-','').ToLowerInvariant() } finally { $sha.Dispose() }
if ($actualId -ne $WorkspaceId) { Fail 'workspace identity changed after registration' }

$packageFile=Join-Path $resolvedWorkspace 'package.json'
$supervisorFile=Join-Path $resolvedWorkspace 'build\tools\autopilot.mjs'
$policyFile=Join-Path $resolvedWorkspace 'production\SUPERVISOR_POLICY.json'
$deadmanScript=Join-Path $resolvedWorkspace 'build\tools\windows_autopilot_deadman.mjs'
foreach($file in @($packageFile,$supervisorFile,$policyFile,$deadmanScript)){if(-not(Test-Path -LiteralPath $file -PathType Leaf)){Fail "workspace control source is missing: $file"}}
try{$package=Get-Content -LiteralPath $packageFile -Raw|ConvertFrom-Json}catch{Fail 'package.json is unreadable'}
if($package.name -ne 'wassup-doc' -or $package.scripts.autopilot -ne $expectedAutopilot){Fail 'package.json no longer exposes the canonical autopilot command'}

$env:PATH = "$(Split-Path -Parent $NodePath);$env:PATH"
$env:PRODUCTION_AGENT = 'codex-supervisor'
Set-Location -LiteralPath $resolvedWorkspace

if($LaunchKind -eq 'Deadman'){
  if($ExpectedHead -notmatch '^[a-f0-9]{40}$'){Fail 'dead-man watcher requires an exact expected HEAD'}
  Get-ChildItem Env:|Where-Object{$_.Name -like 'WASSUP_DOC_HOST_START_*'}|ForEach-Object{Remove-Item -LiteralPath ("Env:"+$_.Name) -ErrorAction SilentlyContinue}
  $deadmanTaskName="WassupDoc-Deadman-$($WorkspaceId.Substring(0,16))"
  $guardRaw=(& $NodePath $deadmanScript spawn-guard --workspace $resolvedWorkspace --scheduled --task-name $deadmanTaskName --workspace-id $WorkspaceId --expected-head $ExpectedHead|Out-String).Trim()
  if($LASTEXITCODE -ne 0){[Console]::Out.WriteLine($guardRaw);exit 0}
  try{$guard=$guardRaw|ConvertFrom-Json -ErrorAction Stop}catch{Fail 'dead-man final spawn guard returned malformed JSON'}
  if($guard.action -ne 'start-watch'){[Console]::Out.WriteLine($guardRaw);exit 0}
} else {
  $identity=[System.Security.Principal.WindowsIdentity]::GetCurrent();$parts=$identity.Name -split '\\',2
  if($parts.Count -ne 2){Fail 'current Windows identity is not domain-qualified'}
  $domain=$parts[0];$user=$parts[1];$interactive=@()
  try{
    $mappings=Get-CimInstance Win32_LoggedOnUser -ErrorAction Stop|Where-Object{$_.Antecedent.Name -eq $user -and $_.Antecedent.Domain -eq $domain}
    foreach($mapping in $mappings){$logonId=[string]$mapping.Dependent.LogonId;$session=Get-CimInstance Win32_LogonSession -Filter "LogonId='$logonId'" -ErrorAction SilentlyContinue;if($null-ne$session-and$session.LogonType-in 2,10){$interactive+=$session}}
  }catch{Fail "current interactive logon session lookup failed: $($_.Exception.Message)"}
  $currentLogon=$interactive|Sort-Object StartTime -Descending|Select-Object -First 1
  if($null-eq$currentLogon){Fail 'current interactive logon session is unavailable'}
  $launchedAt=[DateTimeOffset]::Now;$logonAt=[DateTimeOffset]$currentLogon.StartTime
  if($launchedAt-lt$logonAt-or($launchedAt-$logonAt).TotalMinutes -gt 10){Fail 'scheduled watcher launch is not within 10 minutes of the current interactive logon'}
  $env:WASSUP_DOC_HOST_START_LAUNCH_ID=[Guid]::NewGuid().ToString('D')
  $env:WASSUP_DOC_HOST_START_TASK_NAME="WassupDoc-Autopilot-$($WorkspaceId.Substring(0,16))"
  $env:WASSUP_DOC_HOST_START_WORKSPACE_ID=$WorkspaceId
  $env:WASSUP_DOC_HOST_START_LAUNCHED_AT=$launchedAt.ToString('o')
  $env:WASSUP_DOC_HOST_START_LOGON_SESSION_ID=[string]$currentLogon.LogonId
  $env:WASSUP_DOC_HOST_START_LOGON_AT=$logonAt.ToString('o')
}

$claimArgs=@($deadmanScript,'claim-watch','--workspace',$resolvedWorkspace,'--workspace-id',$WorkspaceId,'--launch-kind',$LaunchKind,'--owner-pid',[string]$PID)
if($LaunchKind -eq 'Deadman'){$claimArgs+=@('--task-name',"WassupDoc-Deadman-$($WorkspaceId.Substring(0,16))",'--expected-head',$ExpectedHead)}
$claimRaw=(& $NodePath @claimArgs|Out-String).Trim()
if($LASTEXITCODE -ne 0){Fail 'watch ownership claim failed closed'}
try{$claim=$claimRaw|ConvertFrom-Json -ErrorAction Stop}catch{Fail 'watch ownership claim returned malformed JSON'}
if($claim.acquired -ne $true){[Console]::Out.WriteLine($claimRaw);exit 0}
$watchToken=[string]$claim.owner.token
if([string]::IsNullOrWhiteSpace($watchToken)){Fail 'watch ownership claim omitted its generation token'}
$env:WASSUP_DOC_WATCH_FENCE_TOKEN=$watchToken
$env:WASSUP_DOC_WATCH_FENCE_OWNER_PID=[string]$PID
try{
  & $NpmPath run autopilot -- --watch
  $code=$LASTEXITCODE
  if($null-eq$code){$code=1}
  exit $code
} finally {
  & $NodePath $deadmanScript release-watch --workspace $resolvedWorkspace --watch-token $watchToken *> $null
}
