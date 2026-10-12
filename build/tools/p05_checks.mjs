import path from "node:path";
import crypto from "node:crypto";
import {pathToFileURL} from "node:url";
import {runPStage,readPArtifact} from "./lib/p_stage_runtime.mjs";
import {adaptS13S15CandidateChecks} from "./lib/p_media_adapters.mjs";
import {buildCandidateCheckContext,runCandidateChecks,buildRejectionLedger,buildUncertaintyLedger} from "./lib/candidate_checks.mjs";
import {openStageRetryStore,reuseOrCreateWorkUnit} from "./lib/stage_retry_store.mjs";
import fs from "node:fs";
import {buildFairUseAdmission,openEligibleCandidateIds,orderFallbackLast} from "./lib/fair_use_fallback.mjs";
import {isFallbackRightsBasis} from "./lib/rights_licenses.mjs";
import {createLongVideoVisualJudge,loadMomentPolicy} from "./lib/p05_moment_index.mjs";

const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
const sha=value=>crypto.createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
const set=(episodeId,runId,kind,items)=>({schemaVersion:"PipelineArtifactSetV1",episodeId,runId,kind,items});
const deferredCodes=new Set(["TRANSPORT_FAILURE","RATE_LIMIT","AUTH_UNAVAILABLE","QUOTA_EXHAUSTED","CAPABILITY_UNAVAILABLE"]);
const implementationHash=sha(["p05_checks.mjs","lib/p_media_adapters.mjs","lib/candidate_checks.mjs","lib/p05_moment_index.mjs","../config/p05_moment_index.json"].map(relative=>crypto.createHash("sha256").update(fs.readFileSync(new URL(relative,import.meta.url))).digest("hex")));
export async function checkpointPair(context,pair,fairUse){
  const identity=sha({candidate:pair.candidate,requirement:pair.requirement,fairUseAdmission:fairUse?.admitted?fairUse.admission:null,fairUseDenialReason:fairUse?.reason||null,capabilitySnapshot:context.capabilitySnapshot,rubric:context.policy?.relevanceRubric||context.profile?.relevanceRubric||pair.requirement.relevanceRubric,routePolicy:context.policy?.productionLunaTransport||null,implementationHash});
  const artifact={relativePath:`build/runtime/pipeline/${context.episode}/checks_cache/${identity}.json`,schemaName:"P05PairCheckpointV1"};
  const store=context.retryStore||openStageRetryStore({root:context.root});
  let result;
  try{
    const producePair=async()=>{
      // W510: a materialized video longer than the policy threshold is indexed by scene once (cached by content hash) and the
      // scene-level judgement replaces the 3-frame sample; the best windows are recorded on the check as `moments`.
      // Fair-use fallback pairs keep their own excerpt window and never use the moment index.
      const momentState={result:null,deferred:null},momentIndexed=!isFallbackRightsBasis(pair.candidate?.rights?.license);
      const checkContext=momentIndexed?{...context,services:{...context.services,p05VisualJudge:createLongVideoVisualJudge({context,state:momentState,policy:loadMomentPolicy(),transport:context.services?.p05MomentJudgeTransport||null,fallbackJudge:context.services?.p05VisualJudge||(async args=>(await import("./lib/p_production_media_services.mjs")).createProductionMediaServices({context}).p05VisualJudge(args))})}}:context;
      const reviewed=await adaptS13S15CandidateChecks({context:checkContext,candidate:pair.candidate,requirement:pair.requirement,capabilitySnapshot:context.capabilitySnapshot,...(fairUse?{fairUseAdmission:fairUse.admitted?fairUse.admission:null,fairUseDenialReason:fairUse.reason||null}:{})});
      if(momentState.deferred)throw momentState.deferred;
      if(momentState.result&&reviewed?.check){reviewed.check.moments=momentState.result.moments;reviewed.check.momentIndex=momentState.result.momentIndex;}
      return {bytes:JSON.stringify({status:"COMPLETE",reviewed})};
    };
    const unit=await reuseOrCreateWorkUnit({store,workUnitId:`${context.episode}:P05:pair:${identity}`,inputIdentityHash:`sha256:${identity}`,inputHashes:{candidate:sha(pair.candidate),requirement:sha(pair.requirement)},dependencyIdentities:{fairUse:sha(fairUse||null),capability:sha(context.capabilitySnapshot||null),route:sha(context.policy?.productionLunaTransport||null)},artifact,produce:producePair});
    result=JSON.parse(unit.outputBytes.toString("utf8"));
    if(result.status==="COMPLETE"){
      const asset=result.reviewed?.materialization?.asset;
      if(asset){
        const base=path.resolve(context.root),oldFile=path.resolve(base,asset.path),workspace=path.resolve(base,"videos",context.episode,"_work"),current=path.resolve(workspace,context.runId);
        if(!oldFile.startsWith(`${workspace}${path.sep}`))throw Object.assign(new Error("P05 cached pair media is outside the episode workspace"),{code:"STALE_CHECKPOINT"});
        const cachedMediaUsable=fs.existsSync(oldFile)&&fs.lstatSync(oldFile).isFile()&&!fs.lstatSync(oldFile).isSymbolicLink()&&crypto.createHash("sha256").update(fs.readFileSync(oldFile)).digest("hex")===asset.sourceHash;
        // A prior run's media can be purged (P13) or changed; re-check this pair once for the current run instead of aborting P05.
        if(!cachedMediaUsable){if(!unit.reused)throw Object.assign(new Error("P05 cached pair media is stale"),{code:"STALE_CHECKPOINT"});
          const fresh=await reuseOrCreateWorkUnit({store,workUnitId:`${context.episode}:P05:pair:${identity}:run:${context.runId}`,inputIdentityHash:`sha256:${identity}`,inputHashes:{candidate:sha(pair.candidate),requirement:sha(pair.requirement)},dependencyIdentities:{fairUse:sha(fairUse||null),capability:sha(context.capabilitySnapshot||null),route:sha(context.policy?.productionLunaTransport||null)},artifact:{relativePath:`build/runtime/pipeline/${context.episode}/runs/${context.runId}/checks/units/recheck-${identity}.json`,schemaName:"P05PairCheckpointV1"},produce:producePair});
          result=JSON.parse(fresh.outputBytes.toString("utf8"));}else{
        const newFile=path.join(current,path.basename(oldFile));
        if(oldFile!==newFile){fs.mkdirSync(current,{recursive:true});if(fs.existsSync(newFile)){if(!fs.lstatSync(newFile).isFile()||fs.lstatSync(newFile).isSymbolicLink()||crypto.createHash("sha256").update(fs.readFileSync(newFile)).digest("hex")!==asset.sourceHash)throw Object.assign(new Error("P05 current run media conflicts with cached pair"),{code:"STALE_CHECKPOINT"});}else fs.copyFileSync(oldFile,newFile);}
        const oldRelative=asset.path,newRelative=path.relative(base,newFile).replaceAll("\\","/");
        const rebind=value=>typeof value==="string"?(value===oldRelative?newRelative:value===oldFile?newFile:value):Array.isArray(value)?value.map(rebind):value&&typeof value==="object"?Object.fromEntries(Object.entries(value).map(([key,item])=>[key,rebind(item)])):value;
        result=rebind(result);}
      }
    }
    const runFile=path.resolve(context.root,`build/runtime/pipeline/${context.episode}/runs/${context.runId}/checks/units/${identity}.json`);
    fs.mkdirSync(path.dirname(runFile),{recursive:true});fs.writeFileSync(runFile,`${JSON.stringify(result)}\n`);
  }catch(error){
    if(!deferredCodes.has(error?.code))throw error;
    const checkContext=buildCandidateCheckContext({requirement:pair.requirement,rubric:context.policy?.relevanceRubric||context.profile?.relevanceRubric||pair.requirement.relevanceRubric,adjudicationReceipt:pair.requirement.adjudicationReceipt||null});
    const check=runCandidateChecks({candidate:pair.candidate,requirement:pair.requirement,checkContext,capabilitySnapshot:context.capabilitySnapshot,mediaProbe:{status:"UNKNOWN",reason:`deferred ${error.code}`,evidenceRef:null}});
    // A transport failure cannot turn a prior metadata score into an eligible pair.
    const relevance=check.checks.find(row=>row.type==="relevance");relevance.status="UNKNOWN";relevance.reason=`deferred ${error.code}; no current relevance decision`;check.decision="REJECT";
    result={status:"DEFERRED",cause:{code:error.code,nextEligibleAt:error.nextEligibleAt||null},reviewed:{check,checkContext,checkedCandidate:pair.candidate,materialization:null}};
    const deferredIdentity=sha({identity,cause:result.cause,at:new Date().toISOString(),nonce:crypto.randomUUID()});
    await reuseOrCreateWorkUnit({store,workUnitId:`${context.episode}:P05:deferred:${deferredIdentity}`,inputIdentityHash:`sha256:${identity}`,inputHashes:{candidate:sha(pair.candidate),requirement:sha(pair.requirement)},dependencyIdentities:{route:sha(context.policy?.productionLunaTransport||null)},artifact:{relativePath:`build/runtime/pipeline/${context.episode}/runs/${context.runId}/checks/units/deferred-${deferredIdentity}.json`,schemaName:"P05DeferredPairV1"},produce:async()=>({bytes:JSON.stringify(result)})});
  }
  if(result.status==="COMPLETE"&&result.reviewed?.materialization?.asset){const asset=result.reviewed.materialization.asset,file=path.resolve(context.root,asset.path),base=path.resolve(context.root);if(!file.startsWith(`${base}${path.sep}`)||!fs.existsSync(file)||crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex")!==asset.sourceHash)throw Object.assign(new Error("P05 completed pair materialization is stale"),{code:"STALE_CHECKPOINT"});}
  return result;
}
function mergeMaterialization(assets,incoming){const sameCandidate=assets.filter(row=>row.candidateId===incoming.candidateId);for(const row of sameCandidate)if(row.sourceHash!==incoming.sourceHash||row.kind!==incoming.kind||row.rightsReceiptHash!==incoming.rightsReceiptHash||sha(row.recipe)!==sha(incoming.recipe))throw Object.assign(new Error(`candidate ${incoming.candidateId} has conflicting bytes, rights, or refetch recipe`),{code:"SCHEMA_MISMATCH"});const key=`${incoming.candidateId}\0${incoming.sourceHash}\0${incoming.kind}`;if(!assets.some(row=>`${row.candidateId}\0${row.sourceHash}\0${row.kind}`===key))assets.push(incoming);}
// Each pair downloads its source and makes a relevance call; serially, a shortlisted episode (~3.7k pairs) takes hours.
// Open-rights pairs need no fair-use admission, so they run up front on a small pool; one candidate's pairs stay on one
// worker (its materialization is shared). Fair-use pairs still run afterwards in order, after the open checks they cite.
const P05_PAIR_CONCURRENCY=4;
async function precheckOpenPairs(context,openPairs){
  const byCandidate=new Map();for(const pair of openPairs){const list=byCandidate.get(pair.candidate.candidateId)||[];list.push(pair);byCandidate.set(pair.candidate.candidateId,list);}
  const groups=[...byCandidate.values()],results=new Map();let next=0;
  const worker=async()=>{while(next<groups.length){const group=groups[next++];for(const pair of group)results.set(pair,await checkpointPair(context,pair,null));}};
  await Promise.all(Array.from({length:Math.min(P05_PAIR_CONCURRENCY,groups.length)},worker));
  return results;
}
export async function produceP05(context){
  const candidateSet=readPArtifact({context,stageId:"P04",role:"candidates",schema:"PipelineArtifactSetV1"});
  const optionSet=readPArtifact({context,stageId:"P04",role:"motion-options",schema:"PipelineArtifactSetV1"});
  const requirements=readPArtifact({context,stageId:"P03",role:"opportunities",schema:"PipelineArtifactSetV1"}).items;
  const reqById=new Map(requirements.map(row=>[row.opportunityId,row]));const candidateById=new Map(candidateSet.items.map(row=>[row.candidateId,row]));
  const pairs=new Map();for(const ledger of optionSet.items)for(const option of ledger.options){const key=`${option.candidateId}\0${ledger.requirementId}`;pairs.set(key,{candidate:candidateById.get(option.candidateId),requirement:reqById.get(ledger.requirementId)});}
  const checks=[],contexts=[],measuredCandidates=new Map(),lunaCalls=[],observations=[],reviews=[];
  const sourceMaterializations=structuredClone(readPArtifact({context,stageId:"P04",role:"source-materializations",schema:"AssetMaterializationManifestV1"}));
  const ordered=orderFallbackLast([...pairs.values()],pair=>pair.candidate?.rights?.license);
  for(const pair of ordered)if(!pair.candidate||!pair.requirement)throw Object.assign(new Error("P04 option references a missing candidate or P03 requirement"),{code:"STALE_CHECKPOINT"});
  const prechecked=await precheckOpenPairs(context,ordered.filter(pair=>!isFallbackRightsBasis(pair.candidate.rights?.license)));
  for(const pair of ordered){
    const fairUse=isFallbackRightsBasis(pair.candidate?.rights?.license)?buildFairUseAdmission({root:context.root,candidate:pair.candidate,requirement:pair.requirement,openEligibleCandidateIds:openEligibleCandidateIds({checks,candidatesById:candidateById,requirementId:pair.requirement.opportunityId})}):null;
    const unit=prechecked.get(pair)||await checkpointPair(context,pair,fairUse),reviewed=unit.reviewed;
    if(reviewed.materialization?.asset)mergeMaterialization(sourceMaterializations.assets,reviewed.materialization.asset);
    if(reviewed.fairUseDenied||unit.status==="DEFERRED"){reviewed.check.candidateHash=sha(pair.candidate);checks.push(reviewed.check);if(reviewed.checkContext&&!contexts.some(row=>row.requirement.opportunityId===reviewed.checkContext.requirement.opportunityId&&row.contextHash===reviewed.checkContext.contextHash))contexts.push(reviewed.checkContext);continue;}
    let measured=pair.candidate;if(reviewed.checkedCandidate){measured={...pair.candidate,contentHash:reviewed.checkedCandidate.contentHash,technical:reviewed.checkedCandidate.technical,fieldStates:reviewed.checkedCandidate.fieldStates,...(reviewed.checkedCandidate.perceptualFingerprint?{perceptualFingerprint:reviewed.checkedCandidate.perceptualFingerprint}:{})};const prior=measuredCandidates.get(measured.candidateId);if(prior&&(prior.contentHash!==measured.contentHash||sha(prior.technical)!==sha(measured.technical)||sha(prior.perceptualFingerprint||null)!==sha(measured.perceptualFingerprint||null)))throw Object.assign(new Error(`candidate ${measured.candidateId} produced conflicting measured technical evidence`),{code:"STALE_CHECKPOINT"});measuredCandidates.set(measured.candidateId,measured);}reviewed.check.candidateHash=sha(measured);if(reviewed.check.checkedPair)reviewed.check.checkedPair.check.candidateHash=reviewed.check.candidateHash;checks.push(reviewed.check);if(reviewed.relevanceReceipt)lunaCalls.push(reviewed.relevanceReceipt);if(!contexts.some(row=>row.requirement.opportunityId===reviewed.checkContext.requirement.opportunityId&&row.contextHash===reviewed.checkContext.contextHash))contexts.push(reviewed.checkContext);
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
