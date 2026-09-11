#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {
  EXPECTED_AUTOPILOT_SCRIPT,
  WINDOWS_STARTUP_EVENT_LOG,
  WINDOWS_STARTUP_EVENT_LOG_OWNERSHIP,
  assertSafeWindowsWorkspacePath,
  buildWindowsStartupSpec,
  classifyStartupTaskSnapshot,
  classifyWindowsAutopilotWorkspaceAuthority,
  schedulerInvocation,
  validateRuntimePreservingReleaseWorkspace,
  validateWindowsAutopilotWorkspace,
  workspaceStartupId,
} from "./windows_autopilot_startup.mjs";

assert.throws(() => assertSafeWindowsWorkspacePath("\\\\server\\share\\wassup-doc"), /UNC|network/i, "network workspace registration is refused");
assert.throws(() => validateWindowsAutopilotWorkspace(process.cwd(), {platform:"linux"}), /only on win32/i, "non-Windows install/status path fails closed before scheduler access");

const winWorkspace = "C:\\Users\\Example User\\Wassup Doc-Build1-integrator";
const expectedId = crypto.createHash("sha256").update(winWorkspace.toLowerCase()).digest("hex");
assert.equal(workspaceStartupId(winWorkspace), expectedId, "workspace task identity is deterministic and case-insensitive");
assert.equal(workspaceStartupId(winWorkspace.toUpperCase()), expectedId, "workspace case changes cannot create duplicate startup tasks");

const runtime = {
  nodePath:"C:\\Program Files\\nodejs\\node.exe",
  npmPath:"C:\\Program Files\\nodejs\\npm.cmd",
  powershellPath:"C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
  launcherPath:`${winWorkspace}\\build\\tools\\windows_autopilot_watch.ps1`,
  helperPath:`${winWorkspace}\\build\\tools\\windows_autopilot_startup.ps1`,
};
const spec = buildWindowsStartupSpec({workspace:winWorkspace,runtime});
assert.match(spec.taskName, /^WassupDoc-Autopilot-[0-9a-f]{16}$/);
assert.equal(spec.settings.multipleInstances,"IgnoreNew","Task Scheduler refuses duplicate simultaneous watcher instances");
assert.equal(spec.principal.runLevel,"Limited","startup task is user-scoped/non-admin");
assert.equal(spec.trigger.kind,"AtLogOn","startup task resumes after the owning user logs on following reboot");
assert.match(spec.action.arguments, /-WindowStyle Hidden/, "scheduled launcher has no visible interactive shell");
assert.match(spec.action.arguments, /windows_autopilot_watch\.ps1/, "scheduled action is the repo-owned hidden launcher");
assert.match(spec.action.arguments, /npm\.cmd/, "scheduled action pins the npm executable instead of relying on PATH");
assert.match(spec.action.arguments, /node\.exe/, "scheduled action pins the Node executable instead of relying on PATH");

const healthy = {
  installed:true, description:spec.description,
  action:{...spec.action}, trigger:{kind:"AtLogOn",userScoped:true},
  principal:{logonType:"Interactive",runLevel:"Limited",currentUser:true}, settings:{...spec.settings},
  eventLog:{name:WINDOWS_STARTUP_EVENT_LOG,available:true,enabled:true,ownershipValid:true,ownedByStartup:false},
};
assert.deepEqual(classifyStartupTaskSnapshot(spec,healthy),{installed:true,owned:true,healthy:true,drift:[]},"exact repo-owned registration is idempotently healthy");
const disabledLog = structuredClone(healthy); disabledLog.eventLog.enabled=false;
assert.deepEqual(classifyStartupTaskSnapshot(spec,disabledLog).drift,["eventLog"],"disabled Task Scheduler Operational provenance channel makes startup status unhealthy");
const invalidOwnership = structuredClone(healthy); invalidOwnership.eventLog.ownershipValid=false;
assert.deepEqual(classifyStartupTaskSnapshot(spec,invalidOwnership).drift,["eventLog"],"invalid repo ownership metadata fails startup health closed");
const foreign = structuredClone(healthy); foreign.description="foreign task";
assert.equal(classifyStartupTaskSnapshot(spec,foreign).owned,false,"same-name foreign task is never considered repo-owned");
const drifted = structuredClone(healthy); drifted.action.workingDirectory="C:\\foreign";
assert.deepEqual(classifyStartupTaskSnapshot(spec,drifted).drift,["action.workingDirectory"],"workspace drift is explicit rather than silently overwritten");

for (const operation of ["install","status","uninstall"]) {
  const invocation=schedulerInvocation(spec,operation);
  assert.equal(invocation.executable,runtime.powershellPath);
  assert.equal(invocation.args.includes("-NonInteractive"),true);
  assert.equal(invocation.args[invocation.args.indexOf("-Operation")+1],operation);
  assert.equal(invocation.args[invocation.args.indexOf("-TaskName")+1],spec.taskName);
}

// Workspace validation is tested with injected filesystem/Git seams so no real Task Scheduler
// registration and no foreign checkout are touched.
{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"wassup-startup-workspace-"));
  const fake="C:\\repo\\Wassup Doc-Build1-integrator";
  const files=new Set([
    "package.json","production/EXECUTION_MAP.json","production/SUPERVISOR_POLICY.json","build/tools/autopilot.mjs","build/tools/windows_autopilot_watch.ps1","build/tools/windows_autopilot_startup.ps1",
  ].map(rel=>path.win32.join(fake,rel).toLowerCase()));
  const existsSync=file=>same(file,fake)||files.has(path.win32.normalize(file).toLowerCase());
  const readFileSync=file=>path.win32.basename(file).toLowerCase()==="package.json"?JSON.stringify({name:"wassup-doc",scripts:{autopilot:EXPECTED_AUTOPILOT_SCRIPT}}):"";
  const realpathSync=file=>file;
  const head="a".repeat(40);
  const git=(_root,args)=>args[0]==="rev-parse"&&args[1]==="--show-toplevel"?fake:args[0]==="rev-parse"&&args[1]==="HEAD"?head:"Build-1";
  const same=(a,b)=>path.win32.normalize(a).toLowerCase()===path.win32.normalize(b).toLowerCase();
  assert.equal(validateWindowsAutopilotWorkspace(fake,{platform:"win32",operation:"install",existsSync,readFileSync,realpathSync,git}),fake);
  const workerGit=(_root,args)=>args[0]==="rev-parse"&&args[1]==="--show-toplevel"?fake:args[0]==="rev-parse"&&args[1]==="HEAD"?head:"codex/worker";
  assert.throws(()=>validateWindowsAutopilotWorkspace(fake,{platform:"win32",operation:"install",existsSync,readFileSync,realpathSync,git:workerGit}),/canonical Build-1 or an exact runtime-preserving release workspace/,"worker branches cannot register persistent startup against themselves");
  assert.throws(()=>validateWindowsAutopilotWorkspace(fake,{platform:"win32",operation:"install",existsSync,readFileSync,realpathSync:()=>"C:\\foreign\\target",git}),/symlink|junction|foreign/i,"reparse/foreign workspace resolution is refused");

  const gateBytes=Buffer.from(`${JSON.stringify({commit:head,files:{}})}\n`);
  const validationBytes=Buffer.from(`${JSON.stringify({schemaVersion:1,status:"passed",commit:head,suites:[{mode:"critical",status:"passed",failed:0},{mode:"all",status:"passed",failed:0},{mode:"stress",status:"passed",failed:0}]})}\n`);
  const digest=bytes=>crypto.createHash("sha256").update(bytes).digest("hex");
  const releaseReceipt={schemaVersion:1,kind:"runtime-preserving-release-workspace-plan",mode:"applied",releaseSha:head,destinationHead:head,sourceUnchanged:true,destinationPreservedStateDigest:"d".repeat(64),finalEngineAuthority:{ready:true},finalEngineAuthorityOverrides:[{path:"build/gate_manifest.json",sha256:digest(gateBytes)},{path:"build/runtime/protected_validation_evidence.json",sha256:digest(validationBytes)}]};
  const releasePaths=new Map([["build/runtime/release_workspace_migration.json",Buffer.from(`${JSON.stringify(releaseReceipt)}\n`)],["build/gate_manifest.json",gateBytes],["build/runtime/protected_validation_evidence.json",validationBytes]].map(([rel,bytes])=>[path.win32.join(fake,rel).toLowerCase(),bytes]));
  const releaseExists=file=>existsSync(file)||releasePaths.has(path.win32.normalize(file).toLowerCase());
  const releaseRead=file=>releasePaths.get(path.win32.normalize(file).toLowerCase())??readFileSync(file);
  const detachedGit=(_root,args)=>{if(args[0]==="rev-parse"&&args[1]==="--show-toplevel") return fake;if(args[0]==="rev-parse"&&args[1]==="HEAD") return head;if(args[0]==="symbolic-ref") throw new Error("detached");throw new Error(`unexpected git ${args.join(" ")}`);};
  assert.equal(validateRuntimePreservingReleaseWorkspace(fake,{head,existsSync:releaseExists,readFileSync:releaseRead}).ok,true,"hash-bound exact-release migration is an approved detached deployment authority");
  assert.equal(classifyWindowsAutopilotWorkspaceAuthority(fake,{branch:null,head,existsSync:releaseExists,readFileSync:releaseRead}).kind,"runtime-preserving-release");
  assert.equal(validateWindowsAutopilotWorkspace(fake,{platform:"win32",operation:"install",existsSync:releaseExists,readFileSync:releaseRead,realpathSync,git:detachedGit}),fake,"detached runtime-preserving exact release may install its own user-scoped startup task");
  const badReceipt={...releaseReceipt,releaseSha:"b".repeat(40)};
  const badRead=file=>path.win32.normalize(file).toLowerCase()===path.win32.join(fake,"build/runtime/release_workspace_migration.json").toLowerCase()?Buffer.from(JSON.stringify(badReceipt)):releaseRead(file);
  assert.equal(validateRuntimePreservingReleaseWorkspace(fake,{head,existsSync:releaseExists,readFileSync:badRead}).ok,false,"a detached checkout cannot self-authorize with a foreign release receipt");
  fs.rmSync(root,{recursive:true,force:true});
}


// Execute the real startup helper against mocked Task Scheduler/EventLog cmdlets in a temp
// workspace. This proves disabled-channel status is unhealthy, install provisions it without
// replacing an already-owned task, and uninstall reverses only the channel state owned by install.
{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"wassup-startup-eventlog-"));
  const launcherPath=path.join(root,"build","tools","windows_autopilot_watch.ps1");
  fs.mkdirSync(path.dirname(launcherPath),{recursive:true}); fs.writeFileSync(launcherPath,"# fixture launcher\n");
  const sourceHelperPath=path.join(process.cwd(),"build","tools","windows_autopilot_startup.ps1");
  const helperPath=path.join(root,"startup-helper-under-test.ps1");
  fs.writeFileSync(helperPath,fs.readFileSync(sourceHelperPath,"utf8").replaceAll("exit 0","return"));
  const powershellPath=path.join(process.env.SystemRoot||"C:\\Windows","System32","WindowsPowerShell","v1.0","powershell.exe");
  const nodePath=process.execPath, npmPath=path.join(path.dirname(process.execPath),"npm.cmd");
  const mockRuntime={nodePath,npmPath,powershellPath,launcherPath,helperPath};
  const mockSpec=buildWindowsStartupSpec({workspace:root,runtime:mockRuntime});
  const harness=path.join(root,"mock-startup-helper.ps1");
  fs.writeFileSync(harness,String.raw`param(
    [string]$Helper,[string]$Operation,[string]$TaskName,[string]$Description,[string]$Workspace,[string]$WorkspaceId,
    [string]$LauncherPath,[string]$NodePath,[string]$NpmPath,[string]$PowerShellPath,[string]$ExpectedActionArguments,[string]$EventEnabled,[string]$SaveChangesAccessDenied='false'
  )
  $global:MockPersistedEventEnabled=[string]::Equals($EventEnabled,'true',[StringComparison]::OrdinalIgnoreCase)
  $global:MockSaveChangesAccessDenied=[string]::Equals($SaveChangesAccessDenied,'true',[StringComparison]::OrdinalIgnoreCase)
  $sid=[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  $trigger=[pscustomobject]@{UserId=$sid;CimClass=[pscustomobject]@{CimClassName='MSFT_TaskLogonTrigger'}}
  $global:MockTask=[pscustomobject]@{
    Description=$Description
    Actions=@([pscustomobject]@{Execute=$PowerShellPath;Arguments=$ExpectedActionArguments;WorkingDirectory=$Workspace})
    Triggers=@($trigger)
    Principal=[pscustomobject]@{UserId=$sid;LogonType='Interactive';RunLevel='Limited'}
    Settings=[pscustomobject]@{MultipleInstances='IgnoreNew';StartWhenAvailable=$true;ExecutionTimeLimit='PT0S';DisallowStartIfOnBatteries=$false;StopIfGoingOnBatteries=$false}
    State='Ready'
  }
  function Get-ScheduledTask { param($TaskPath,$TaskName,$ErrorAction) return $global:MockTask }
  function Get-ScheduledTaskInfo { param($TaskPath,$TaskName,$ErrorAction) return [pscustomobject]@{LastRunTime=[datetime]'1999-11-30';LastTaskResult=267011;NextRunTime=[datetime]::MinValue;NumberOfMissedRuns=0} }
  function Unregister-ScheduledTask { param($TaskPath,$TaskName,[switch]$Confirm,$ErrorAction) $global:MockTask=$null }
  function Get-WinEvent {
    param($ListLog,$ErrorAction)
    $config=[pscustomobject]@{IsEnabled=[bool]$global:MockPersistedEventEnabled}
    $config|Add-Member -MemberType ScriptMethod -Name SaveChanges -Value {
      if($global:MockSaveChangesAccessDenied){throw [System.UnauthorizedAccessException]::new('Access is denied')}
      $global:MockPersistedEventEnabled=[bool]$this.IsEnabled
    }
    return $config
  }
  $beforeTask=$global:MockTask
  try {
    & $Helper -Operation $Operation -TaskName $TaskName -Description $Description -Workspace $Workspace -WorkspaceId $WorkspaceId -LauncherPath $LauncherPath -NodePath $NodePath -NpmPath $NpmPath -PowerShellPath $PowerShellPath -ExpectedActionArguments $ExpectedActionArguments
  } catch {
    [ordered]@{harnessError=$_.Exception.Message;eventEnabled=[bool]$global:MockPersistedEventEnabled;taskSame=[object]::ReferenceEquals($beforeTask,$global:MockTask);markerPresent=(Test-Path -LiteralPath (Join-Path $Workspace 'build\runtime\host_start_eventlog_ownership.json') -PathType Leaf)}|ConvertTo-Json -Compress
  }
  `,"utf8");
  const runMock=(operation,eventEnabled,{saveChangesAccessDenied=false}={})=>{
    const child=spawnSync(powershellPath,["-NoLogo","-NoProfile","-NonInteractive","-ExecutionPolicy","Bypass","-File",harness,
      "-Helper",helperPath,"-Operation",operation,"-TaskName",mockSpec.taskName,"-Description",mockSpec.description,"-Workspace",root,"-WorkspaceId",mockSpec.workspaceId,
      "-LauncherPath",launcherPath,"-NodePath",nodePath,"-NpmPath",npmPath,"-PowerShellPath",powershellPath,"-ExpectedActionArguments",mockSpec.action.arguments,"-EventEnabled",String(eventEnabled),"-SaveChangesAccessDenied",String(saveChangesAccessDenied)],
      {encoding:"utf8",windowsHide:true,shell:false});
    assert.equal(child.status,0,`mock startup ${operation} failed: ${child.stderr||child.stdout}`);
    return JSON.parse(String(child.stdout||"").trim());
  };
  const disabledStatus=runMock("status",false);
  assert.equal(disabledStatus.healthy,false,"status fails closed when Task Scheduler Operational is disabled");
  assert.equal(disabledStatus.eventLog.enabled,false);
  assert.equal(disabledStatus.eventLog.ownershipPresent,false);
  const ownershipFile=path.join(root,...WINDOWS_STARTUP_EVENT_LOG_OWNERSHIP.split("/"));
  const deniedInstall=runMock("install",false,{saveChangesAccessDenied:true});
  assert.match(deniedInstall.harnessError,/Access is denied/i,"SaveChanges access denial propagates as install failure");
  assert.equal(deniedInstall.eventEnabled,false,"access-denied provisioning leaves the shared Operational channel disabled");
  assert.equal(deniedInstall.markerPresent,false,"failed provisioning removes only the ownership marker created by this invocation");
  assert.equal(deniedInstall.taskSame,true,"failed channel provisioning does not replace the existing repo-owned startup task");
  assert.equal(fs.existsSync(ownershipFile),false,"no false ownership marker survives failed provisioning");
  const postDeniedStatus=runMock("status",false);
  assert.equal(postDeniedStatus.healthy,false,"status remains fail-closed after access-denied provisioning");
  assert.equal(postDeniedStatus.eventLog.enabled,false);

  const preexistingOwnership={schemaVersion:1,kind:"windows-task-scheduler-operational-log-ownership",workspaceId:mockSpec.workspaceId,taskName:mockSpec.taskName,eventLogName:WINDOWS_STARTUP_EVENT_LOG,previousEnabled:false};
  fs.mkdirSync(path.dirname(ownershipFile),{recursive:true}); fs.writeFileSync(ownershipFile,`${JSON.stringify(preexistingOwnership)}\n`);
  const deniedWithPreexistingMarker=runMock("install",false,{saveChangesAccessDenied:true});
  assert.match(deniedWithPreexistingMarker.harnessError,/Access is denied/i);
  assert.equal(deniedWithPreexistingMarker.markerPresent,true,"failed retry preserves a legitimate pre-existing ownership marker");
  assert.equal(fs.existsSync(ownershipFile),true,"pre-existing ownership state is not erased by a later failed enable attempt");
  fs.rmSync(ownershipFile,{force:true});

  const installed=runMock("install",false);
  assert.equal(installed.status,"already-installed","install repairs provenance channel in place without replacing the owned startup task");
  assert.equal(installed.healthy,true);
  assert.equal(installed.eventLog.enabled,true);
  assert.equal(installed.eventLog.ownedByStartup,true,"install records ownership only when it enabled a previously-disabled channel");
  assert.equal(fs.existsSync(ownershipFile),true,"reversible event-log ownership marker is persisted in runtime state");
  const ownership=JSON.parse(fs.readFileSync(ownershipFile,"utf8"));
  assert.equal(ownership.previousEnabled,false); assert.equal(ownership.eventLogName,WINDOWS_STARTUP_EVENT_LOG); assert.equal(ownership.taskName,mockSpec.taskName);
  const uninstalled=runMock("uninstall",true);
  assert.equal(uninstalled.status,"uninstalled");
  assert.equal(uninstalled.eventLog.enabled,false,"owned uninstall restores the channel to its prior disabled state");
  assert.equal(fs.existsSync(ownershipFile),false,"owned uninstall removes its event-log ownership marker after restoration");
  const externalInstall=runMock("install",true);
  assert.equal(externalInstall.eventLog.enabled,true); assert.equal(externalInstall.eventLog.ownedByStartup,false,"install does not claim ownership of an already-enabled shared channel");
  assert.equal(fs.existsSync(ownershipFile),false,"already-enabled channel requires no ownership marker");
  const externalUninstall=runMock("uninstall",true);
  assert.equal(externalUninstall.eventLog.enabled,true,"uninstall leaves an externally enabled channel unchanged when repo never owned it");
  fs.rmSync(root,{recursive:true,force:true});
}

const helper=fs.readFileSync(path.join(process.cwd(),"build/tools/windows_autopilot_startup.ps1"),"utf8");
assert.match(helper,/Register-ScheduledTask[\s\S]*-ErrorAction Stop/);
assert.doesNotMatch(helper,/Register-ScheduledTask[^\r\n]*-Force/,"installer never force-overwrites a raced/foreign task");
assert.match(helper,/refusing to overwrite a foreign Task Scheduler entry/i);
assert.match(helper,/already-installed/);
assert.match(helper,/startup task name\/description is not canonical for this workspace/i,"PowerShell helper independently validates deterministic task ownership");
assert.match(helper,/NTAccount\(\$Value\)[\s\S]*Translate\(\[System\.Security\.Principal\.SecurityIdentifier\]\)/,"PowerShell helper resolves scheduler-normalized account names to the current SID before ownership decisions");
assert.match(helper,/scheduled action arguments do not match the canonical hidden launcher contract/i,"PowerShell helper independently validates the hidden launch action");
assert.match(helper,/Unregister-ScheduledTask[\s\S]*Confirm:\$false/);
assert.match(helper,/Microsoft-Windows-TaskScheduler\/Operational/,"startup helper owns the exact Task Scheduler Operational provenance channel contract");
assert.match(helper,/Get-WinEvent -ListLog \$eventLogName[\s\S]*IsEnabled[\s\S]*SaveChanges\(\)/,"startup install can provision a disabled Operational channel and verifies persisted state");
assert.match(helper,/host_start_eventlog_ownership\.json/,"startup helper records reversible repo ownership when it enables the channel");
assert.match(helper,/previousEnabled=\$false/,"ownership marker records that repo install changed a previously disabled channel");
assert.match(helper,/\$markerCreatedHere = \$false[\s\S]*Write-EventLogOwnership; \$markerCreatedHere = \$true[\s\S]*catch \{[\s\S]*if \(\$markerCreatedHere\)/,"enable failure rolls back only an ownership marker created by the current install invocation");
assert.match(helper,/Restore-StartupEventLogIfOwned[\s\S]*Set-StartupEventLogEnabled \$false/,"uninstall restores disabled state only through the ownership-aware cleanup path");

const launcher=fs.readFileSync(path.join(process.cwd(),"build/tools/windows_autopilot_watch.ps1"),"utf8");
assert.match(launcher,/& \$NpmPath run autopilot -- --watch/,"reboot launcher executes the canonical persistent supervisor command");
assert.match(launcher,/PRODUCTION_AGENT = 'codex-supervisor'/,"scheduled supervisor uses its real non-user control-plane identity");
assert.match(launcher,/WASSUP_DOC_HOST_START_LAUNCH_ID/,"scheduled launch gets a unique acceptance observation identity");
assert.match(launcher,/WASSUP_DOC_HOST_START_WORKSPACE_ID/,"scheduled launch carries its workspace identity into the real watcher handshake");
assert.match(launcher,/Win32_LoggedOnUser[\s\S]*Win32_LogonSession/,"startup launcher resolves a real interactive Windows logon session before accepting continuity evidence");
assert.match(launcher,/WASSUP_DOC_HOST_START_LOGON_SESSION_ID/,"startup launcher passes the observed logon-session identity into the watcher evidence path");
assert.match(launcher,/WASSUP_DOC_HOST_START_LOGON_AT/,"startup launcher passes the observed logon-session start time into the watcher evidence path");

console.log("test_windows_autopilot_startup: PASS (user-scoped reboot registration contract, hidden launch, explicit runtime paths, idempotence, foreign-workspace refusal, safe uninstall semantics)");
