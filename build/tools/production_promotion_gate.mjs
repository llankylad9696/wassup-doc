#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {evaluateExactRealEpisodeProof,loadCompletedProductionJobs,readProductionEngineIdentity} from "./lib/production_proof.mjs";

const BUILD1_REAL_EPISODE="EP002";
const BUILD1_REAL_CHANNEL="Grocery Verdict";
const CANONICAL_REQUIREMENTS=Object.freeze({completeEpisodes:1,episode:BUILD1_REAL_EPISODE,channel:BUILD1_REAL_CHANNEL,exactProtectedEngineRequired:true,manualStateEdits:0,normalSourceEdits:0,unboundedRetries:0,falseCompletion:0,acceptedProgressRegression:0});
function canonicalRequirements(configured){
  const value=configured&&typeof configured==="object"&&!Array.isArray(configured)?configured:{}, failures=[];
  if(value.completeEpisodes!==1) failures.push("production-readiness registry must require exactly one Build-1 real episode");
  if(String(value.episode||"").toUpperCase()!==BUILD1_REAL_EPISODE) failures.push(`production-readiness registry final real episode must be ${BUILD1_REAL_EPISODE}`);
  if(String(value.channel||"")!==BUILD1_REAL_CHANNEL) failures.push(`production-readiness registry final real channel must be ${BUILD1_REAL_CHANNEL}`);
  if(value.exactProtectedEngineRequired!==true) failures.push("production-readiness registry must require the exact protected engine");
  if(Object.prototype.hasOwnProperty.call(value,"distinctContexts")) failures.push("production-readiness registry must not restore a distinct-real-context threshold");
  for(const field of ["manualStateEdits","normalSourceEdits","unboundedRetries","falseCompletion","acceptedProgressRegression"]){
    if(value[field]!==0) failures.push(`production-readiness registry requires ${field}=0`);
  }
  return {requirements:{...CANONICAL_REQUIREMENTS},failures};
}

export function evaluateCurrentProductionPromotion({root=process.cwd(),workspaces=[]}={}){
  const registry=JSON.parse(fs.readFileSync(path.join(root,"build","audit","production_readiness_registry.json"),"utf8"));
  const configured=canonicalRequirements(registry.pipeline?.requiredProofBeforeProductionProven);
  const primary=path.resolve(root), currentEngine=readProductionEngineIdentity(primary)||{manifestAligned:false,manifestCommit:null,universalFilesSha256:null};
  const jobs=loadCompletedProductionJobs(primary);
  const exact=evaluateExactRealEpisodeProof(jobs,currentEngine,{episode:BUILD1_REAL_EPISODE,channelName:BUILD1_REAL_CHANNEL});
  const failures=[...configured.failures];
  if((workspaces||[]).length) failures.push("additional real-proof workspaces are retired from Build-1 final acceptance; generic channel-to-channel portability is qualification-only");
  if(currentEngine.manifestAligned!==true) failures.push("current universal engine does not match its protected gate manifest");
  if(!exact.ok){
    if(!exact.checked.length) failures.push(`no completed ${BUILD1_REAL_CHANNEL} ${BUILD1_REAL_EPISODE} production proof exists`);
    else failures.push(...exact.checked.flatMap(row=>row.errors.map(error=>`${row.jobId||BUILD1_REAL_EPISODE}: ${error}`)));
  }
  const eligible=failures.length===0&&exact.ok;
  return {
    schemaVersion:1,
    status:eligible?"PRODUCTION_PROVEN_ELIGIBLE":"NOT_YET_PROVEN",
    eligible,
    truthBoundary:`Build-1 final real-production eligibility is only ${BUILD1_REAL_CHANNEL} ${BUILD1_REAL_EPISODE} prospective S0-S30 proof on the exact protected engine. EP901-EP905 qualification, generic cross-context portability, other real channels, and additional real-proof workspaces never satisfy this gate.`,
    requirements:configured.requirements,
    currentEngine:{fingerprint:currentEngine.universalFilesSha256||null,manifestCommit:currentEngine.manifestCommit||null,manifestAligned:currentEngine.manifestAligned===true},
    counts:{qualifyingEpisodes:exact.ok?1:0,distinctContexts:exact.ok?1:0,completedJobsLoaded:jobs.length},
    qualifyingEpisodes:exact.passed?[{jobId:exact.passed.jobId,episode:BUILD1_REAL_EPISODE,channel:exact.passed.channel,contextId:exact.passed.contextId,engineCommit:exact.passed.engineCommit}]:[],
    rejectedEpisodes:exact.checked.filter(row=>!row.ok).map(row=>({jobId:row.jobId,episode:BUILD1_REAL_EPISODE,channel:row.channel,errors:row.errors})),
    evidenceWorkspaces:[{root:primary,manifestCommit:currentEngine.manifestCommit||null,engineFingerprint:currentEngine.universalFilesSha256||null,manifestAligned:currentEngine.manifestAligned===true,completedJobsLoaded:jobs.length}],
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
