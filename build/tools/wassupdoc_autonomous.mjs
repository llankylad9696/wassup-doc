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
// Active repair authority is the local Codex Router/Luna executor.  The former Ox
// writer remains available only as historical evidence and is never imported here.

export const MAX_CANARY_STAGES = 13;
export const STOP_BEFORE = "S19";
export const PRIMARY_REPAIR_MODEL = "gpt-5.6-luna";
export const REPAIR_MODELS = Object.freeze(["gpt-5.6-luna", "gpt-5.6-terra"]);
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

// Validation children are synchronous by contract, so spawnSync drains both pipes before it
// returns. Retain only a bounded diagnostic prefix from each pipe while keeping an explicit marker
// when bytes were discarded. Parsing still uses the complete drained strings so a late summary is
// not lost merely because diagnostics were noisy.
export const PROTECTED_VALIDATION_OUTPUT_LIMIT_BYTES = 16_384;
function retainValidationOutput(value, label, limit = PROTECTED_VALIDATION_OUTPUT_LIMIT_BYTES) {
  const text = Buffer.isBuffer(value) ? value.toString("utf8") : String(value ?? "");
  const bytes = Buffer.byteLength(text, "utf8");
  if (bytes <= limit) return {text, bytes, truncated:false};
  const marker = `\n[${label} truncated after ${limit} bytes; full child stream was drained]\n`;
  const room = Math.max(0, limit - Buffer.byteLength(marker, "utf8"));
  const prefix = Buffer.from(text, "utf8").subarray(0, room).toString("utf8");
  return {text:prefix + marker, bytes, truncated:true};
}
function protectedValidationError(mode, args, result, streams, message) {
  const error = new Error(message);
  Object.assign(error, {
    mode,
    args:[...args],
    status:Number.isInteger(result?.status) ? result.status : null,
    signal:result?.signal || null,
    timedOut:result?.error?.code === "ETIMEDOUT",
    spawnError:result?.error?.message || null,
    stdout:streams.stdout.text,
    stderr:streams.stderr.text,
    stdoutBytes:streams.stdout.bytes,
    stderrBytes:streams.stderr.bytes,
    stdoutTruncated:streams.stdout.truncated,
    stderrTruncated:streams.stderr.truncated,
    failure:true,
  });
  return error;
}
export function runProtectedValidationSuite({root=process.cwd(),mode,args=[],spawn=spawnSync}={}) {
  const result=spawn(process.execPath,[path.join(root,"build/tools/verify_project_hardening.mjs"),...args],{cwd:root,encoding:"utf8",windowsHide:true,shell:false,env:{...process.env,PRODUCTION_AGENT:"agent",CI:process.env.CI||"1",NODE_NO_WARNINGS:"1"},stdio:["ignore","pipe","pipe"],timeout:900000,killSignal:"SIGTERM"});
  const rawStdout = Buffer.isBuffer(result?.stdout) ? result.stdout.toString("utf8") : String(result?.stdout ?? "");
  const rawStderr = Buffer.isBuffer(result?.stderr) ? result.stderr.toString("utf8") : String(result?.stderr ?? "");
  const output=rawStdout+"\n"+rawStderr;
  const streams={stdout:retainValidationOutput(rawStdout,"stdout"),stderr:retainValidationOutput(rawStderr,"stderr")};
  if(result.status!==0) throw protectedValidationError(mode,args,result,streams,"protected "+mode+" validation failed with exit "+String(result.status??"unknown"));
  const match=output.match(new RegExp("HARDENING_SUMMARY mode="+mode+" executions=(\\d+) passed=(\\d+) failed=(\\d+) timedOut=(\\d+) skippedLive=(\\d+) totalSeconds=([0-9.]+)"));
  if(!match) throw protectedValidationError(mode,args,result,streams,"protected "+mode+" validation did not emit a machine-readable summary");
  return {mode,status:"passed",executions:Number(match[1]),passed:Number(match[2]),failed:Number(match[3]),timedOut:Number(match[4]),skippedLive:Number(match[5]),totalSeconds:Number(match[6]),stdout:streams.stdout.text,stderr:streams.stderr.text,stdoutBytes:streams.stdout.bytes,stderrBytes:streams.stderr.bytes,stdoutTruncated:streams.stdout.truncated,stderrTruncated:streams.stderr.truncated};
}

export function revalidateAndRepinProtectedBaseline({root=process.cwd(),episode,repair,runSuite=runProtectedValidationSuite,spawn=spawnSync}={}) {
  if(!repair?.committed?.commit) throw new Error("delegated protected re-pin requires the accepted repair commit");
  const delegation=requireActiveBuildDelegation(root,process.env.PRODUCTION_AGENT||"",{capability:"protected-gate-repin",episode});
  const commit=String(repair.committed.commit);
  const suites=[runSuite({root,mode:"critical",args:["--critical"]}),runSuite({root,mode:"all",args:["--all"]}),runSuite({root,mode:"stress",args:["--stress","--rounds","5"]})];
  const head=git(root,["rev-parse","HEAD"]);
  if(head!==commit) throw new Error("protected validation ran against a different committed HEAD");
  const dirtyProtected=git(root,["diff","--name-only","HEAD","--",...GATE_FILES_HARDCODED]).trim();
  const statusProtected=git(root,["status","--porcelain=v1","--untracked-files=all","--",...GATE_FILES_HARDCODED]).trim();
  if(dirtyProtected || statusProtected) throw new Error("delegated protected gate re-pin requires every protected source file to match the validated HEAD");
  const evidence={schemaVersion:1,status:"passed",commit,generatedAt:new Date().toISOString(),suites,protectedFiles:hashGateFiles(root)};
  validateDelegatedValidationEvidence(evidence,commit,{protectedFiles:evidence.protectedFiles});
  const evidenceFile=path.join(root,"build/runtime/protected_validation_evidence.json");
  atomicJson(evidenceFile,evidence);
  const reason="Astra-authorized local Luna engineering repair validated against the exact commit before delegated gate re-pin.";
  const npmScript=process.env.npm_execpath&&fs.existsSync(process.env.npm_execpath)?process.env.npm_execpath:path.join(path.dirname(process.execPath),"node_modules","npm","bin","npm-cli.js");
  const useNodeNpm=fs.existsSync(npmScript), npmCommand=useNodeNpm?process.execPath:(process.platform==="win32"?"npm.cmd":"npm"), npmArgs=useNodeNpm?[npmScript,"run","mode","--","--reapprove-gates","--episode",String(episode).toUpperCase(),"--validation-evidence","build/runtime/protected_validation_evidence.json","--reason",reason]:["run","mode","--","--reapprove-gates","--episode",String(episode).toUpperCase(),"--validation-evidence","build/runtime/protected_validation_evidence.json","--reason",reason];
  const result=spawn(npmCommand,npmArgs,{cwd:root,encoding:"utf8",windowsHide:true,shell:!useNodeNpm&&process.platform==="win32",env:{...process.env,PRODUCTION_AGENT:"agent"},stdio:["ignore","pipe","pipe"]});
  if(result.status!==0) throw new Error("delegated protected gate re-pin failed: "+String(result.stderr||result.stdout||"").trim());
  return {ok:true,commit,delegationId:delegation.delegationId,suites,evidenceFile:"build/runtime/protected_validation_evidence.json",pinnedBy:"agent"};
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
    if(director.adapter!=="codex-router" || director.model!==PRIMARY_REPAIR_MODEL || director.canonicalWriter!==true || director.writesCanonicalCheckout!==true || director.readOnly!==false || director.directRepairDefault!==true)
      throw new Error("Astra-authorized local Luna orchestration policy is invalid or unsafe");
  }
  return policy;
}
export function classifyRepair({episodeRepair=false,engineeringRepair=false,gateChanged=false}={}) { return gateChanged ? "awaiting-user-gate" : engineeringRepair ? "engineering-source-repair" : episodeRepair ? "episode-repair" : "normal-recovery"; }
export function nextEligible(boundary, now=Date.now()) { const at=boundary?.job?.state?.deferredWorker?.nextEligibleAt || boundary?.nextEligibleAt; return Date.parse(at||"") > now ? at : null; }
const activeLease = boundary => boundary?.activeLease || boundary?.lease?.active || boundary?.boundary?.state === "RUNNING" || boundary?.state === "RUNNING";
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
export async function repairSourceIsolated({root=process.cwd(),files=[],edit,validate,commit,runGit=git,promote=false,model=PRIMARY_REPAIR_MODEL}={}) {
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
    const proposed=await edit?.({workspace,files:unique,model,models:REPAIR_MODELS});
    const verdict=await validate?.({workspace,files:unique,proposed}) || {ok:false,reason:"no deterministic validator"};
    if(!verdict.ok) return {ok:false,restored:true,reason:verdict.reason||"deterministic validation rejected repair"};
    if(!sameSnapshot(beforeRuntime,runtimeSnapshot(root)) || !sameSnapshot(beforeProtected,protectedSnapshot(root))) return {ok:false,restored:true,reason:"protected state changed during isolated repair"};
    const changed=unique.filter(rel=>sha(path.join(root,rel))!==sha(path.join(workspace,rel)));
    const hardcoded=changed.filter(rel=>GATE_FILES_HARDCODED.includes(rel));
    if(!changed.length) return {ok:true,status:"no-source-change",changed,hardcoded:[],committed:null};
    if(gitBacked&&!promote) {
      const patch=runGit(workspace,["diff","--binary","--no-ext-diff","--",...unique]);
      return {ok:false,status:"specialist-proposal",specialist:true,changed,hardcoded,proposal:{schemaVersion:1,files:unique,changed,patch},reason:"specialist changes remain isolated for Astra review; canonical checkout was not modified"};
    }
    if(gitBacked&&!sourceClean(root,unique,runGit)) return {ok:false,restored:true,reason:"canonical source changed while isolated repair was running"};
    for(const rel of changed) fs.copyFileSync(path.join(workspace,rel),path.join(root,rel));
    let committed;
    try {
      if(typeof commit!=="function") throw new Error("accepted repair requires the canonical commit path");
      committed=await commit({files:changed,proposed,verdict,hardcoded,model});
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
    // The bridge owns the bounded local Luna/Codex Router review call and its isolated packet.
    // This caller merely supplies an isolated evidence packet; it never discovers or launches an
    // external worker CLI and it never accepts a worker-suggested source path.
    fs.writeFileSync(input,`${JSON.stringify({contract,files,stage:boundary?.boundary?.id||null,failure,result},null,2)}\n`);
    const child=spawn(process.execPath,[path.join(root,"build/tools/episode_diagnosis_bridge.mjs"),"--findings",input,"--output",output,"--mode","plan"],{cwd:root,encoding:"utf8",windowsHide:true,shell:false});
    if(child.status!==0) return {ok:false,reason:`local Luna diagnosis bridge failed: ${String(child.stderr||child.stdout||"unknown failure").trim()}`};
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
  // Diagnosis is deterministic; model output is only an untrusted proposal.
  const diagnosis=await repair?.({kind:"deterministic-opencode-diagnosis",files:[...new Set(files||[]) ]});
  if(diagnosis?.ok===false) return {ok:false,restored:true,reason:diagnosis.reason||"deterministic diagnosis rejected repair",diagnosis};
  // The primary Build-1 repair worker is local Luna-xhigh through Codex Router. It edits only an
  // isolated worktree, then the execution host promotes the validated diff through the canonical
  // single-writer commit path. No OpenCode/Ox transport is active here.
  if(primary && typeof edit!=="function") {
    const outcome=await repairSourceIsolated({root,files,edit:editWithIsolatedRepairModel,validate,commit,promote:true,model:PRIMARY_REPAIR_MODEL});
    return {...outcome,diagnosis,model:PRIMARY_REPAIR_MODEL};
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
  const boundary=active.inspectBoundary?.() || null;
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
  const result=canary({supervisor:active,stopBefore:STOP_BEFORE,maxStages:MAX_CANARY_STAGES});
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
    const resumed=canary({supervisor:active,stopBefore:STOP_BEFORE,maxStages:MAX_CANARY_STAGES});
    const out={schemaVersion:1,episode:requested,status:resumed?.status||"failed",canary:resumed,repair:repairResult,repin:checked,stoppedBefore:STOP_BEFORE,maxStages:MAX_CANARY_STAGES,maintenance:maintained,repairClass:"engineering-source-repair"}; atomicJson(stateFile,out); return out;
  }
  const out={schemaVersion:1,episode:requested,status:result?.status||"failed",canary:result,repair:repairResult,stoppedBefore:STOP_BEFORE,maxStages:MAX_CANARY_STAGES,maintenance:maintained,repairClass:classifyRepair({episodeRepair:failure,engineeringRepair:Boolean(repairResult?.engineeringRepair),gateChanged:Boolean(boundary?.gateChanged)})};
  atomicJson(stateFile,out); return out;
}

if(process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const episode=parseEpisode(process.argv.slice(2));
  runAutonomous({episode}).then(result=>{console.log(JSON.stringify(result)); process.exitCode=["failed","no-progress"].includes(result.status)?1:0;}).catch(error=>{console.error(error.message||error);process.exitCode=1;});
}
