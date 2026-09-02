#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {evaluateProductionPromotion,loadCompletedProductionJobs,productionProofHash,readProductionEngineIdentity} from "./lib/production_proof.mjs";

const CANONICAL_MINIMUM=Object.freeze({completeEpisodes:3,distinctContexts:2,manualStateEdits:0,normalSourceEdits:0,unboundedRetries:0,falseCompletion:0,acceptedProgressRegression:0});
function canonicalRequirements(configured){
  const value=configured&&typeof configured==="object"&&!Array.isArray(configured)?configured:{}, failures=[];
  const completeEpisodes=Number.isInteger(value.completeEpisodes)?value.completeEpisodes:CANONICAL_MINIMUM.completeEpisodes;
  const distinctContexts=Number.isInteger(value.distinctContexts)?value.distinctContexts:CANONICAL_MINIMUM.distinctContexts;
  if(!Number.isInteger(value.completeEpisodes)||value.completeEpisodes<CANONICAL_MINIMUM.completeEpisodes) failures.push("production-readiness registry may not lower the real-episode minimum below 3");
  if(!Number.isInteger(value.distinctContexts)||value.distinctContexts<CANONICAL_MINIMUM.distinctContexts) failures.push("production-readiness registry may not lower the distinct-context minimum below 2");
  for(const field of ["manualStateEdits","normalSourceEdits","unboundedRetries","falseCompletion","acceptedProgressRegression"]){
    if(value[field]!==0) failures.push(`production-readiness registry requires ${field}=0`);
  }
  return {
    requirements:{
      completeEpisodes:Math.max(CANONICAL_MINIMUM.completeEpisodes,completeEpisodes),
      distinctContexts:Math.max(CANONICAL_MINIMUM.distinctContexts,distinctContexts),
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
  const result=evaluateProductionPromotion(jobs,{requirements:configured.requirements,currentEngine:primaryEngine});
  const failures=[...configured.failures,...workspaceFailures,...result.failures];
  return {...result,status:failures.length?"NOT_YET_PROVEN":result.status,eligible:failures.length===0&&result.eligible,evidenceWorkspaces,duplicateEvidenceSkipped,failures};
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
