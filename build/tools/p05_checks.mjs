import path from "node:path";
import crypto from "node:crypto";
import {pathToFileURL} from "node:url";
import {runPStage,readPArtifact} from "./lib/p_stage_runtime.mjs";
import {adaptS13S15CandidateChecks} from "./lib/p_media_adapters.mjs";
import {buildRejectionLedger,buildUncertaintyLedger} from "./lib/candidate_checks.mjs";

const sha=value=>crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const set=(episodeId,runId,kind,items)=>({schemaVersion:"PipelineArtifactSetV1",episodeId,runId,kind,items});
function mergeMaterialization(assets,incoming){const sameCandidate=assets.filter(row=>row.candidateId===incoming.candidateId);for(const row of sameCandidate)if(row.sourceHash!==incoming.sourceHash||row.kind!==incoming.kind||row.rightsReceiptHash!==incoming.rightsReceiptHash||sha(row.recipe)!==sha(incoming.recipe))throw Object.assign(new Error(`candidate ${incoming.candidateId} has conflicting bytes, rights, or refetch recipe`),{code:"SCHEMA_MISMATCH"});const key=`${incoming.candidateId}\0${incoming.sourceHash}\0${incoming.kind}`;if(!assets.some(row=>`${row.candidateId}\0${row.sourceHash}\0${row.kind}`===key))assets.push(incoming);}
export async function produceP05(context){
  const candidateSet=readPArtifact({context,stageId:"P04",role:"candidates",schema:"PipelineArtifactSetV1"});
  const optionSet=readPArtifact({context,stageId:"P04",role:"motion-options",schema:"PipelineArtifactSetV1"});
  const requirements=readPArtifact({context,stageId:"P03",role:"opportunities",schema:"PipelineArtifactSetV1"}).items;
  const reqById=new Map(requirements.map(row=>[row.opportunityId,row]));const candidateById=new Map(candidateSet.items.map(row=>[row.candidateId,row]));
  const pairs=new Map();for(const ledger of optionSet.items)for(const option of ledger.options){const key=`${option.candidateId}\0${ledger.requirementId}`;pairs.set(key,{candidate:candidateById.get(option.candidateId),requirement:reqById.get(ledger.requirementId)});}
  const checks=[],contexts=[],measuredCandidates=new Map();
  const sourceMaterializations=structuredClone(readPArtifact({context,stageId:"P04",role:"source-materializations",schema:"AssetMaterializationManifestV1"}));
  for(const pair of pairs.values()){
    if(!pair.candidate||!pair.requirement)throw Object.assign(new Error("P04 option references a missing candidate or P03 requirement"),{code:"STALE_CHECKPOINT"});
    const reviewed=await adaptS13S15CandidateChecks({context,candidate:pair.candidate,requirement:pair.requirement,capabilitySnapshot:context.capabilitySnapshot});
    if(reviewed.materialization?.status==="INVALID")throw Object.assign(new Error(reviewed.materialization.reason||"candidate source materialization is invalid"),{code:"TECHNICAL_REJECT"});
    if(reviewed.materialization?.asset)mergeMaterialization(sourceMaterializations.assets,reviewed.materialization.asset);
    if(reviewed.materialization?.status==="UNKNOWN"&&reviewed.check.checks.some(row=>row.status==="UNKNOWN"&&row.type==="technical"))throw Object.assign(new Error(reviewed.materialization.reason||"candidate bytes are unavailable for bounded technical checks"),{code:"AUTH_UNAVAILABLE"});
    checks.push(reviewed.check);if(reviewed.checkedCandidate){const measured={...pair.candidate,contentHash:reviewed.checkedCandidate.contentHash,technical:reviewed.checkedCandidate.technical,fieldStates:reviewed.checkedCandidate.fieldStates};const prior=measuredCandidates.get(measured.candidateId);if(prior&&(prior.contentHash!==measured.contentHash||sha(prior.technical)!==sha(measured.technical)))throw Object.assign(new Error(`candidate ${measured.candidateId} produced conflicting measured technical evidence`),{code:"STALE_CHECKPOINT"});measuredCandidates.set(measured.candidateId,measured);}if(!contexts.some(row=>row.requirement.opportunityId===reviewed.checkContext.requirement.opportunityId))contexts.push(reviewed.checkContext);
    if(reviewed.check.checks.some(row=>row.status==="UNKNOWN"&&row.type==="technical"))throw Object.assign(new Error("candidate bytes are missing for bounded technical checks"),{code:"AUTH_UNAVAILABLE"});
  }
  const candidateHash=sha(candidateSet.items),requirementHash=sha(requirements),generatedAt=new Date().toISOString();
  const rejections=buildRejectionLedger({checks,candidateHash,requirementHash,generatedAt});
  const uncertainties=buildUncertaintyLedger({checks,candidateHash,requirementHash,generatedAt});
  const observations=set(context.episode,context.runId,"observations",[]),reviews=set(context.episode,context.runId,"reviews",[]);
  const base=`build/runtime/pipeline/${context.episode}/runs/${context.runId}/checks`;
  return {outputs:[
    {role:"candidates",relativePath:`${base}/candidates.json`,payload:{...candidateSet,items:candidateSet.items.map(row=>measuredCandidates.get(row.candidateId)||row)},schema:"PipelineArtifactSetV1"},
    {role:"motion-options",relativePath:`${base}/motion_options.json`,payload:optionSet,schema:"PipelineArtifactSetV1"},
    {role:"checks",relativePath:`${base}/checks.json`,payload:set(context.episode,context.runId,"checks",checks),schema:"PipelineArtifactSetV1"},
    {role:"check-contexts",relativePath:`${base}/check_contexts.json`,payload:set(context.episode,context.runId,"checkContexts",contexts),schema:"PipelineArtifactSetV1"},
    {role:"rejections",relativePath:`${base}/rejections.json`,payload:rejections,schema:"RejectionLedgerV2"},
    {role:"uncertainties",relativePath:`${base}/uncertainties.json`,payload:uncertainties,schema:"UncertaintyLedgerV1"},
    {role:"observations",relativePath:`${base}/observations.json`,payload:observations,schema:"PipelineArtifactSetV1"},
    {role:"review-receipts",relativePath:`${base}/review_receipts.json`,payload:reviews,schema:"PipelineArtifactSetV1"},
    {role:"source-materializations",relativePath:`${base}/source_materializations.json`,payload:sourceMaterializations,schema:"AssetMaterializationManifestV1"},
  ],workUnits:[]};
}
export async function main(argv=process.argv.slice(2)){const result=await runPStage({stageId:"P05",argv,produce:produceP05});return result.status==="COMPLETE"?0:["DEFERRED","BACKOFF"].includes(result.status)?75:1;}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)process.exitCode=await main();
