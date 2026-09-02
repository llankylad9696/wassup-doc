#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {evaluateProductionPromotion,loadCompletedProductionJobs,readProductionEngineIdentity} from "./lib/production_proof.mjs";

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

export function evaluateCurrentProductionPromotion({root=process.cwd()}={}){
  const registry=JSON.parse(fs.readFileSync(path.join(root,"build","audit","production_readiness_registry.json"),"utf8"));
  const currentEngine=readProductionEngineIdentity(root)||{manifestAligned:false,manifestCommit:null,universalFilesSha256:null};
  const configured=canonicalRequirements(registry.pipeline?.requiredProofBeforeProductionProven);
  const result=evaluateProductionPromotion(loadCompletedProductionJobs(root),{
    requirements:configured.requirements,
    currentEngine,
  });
  if(!configured.failures.length) return result;
  return {...result,status:"NOT_YET_PROVEN",eligible:false,failures:[...configured.failures,...result.failures]};
}

function main(){
  const result=evaluateCurrentProductionPromotion();
  process.stdout.write(`${JSON.stringify(result,null,2)}\n`);
  if(!result.eligible) process.exitCode=2;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) main();
