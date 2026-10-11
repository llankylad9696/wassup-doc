import path from "node:path";
import crypto from "node:crypto";
import {pathToFileURL} from "node:url";
import {runPStage,readPArtifact} from "./lib/p_stage_runtime.mjs";
import {adaptS13S15CandidateChecks} from "./lib/p_media_adapters.mjs";
import {buildRejectionLedger,buildUncertaintyLedger} from "./lib/candidate_checks.mjs";
import {buildFairUseAdmission,openEligibleCandidateIds,orderFallbackLast} from "./lib/fair_use_fallback.mjs";
import {isFallbackRightsBasis} from "./lib/rights_licenses.mjs";

const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
const sha=value=>crypto.createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
const set=(episodeId,runId,kind,items)=>({schemaVersion:"PipelineArtifactSetV1",episodeId,runId,kind,items});
function mergeMaterialization(assets,incoming){const sameCandidate=assets.filter(row=>row.candidateId===incoming.candidateId);for(const row of sameCandidate)if(row.sourceHash!==incoming.sourceHash||row.kind!==incoming.kind||row.rightsReceiptHash!==incoming.rightsReceiptHash||sha(row.recipe)!==sha(incoming.recipe))throw Object.assign(new Error(`candidate ${incoming.candidateId} has conflicting bytes, rights, or refetch recipe`),{code:"SCHEMA_MISMATCH"});const key=`${incoming.candidateId}\0${incoming.sourceHash}\0${incoming.kind}`;if(!assets.some(row=>`${row.candidateId}\0${row.sourceHash}\0${row.kind}`===key))assets.push(incoming);}
export async function produceP05(context){
  const candidateSet=readPArtifact({context,stageId:"P04",role:"candidates",schema:"PipelineArtifactSetV1"});
  const optionSet=readPArtifact({context,stageId:"P04",role:"motion-options",schema:"PipelineArtifactSetV1"});
  const requirements=readPArtifact({context,stageId:"P03",role:"opportunities",schema:"PipelineArtifactSetV1"}).items;
  const reqById=new Map(requirements.map(row=>[row.opportunityId,row]));const candidateById=new Map(candidateSet.items.map(row=>[row.candidateId,row]));
  const pairs=new Map();for(const ledger of optionSet.items)for(const option of ledger.options){const key=`${option.candidateId}\0${ledger.requirementId}`;pairs.set(key,{candidate:candidateById.get(option.candidateId),requirement:reqById.get(ledger.requirementId)});}
  const checks=[],contexts=[],measuredCandidates=new Map(),lunaCalls=[],observations=[],reviews=[];
  const sourceMaterializations=structuredClone(readPArtifact({context,stageId:"P04",role:"source-materializations",schema:"AssetMaterializationManifestV1"}));
  for(const pair of orderFallbackLast([...pairs.values()],pair=>pair.candidate?.rights?.license)){
    if(!pair.candidate||!pair.requirement)throw Object.assign(new Error("P04 option references a missing candidate or P03 requirement"),{code:"STALE_CHECKPOINT"});
    const fairUse=isFallbackRightsBasis(pair.candidate?.rights?.license)?buildFairUseAdmission({root:context.root,candidate:pair.candidate,requirement:pair.requirement,openEligibleCandidateIds:openEligibleCandidateIds({checks,candidatesById:candidateById,requirementId:pair.requirement.opportunityId})}):null;
    const reviewed=await adaptS13S15CandidateChecks({context,candidate:pair.candidate,requirement:pair.requirement,capabilitySnapshot:context.capabilitySnapshot,...(fairUse?{fairUseAdmission:fairUse.admitted?fairUse.admission:null,fairUseDenialReason:fairUse.reason||null}:{})});
    if(reviewed.materialization?.asset)mergeMaterialization(sourceMaterializations.assets,reviewed.materialization.asset);
    if(reviewed.fairUseDenied){reviewed.check.candidateHash=sha(pair.candidate);checks.push(reviewed.check);if(reviewed.checkContext&&!contexts.some(row=>row.requirement.opportunityId===reviewed.checkContext.requirement.opportunityId&&row.contextHash===reviewed.checkContext.contextHash))contexts.push(reviewed.checkContext);continue;}
    let measured=pair.candidate;if(reviewed.checkedCandidate){measured={...pair.candidate,contentHash:reviewed.checkedCandidate.contentHash,technical:reviewed.checkedCandidate.technical,fieldStates:reviewed.checkedCandidate.fieldStates};const prior=measuredCandidates.get(measured.candidateId);if(prior&&(prior.contentHash!==measured.contentHash||sha(prior.technical)!==sha(measured.technical)))throw Object.assign(new Error(`candidate ${measured.candidateId} produced conflicting measured technical evidence`),{code:"STALE_CHECKPOINT"});measuredCandidates.set(measured.candidateId,measured);}reviewed.check.candidateHash=sha(measured);if(reviewed.check.checkedPair)reviewed.check.checkedPair.check.candidateHash=reviewed.check.candidateHash;checks.push(reviewed.check);if(reviewed.relevanceReceipt)lunaCalls.push(reviewed.relevanceReceipt);if(!contexts.some(row=>row.requirement.opportunityId===reviewed.checkContext.requirement.opportunityId&&row.contextHash===reviewed.checkContext.contextHash))contexts.push(reviewed.checkContext);
    const checkedPair=reviewed.check.checkedPair;if(!checkedPair?.sourceContentSha256||!checkedPair?.pairViewSha256)throw Object.assign(new Error("P05 attempted pair lacks source-content and pair-view identities"),{code:"SCHEMA_MISMATCH"});
    const observation={observationId:`p05-observation-${checkedPair.pairViewSha256}`,candidateId:measured.candidateId,requirementId:pair.requirement.opportunityId,sourceContentSha256:checkedPair.sourceContentSha256,pairViewSha256:checkedPair.pairViewSha256,measuredTechnical:reviewed.check.checks.find(row=>row.type==="technical")||null,relevance:reviewed.check.checkedPair.score||null,scoredBy:reviewed.relevanceReceipt?.envelope?.selectedModel||"local-candidate-checks",relevanceReceiptHash:reviewed.relevanceReceipt?sha(reviewed.relevanceReceipt):null};
    const reviewerReceipt={reviewId:`p05-review-${checkedPair.pairViewSha256}`,candidateId:measured.candidateId,requirementId:pair.requirement.opportunityId,sourceContentSha256:checkedPair.sourceContentSha256,pairViewSha256:checkedPair.pairViewSha256,checkHash:sha(reviewed.check),reviewerId:"p05-rubric-checks-v1",decision:reviewed.check.decision,recordedAt:new Date().toISOString()};
    observations.push(observation);reviews.push(reviewerReceipt);
  }
  const candidateHash=sha(candidateSet.items),requirementHash=sha(requirements),generatedAt=new Date().toISOString();
  const rejections=buildRejectionLedger({checks,candidateHash,requirementHash,generatedAt});
  const uncertainties=buildUncertaintyLedger({checks,candidateHash,requirementHash,generatedAt});
  const observationSet=set(context.episode,context.runId,"pairObservations",observations),reviewSet=set(context.episode,context.runId,"pairReviews",reviews);
  const base=`build/runtime/pipeline/${context.episode}/runs/${context.runId}/checks`;
  return {outputs:[
    {role:"candidates",relativePath:`${base}/candidates.json`,payload:{...candidateSet,items:candidateSet.items.map(row=>measuredCandidates.get(row.candidateId)||row)},schema:"PipelineArtifactSetV1"},
    {role:"motion-options",relativePath:`${base}/motion_options.json`,payload:optionSet,schema:"PipelineArtifactSetV1"},
    {role:"checks",relativePath:`${base}/checks.json`,payload:set(context.episode,context.runId,"checks",checks),schema:"PipelineArtifactSetV1"},
    {role:"check-contexts",relativePath:`${base}/check_contexts.json`,payload:set(context.episode,context.runId,"checkContexts",contexts),schema:"PipelineArtifactSetV1"},
    {role:"rejections",relativePath:`${base}/rejections.json`,payload:rejections,schema:"RejectionLedgerV2"},
    {role:"uncertainties",relativePath:`${base}/uncertainties.json`,payload:uncertainties,schema:"UncertaintyLedgerV1"},
    {role:"observations",relativePath:`${base}/observations.json`,payload:observationSet,schema:"PipelineArtifactSetV1"},
    {role:"review-receipts",relativePath:`${base}/review_receipts.json`,payload:reviewSet,schema:"PipelineArtifactSetV1"},
    {role:"luna-call-receipts",relativePath:`${base}/luna_call_receipts.json`,payload:{schemaVersion:"PLunaReceiptSetV1",episodeId:context.episode,runId:context.runId,calls:lunaCalls},schema:"PLunaReceiptSetV1"},
    {role:"source-materializations",relativePath:`${base}/source_materializations.json`,payload:sourceMaterializations,schema:"AssetMaterializationManifestV1"},
  ],workUnits:[]};
}
export async function main(argv=process.argv.slice(2)){const result=await runPStage({stageId:"P05",argv,produce:produceP05});return result.status==="COMPLETE"?0:["DEFERRED","BACKOFF"].includes(result.status)?75:1;}
// No top-level await: libraries import helpers from stage entry files (p_stage_gates <- p03/p08/p09/p11, p_delivery_adapters <- p12/p13);
// a pending entry-module evaluation deadlocked any later dynamic import of those libraries (P03 exit 13, 2026-10-11).
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)main().then(code=>{process.exitCode=code;},error=>{console.error(error);process.exitCode=1;});
