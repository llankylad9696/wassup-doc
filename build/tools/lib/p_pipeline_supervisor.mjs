import fs from "node:fs";
import path from "node:path";
import {jobDirectoryForEpisode} from "./job_store.mjs";
import {loadExecutionMap,validateExecutionMap} from "../execution_map.mjs";
import {resolvePRecovery,pStageInvocation} from "./p_recovery_resolver.mjs";

const P_STAGE_IDS = Array.from({length: 14}, (_, index) => `P${String(index).padStart(2, "0")}`);
const hasPipelineIdentity = map => Boolean(map && map.pipelineId === "p00-p13-v1" && map.entryStage === "P00" && map.terminalStage === "P13");

// A legacy retained-input map can carry phase names or stage ids that happen to
// mention P-like values.  Treat a map as production only when it declares the
// complete P00-P13 identity and graph shape.  In particular, an identity-only
// descriptor is not a pipeline map: classifying it as one would send it into
// P validation and report a malformed production map instead of preserving the
// legacy reader boundary. Full schema and filesystem validation remains the
// responsibility of validateExecutionMap below.
const isPipelineMap = map => Boolean(
  hasPipelineIdentity(map) &&
  map.schemaVersion === 4 &&
  map.production === true &&
  Array.isArray(map.stages) &&
  JSON.stringify(map.stages.map(stage => stage?.id)) === JSON.stringify(P_STAGE_IDS) &&
  Array.isArray(map.phases) &&
  JSON.stringify(map.phases.map(phase => [phase?.id, phase?.steps])) === JSON.stringify(P_STAGE_IDS.map(id => [id, [id]]))
);

export function resolvePipelineBoundary({root=process.cwd(),episode,job,map=null,now=Date.now()}={}) {
  const activeMap=map||loadExecutionMap(root);
  if(!isPipelineMap(activeMap)) {
    if(hasPipelineIdentity(activeMap) && (Object.hasOwn(activeMap, "stages") || Object.hasOwn(activeMap, "schemaVersion") || Object.hasOwn(activeMap, "production"))) {
      const checked=validateExecutionMap(activeMap);
      throw new Error(`P execution map is malformed: ${checked.errors.join("; ")}`);
    }
    return {pipeline:false,boundary:null,recovery:null};
  }
  const checked=validateExecutionMap(activeMap);
  if(!checked.valid) throw new Error(`P execution map is malformed: ${checked.errors.join("; ")}`);
  const recovery=resolvePRecovery({root,episode,job,map:activeMap,now});
  const boundary=recovery.firstRequired ? activeMap.stages.find(stage=>stage.id===recovery.firstRequired.id) : null;
  if(recovery.firstRequired&&!boundary) throw new Error(`P recovery selected undeclared stage ${recovery.firstRequired.id}`);
  return {pipeline:true,boundary:boundary?{...boundary,state:recovery.firstRequired.state,reason:recovery.firstRequired.errors?.join("; ")||null}:null,recovery};
}

export function inspectPBoundary({root=process.cwd(),job,map=null,now=Date.now()}={}) {
  if(!job||typeof job!=="object")return {stage:null,states:[],blocker:"job manifest is missing"};
  if(job.pipelineId!=="p00-p13-v1")return {stage:null,states:[],blocker:"legacy job requires explicit P pipeline migration"};
  try {
    const selected=resolvePipelineBoundary({root,episode:job.episode,job,map,now});
    return {stage:selected.boundary,states:selected.recovery.states,blocker:selected.recovery.blocker||null,recovery:selected.recovery};
  } catch(error) { return {stage:null,states:[],blocker:String(error.message||error)}; }
}

export function planPJob({root=process.cwd(),job,map=null,now=Date.now()}={}) {
  const boundary=inspectPBoundary({root,job,map,now});
  return {pipelineId:"p00-p13-v1",jobId:job?.jobId||null,episodeId:job?.episode||null,stage:boundary.stage?.id||null,states:boundary.states,blocker:boundary.blocker,readOnly:true};
}

export function runPStageBoundary({supervisor,dryRun=false,stopBefore=null,relinquishOnEngineNotReady=false}={}) {
  if(!supervisor||typeof supervisor.runStageBoundary!=="function")throw new TypeError("P stage boundary requires the persistent supervisor");
  return supervisor.runStageBoundary({dryRun,stopBefore,relinquishOnEngineNotReady});
}

export function completePJob({supervisor,dir,job,policy}={}) {
  if(!supervisor||typeof supervisor.complete!=="function")throw new TypeError("P completion requires the persistent supervisor");
  return supervisor.complete(dir,job,policy);
}

export function invalidatePDependents({root=process.cwd(),job,stageId,changedInputs=[],reason="input changed",map=null}={}) {
  const activeMap=map||loadExecutionMap(root),checked=validateExecutionMap(activeMap);
  if(!checked.valid)throw new Error(`P execution map is malformed: ${checked.errors.join("; ")}`);
  if(job?.pipelineId!=="p00-p13-v1")throw new Error("dependent invalidation requires a migrated P job");
  const index=activeMap.stages.findIndex(row=>row.id===stageId);
  if(index<0)throw new Error(`unknown P stage ${stageId||"(missing)"}`);
  const invalidatedStageIds=activeMap.stages.slice(index).map(row=>row.id);
  return {episodeId:job.episode,stageId,invalidatedStageIds,changedInputs:[...changedInputs].map(String).sort(),reason:String(reason),evidencePolicy:"revalidate-current-receipts-before-reuse"};
}

export function pipelineStageCommand({root=process.cwd(),stage,job}={}) {
  if(!isPipelineMap(loadExecutionMap(root))) throw new Error("P stage dispatch requires the active P00-P13 execution map");
  // Legacy jobs keep their original directory (titanic-works-v1 holds jobId titanic-works-v1-hoover-dam); resolve it, never join the jobId.
  const dir=jobDirectoryForEpisode(root,job?.episode,job?.jobId);
  return pStageInvocation({stage,episode:job?.episode,job:path.relative(root,dir).replaceAll("\\","/")});
}

export function invokePipelineStage({root=process.cwd(),stage,job,launcher}={}) {
  if(!launcher||typeof launcher.run!=="function") throw new TypeError("canonical npm package launcher is required for P dispatch");
  const invocation=pipelineStageCommand({root,stage,job});
  return launcher.run({packageScript:invocation.packageScript,argv:invocation.args});
}

export function pipelineStartup({root=process.cwd(),job,launcher}={}) {
  const map=loadExecutionMap(root);
  if(!isPipelineMap(map)) return {pipeline:false};
  const p00=map.stages.find(stage=>stage.id==="P00");
  const outcome=invokePipelineStage({root,stage:p00,job,launcher});
  if(!outcome||outcome.status!==0) return {pipeline:true,ok:false,classification:"episode-repairable",error:outcome?.error||outcome?.stderr||"P00 startup stage did not complete",result:outcome};
  return {pipeline:true,ok:true,result:outcome};
}

export function currentPipelineResult({root=process.cwd(),episode,runId,stageId,stageRunId}={}) {
  const base=path.join(root,"build/runtime/pipeline",String(episode||""),"runs",String(runId||""),"stages",String(stageId||""),"attempts",String(stageRunId||""),"result.json");
  if(!fs.existsSync(base)) return null;
  try { return JSON.parse(fs.readFileSync(base,"utf8")); } catch { return null; }
}

export function listPipelineStageResults({root=process.cwd(),episode}={}) {
  const runs=path.join(root,"build/runtime/pipeline",String(episode||""),"runs"),found=[];
  try { for(const run of fs.readdirSync(runs,{withFileTypes:true}).filter(row=>row.isDirectory())) {
    const stages=path.join(runs,run.name,"stages");
    for(const stage of fs.readdirSync(stages,{withFileTypes:true}).filter(row=>row.isDirectory())) {
      const attempts=path.join(stages,stage.name,"attempts");
      for(const attempt of fs.readdirSync(attempts,{withFileTypes:true}).filter(row=>row.isDirectory())) {
        const file=path.join(attempts,attempt.name,"result.json");if(fs.existsSync(file))found.push(file);
      }
    }
  }} catch { /* no committed attempt results yet */ }
  return found.sort();
}

export {isPipelineMap};
