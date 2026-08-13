#!/usr/bin/env node
// Bounded, non-destructive Phase 3.5 recovery controller.  It owns no creative stage past S18.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ensureMaintenance } from "./lib/maintenance.mjs";
import { AutopilotSupervisor } from "./lib/autopilot_supervisor.mjs";
import { createAutopilotExecutor, createReasoningAdapter, runBoundedCanary } from "./autopilot.mjs";
import { GATE_FILES_HARDCODED } from "./lib/gate_integrity.mjs";

export const MAX_CANARY_STAGES = 13;
export const STOP_BEFORE = "S19";
export const REPAIR_MODELS = Object.freeze(["gpt-5.6-luna", "gpt-5.6-terra"]);
const norm = value => String(value || "").replaceAll("\\", "/");
const sha = file => fs.existsSync(file) ? crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex") : null;
const atomicJson = (file, value) => { fs.mkdirSync(path.dirname(file), {recursive:true}); const temp=`${file}.${process.pid}.${crypto.randomUUID()}.tmp`; fs.writeFileSync(temp, `${JSON.stringify(value,null,2)}\n`); fs.renameSync(temp,file); };

export function parseEpisode(args) { const i=args.indexOf("--episode"); return i < 0 ? null : String(args[i+1] || "").toUpperCase(); }
export function validateControllerRequest(episode) { if(!/^EP\d{3,}$/.test(String(episode||""))) throw new Error("--episode must be EPxxx"); if(episode === "EP900") throw new Error("EP900 is not an allowed live canary"); return episode; }
export function loadPolicy(root=process.cwd()) {
  const file=path.join(root,"build/config/autonomous_recovery.json");
  const policy=JSON.parse(fs.readFileSync(file,"utf8"));
  if(policy.schemaVersion!==1 || policy.stateFile!=="build/runtime/autonomous_recovery.json" || policy.canary?.stopBefore!==STOP_BEFORE || policy.canary?.maxStages!==MAX_CANARY_STAGES || JSON.stringify(policy.repair?.models)!==JSON.stringify(REPAIR_MODELS)) throw new Error("autonomous_recovery policy is invalid or unsafe");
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

// The editor receives only a temporary copy of declared engineering files. No runtime path is copied,
// exposed, deleted, or restored. A failed model proposal therefore cannot touch production state.
export async function repairSourceIsolated({root=process.cwd(),files=[],edit,validate,commit}={}) {
  const unique=[...new Set(files.map(norm))]; if(!unique.length) throw new Error("isolated repair requires declared source files");
  if(unique.some(rel=>rel.startsWith("build/runtime/") || rel.startsWith("production/jobs/") || rel.startsWith("production/reservations/") || !rel.startsWith("build/"))) throw new Error("repair scope must be declared build source only");
  const beforeRuntime=runtimeSnapshot(root), beforeProtected=protectedSnapshot(root), workspace=fs.mkdtempSync(path.join(os.tmpdir(),"wassupdoc-source-repair-"));
  try {
    copySource(root,workspace,unique);
    // The caller's diagnosis/edit adapter is deliberately constrained to this throwaway source
    // tree.  It never receives the production root, runtime files, leases, or credentials.
    const proposed=await edit?.({workspace,files:unique,models:REPAIR_MODELS});
    const verdict=await validate?.({workspace,files:unique,proposed}) || {ok:false,reason:"no deterministic validator"};
    if(!verdict.ok) return {ok:false,restored:true,reason:verdict.reason||"deterministic validation rejected repair"};
    if(!sameSnapshot(beforeRuntime,runtimeSnapshot(root)) || !sameSnapshot(beforeProtected,protectedSnapshot(root))) return {ok:false,restored:true,reason:"protected state changed during isolated repair"};
    const changed=unique.filter(rel=>sha(path.join(root,rel))!==sha(path.join(workspace,rel)));
    const hardcoded=changed.filter(rel=>GATE_FILES_HARDCODED.includes(rel));
    for(const rel of changed) fs.copyFileSync(path.join(workspace,rel),path.join(root,rel));
    if(hardcoded.length) return {ok:true,status:"awaiting-user-gate",changed,hardcoded,committed:false};
    const committed=await commit?.({files:changed,proposed,verdict});
    return {ok:true,status:"accepted-engineering-repair",changed,hardcoded:[],committed:committed||null};
  } finally { fs.rmSync(workspace,{recursive:true,force:true}); }
}
export async function runEngineeringRepair({root=process.cwd(),repair,files,edit,validate,commit}={}) {
  let last=null;
  // Diagnosis is deterministic/OpenCode-owned; model output is only an untrusted proposal.
  const diagnosis=await repair?.({kind:"deterministic-opencode-diagnosis",files:[...new Set(files||[]) ]});
  if(diagnosis?.ok===false) return {ok:false,restored:true,reason:diagnosis.reason||"deterministic diagnosis rejected repair",diagnosis};
  for(const model of REPAIR_MODELS) { last=await repairSourceIsolated({root,files,edit:ctx=>edit?.({...ctx,model,diagnosis}),validate,commit}); if(last.ok || model===REPAIR_MODELS.at(-1)) return {...last,model,diagnosis}; }
  return last;
}
export async function runAutonomous({root=process.cwd(),episode,maintenance=ensureMaintenance,preflight,supervisor,canary=runBoundedCanary,now=Date.now}={}) {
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
  const out={schemaVersion:1,episode:requested,status:result?.status||"failed",canary:result,stoppedBefore:STOP_BEFORE,maxStages:MAX_CANARY_STAGES,maintenance:maintained,repairClass:classifyRepair({episodeRepair:failure,engineeringRepair:false,gateChanged:Boolean(boundary?.gateChanged)})};
  atomicJson(stateFile,out); return out;
}

if(process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const episode=parseEpisode(process.argv.slice(2));
  runAutonomous({episode}).then(result=>{console.log(JSON.stringify(result)); process.exitCode=["failed","no-progress"].includes(result.status)?1:0;}).catch(error=>{console.error(error.message||error);process.exitCode=1;});
}
