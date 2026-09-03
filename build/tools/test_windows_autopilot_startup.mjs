#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  EXPECTED_AUTOPILOT_SCRIPT,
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
};
assert.deepEqual(classifyStartupTaskSnapshot(spec,healthy),{installed:true,owned:true,healthy:true,drift:[]},"exact repo-owned registration is idempotently healthy");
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

const helper=fs.readFileSync(path.join(process.cwd(),"build/tools/windows_autopilot_startup.ps1"),"utf8");
assert.match(helper,/Register-ScheduledTask[\s\S]*-ErrorAction Stop/);
assert.doesNotMatch(helper,/Register-ScheduledTask[^\r\n]*-Force/,"installer never force-overwrites a raced/foreign task");
assert.match(helper,/refusing to overwrite a foreign Task Scheduler entry/i);
assert.match(helper,/already-installed/);
assert.match(helper,/startup task name\/description is not canonical for this workspace/i,"PowerShell helper independently validates deterministic task ownership");
assert.match(helper,/NTAccount\(\$Value\)[\s\S]*Translate\(\[System\.Security\.Principal\.SecurityIdentifier\]\)/,"PowerShell helper resolves scheduler-normalized account names to the current SID before ownership decisions");
assert.match(helper,/scheduled action arguments do not match the canonical hidden launcher contract/i,"PowerShell helper independently validates the hidden launch action");
assert.match(helper,/Unregister-ScheduledTask[\s\S]*Confirm:\$false/);

const launcher=fs.readFileSync(path.join(process.cwd(),"build/tools/windows_autopilot_watch.ps1"),"utf8");
assert.match(launcher,/& \$NpmPath run autopilot -- --watch/,"reboot launcher executes the canonical persistent supervisor command");
assert.match(launcher,/PRODUCTION_AGENT = 'codex-supervisor'/,"scheduled supervisor uses its real non-user control-plane identity");
assert.match(launcher,/WASSUP_DOC_HOST_START_LAUNCH_ID/,"scheduled launch gets a unique acceptance observation identity");
assert.match(launcher,/WASSUP_DOC_HOST_START_WORKSPACE_ID/,"scheduled launch carries its workspace identity into the real watcher handshake");
assert.match(launcher,/Win32_LoggedOnUser[\s\S]*Win32_LogonSession/,"startup launcher resolves a real interactive Windows logon session before accepting continuity evidence");
assert.match(launcher,/WASSUP_DOC_HOST_START_LOGON_SESSION_ID/,"startup launcher passes the observed logon-session identity into the watcher evidence path");
assert.match(launcher,/WASSUP_DOC_HOST_START_LOGON_AT/,"startup launcher passes the observed logon-session start time into the watcher evidence path");

console.log("test_windows_autopilot_startup: PASS (user-scoped reboot registration contract, hidden launch, explicit runtime paths, idempotence, foreign-workspace refusal, safe uninstall semantics)");
