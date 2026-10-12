$ErrorActionPreference = 'Stop'
$workspace = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$profileDir = Join-Path $workspace ('.tmp\w528-overhead-' + [guid]::NewGuid().ToString('N'))
$resolvedRoot = [IO.Path]::GetFullPath($workspace).TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
$resolvedProfile = [IO.Path]::GetFullPath($profileDir)
if (-not $resolvedProfile.StartsWith($resolvedRoot, [StringComparison]::OrdinalIgnoreCase)) { throw 'Profile directory escapes the worktree' }
New-Item -ItemType Directory -Path $profileDir -Force | Out-Null
try {
  $runner = Get-Content -LiteralPath (Join-Path $workspace 'build/tools/stage_runner.mjs') -Raw
  if (-not $runner.Contains('--cpu-prof-interval=50000')) { throw 'Benchmark interval differs from stage runner' }
  function Invoke-StageFixture([bool]$profiled, [int]$index) {
    $args = @()
    if ($profiled) { $args += @('--cpu-prof', '--cpu-prof-interval=50000', "--cpu-prof-dir=$profileDir", "--cpu-prof-name=pair-$index.cpuprofile") }
    $args += 'build/tools/test_stage_wallclock_overhead.mjs'
    $watch = [Diagnostics.Stopwatch]::StartNew()
    & node @args *> $null
    $exitCode = $LASTEXITCODE
    $watch.Stop()
    if ($exitCode -ne 0) { throw "P04 stage-sized fixture failed with exit $exitCode" }
    return [double]$watch.ElapsedMilliseconds
  }
  [void](Invoke-StageFixture $false -1)
  $baseline = @(); $sampled = @()
  for ($i = 0; $i -lt 2; $i++) {
    $baseline += Invoke-StageFixture $false $i
    $sampled += Invoke-StageFixture $true $i
  }
  $baseMedian = (($baseline | Measure-Object -Average).Average)
  $sampledMedian = (($sampled | Measure-Object -Average).Average)
  $overheadPercent = 100 * ($sampledMedian / $baseMedian - 1)
  $profiles = @(Get-ChildItem -LiteralPath $profileDir -Filter '*.cpuprofile' -File)
  if ($profiles.Count -ne 2) { throw "Expected two raw profiles, found $($profiles.Count)" }
  Write-Output ('P04 350-page profile overhead: baseline={0}ms sampled={1}ms median={2:N2}%' -f ($baseline -join ','), ($sampled -join ','), $overheadPercent)
  if ($overheadPercent -ge 3) { throw 'Sampled CPU profile exceeded the three percent wall-clock bound' }
} finally {
  if (Test-Path -LiteralPath $profileDir) { Remove-Item -LiteralPath $profileDir -Recurse -Force }
}
