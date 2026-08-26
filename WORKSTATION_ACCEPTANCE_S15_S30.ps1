[CmdletBinding()]
param(
  [string]$RepoRoot = (Get-Location).Path,
  [Parameter(Mandatory = $true)]
  [ValidatePattern('^[a-fA-F0-9]{40}$')]
  [string]$ExpectedReleaseSha,
  [ValidatePattern('^EP\d{3}$')]
  [string]$Episode = '',
  [string]$BackupRoot = '',
  [switch]$RepositoryOnly,
  [switch]$ExecuteProduction,
  [ValidateRange(1, 256)]
  [int]$MaxAutopilotPasses = 128,
  [string]$Sidecar = '',
  [string]$ExecutionSeal = '',
  [string]$Plan = '',
  [string]$RouteSummary = '',
  [string]$Unit = '',
  [string]$ParentSnapshot = '',
  [string]$Receipt = '',
  [string]$ReviewInputSha256 = ''
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$arguments = @(
  'build/tools/accept_s15_s30_workstation.mjs',
  '--repo-root', $RepoRoot,
  '--expected-release-sha', $ExpectedReleaseSha,
  '--max-autopilot-passes', "$MaxAutopilotPasses"
)
if ($Episode) { $arguments += @('--episode', $Episode) }
if ($BackupRoot) { $arguments += @('--backup-root', $BackupRoot) }
if ($RepositoryOnly) { $arguments += '--repository-only' }
if ($ExecuteProduction) { $arguments += '--execute-production' }
if ($Sidecar) { $arguments += @('--sidecar', $Sidecar) }
if ($ExecutionSeal) { $arguments += @('--execution-seal', $ExecutionSeal) }
if ($Plan) { $arguments += @('--plan', $Plan) }
if ($RouteSummary) { $arguments += @('--route-summary', $RouteSummary) }
if ($Unit) { $arguments += @('--unit', $Unit) }
if ($ParentSnapshot) { $arguments += @('--parent-snapshot', $ParentSnapshot) }
if ($Receipt) { $arguments += @('--receipt', $Receipt) }
if ($ReviewInputSha256) { $arguments += @('--review-input-sha256', $ReviewInputSha256) }

& node @arguments
exit $LASTEXITCODE
