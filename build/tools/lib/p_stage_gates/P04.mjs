import fs from "node:fs";
import path from "node:path";
import {validateCandidateV2} from "../candidate_normalizer.mjs";
import {dataDemandValueIds,validateDataValueSet} from "../p_data_values.mjs";
import {loadDataSourceRegistry} from "../data_source_router.mjs";
import {classifyDeferredDiscovery} from "../p_provider_requests.mjs";
import {readJson,result,setPayload,itemErrors,byReceiptPath} from "../p_stage_gate_common.mjs";

export function p04DeferredPageErrors({queries = [], ledger = [], opportunities = [], motionOptions = []} = {}) {
  const errors = [], refuse = "P04 transport-deferred or running provider page cannot be treated as exhausted";
  if (queries.some(row => row.status === "running")) return [refuse];
  if (!queries.some(row => row.status === "deferred")) return errors;
  const classified = classifyDeferredDiscovery({requirements: opportunities, queryLedger: queries, candidateLedger: ledger});
  if (classified.running.length || classified.blocking.length || !classified.degradable.length) return [refuse];
  const covered = new Set(motionOptions.filter(row => Array.isArray(row?.options) && row.options.length).map(row => row.requirementId));
  if (classified.degradable.some(entry => entry.essential && !covered.has(entry.requirementId))) errors.push("P04 degraded a deferred provider for an essential requirement that has no usable source option");
  return errors;
}
export function validateP04({context,outputs=[],phase="post"}={}){
  const errors=[];if(phase==="pre"){if(!fs.existsSync(path.join(context.paths.receipts,"P03.json")))errors.push("missing prerequisite P03");return result(errors);}
  const preflight=setPayload(outputs,"provider-preflight"),candidates=setPayload(outputs,"candidates"),queries=setPayload(outputs,"query-ledger"),ledger=setPayload(outputs,"candidate-ledger"),material=setPayload(outputs,"source-materializations");
  for(const [value,name] of [[preflight,"ProviderPreflightV1"],[candidates,"PipelineArtifactSetV1"],[queries,"PipelineArtifactSetV1"],[ledger,"PipelineArtifactSetV1"],[material,"AssetMaterializationManifestV1"]])errors.push(...itemErrors(value,name));
  if(preflight){if(preflight.current!==true||preflight.providers.some(row=>!row.providerId||!['eligible','policy-ineligible'].includes(row.status)))errors.push("P04 provider preflight is stale or incomplete");}
  if(candidates&&queries&&ledger){if(candidates.kind!=="candidates"||queries.kind!=="queryLedger"||ledger.kind!=="candidateLedger")errors.push("P04 collection kind is invalid");{let opportunities=[];if(queries.items.some(row=>row.status==="deferred")){try{opportunities=readJson(path.join(context.root,byReceiptPath(context,"P03","opportunities"))).items;}catch(error){errors.push(`P04 deferred provider pages could not be classified: ${error.message}`);}}errors.push(...p04DeferredPageErrors({queries:queries.items,ledger:ledger.items,opportunities,motionOptions:setPayload(outputs,"motion-options")?.items||[]}));}const byId=new Map(candidates.items.map(row=>[`${row.providerId}\0${row.candidateId}`,row]));if(candidates.items.some(row=>validateCandidateV2(row).length)||ledger.items.some(row=>row.status==="completed"&&row.candidateIds.some(id=>!byId.has(`${row.providerId}\0${id}`))))errors.push("P04 completed candidate ledger lacks its full CandidateV2 record");}
  const dataValues=setPayload(outputs,"data-values");errors.push(...itemErrors(dataValues,"DataValueSetV1"));if(dataValues){const checked=validateDataValueSet(dataValues,{episodeId:context.episode,runId:context.runId});if(!checked.ok)errors.push(...checked.errors.map(issue=>`P04 data values: ${issue}`));try{if(dataValues.registryHash!==null&&loadDataSourceRegistry(context.root).registryHash!==dataValues.registryHash)errors.push("P04 data values were resolved under a different data source registry");const expected=dataDemandValueIds({opportunities:readJson(path.join(context.root,byReceiptPath(context,"P03","opportunities"))).items,registryRoot:context.root});if(JSON.stringify(expected)!==JSON.stringify(dataValues.values.map(row=>row.valueId)))errors.push("P04 data values do not cover exactly the routed data demands of the P03 opportunities");}catch(error){errors.push(`P04 data values could not be verified: ${error.message}`);}}
  return result(errors);
}
