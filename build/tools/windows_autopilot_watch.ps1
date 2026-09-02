param(
  [Parameter(Mandatory=$true)][string]$Workspace,
  [Parameter(Mandatory=$true)][string]$NodePath,
  [Parameter(Mandatory=$true)][string]$NpmPath,
  [Parameter(Mandatory=$true)][string]$WorkspaceId
)

$ErrorActionPreference = 'Stop'
$expectedAutopilot = 'node build/tools/stage_runner.mjs production-autopilot --next "persistent supervisor reconciles the next job" -- node build/tools/autopilot.mjs'

function Fail([string]$Message) {
  [Console]::Error.WriteLine("Wassup Doc startup refused: $Message")
  exit 78
}

if ([string]::IsNullOrWhiteSpace($Workspace) -or $Workspace.StartsWith('\\')) { Fail 'workspace is not a local Windows path' }
if (-not (Test-Path -LiteralPath $Workspace -PathType Container)) { Fail 'workspace is unavailable' }
if (-not (Test-Path -LiteralPath $NodePath -PathType Leaf) -or [IO.Path]::GetFileName($NodePath) -ine 'node.exe') { Fail 'pinned node.exe is unavailable' }
if (-not (Test-Path -LiteralPath $NpmPath -PathType Leaf) -or [IO.Path]::GetFileName($NpmPath) -ine 'npm.cmd') { Fail 'pinned npm.cmd is unavailable' }
if (-not [string]::Equals([IO.Path]::GetDirectoryName($NodePath), [IO.Path]::GetDirectoryName($NpmPath), [StringComparison]::OrdinalIgnoreCase)) { Fail 'node.exe and npm.cmd no longer resolve from the same installation' }

$resolvedWorkspace = (Resolve-Path -LiteralPath $Workspace).Path.TrimEnd('\')
$sha = [Security.Cryptography.SHA256]::Create()
try {
  $bytes = [Text.Encoding]::UTF8.GetBytes($resolvedWorkspace.ToLowerInvariant())
  $actualId = ([BitConverter]::ToString($sha.ComputeHash($bytes))).Replace('-', '').ToLowerInvariant()
} finally { $sha.Dispose() }
if ($actualId -ne $WorkspaceId) { Fail 'workspace identity changed after registration' }

$packageFile = Join-Path $resolvedWorkspace 'package.json'
$supervisorFile = Join-Path $resolvedWorkspace 'build\tools\autopilot.mjs'
$policyFile = Join-Path $resolvedWorkspace 'production\SUPERVISOR_POLICY.json'
if (-not (Test-Path -LiteralPath $packageFile -PathType Leaf) -or -not (Test-Path -LiteralPath $supervisorFile -PathType Leaf) -or -not (Test-Path -LiteralPath $policyFile -PathType Leaf)) { Fail 'workspace no longer has the canonical production supervisor files' }
try { $package = Get-Content -LiteralPath $packageFile -Raw | ConvertFrom-Json }
catch { Fail 'package.json is unreadable' }
if ($package.name -ne 'wassup-doc' -or $package.scripts.autopilot -ne $expectedAutopilot) { Fail 'package.json no longer exposes the canonical autopilot command' }

$env:PATH = "$(Split-Path -Parent $NodePath);$env:PATH"
$env:PRODUCTION_AGENT = 'codex-supervisor'
$identity = [System.Security.Principal.WindowsIdentity]::GetCurrent()
$parts = $identity.Name -split '\\', 2
if ($parts.Count -ne 2) { Fail 'current Windows identity is not domain-qualified' }
$domain = $parts[0]
$user = $parts[1]
$interactive = @()
try {
  $mappings = Get-CimInstance Win32_LoggedOnUser -ErrorAction Stop | Where-Object {
    $_.Antecedent.Name -eq $user -and $_.Antecedent.Domain -eq $domain
  }
  foreach ($mapping in $mappings) {
    $logonId = [string]$mapping.Dependent.LogonId
    $session = Get-CimInstance Win32_LogonSession -Filter "LogonId='$logonId'" -ErrorAction SilentlyContinue
    if ($null -ne $session -and $session.LogonType -in 2,10) { $interactive += $session }
  }
} catch { Fail "current interactive logon session lookup failed: $($_.Exception.Message)" }
$currentLogon = $interactive | Sort-Object StartTime -Descending | Select-Object -First 1
if ($null -eq $currentLogon) { Fail 'current interactive logon session is unavailable' }
$launchedAt = [DateTimeOffset]::Now
$logonAt = [DateTimeOffset]$currentLogon.StartTime
if ($launchedAt -lt $logonAt -or ($launchedAt - $logonAt).TotalMinutes -gt 10) { Fail 'scheduled watcher launch is not within 10 minutes of the current interactive logon' }
$env:WASSUP_DOC_HOST_START_LAUNCH_ID = [Guid]::NewGuid().ToString('D')
$env:WASSUP_DOC_HOST_START_TASK_NAME = "WassupDoc-Autopilot-$($WorkspaceId.Substring(0,16))"
$env:WASSUP_DOC_HOST_START_WORKSPACE_ID = $WorkspaceId
$env:WASSUP_DOC_HOST_START_LAUNCHED_AT = $launchedAt.ToString('o')
$env:WASSUP_DOC_HOST_START_LOGON_SESSION_ID = [string]$currentLogon.LogonId
$env:WASSUP_DOC_HOST_START_LOGON_AT = $logonAt.ToString('o')
Set-Location -LiteralPath $resolvedWorkspace
& $NpmPath run autopilot -- --watch
$code = $LASTEXITCODE
if ($null -eq $code) { $code = 1 }
exit $code
