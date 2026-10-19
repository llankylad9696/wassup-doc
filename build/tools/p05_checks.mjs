import path from "node:path";
import crypto from "node:crypto";
import {pathToFileURL} from "node:url";
import {runPStage,readPArtifact} from "./lib/p_stage_runtime.mjs";
import {buildRejectionLedger,buildUncertaintyLedger} from "./lib/candidate_checks.mjs";
import {openStageRetryStore} from "./lib/stage_retry_store.mjs";
import fs from "node:fs";
import {buildFairUseAdmission,openEligibleCandidateIds,orderFallbackLast} from "./lib/fair_use_fallback.mjs";
import {isFallbackRightsBasis} from "./lib/rights_licenses.mjs";
import {createP05ClaudeBatchJudge,createP05JudgementCache} from "./lib/p05_claude_judge.mjs";
import {loadP05DemandConfig,readP05DemandMemory,orderP05Options,selectP05Wave,p05Handoff,createP05Limiter,createP05RelevanceCoordinator,createP05CandidateGate,createP05WallBudget} from "./lib/p05_demand.mjs";
import {loadChannelTargetLock} from "./lib/p00_context.mjs";
import {checkpointPair,pairIdentity,candidateContentCodes,closedBeforeContent} from "./lib/p05_pair.mjs";
export {checkpointPair,TRANSPORT_FAILURE,ROUTE_DRIFT} from "./lib/p05_pair.mjs";
import {stagePauseRequested,stagePauseError} from "./lib/autopilot_drain.mjs";

const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
const sha=value=>crypto.createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
const set=(episodeId,runId,kind,items)=>({schemaVersion:"PipelineArtifactSetV1",episodeId,runId,kind,items});
export const P05_CONTENT_DEFER_MIN=10;
function mergeMaterialization(assets,incoming){const sameCandidate=assets.filter(row=>row.candidateId===incoming.candidateId);for(const row of sameCandidate)if(row.sourceHash!==incoming.sourceHash||row.kind!==incoming.kind||row.rightsReceiptHash!==incoming.rightsReceiptHash||sha(row.recipe)!==sha(incoming.recipe))throw Object.assign(new Error(`candidate ${incoming.candidateId} has conflicting bytes, rights, or refetch recipe`),{code:"SCHEMA_MISMATCH"});const key=`${incoming.candidateId}\0${incoming.sourceHash}\0${incoming.kind}`;if(!assets.some(row=>`${row.candidateId}\0${row.sourceHash}\0${row.kind}`===key))assets.push(incoming);}
export const p05DispatchAllowed=(root,budget,replay=false)=>!stagePauseRequested(root)&&(replay||!budget.expired());
export async function produceP05(context){
  const pausePending=()=>!p05DispatchAllowed(context.root,budget,true);
  const pauseAtBoundary=()=>{const error=stagePauseError(context.root);if(error)throw error;};
  const candidateSet=readPArtifact({context,stageId:"P04",role:"candidates",schema:"PipelineArtifactSetV1"});
  const optionSet=readPArtifact({context,stageId:"P04",role:"motion-options",schema:"PipelineArtifactSetV1"});
  const requirements=readPArtifact({context,stageId:"P03",role:"opportunities",schema:"PipelineArtifactSetV1"}).items;
  const reqById=new Map(requirements.map(row=>[row.opportunityId,row]));const candidateById=new Map(candidateSet.items.map(row=>[row.candidateId,row]));
  const pairs=new Map();for(const ledger of optionSet.items)for(const option of ledger.options){const key=`${option.candidateId}\0${ledger.requirementId}`;pairs.set(key,{candidate:candidateById.get(option.candidateId),requirement:reqById.get(ledger.requirementId),dispatched:false});}
  const checks=[],contexts=[],measuredCandidates=new Map(),lunaCalls=[],observations=[],reviews=[];
  const sourceMaterializations=structuredClone(readPArtifact({context,stageId:"P04",role:"source-materializations",schema:"AssetMaterializationManifestV1"}));
  const config=loadP05DemandConfig(context.root);config.memory=readP05DemandMemory(context.root);
  const wall=JSON.parse(fs.readFileSync(path.join(context.root,"build/config/duration_budgets.json"),"utf8")).stages?.P05?.budgetMs;
  if(!Number.isSafeInteger(wall)||wall<1)throw new TypeError("P05 wall budget is missing");
  const finished=new Map();
  const profile=context.profile||context.channelProfile;
  if(!profile?.channelId&&!profile?.channel_id)throw Object.assign(new Error("P05 channel identity is missing"),{code:"MISSING_FIELD"});
  const targets=loadChannelTargetLock({root:context.root,profile}).targets;
  const budget=createP05WallBudget({root:context.root,runId:context.runId,inputHashes:{candidates:`sha256:${sha(candidateSet.items)}`,options:`sha256:${sha(optionSet.items)}`,requirements:`sha256:${sha(requirements)}`,demandConfig:`sha256:${sha(config)}`,targetLock:`sha256:${sha(targets)}`,durationBudget:`sha256:${sha(wall)}`},budgetMs:wall,clock:context.services?.p05WallClock||Date.now});
  // W567: Haiku judge calls and requirement groups have their own configured concurrency (no Luna accounts in P05).
  const hostLimit=createP05Limiter(config,{mode:"materialize"}),routeLimit=createP05Limiter(config,{mode:"judge"}),groupLimit=createP05Limiter(config,{mode:"groups"});
  const judgementCache=createP05JudgementCache({root:context.root,episode:context.episode}),batchJudge=createP05ClaudeBatchJudge({context,cache:judgementCache});
  const candidateGate=createP05CandidateGate();
  for(const pair of pairs.values())if(!pair.candidate||!pair.requirement)throw Object.assign(new Error("P04 option references a missing candidate or P03 requirement"),{code:"STALE_CHECKPOINT"});
  const queues=new Map(requirements.map(row=>[row.opportunityId,[]]));
  for(const pair of pairs.values())queues.get(pair.requirement.opportunityId).push(pair);
  for(const [id,rows] of queues)queues.set(id,orderP05Options(rows,{capabilities:context.capabilitySnapshot,targets,metadataBands:config.metadataBands}));
  let reused=0,checked=0,contentDeferred=0,transportRequeued=0,transportDeferred=0;
  const record=async(pair,unit)=>{
    if(unit.status==="DEFERRED"&&!candidateContentCodes.has(unit.cause?.code)&&(pair.deferAttempts||0)<2){pair.deferAttempts=(pair.deferAttempts||0)+1;pair.dispatched=false;pair.notBefore=Math.max(Date.now()+5000,Date.parse(unit.cause?.nextEligibleAt||"")||Date.now()+30000);transportRequeued++;return;}
    if(unit.status==="DEFERRED")transportDeferred++;
    checked++;if(unit.reused)reused++;if(unit.status==="DEFERRED"&&candidateContentCodes.has(unit.cause?.code))contentDeferred++;
    const list=finished.get(pair.requirement.opportunityId)||[];list.push({pair,unit});finished.set(pair.requirement.opportunityId,list);
    const reviewed=unit.reviewed;
    if(reviewed.materialization?.asset)mergeMaterialization(sourceMaterializations.assets,reviewed.materialization.asset);
    if(reviewed.fairUseDenied||unit.status==="DEFERRED"||closedBeforeContent(unit)){reviewed.check.candidateHash=sha(pair.candidate);checks.push(reviewed.check);if(reviewed.checkContext&&!contexts.some(row=>row.requirement.opportunityId===reviewed.checkContext.requirement.opportunityId&&row.contextHash===reviewed.checkContext.contextHash))contexts.push(reviewed.checkContext);return;}
    let measured=pair.candidate;if(reviewed.checkedCandidate){measured={...pair.candidate,contentHash:reviewed.checkedCandidate.contentHash,technical:reviewed.checkedCandidate.technical,fieldStates:reviewed.checkedCandidate.fieldStates,...(reviewed.checkedCandidate.perceptualFingerprint?{perceptualFingerprint:reviewed.checkedCandidate.perceptualFingerprint}:{})};const prior=measuredCandidates.get(measured.candidateId);if(prior&&(prior.contentHash!==measured.contentHash||sha(prior.technical)!==sha(measured.technical)||sha(prior.perceptualFingerprint||null)!==sha(measured.perceptualFingerprint||null)))throw Object.assign(new Error(`candidate ${measured.candidateId} produced conflicting measured technical evidence`),{code:"STALE_CHECKPOINT"});measuredCandidates.set(measured.candidateId,measured);}reviewed.check.candidateHash=sha(measured);if(reviewed.check.checkedPair)reviewed.check.checkedPair.check.candidateHash=reviewed.check.candidateHash;checks.push(reviewed.check);const judgeReceipt=reviewed.relevanceReceipt?{...reviewed.relevanceReceipt,candidateHash:`sha256:${reviewed.check.candidateHash}`}:null;if(judgeReceipt)lunaCalls.push(judgeReceipt);if(!contexts.some(row=>row.requirement.opportunityId===reviewed.checkContext.requirement.opportunityId&&row.contextHash===reviewed.checkContext.contextHash))contexts.push(reviewed.checkContext);
    const checkedPair=reviewed.check.checkedPair;if(!checkedPair?.sourceContentSha256||!checkedPair?.pairViewSha256)throw Object.assign(new Error("P05 attempted pair lacks source-content and pair-view identities"),{code:"SCHEMA_MISMATCH"});
    const observation={observationId:`p05-observation-${checkedPair.pairViewSha256}`,candidateId:measured.candidateId,requirementId:pair.requirement.opportunityId,sourceContentSha256:checkedPair.sourceContentSha256,pairViewSha256:checkedPair.pairViewSha256,measuredTechnical:reviewed.check.checks.find(row=>row.type==="technical")||null,relevance:reviewed.check.checkedPair.score||null,scoredBy:judgeReceipt?.envelope?.selectedModel||"local-candidate-checks",relevanceReceiptHash:judgeReceipt?sha(judgeReceipt):null};
    const reviewerReceipt={reviewId:`p05-review-${checkedPair.pairViewSha256}`,candidateId:measured.candidateId,requirementId:pair.requirement.opportunityId,sourceContentSha256:checkedPair.sourceContentSha256,pairViewSha256:checkedPair.pairViewSha256,checkHash:sha(reviewed.check),reviewerId:"p05-rubric-checks-v1",decision:reviewed.check.decision,recordedAt:new Date().toISOString()};
    observations.push(observation);reviews.push(reviewerReceipt);
  };
  const runWave=async(wave,{replay=false}={})=>{
    pauseAtBoundary();
    const results=new Map();
    const groups=new Map();for(const pair of wave){const rows=groups.get(pair.requirement.opportunityId)||[];rows.push(pair);groups.set(pair.requirement.opportunityId,rows);}
    const groupResults=await Promise.allSettled([...groups.values()].map(rows=>groupLimit(null,async()=>{
      if(pausePending()){for(const pair of rows)pair.dispatched=false;return;}
      if(!replay&&budget.expired()){for(const pair of rows)pair.dispatched=false;return;}
      // One Haiku call judges the requirement's wave (cheap-band split inside the batch judge); identical sheets+shots are cached.
      const coordinator=createP05RelevanceCoordinator(rows,{config,judge:items=>batchJudge(items),dispatch:run=>routeLimit(null,run)});
      const pairContext={...context,services:{...context.services,p05ClaudeVisualDispatch:args=>coordinator.judge(args),p05ClaudeRelease:pair=>coordinator.complete(pair),p05JudgementCache:judgementCache,p05MaterializationGate:(candidate,run)=>candidateGate(candidate,()=>hostLimit(candidate,run))}};
      const pairResults=await Promise.allSettled(rows.map(async pair=>{
        if(pausePending()){pair.dispatched=false;coordinator.complete(pair);return;}
        if(!replay&&budget.expired()){pair.dispatched=false;coordinator.complete(pair);return;}
        const fairUse=isFallbackRightsBasis(pair.candidate.rights?.license)?buildFairUseAdmission({root:context.root,candidate:pair.candidate,requirement:pair.requirement,openEligibleCandidateIds:openEligibleCandidateIds({checks,candidatesById:candidateById,requirementId:pair.requirement.opportunityId})}):null;
        try{const unit=await checkpointPair(pairContext,pair,fairUse);results.set(pair,unit);}finally{coordinator.complete(pair);}
      }));
      const failed=pairResults.find(row=>row.status==="rejected");if(failed)throw failed.reason;
    })));
    const failed=groupResults.find(row=>row.status==="rejected");if(failed)throw failed.reason;
    for(const pair of wave)if(results.has(pair))await record(pair,results.get(pair));
    budget.save();
    pauseAtBoundary();
  };
  try{
  // Project completed open-rights checkpoints before selecting any new wave. Revalidation and current-run
  // materialization are still owned by checkpointPair; a missing or altered cache cannot count as accepted.
  const priorUnits=openStageRetryStore({root:context.root}).listWorkUnits({episode:context.episode,stageId:"P05"});
  const cachedOpen=[...pairs.values()].filter(pair=>!isFallbackRightsBasis(pair.candidate.rights?.license)&&priorUnits[`${context.episode}:P05:pair:${pairIdentity(context,pair,null)}`]);
  if(cachedOpen.length)await runWave(cachedOpen.map(pair=>(pair.dispatched=true,pair)),{replay:true});
  const cachedFallback=[...pairs.values()].filter(pair=>{if(!isFallbackRightsBasis(pair.candidate.rights?.license))return false;const fairUse=buildFairUseAdmission({root:context.root,candidate:pair.candidate,requirement:pair.requirement,openEligibleCandidateIds:openEligibleCandidateIds({checks,candidatesById:candidateById,requirementId:pair.requirement.opportunityId})});return fairUse.admitted&&Boolean(priorUnits[`${context.episode}:P05:pair:${pairIdentity(context,pair,fairUse)}`]);});
  if(cachedFallback.length)await runWave(cachedFallback.map(pair=>(pair.dispatched=true,pair)),{replay:true});
  for(let fallback=false;;){
    pauseAtBoundary();
    if(!p05DispatchAllowed(context.root,budget))break;
    if(budget.expired())break;
    const wave=selectP05Wave({requirements,queues,finished,config,allowFallback:fallback});
    if(!wave.length){const waiting=[...pairs.values()].filter(pair=>!pair.dispatched&&Number(pair.notBefore)>Date.now());if(waiting.length&&!budget.expired()){const minNotBefore=Math.min(...waiting.map(pair=>Number(pair.notBefore)));await (context.services?.p05Sleep||(ms=>new Promise(r=>setTimeout(r,ms))))(Math.min(60000,Math.max(1000,minNotBefore-Date.now())));continue;}if(!fallback){fallback=true;continue;}break;}
    await runWave(wave);
  }
  budget.save();
  pauseAtBoundary();
  const reason=budget.expired()?"budget":"options-exhausted";
  const demand=p05Handoff(requirements,queues,finished,config,reason);
  const notNeeded=new Map(demand.notNeeded.map(row=>[`${row.candidateId}\0${row.requirementId}`,row.reason]));
  const markedOptions={...optionSet,items:optionSet.items.map(ledger=>({...ledger,options:ledger.options.map(option=>{const reason=notNeeded.get(`${option.candidateId}\0${ledger.requirementId}`);return reason?{...option,status:"not-needed",reason}:option;})}))};
  const notNeededOptions=markedOptions.items.flatMap(ledger=>ledger.options.filter(option=>option.status==="not-needed").map(option=>({optionId:option.optionId,requirementId:ledger.requirementId,candidateId:option.candidateId,status:option.status,reason:option.reason})));
  // W582: per-pair content deferral is for a few unusable candidates; when most pairs fail that way the cause is the engine
  // (for example a broken sheet filter), so the stage fails typed instead of completing with silently empty demand.
  if(contentDeferred>=P05_CONTENT_DEFER_MIN&&contentDeferred*2>checked)throw Object.assign(new Error(`P05 closed ${contentDeferred} of ${checked} pairs as unusable media; this is an engine defect, not candidate content`),{code:"TECHNICAL_REJECT"});
  console.log(`P05_DEMAND contentDeferred=${contentDeferred} met=${demand.met} unmet=${demand.unmet} notNeeded=${notNeededOptions.length} checked=${checked} reused=${reused} transportRequeued=${transportRequeued} transportDeferred=${transportDeferred}`);
  const candidateHash=sha(candidateSet.items),requirementHash=sha(requirements),generatedAt=new Date().toISOString();
  const rejections=buildRejectionLedger({checks,candidateHash,requirementHash,generatedAt});
  const uncertainties=buildUncertaintyLedger({checks,candidateHash,requirementHash,generatedAt});
  const observationSet=set(context.episode,context.runId,"pairObservations",observations),reviewSet=set(context.episode,context.runId,"pairReviews",reviews);
  const base=`build/runtime/pipeline/${context.episode}/runs/${context.runId}/checks`;
  return {outputs:[
    {role:"candidates",relativePath:`${base}/candidates.json`,payload:{...candidateSet,items:candidateSet.items.map(row=>measuredCandidates.get(row.candidateId)||row)},schema:"PipelineArtifactSetV1"},
    {role:"motion-options",relativePath:`${base}/motion_options.json`,payload:markedOptions,schema:"PipelineArtifactSetV1"},
    {role:"demand",relativePath:`${base}/demand.json`,payload:{schemaVersion:"P05DemandSetV1",episodeId:context.episode,runId:context.runId,summary:{met:demand.met,unmet:demand.unmet,notNeeded:notNeededOptions.length,checked,reused,reason},requirements:demand.states,gaps:demand.gaps,notNeeded:notNeededOptions},schema:"P05DemandSetV1"},
    {role:"checks",relativePath:`${base}/checks.json`,payload:set(context.episode,context.runId,"checks",checks),schema:"PipelineArtifactSetV1"},
    {role:"check-contexts",relativePath:`${base}/check_contexts.json`,payload:set(context.episode,context.runId,"checkContexts",contexts),schema:"PipelineArtifactSetV1"},
    {role:"rejections",relativePath:`${base}/rejections.json`,payload:rejections,schema:"RejectionLedgerV2"},
    {role:"uncertainties",relativePath:`${base}/uncertainties.json`,payload:uncertainties,schema:"UncertaintyLedgerV1"},
    {role:"observations",relativePath:`${base}/observations.json`,payload:observationSet,schema:"PipelineArtifactSetV1"},
    {role:"review-receipts",relativePath:`${base}/review_receipts.json`,payload:reviewSet,schema:"PipelineArtifactSetV1"},
    // Keep the historical role for P06/recovery readers; its payload now names the actual Haiku route.
    {role:"luna-call-receipts",relativePath:`${base}/luna_call_receipts.json`,payload:{schemaVersion:"PJudgeReceiptSetV1",episodeId:context.episode,runId:context.runId,calls:lunaCalls},schema:"PJudgeReceiptSetV1"},
    {role:"source-materializations",relativePath:`${base}/source_materializations.json`,payload:sourceMaterializations,schema:"AssetMaterializationManifestV1"},
  ],workUnits:[]};
  }finally{budget.close();}
}
export async function main(argv=process.argv.slice(2)){const result=await runPStage({stageId:"P05",argv,produce:produceP05});return result.status==="COMPLETE"?0:["DEFERRED","BACKOFF"].includes(result.status)?75:1;}
// No top-level await: libraries import helpers from stage entry files (p_stage_gates <- p03/p08/p09/p11, p_delivery_adapters <- p12/p13);
// a pending entry-module evaluation deadlocked any later dynamic import of those libraries (P03 exit 13, 2026-10-11).
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)main().then(code=>{process.exitCode=code;},error=>{console.error(error);process.exitCode=1;});
