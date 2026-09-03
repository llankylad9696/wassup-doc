#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {evaluateExactRealEpisodeProof,loadCompletedProductionJobs,productionProofHash,readProductionEngineIdentity} from "./lib/production_proof.mjs";

const REQUIRED_ZERO_FIELDS=Object.freeze(["manualStateEdits","normalSourceEdits","unboundedRetries","falseCompletion","acceptedProgressRegression"]);
function canonicalRequirements(configured){
  const value=configured&&typeof configured==="object"&&!Array.isArray(configured)?configured:{}, failures=[];
  if(value.completeEpisodes!==1) failures.push("production-readiness registry must require exactly one final real episode");
  if(!/^EP\d{3,}$/i.test(String(value.episode||""))) failures.push("production-readiness registry must name one exact EP### final real episode");
  if(!String(value.channel||"").trim()) failures.push("production-readiness registry must name one exact final real channel");
  if(value.exactProtectedEngineRequired!==true) failures.push("production-readiness registry must require the exact protected engine");
  for(const field of REQUIRED_ZERO_FIELDS){
    if(value[field]!==0) failures.push(`production-readiness registry requires ${field}=0`);
  }
  return {
    requirements:{
      completeEpisodes:1,
      episode:String(value.episode||"").toUpperCase(),
      channel:String(value.channel||""),
      exactProtectedEngineRequired:true,
      manualStateEdits:0,normalSourceEdits:0,unboundedRetries:0,falseCompletion:0,acceptedProgressRegression:0,
    },
    failures,
  };
}

function evidenceWorkspaceRoots(root,workspaces=[]){
  const primary=path.resolve(root), roots=[primary];
  for(const supplied of workspaces||[]){
    if(typeof supplied!=="string"||!supplied.trim()) throw new Error("production proof workspace path must be a non-empty string");
    const resolved=path.resolve(primary,supplied);
    if(!roots.includes(resolved)) roots.push(resolved);
  }
  for(const candidate of roots){
    if(!fs.existsSync(candidate)||!fs.statSync(candidate).isDirectory()) throw new Error(`production proof workspace is missing or not a directory: ${candidate}`);
  }
  return roots;
}

export function evaluateCurrentProductionPromotion({root=process.cwd(),workspaces=[]}={}){
  const registry=JSON.parse(fs.readFileSync(path.join(root,"build","audit","production_readiness_registry.json"),"utf8"));
  const configured=canonicalRequirements(registry.pipeline?.requiredProofBeforeProductionProven);
  const roots=evidenceWorkspaceRoots(root,workspaces), primaryEngine=readProductionEngineIdentity(roots[0])||{manifestAligned:false,manifestCommit:null,universalFilesSha256:null};
  const workspaceFailures=[], evidenceWorkspaces=[], jobs=[], seenEvidence=new Set(); let duplicateEvidenceSkipped=0;
  for(const workspaceRoot of roots){
    const engine=readProductionEngineIdentity(workspaceRoot)||{manifestAligned:false,manifestCommit:null,universalFilesSha256:null};
    const loaded=loadCompletedProductionJobs(workspaceRoot);
    if(engine.manifestAligned!==true) workspaceFailures.push(`evidence workspace engine is not protected-manifest aligned: ${workspaceRoot}`);
    if(primaryEngine.universalFilesSha256&&engine.universalFilesSha256!==primaryEngine.universalFilesSha256) workspaceFailures.push(`evidence workspace universal engine differs from the primary proof engine: ${workspaceRoot}`);
    let admitted=0;
    for(const job of loaded){
      const identity=productionProofHash(job);
      if(seenEvidence.has(identity)){ duplicateEvidenceSkipped+=1; continue; }
      seenEvidence.add(identity); jobs.push(job); admitted+=1;
    }
    evidenceWorkspaces.push({root:workspaceRoot,manifestCommit:engine.manifestCommit||null,engineFingerprint:engine.universalFilesSha256||null,manifestAligned:engine.manifestAligned===true,completedJobsLoaded:loaded.length,uniqueJobsAdmitted:admitted});
  }
  const result=configured.failures.length?null:evaluateExactRealEpisodeProof(jobs,primaryEngine,{episode:configured.requirements.episode,channelName:configured.requirements.channel});
  const proofFailures=[];
  if(primaryEngine.manifestAligned!==true) proofFailures.push("current universal engine does not match its protected gate manifest");
  if(!primaryEngine.universalFilesSha256) proofFailures.push("current universal engine identity is unavailable");
  if(result&&!result.ok){
    if(result.checked.length) proofFailures.push(...result.checked.flatMap(row=>row.errors.map(error=>`${row.jobId||configured.requirements.episode}: ${error}`)));
    else proofFailures.push(`no valid completed ${configured.requirements.channel} ${configured.requirements.episode} proof exists on the exact current protected engine`);
  }
  const failures=[...configured.failures,...workspaceFailures,...proofFailures];
  return {
    schemaVersion:1,
    status:failures.length?"NOT_YET_PROVEN":"PRODUCTION_PROVEN_ELIGIBLE",
    eligible:failures.length===0&&result?.ok===true,
    truthBoundary:"Exact final real-episode production eligibility only. Build-1 completion authority remains npm run goal:status; synthetic portability qualification and other real channels never satisfy this proof.",
    requirements:configured.requirements,
    currentEngine:{fingerprint:primaryEngine.universalFilesSha256||null,manifestCommit:primaryEngine.manifestCommit||null,manifestAligned:primaryEngine.manifestAligned===true},
    checkedEpisodes:result?.checked||[],
    qualifyingEpisode:result?.passed||null,
    evidenceWorkspaces,
    duplicateEvidenceSkipped,
    failures,
  };
}

function cliWorkspaces(args){
  const values=[];
  for(let i=0;i<args.length;i+=1){
    if(args[i]!=="--workspace") throw new Error(`unknown production proof argument: ${args[i]}`);
    const value=args[++i]; if(!value||value.startsWith("--")) throw new Error("--workspace requires a workspace root path"); values.push(value);
  }
  return values;
}
function main(){
  const result=evaluateCurrentProductionPromotion({workspaces:cliWorkspaces(process.argv.slice(2))});
  process.stdout.write(`${JSON.stringify(result,null,2)}\n`);
  if(!result.eligible) process.exitCode=2;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) main();
