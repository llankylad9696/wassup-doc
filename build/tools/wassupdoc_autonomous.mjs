#!/usr/bin/env node
// Bounded, non-destructive Phase 3.5 recovery controller.  It owns no creative stage past S18.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { ensureMaintenance } from "./lib/maintenance.mjs";
import { AutopilotSupervisor } from "./lib/autopilot_supervisor.mjs";
import { createAutopilotExecutor, createReasoningAdapter, runBoundedCanary } from "./autopilot.mjs";
import { GATE_FILES_HARDCODED, hashGateFiles } from "./lib/gate_integrity.mjs";
import { requireActiveBuildDelegation, validateDelegatedValidationEvidence } from "./lib/build_delegation.mjs";
import { OX_PRIMARY_MODEL, runOxCanonicalRepair } from "./lib/ox_engineering_writer.mjs";
import {
  snapshotQualificationCapabilityEvidence,
  propagateQualificationCapabilityEvidence,
} from "./build1_qualification_orchestrator.mjs";

export const MAX_CANARY_STAGES = 13;
export const STOP_BEFORE = "S19";
export const PRIMARY_REPAIR_MODEL = OX_PRIMARY_MODEL;
export const REPAIR_MODELS = Object.freeze(["gpt-5.6-luna", "gpt-5.6-terra"]);
export const PROTECTED_SUITE_TIMEOUT_MS = 1_800_000;
// Repair is deliberately opt-in and narrowly scoped.  A production failure may enter this
// path only after a deterministic caller has labelled it an engineering defect and supplied
// these exact files; model or worker output never chooses a writable path.
export const REPAIR_CONTRACTS = Object.freeze({
  "autonomous-recovery-caller": Object.freeze({
    files: Object.freeze(["build/tools/wassupdoc_autonomous.mjs", "build/tools/test_wassupdoc_autonomous.mjs"]),
  }),
});
const norm = value => String(value || "").replaceAll("\\", "/");
const sha = file => fs.existsSync(file) ? crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex") : null;
const atomicJson = (file, value) => { fs.mkdirSync(path.dirname(file), {recursive:true}); const temp=`${file}.${process.pid}.${crypto.randomUUID()}.tmp`; fs.writeFileSync(temp, `${JSON.stringify(value,null,2)}\n`); fs.renameSync(temp,file); };

export function runProtectedValidationSuite({root=process.cwd(),mode,args=[],spawn=spawnSync}={}) {
  const result=spawn(process.execPath,[path.join(root,"build/tools/verify_project_hardening.mjs"),...args],{cwd:root,encoding:"utf8",windowsHide:true,shell:false,env:{...process.env,PRODUCTION_AGENT:"agent",CI:process.env.CI||"1",NODE_NO_WARNINGS:"1"},stdio:["ignore","pipe","pipe"],timeout:PROTECTED_SUITE_TIMEOUT_MS,killSignal:"SIGTERM"});
  const output=String(result.stdout||"")+"\n"+String(result.stderr||"");
  if(result.status!==0) {
    const errorCode=String(result.error?.code||result.error?.message||"none");
    const signal=String(result.signal||"none");
    throw new Error("protected "+mode+" validation failed with exit "+String(result.status??"unknown")+" error="+errorCode+" signal="+signal);
  }
  const match=output.match(new RegExp("HARDENING_SUMMARY mode="+mode+" executions=(\\d+) passed=(\\d+) failed=(\\d+) timedOut=(\\d+) skippedLive=(\\d+) totalSeconds=([0-9.]+)"));
  if(!match) throw new Error("protected "+mode+" validation did not emit a machine-readable summary");
  return {mode,status:"passed",executions:Number(match[1]),passed:Number(match[2]),failed:Number(match[3]),timedOut:Number(match[4]),skippedLive:Number(match[5]),totalSeconds:Number(match[6])};
}

const sameHashes = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const QUALIFICATION_CAPABILITY_RELATIVE = "build/runtime/maintenance/llm_capabilities.json";
const repositoryStatusEntries = (root, runGit=git) => {
  const raw = String(runGit(root, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]) || "");
  return raw.split("\0").filter(Boolean);
};
const unexpectedRepositoryStatus = (root, runGit=git, allowed = []) => {
  const allowedSet = new Set(allowed);
  return repositoryStatusEntries(root, runGit).filter(entry => !allowedSet.has(entry));
};
function installTemporaryCapabilityExclude(parent) {
  const excludeFile = path.join(parent, "capability-exclude");
  fs.writeFileSync(excludeFile, `${QUALIFICATION_CAPABILITY_RELATIVE}\n`, {encoding: "utf8", flag: "wx"});
  const saved = new Map(Object.keys(process.env)
    .filter(key => /^GIT_CONFIG_(?:COUNT|KEY_\d+|VALUE_\d+)$/.test(key))
    .map(key => [key, process.env[key]]));
  for (const key of Object.keys(process.env)) {
    if (/^GIT_CONFIG_(?:COUNT|KEY_\d+|VALUE_\d+)$/.test(key)) delete process.env[key];
  }
  process.env.GIT_CONFIG_COUNT = "1";
  process.env.GIT_CONFIG_KEY_0 = "core.excludesFile";
  process.env.GIT_CONFIG_VALUE_0 = excludeFile;
  return () => {
    for (const key of Object.keys(process.env)) {
      if (/^GIT_CONFIG_(?:COUNT|KEY_\d+|VALUE_\d+)$/.test(key)) delete process.env[key];
    }
    for (const [key, value] of saved) process.env[key] = value;
  };
}
const exactBytesSha = file => fs.existsSync(file) && fs.statSync(file).isFile() ? crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex") : null;
const normalizedUtf8 = bytes => {
  const text=bytes.toString("utf8");
  if(!Buffer.from(text,"utf8").equals(bytes) || /\r(?!\n)/.test(text)) return null;
  return text.replace(/\r\n/g,"\n");
};

function verifyProtectedCheckoutEquivalence(root, workspace, expectedHashes) {
  const eolEquivalent=[];
  for(const [relative, expectedHash] of Object.entries(expectedHashes||{})) {
    const source=path.join(root,relative), checkout=path.join(workspace,relative);
    if(expectedHash===null) {
      if(fs.existsSync(checkout)) throw new Error(`detached protected validation unexpectedly materialized ${relative}`);
      continue;
    }
    if(exactBytesSha(checkout)===expectedHash) continue;
    if(exactBytesSha(source)!==expectedHash || !fs.existsSync(checkout)) throw new Error(`detached protected validation does not match live protected file ${relative}`);
    const sourceStat=fs.lstatSync(source), checkoutStat=fs.lstatSync(checkout);
    if(!sourceStat.isFile() || sourceStat.isSymbolicLink() || !checkoutStat.isFile() || checkoutStat.isSymbolicLink())
      throw new Error(`detached protected validation cannot reconcile non-regular protected file ${relative}`);
    const sourceBytes=fs.readFileSync(source), checkoutBytes=fs.readFileSync(checkout), sourceText=normalizedUtf8(sourceBytes), checkoutText=normalizedUtf8(checkoutBytes);
    if(sourceText==null || checkoutText==null || sourceText!==checkoutText)
      throw new Error(`detached protected validation has semantic protected-byte drift in ${relative}`);
    eolEquivalent.push(relative);
  }
  return eolEquivalent;
}

// Protected validation must run against a clean checkout, but the live canonical checkout is
// intentionally allowed to contain durable runtime/evidence.  Validate the immutable commit in a
// detached worktree instead of stashing, resetting, deleting, or copying live state.  The exact
// protected bytes are compared back to the live checkout before the evidence is allowed to drive a
// delegated re-pin.
export function validateProtectedCommitInCleanWorktree({
  root=process.cwd(),
  commit,
  runSuite=runProtectedValidationSuite,
  runGit=git,
  hashFiles=hashGateFiles,
  protectedFiles=GATE_FILES_HARDCODED,
}={}) {
  const exactCommit=String(commit||"").trim().toLowerCase();
  if(!/^[a-f0-9]{40}$/.test(exactCommit)) throw new Error("protected validation requires an exact 40-character commit");
  const head=String(runGit(root,["rev-parse","HEAD"])||"").trim().toLowerCase();
  if(head!==exactCommit) throw new Error("protected validation requires the live checkout to remain at the accepted exact commit");
  const dirtyProtected=String(runGit(root,["status","--porcelain=v1","--untracked-files=all","--",...protectedFiles])||"").trim();
  if(dirtyProtected) throw new Error("protected validation refuses live protected-source drift before detached validation");
  const canonicalHashes=hashFiles(root);
  const parent=fs.mkdtempSync(path.join(os.tmpdir(),"wassupdoc-protected-validation-"));
  const workspace=path.join(parent,"checkout");
  let added=false, failure=null, restoreCapabilityExclude=()=>{};
  try {
    runGit(root,["-c","core.longpaths=true","worktree","add","--detach","--force",workspace,exactCommit]);
    added=true;
    const dependencies=path.join(root,"node_modules"), workspaceDependencies=path.join(workspace,"node_modules");
    if(fs.existsSync(dependencies) && fs.statSync(dependencies).isDirectory() && !fs.existsSync(workspaceDependencies))
      fs.symlinkSync(dependencies,workspaceDependencies,process.platform==="win32"?"junction":"dir");
    let qualificationCapabilityEvidence = null, capabilitySnapshot = null;
    const capabilitySource = path.join(root, QUALIFICATION_CAPABILITY_RELATIVE);
    if (fs.existsSync(capabilitySource)) {
      const tracked = String(runGit(workspace, ["ls-files", "--", QUALIFICATION_CAPABILITY_RELATIVE]) || "").trim();
      if (tracked) throw new Error(`protected validation runtime capability evidence must remain untracked: ${QUALIFICATION_CAPABILITY_RELATIVE}`);
      capabilitySnapshot = snapshotQualificationCapabilityEvidence({root});
      qualificationCapabilityEvidence = propagateQualificationCapabilityEvidence({root, workspaceRoot: workspace, snapshot: capabilitySnapshot});
      restoreCapabilityExclude = installTemporaryCapabilityExclude(parent);
    }
    const validationHead=String(runGit(workspace,["rev-parse","HEAD"])||"").trim().toLowerCase();
    if(validationHead!==exactCommit) throw new Error("detached protected validation worktree is not at the accepted exact commit");
    const validationHashes=hashFiles(workspace);
    const eolEquivalent=verifyProtectedCheckoutEquivalence(root,workspace,canonicalHashes);
    const before=unexpectedRepositoryStatus(workspace,runGit,qualificationCapabilityEvidence ? [`?? ${QUALIFICATION_CAPABILITY_RELATIVE}`] : []);
    if(before.length) throw new Error(`detached protected validation worktree is not clean before hardening:\n${before.join("\n")}`);
    const suites=[
      runSuite({root:workspace,mode:"critical",args:["--critical"]}),
      runSuite({root:workspace,mode:"all",args:["--all"]}),
      runSuite({root:workspace,mode:"stress",args:["--stress","--rounds","5"]}),
    ];
    if (qualificationCapabilityEvidence) {
      const finalSource = snapshotQualificationCapabilityEvidence({root});
      const finalDestination = snapshotQualificationCapabilityEvidence({root: workspace});
      if (finalSource.sha256 !== capabilitySnapshot.sha256 || finalSource.byteLength !== capabilitySnapshot.byteLength || !finalSource.bytes.equals(capabilitySnapshot.bytes)) {
        throw new Error("protected validation coordinator capability evidence changed during detached validation");
      }
      if (finalDestination.sha256 !== capabilitySnapshot.sha256 || finalDestination.byteLength !== capabilitySnapshot.byteLength || !finalDestination.bytes.equals(capabilitySnapshot.bytes)) {
        throw new Error("protected validation detached capability evidence changed during hardening");
      }
      qualificationCapabilityEvidence = {...qualificationCapabilityEvidence, sourceUnchanged: true};
    }
    const afterHead=String(runGit(workspace,["rev-parse","HEAD"])||"").trim().toLowerCase();
    if(afterHead!==exactCommit) throw new Error("detached protected validation changed the validated commit identity");
    const after=unexpectedRepositoryStatus(workspace,runGit,qualificationCapabilityEvidence ? [`?? ${QUALIFICATION_CAPABILITY_RELATIVE}`] : []);
    if(after.length) throw new Error(`detached protected validation mutated its clean checkout:\n${after.join("\n")}`);
    const afterHashes=hashFiles(workspace);
    if(!sameHashes(afterHashes,validationHashes)) throw new Error("detached protected validation changed protected bytes");
    verifyProtectedCheckoutEquivalence(root,workspace,canonicalHashes);
    return {commit:exactCommit,suites,protectedFiles:canonicalHashes,validationCheckoutFiles:afterHashes,detachedWorktree:true,eolEquivalent,qualificationCapabilityEvidence};
  } catch(error) {
    failure=error;
    throw error;
  } finally {
    let cleanupError=null;
    if(added) {
      try { runGit(root,["worktree","remove","--force",workspace]); }
      catch(error) { cleanupError=error; }
    }
    try { restoreCapabilityExclude(); } catch { /* preserve the primary validation result */ }
    try { fs.rmSync(parent,{recursive:true,force:true}); } catch { /* exact generated temp parent only */ }
    if(added) try { runGit(root,["worktree","prune"]); } catch { /* cleanup is best effort after removal */ }
    if(cleanupError && !failure) throw new Error(`failed to remove detached protected validation worktree: ${cleanupError.message}`);
  }
}

export function resolveProtectedRepinRequest({repair=null,commit=null,reason=null}={}) {
  const repairCommit=String(repair?.committed?.commit||"").trim().toLowerCase();
  const explicitCommit=String(commit||"").trim().toLowerCase();
  if(repairCommit&&explicitCommit&&repairCommit!==explicitCommit) throw new Error("protected re-pin request carries two different exact commits");
  const exactCommit=explicitCommit||repairCommit;
  if(!/^[a-f0-9]{40}$/.test(exactCommit)) throw new Error("delegated protected re-pin requires an accepted exact commit");
  const defaultReason=repairCommit
    ? "Ox canonical engineering writer repair validated against the exact commit before delegated gate re-pin."
    : "Exact-head protected baseline revalidated after committed evidence advanced Build-1 without protected source drift.";
  const resolvedReason=String(reason||defaultReason).trim();
  if(resolvedReason.length<20) throw new Error("delegated protected re-pin reason must be substantive (>=20 chars)");
  return {commit:exactCommit,reason:resolvedReason,kind:repairCommit?"engineering-repair":"exact-head-rebind"};
}

export function revalidateAndRepinProtectedBaseline({root=process.cwd(),episode,repair=null,commit=null,reason=null,runSuite=runProtectedValidationSuite,spawn=spawnSync}={}) {
  const request=resolveProtectedRepinRequest({repair,commit,reason});
  const delegation=requireActiveBuildDelegation(root,process.env.PRODUCTION_AGENT||"",{capability:"protected-gate-repin",episode});
  const exactCommit=request.commit;
  const validation=validateProtectedCommitInCleanWorktree({root,commit:exactCommit,runSuite});
  const suites=validation.suites;
  const head=git(root,["rev-parse","HEAD"]);
  if(head!==exactCommit) throw new Error("protected validation ran against a different committed HEAD");
  const dirtyProtected=git(root,["diff","--name-only","HEAD","--",...GATE_FILES_HARDCODED]).trim();
  const statusProtected=git(root,["status","--porcelain=v1","--untracked-files=all","--",...GATE_FILES_HARDCODED]).trim();
  if(dirtyProtected || statusProtected) throw new Error("delegated protected gate re-pin requires every protected source file to match the validated HEAD");
  const protectedFiles=hashGateFiles(root);
  if(!sameHashes(protectedFiles,validation.protectedFiles)) throw new Error("live protected bytes changed after detached validation");
  const evidence={schemaVersion:1,status:"passed",commit:exactCommit,generatedAt:new Date().toISOString(),suites,protectedFiles};
  validateDelegatedValidationEvidence(evidence,exactCommit,{protectedFiles:evidence.protectedFiles});
  const evidenceFile=path.join(root,"build/runtime/protected_validation_evidence.json");
  atomicJson(evidenceFile,evidence);
  const repinReason=request.reason;
  const npmScript=process.env.npm_execpath&&fs.existsSync(process.env.npm_execpath)?process.env.npm_execpath:path.join(path.dirname(process.execPath),"node_modules","npm","bin","npm-cli.js");
  const useNodeNpm=fs.existsSync(npmScript), npmCommand=useNodeNpm?process.execPath:(process.platform==="win32"?"npm.cmd":"npm"), npmArgs=useNodeNpm?[npmScript,"run","mode","--","--reapprove-gates","--episode",String(episode).toUpperCase(),"--validation-evidence","build/runtime/protected_validation_evidence.json","--reason",repinReason]:["run","mode","--","--reapprove-gates","--episode",String(episode).toUpperCase(),"--validation-evidence","build/runtime/protected_validation_evidence.json","--reason",repinReason];
  const result=spawn(npmCommand,npmArgs,{cwd:root,encoding:"utf8",windowsHide:true,shell:!useNodeNpm&&process.platform==="win32",env:{...process.env,PRODUCTION_AGENT:"agent"},stdio:["ignore","pipe","pipe"]});
  if(result.status!==0) throw new Error("delegated protected gate re-pin failed: "+String(result.stderr||result.stdout||"").trim());
  return {ok:true,commit:exactCommit,requestKind:request.kind,delegationId:delegation.delegationId,suites,evidenceFile:"build/runtime/protected_validation_evidence.json",pinnedBy:"agent"};
}

export function parseEpisode(args) { const i=args.indexOf("--episode"); return i < 0 ? null : String(args[i+1] || "").toUpperCase(); }
export function validateControllerRequest(episode) { if(!/^EP\d{3,}$/.test(String(episode||""))) throw new Error("--episode must be EPxxx"); if(episode === "EP900") throw new Error("EP900 is not an allowed live canary"); return episode; }
export function loadPolicy(root=process.cwd()) {
  const file=path.join(root,"build/config/autonomous_recovery.json");
  const policy=JSON.parse(fs.readFileSync(file,"utf8"));
  if(policy.schemaVersion!==1 || policy.stateFile!=="build/runtime/autonomous_recovery.json" || policy.canary?.stopBefore!==STOP_BEFORE || policy.canary?.maxStages!==MAX_CANARY_STAGES || policy.repair?.primaryModel!==PRIMARY_REPAIR_MODEL || policy.repair?.primaryWriter!=="canonical-checkout" || JSON.stringify(policy.repair?.models)!==JSON.stringify(REPAIR_MODELS)) throw new Error("autonomous_recovery policy is invalid or unsafe");
  const workerPolicyFile=path.join(root,"build/config/worker_orchestration.json");
  if(fs.existsSync(workerPolicyFile)) {
    const workerPolicy=JSON.parse(fs.readFileSync(workerPolicyFile,"utf8")), director=workerPolicy.director||{};
    if(director.model!==PRIMARY_REPAIR_MODEL || director.canonicalWriter!==true || director.writesCanonicalCheckout!==true || director.readOnly!==false || director.directRepairDefault!==true)
      throw new Error("Ox canonical-writer orchestration policy is invalid or unsafe");
  }
  return policy;
}
export function classifyRepair({episodeRepair=false,engineeringRepair=false,gateChanged=false}={}) { return gateChanged ? "awaiting-user-gate" : engineeringRepair ? "engineering-source-repair" : episodeRepair ? "episode-repair" : "normal-recovery"; }
export function nextEligible(boundary, now=Date.now()) { const at=boundary?.job?.state?.deferredWorker?.nextEligibleAt || boundary?.nextEligibleAt; return Date.parse(at||"") > now ? at : null; }
const activeLease = boundary => Boolean(boundary?.activeLease || boundary?.lease?.active || boundary?.boundary?.state === "RUNNING" || boundary?.state === "RUNNING");
export function createAutonomousSupervisor({root=process.cwd()}={}) { return new AutopilotSupervisor({root,executor:createAutopilotExecutor({root}),reasoningAdapter:createReasoningAdapter({root})}); }
const runtimeSnapshot = root => {
  const out=new Map(); const roots=["build/runtime","build/STAGE_STATUS.md","build/stage_journal.json","production/jobs","production/reservations"];
  const walk=file=>{if(!fs.existsSync(file))return; const stat=fs.statSync(file); if(stat.isDirectory())for(const ent of fs.readdirSync(file))walk(path.join(file,ent));else out.set(norm(path.relative(root,file)),sha(file));};
  roots.forEach(rel=>walk(path.join(root,rel))); return out;
};
const sameSnapshot=(a,b)=>JSON.stringify([...a])===JSON.stringify([...b]);
const protectedSnapshot = root => new Map(GATE_FILES_HARDCODED.map(rel=>[rel,sha(path.join(root,rel))]));
const copySource = (root, workspace, files) => files.forEach(rel=>{const src=path.join(root,rel),dst=path.join(workspace,rel); if(!fs.existsSync(src)) throw new Error(`repair source is missing: ${rel}`); fs.mkdirSync(path.dirname(dst),{recursive:true}); fs.copyFileSync(src,dst);});
const sourceClean = (root, files, runGit=git) => !String(runGit(root,["status","--porcelain=v1","--",...files])||"").trim();
const hasGitCheckout = (root, runGit=git) => { try { runGit(root,["rev-parse","--show-toplevel"]); return true; } catch { return false; } };
function git(root,args) { const result=spawnSync("git",["-c",`safe.directory=${path.resolve(root)}`,...args],{cwd:root,encoding:"utf8",windowsHide:true,shell:false}); if(result.status!==0) throw new Error(`git ${args.join(" ")} failed: ${[result.error?.message,result.stderr,result.stdout].filter(Boolean).join("\n").trim()}`); return String(result.stdout||"").trim(); }
export function commitAcceptedRepair({root=process.cwd(),files=[],message="fix(autonomy): apply accepted bounded engineering repair",runGit=git}={}) {
  if(!files.length) return {commit:null,clean:true};
  if(String(runGit(root,["diff","--cached","--name-only"])||"").trim()) throw new Error("accepted repair requires an empty staging area");
  let added=false, committed=false, commit=null;
  try {
    runGit(root,["add","--",...files]); added=true;
    runGit(root,["commit","-m",message,"--",...files]); committed=true;
    commit=runGit(root,["rev-parse","HEAD"]);
    if(!sourceClean(root,files,runGit)) throw new Error("accepted repair commit did not leave its declared source slice clean");
    runGit(root,["push","origin","HEAD:main"]);
    return {commit,clean:true};
  } catch(error) {
    if(committed) error.committedRepair={commit,clean:sourceClean(root,files,runGit)};
    else if(added) try { runGit(root,["restore","--staged","--",...files]); } catch { /* preserve the original error */ }
    throw error;
  }
}

// Specialists receive a detached Git worktree when the canonical checkout is a repository. The
// fixture-copy fallback exists only for non-Git unit-test roots. No runtime path is copied,
// exposed, deleted, or restored. A failed model proposal therefore cannot touch production state.
export async function repairSourceIsolated({root=process.cwd(),files=[],edit,validate,commit,runGit=git}={}) {
  const unique=[...new Set(files.map(norm))]; if(!unique.length) throw new Error("isolated repair requires declared source files");
  if(unique.some(rel=>rel.startsWith("build/runtime/") || rel.startsWith("production/jobs/") || rel.startsWith("production/reservations/") || !rel.startsWith("build/"))) throw new Error("repair scope must be declared build source only");
  const gitBacked=hasGitCheckout(root,runGit);
  if(gitBacked&&!sourceClean(root,unique,runGit)) throw new Error("isolated specialist repair refuses a pre-existing dirty declared source slice");
  const beforeRuntime=runtimeSnapshot(root), beforeProtected=protectedSnapshot(root);
  const workspace=gitBacked?path.join(os.tmpdir(),"wassupdoc-source-worktree-"+crypto.randomUUID()):fs.mkdtempSync(path.join(os.tmpdir(),"wassupdoc-source-repair-"));
  const backupRoot=gitBacked?fs.mkdtempSync(path.join(os.tmpdir(),"wassupdoc-source-backup-")):workspace, backup=path.join(backupRoot,"before");
  if(gitBacked) runGit(root,["worktree","add","--detach",workspace,"HEAD"]);
  try {
    copySource(root,backup,unique);
    if(!gitBacked) copySource(root,workspace,unique);
    // The caller's diagnosis/edit adapter is deliberately constrained to this throwaway source
    // tree.  It never receives the production root, runtime files, leases, or credentials.
    const proposed=await edit?.({workspace,files:unique,models:REPAIR_MODELS});
    const verdict=await validate?.({workspace,files:unique,proposed}) || {ok:false,reason:"no deterministic validator"};
    if(!verdict.ok) return {ok:false,restored:true,reason:verdict.reason||"deterministic validation rejected repair"};
    if(!sameSnapshot(beforeRuntime,runtimeSnapshot(root)) || !sameSnapshot(beforeProtected,protectedSnapshot(root))) return {ok:false,restored:true,reason:"protected state changed during isolated repair"};
    const changed=unique.filter(rel=>sha(path.join(root,rel))!==sha(path.join(workspace,rel)));
    const hardcoded=changed.filter(rel=>GATE_FILES_HARDCODED.includes(rel));
    if(!changed.length) return {ok:true,status:"no-source-change",changed,hardcoded:[],committed:null};
    if(gitBacked) {
      const patch=runGit(workspace,["diff","--binary","--no-ext-diff","--",...unique]);
      return {ok:false,status:"specialist-proposal",specialist:true,changed,hardcoded,proposal:{schemaVersion:1,files:unique,changed,patch},reason:"specialist changes remain isolated for Ox review; canonical checkout was not modified"};
    }
    for(const rel of changed) fs.copyFileSync(path.join(workspace,rel),path.join(root,rel));
    let committed;
    try {
      if(typeof commit!=="function") throw new Error("accepted repair requires the canonical commit path");
      committed=await commit({files:changed,proposed,verdict,hardcoded});
      if(!committed?.commit || !committed.clean) throw new Error("accepted repair was not committed and clean at the reviewed HEAD");
    } catch(error) {
      if(!error?.committedRepair) for(const rel of changed) fs.copyFileSync(path.join(backup,rel),path.join(root,rel));
      throw error;
    }
    if(hardcoded.length) return {ok:true,status:"awaiting-user-gate",changed,hardcoded,committed};
    return {ok:true,status:"accepted-engineering-repair",changed,hardcoded:[],committed};
  } finally {
    if(gitBacked) { try { runGit(root,["worktree","remove","--force",workspace]); } catch {} fs.rmSync(backupRoot,{recursive:true,force:true}); }
    else fs.rmSync(workspace,{recursive:true,force:true});
  }
}
export function engineeringFailure(boundary,result) {
  const failure=boundary?.job?.state?.failure || null;
  return Boolean((result?.status === "failed" || result?.status === "no-progress") && failure?.classification === "engineering-repair-required" && REPAIR_CONTRACTS[failure.repairContract]);
}
export async function diagnoseWithOpenCode({root=process.cwd(),contract,files,boundary,result,failure,spawn=spawnSync}={}) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"wassupdoc-repair-diagnosis-")), input=path.join(dir,"findings.json"), output=path.join(dir,"result.json");
  try {
    // The bridge owns the direct OpenCode Go API, routing, cache, and provider-defer semantics.
    // This caller merely supplies an isolated evidence packet; it never discovers or launches an
    // OpenCode CLI and it never accepts a worker-suggested source path.
    fs.writeFileSync(input,`${JSON.stringify({contract,files,stage:boundary?.boundary?.id||null,failure,result},null,2)}\n`);
    const child=spawn(process.execPath,[path.join(root,"build/tools/phase35_worker_bridge.mjs"),"--findings",input,"--output",output,"--mode","plan"],{cwd:root,encoding:"utf8",windowsHide:true,shell:false});
    if(child.status!==0) return {ok:false,reason:`canonical OpenCode diagnosis bridge failed: ${String(child.stderr||child.stdout||"unknown failure").trim()}`};
    const diagnosis=JSON.parse(fs.readFileSync(output,"utf8"));
    return diagnosis.status === "deferred-rate-limit" ? {ok:false,status:"deferred-rate-limit",nextEligibleAt:diagnosis.nextEligibleAt||null,diagnosis} : {ok:diagnosis.ok!==false,diagnosis};
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
}
export async function editWithIsolatedRepairModel({workspace,files,model,diagnosis}={}) {
  const adapter=createReasoningAdapter({root:workspace});
  const result=adapter.run({jobDir:workspace,runId:`repair-${crypto.randomUUID()}`,model:{model},allowedArtifacts:files,webSearch:"off",objective:"Repair only the declared source files in this isolated workspace. Preserve every safety invariant, make the smallest change justified by the diagnosis, and do not create files outside allowedArtifacts.",diagnosis:diagnosis?.diagnosis||diagnosis||null});
  if(!result?.ok) throw new Error(result?.error||`${model} rejected the isolated repair proposal`);
  return result;
}
export async function validateIsolatedRepair({workspace,files}={}) {
  for(const rel of files||[]) { const child=spawnSync(process.execPath,["--check",path.join(workspace,rel)],{encoding:"utf8",windowsHide:true,shell:false}); if(child.status!==0) return {ok:false,reason:`syntax validation failed for ${rel}: ${String(child.stderr||child.stdout||"").trim()}`}; }
  return {ok:true};
}
export function revalidateEngineeringRepair({root=process.cwd()}={}) {
  const result=createAutopilotExecutor({root}).runPackage({script:"preflight",args:[],step:{kind:"package",id:"engineering-repair-revalidation"}});
  return result.ok ? {ok:true,result} : {ok:false,error:result.error||"post-repair production preflight failed",result};
}
export async function runEngineeringCaller({root=process.cwd(),boundary,result,repair,edit,validate,commit}={}) {
  const failure=boundary?.job?.state?.failure || null;
  if(!engineeringFailure(boundary,result)) return {ok:false,engineeringRepair:false,reason:"failure is not a declared engineering repair contract",failure};
  const contract=REPAIR_CONTRACTS[failure.repairContract];
  const diagnosis=await (repair||diagnoseWithOpenCode)({root,kind:"deterministic-opencode-diagnosis",contract:failure.repairContract,files:contract.files,boundary,result,failure});
  if(diagnosis?.status === "deferred-rate-limit") return {ok:false,engineeringRepair:true,status:"deferred-rate-limit",nextEligibleAt:diagnosis.nextEligibleAt||null,diagnosis};
  if(diagnosis?.ok===false) return {ok:false,engineeringRepair:true,status:"engineering-diagnosis-rejected",diagnosis};
  const outcome=await runEngineeringRepair({root,files:contract.files,repair:async()=>diagnosis||{ok:true,degraded:true},edit,primary:typeof edit!=="function",validate:validate||validateIsolatedRepair,commit:commit||commitAcceptedRepair});
  return {...outcome,engineeringRepair:true,contract:failure.repairContract};
}
export async function runEngineeringRepair({root=process.cwd(),repair,files,edit=null,primary=true,allowSpecialistImplementation=false,validate,commit}={}) {
  let last=null;
  // Diagnosis is deterministic/OpenCode-owned; model output is only an untrusted proposal.
  const diagnosis=await repair?.({kind:"deterministic-opencode-diagnosis",files:[...new Set(files||[]) ]});
  if(diagnosis?.ok===false) return {ok:false,restored:true,reason:diagnosis.reason||"deterministic diagnosis rejected repair",diagnosis};
  if(primary && typeof edit!=="function") {
    try {
      const outcome=await runOxCanonicalRepair({root,files,diagnosis,commit});
      return {...outcome,diagnosis};
    } catch(error) {
      last={ok:false,restored:true,reason:"Ox canonical writer failed: "+String(error?.message||error),model:PRIMARY_REPAIR_MODEL,diagnosis};
      if(!allowSpecialistImplementation) return {...last,status:"specialist-delegate-required"};
    }
  }
  const specialistEdit=typeof edit==="function"?edit:editWithIsolatedRepairModel;
  for(const model of REPAIR_MODELS) { last=await repairSourceIsolated({root,files,edit:ctx=>specialistEdit({...ctx,model,diagnosis}),validate,commit}); if(last.ok || model===REPAIR_MODELS.at(-1)) return {...last,model,diagnosis}; }
  return last;
}
export async function runAutonomous({root=process.cwd(),episode,maintenance=ensureMaintenance,preflight,supervisor,canary=runBoundedCanary,now=Date.now,engineeringCaller=runEngineeringCaller,repair,edit,validate,commit,revalidate,repin=revalidateAndRepinProtectedBaseline}={}) {
  // This ordering intentionally makes the EP900 fixture rejection a zero-side-effect CLI regression.
  const requested=validateControllerRequest(episode);
  if(process.env.PRODUCTION_AGENT === "user") throw new Error("autonomous controller refuses inherited PRODUCTION_AGENT=user authority");
  const policy=loadPolicy(root); // policy is checked before maintenance or any runtime write.
  const maintained=await maintenance({root});
  const active=supervisor || createAutonomousSupervisor({root});
  const boundary=active.inspectBoundary?.({episode:requested}) || null;
  const boundEpisode=boundary?.job?.episode && String(boundary.job.episode).toUpperCase();
  if(boundEpisode && boundEpisode !== requested) throw new Error(`requested episode ${requested} does not match active job ${boundEpisode}`);
  // Tests and adapters may expose the production-preflight boundary explicitly. In the live
  // supervisor, startup owns prepare/mode/preflight atomically before it can advance a stage.
  if(preflight) {
    const checked=await preflight({root,episode:requested,supervisor:active,boundary,maintenance:maintained});
    if(!checked?.ok) throw new Error(checked?.error||"production preflight failed");
  }
  const deferred=nextEligible(boundary,now());
  const stateFile=path.join(root,policy.stateFile);
  if(deferred) { const result={schemaVersion:1,episode:requested,status:"deferred-rate-limit",nextEligibleAt:deferred,stoppedBefore:STOP_BEFORE,maxStages:MAX_CANARY_STAGES,maintenance:maintained}; atomicJson(stateFile,result); return result; }
  if(activeLease(boundary)) { const result={schemaVersion:1,episode:requested,status:"waiting-active-lease",stoppedBefore:STOP_BEFORE,maxStages:MAX_CANARY_STAGES,maintenance:maintained}; atomicJson(stateFile,result); return result; }
  const pinnedJobId=boundary?.job?.jobId || null;
  const result=canary({supervisor:active,stopBefore:STOP_BEFORE,maxStages:MAX_CANARY_STAGES,episode:requested,jobId:pinnedJobId});
  const failure=result?.status === "failed" || result?.status === "no-progress";
  let repairResult=null;
  if(failure) repairResult=await engineeringCaller({root,boundary,result,repair,edit,validate,commit});
  if(repairResult?.status === "deferred-rate-limit") { const out={schemaVersion:1,episode:requested,status:"deferred-rate-limit",nextEligibleAt:repairResult.nextEligibleAt||null,canary:result,repair:repairResult,stoppedBefore:STOP_BEFORE,maxStages:MAX_CANARY_STAGES,maintenance:maintained}; atomicJson(stateFile,out); return out; }
  if(repairResult?.ok && repairResult.status === "awaiting-user-gate") { const out={schemaVersion:1,episode:requested,status:"awaiting-user-gate",canary:result,repair:repairResult,stoppedBefore:STOP_BEFORE,maxStages:MAX_CANARY_STAGES,maintenance:maintained,repairClass:"awaiting-user-gate"}; atomicJson(stateFile,out); return out; }
  if(repairResult?.ok && repairResult.status === "accepted-engineering-repair") {
    const checked=repairResult.hardcoded?.length
      ? await (repin||revalidateAndRepinProtectedBaseline)({root,episode:requested,boundary,repair:repairResult})
      : await (revalidate||revalidateEngineeringRepair)({root,episode:requested,boundary,repair:repairResult});
    if(checked?.ok===false) throw new Error(checked.error||"post-repair deterministic revalidation failed");
    const resumed=canary({supervisor:active,stopBefore:STOP_BEFORE,maxStages:MAX_CANARY_STAGES,episode:requested,jobId:pinnedJobId});
    const out={schemaVersion:1,episode:requested,status:resumed?.status||"failed",canary:resumed,repair:repairResult,repin:checked,stoppedBefore:STOP_BEFORE,maxStages:MAX_CANARY_STAGES,maintenance:maintained,repairClass:"engineering-source-repair"}; atomicJson(stateFile,out); return out;
  }
  const out={schemaVersion:1,episode:requested,status:result?.status||"failed",canary:result,repair:repairResult,stoppedBefore:STOP_BEFORE,maxStages:MAX_CANARY_STAGES,maintenance:maintained,repairClass:classifyRepair({episodeRepair:failure,engineeringRepair:Boolean(repairResult?.engineeringRepair),gateChanged:Boolean(boundary?.gateChanged)})};
  atomicJson(stateFile,out); return out;
}

if(process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const episode=parseEpisode(process.argv.slice(2));
  runAutonomous({episode}).then(result=>{console.log(JSON.stringify(result)); process.exitCode=["failed","no-progress"].includes(result.status)?1:0;}).catch(error=>{console.error(error.message||error);process.exitCode=1;});
}
