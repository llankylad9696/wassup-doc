param(
  [int]$MaxIterations = 3,
  [switch]$DryRun,
  [string]$RepairBrief,
  [string]$Root = (Get-Location).Path
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath $Root).Path
$audit = Join-Path $root 'build/tools/phase35_closure_audit.mjs'
$protected = @('PIPELINE_STATE.md','build/STAGE_STATUS.md','build/config/skill_freshness.json','build/episode_cursor.json','build/stage_journal.json','build/tool_invocation_log.json','build/preflight_result.json','build/preflight_pass.json','build/production_mode.json','build/intake','production/jobs','production/reservations','scripts/EP002','videos/EP002')
function Get-TreeHash([string]$relative) {
  $full = Join-Path $root $relative
  if (!(Test-Path -LiteralPath $full)) { return @{ path=$relative; missing=$true; hash=$null } }
  $files = if ((Get-Item -LiteralPath $full).PSIsContainer) { Get-ChildItem -LiteralPath $full -Recurse -File | Sort-Object FullName } else { @(Get-Item -LiteralPath $full) }
  $rows = foreach ($f in $files) { $h=(Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash.ToLowerInvariant(); "$($f.FullName.Substring($root.Length).TrimStart('\','/'))`0$h" }
  $bytes=[Text.Encoding]::UTF8.GetBytes(($rows -join "`0")); $ms=New-Object IO.MemoryStream; $ms.Write($bytes,0,$bytes.Length); $ms.Position=0
  return @{ path=$relative; missing=$false; hash=(Get-FileHash -InputStream $ms -Algorithm SHA256).Hash.ToLowerInvariant() }
}
function Snapshot {
  $o=[ordered]@{}
  foreach($p in $protected){
    $full=Join-Path $root $p
    if(!(Test-Path -LiteralPath $full)){ $o["$p/<missing>"]=$null; continue }
    $item=Get-Item -LiteralPath $full
    if($item.PSIsContainer){
      $files=Get-ChildItem -LiteralPath $full -Recurse -File | Sort-Object FullName
      if(!$files.Count){$o["$p/<empty>"]=(Get-TreeHash $p).hash}
      foreach($f in $files){$relFile=$f.FullName.Substring($root.Length).TrimStart('\','/').Replace('\','/');$o[$relFile]=(Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash.ToLowerInvariant()}
    } else {$o[$p]=(Get-FileHash -LiteralPath $full -Algorithm SHA256).Hash.ToLowerInvariant()}
  }
  return $o
}
function Audit([string]$outFile) { $prior=$env:PHASE35_ROOT; $env:PHASE35_ROOT=$root; try { & node $audit --json 2>&1 | Out-File -LiteralPath $outFile -Encoding utf8; return $LASTEXITCODE } finally { $env:PHASE35_ROOT=$prior } }
function Parse-Audit([string]$outFile) { $raw=Get-Content -LiteralPath $outFile -Raw; return ($raw | ConvertFrom-Json) }
function Cheap-Phase35([string]$mode,[string]$findingsFile) {
  $out=Join-Path ([IO.Path]::GetTempPath()) ("phase35-cheap-{0}.json" -f [Guid]::NewGuid())
  try {
    & node (Join-Path $root 'build/tools/phase35_worker_bridge.mjs') --mode $mode --findings $findingsFile --output $out 2>$null
    if($LASTEXITCODE -eq 0 -and (Test-Path -LiteralPath $out)){ return (Get-Content -LiteralPath $out -Raw | ConvertFrom-Json) }
  } catch {}
  return [pscustomobject]@{ schemaVersion=1; ok=$true; degraded=$true; mode=$mode; findings=@(); recommendation='OpenCode Go unavailable; use the bounded Luna repair path.' }
}
if ($MaxIterations -lt 1) { throw 'MaxIterations must be at least 1' }
$outFile = Join-Path ([IO.Path]::GetTempPath()) ("phase35-audit-{0}.json" -f [Guid]::NewGuid())
$used=0; $auditExit=Audit $outFile; $result=Parse-Audit $outFile
while (!$result.ok -and $used -lt $MaxIterations -and !$DryRun) {
  $before=Snapshot; $used++
  $brief = if ($RepairBrief) { Get-Content -LiteralPath $RepairBrief -Raw } else { $result | ConvertTo-Json -Depth 20 }
  $cheapPlanFile=Join-Path ([IO.Path]::GetTempPath()) ("phase35-findings-{0}.json" -f [Guid]::NewGuid()); [IO.File]::WriteAllText($cheapPlanFile,$brief,(New-Object Text.UTF8Encoding($false)))
  $cheapPlan=Cheap-Phase35 'plan' $cheapPlanFile
  $planText=$cheapPlan | ConvertTo-Json -Depth 20
  $prompt = @"
PHASE 3.5 CLOSURE REPAIR
HEAD: $((git -C $root rev-parse HEAD).Trim())
Findings and brief:
$brief
Cheap OpenCode Go triage plan (advisory, isolated packet only):
$planText
Safety: edit engineering source only; preserve protected runtime bytes; do not weaken gates; no git add/commit, --reapprove-gates, reapproval, preflight, autopilot, production, providers, image generation, rendering, reset, clean, checkout, stash, revert, or runtime/lease edits.
"@
  $promptFile=Join-Path ([IO.Path]::GetTempPath()) ("phase35-prompt-{0}.txt" -f [Guid]::NewGuid()); [IO.File]::WriteAllText($promptFile,$prompt,(New-Object Text.UTF8Encoding($false)))
  $codexArgs=@('exec','--ephemeral','-m','gpt-5.6-luna','-s','workspace-write')
  $codex = if ($env:PHASE35_CODEX_EXE) { $env:PHASE35_CODEX_EXE } else { 'codex' }
  Get-Content -LiteralPath $promptFile -Raw | & $codex @codexArgs
  $codexExit=$LASTEXITCODE; Remove-Item -LiteralPath $promptFile -Force
  Write-Output ("Codex repair invocation exit code: {0}" -f $codexExit)
  $after=Snapshot; $changed=@(); $keys=@($before.Keys + $after.Keys | Sort-Object -Unique)
  foreach($k in $keys){
    $beforeValue = if($before.Contains($k)){$before[$k]}else{$null}
    $afterValue = if($after.Contains($k)){$after[$k]}else{$null}
    if($beforeValue -ne $afterValue){$changed+=$k}
  }
  if($changed.Count){
    $concrete=@($changed | Where-Object { $_ -notmatch '/<(missing|empty)>$' })
    $reported=if($concrete.Count){$concrete}else{$changed}
    throw "PROTECTED RUNTIME MUTATION DETECTED: $($reported -join ', ')"
  }
  if($codexExit -ne 0){ throw "Codex repair invocation failed with exit code $codexExit" }
  $auditExit=Audit $outFile; $result=Parse-Audit $outFile
  if($result.ok -and !$DryRun){
    $cheapReview=Cheap-Phase35 'review' $cheapPlanFile
    $reviewFindings=@($cheapReview.findings)
    if($reviewFindings.Count){ $result=[pscustomobject]@{ok=$false; source='cheap-adversarial-review'; findings=$reviewFindings; recommendation=$cheapReview.recommendation} }
  }
}
$testsExit=0
if($result.ok -and !$DryRun){
  $suite=@(
    @('node','build/tools/test_phase35_closure.mjs'),@('node','build/tools/test_phase35_defect004.mjs'),@('node','build/tools/test_phase35_defect006.mjs'),@('node','build/tools/test_recovery_resume.mjs'),@('node','build/tools/test_autopilot_supervisor.mjs'),@('node','build/tools/test_phase35_defect008.mjs'),@('node','build/tools/test_transcript_path.mjs'),@('npm.cmd','run','test:blueprint'),@('node','build/tools/test_architecture_regressions.mjs'),@('git','diff','--check'))
  foreach($cmd in $suite){ & $cmd[0] $cmd[1..($cmd.Count-1)]; $exit=$LASTEXITCODE; Write-Output ((($cmd -join ' ') + ' exit code: {0}') -f $exit); if($exit -ne 0){$testsExit=$exit;break} }
}
$engineering=@(); try { $tracked=@(git -C $root diff --name-only HEAD); $untracked=@(git -C $root ls-files --others --exclude-standard); $allChanged=@(); $allChanged += $tracked; $allChanged += $untracked; $diagnosticArtifacts=@('build/maps_3d_capability_search.txt','phase35_review_pack.txt'); $engineering=@($allChanged | Sort-Object -Unique | Where-Object { $candidate=[string]$_; $candidate -and ($candidate -notin $protected) -and ($candidate -notin $diagnosticArtifacts) -and ($candidate -notmatch '^build/intake(/|$)') -and ($candidate -notmatch '^production/(jobs|reservations)(/|$)') -and ($candidate -notmatch '^scripts/EP002(/|$)') -and ($candidate -notmatch '^videos/EP002(/|$)') }) } catch {}
$hardcodedList=@(& node --input-type=module -e "import('./build/tools/lib/gate_integrity.mjs').then(m=>m.GATE_FILES_HARDCODED.forEach(x=>console.log(x)))"); $hardcoded=@($engineering | Where-Object { $_ -in $hardcodedList })
$final=[ordered]@{ iterationsUsed=$used; finalAudit=$result; testExit=$testsExit; engineeringFilesChanged=$engineering; hardcodedFilesChanged=$hardcoded; hardcodedSourceChanged=($hardcoded.Count -gt 0); reapproval=if($hardcoded.Count){'USER GATE REAPPROVAL REQUIRED'}else{'NO GATE REAPPROVAL REQUIRED'}; dryRun=[bool]$DryRun }
$final | ConvertTo-Json -Depth 30
if(!$result.ok){ exit 1 }; if($testsExit -ne 0){ exit $testsExit }
