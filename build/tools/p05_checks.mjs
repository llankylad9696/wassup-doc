import path from "node:path";
import crypto from "node:crypto";
import {pathToFileURL} from "node:url";
import {runPStage,readPArtifact} from "./lib/p_stage_runtime.mjs";
import {buildCandidateCheckContext,buildRejectionLedger,buildUncertaintyLedger,runCandidateChecks} from "./lib/candidate_checks.mjs";
import {openStageRetryStore} from "./lib/stage_retry_store.mjs";
import fs from "node:fs";
import {buildCoverageSections,coverageClassOf} from "./lib/coverage_sections.mjs";
import {applySectionBorrows} from "./lib/section_borrow.mjs";
import {buildFairUseAdmission,fairUseFallbackOnlyAt,openEligibleCandidateIds,orderFallbackLast} from "./lib/fair_use_fallback.mjs";
import {isFallbackRightsBasis} from "./lib/rights_licenses.mjs";
import {createP05ClaudeBatchJudge,createP05JudgementCache,p05LunaJudgeSetup} from "./lib/p05_claude_judge.mjs";
import {strictAnswerSchema} from "./lib/p05_luna_judge.mjs";
import {loadP05DemandConfig,readP05DemandMemory,orderP05Options,selectP05Wave,p05Handoff,p05CoverageStates,requirementNeed,acceptedState,createP05Limiter,createP05RelevanceCoordinator,createP05CandidateGate,createP05WallBudget} from "./lib/p05_demand.mjs";
import {loadChannelTargetLock} from "./lib/p00_context.mjs";
import {checkpointPair,pairIdentity,candidateContentCodes,closedBeforeContent} from "./lib/p05_pair.mjs";
import {planProviderSearch,dispatchProviderSearch} from "./lib/p_media_adapters.mjs";
import {reprojectCandidateRights} from "./lib/candidate_normalizer.mjs";
import {discoverMotionOptions,shortlistMotionOptions,p04Model3dCandidateMatchesEntity} from "./p04_discovery.mjs";
import {loadP04DemandConfig,orderDemandQueries,projectP04VisualMix,mixPriority,orderMixDrivenStages} from "./lib/p04_demand.mjs";
import {contentClassFor} from "./lib/sourcing_query_planner.mjs";
import {p03PlannerFields} from "./lib/p_provider_requests.mjs";
import {anchorOverlap,nextSearchSteps,orderOpenBeats,orderP05StarvedRequirements,orderP05WavePairs,measuredAcceptRate,providerCoverage,coverageLine} from "./lib/p05_replenish.mjs";
import {runP05CandidatePrefiltered,validateP05PrefilterConfig} from "./lib/p05_candidate_prefilter.mjs";
import {advanceP05CascadeWindow,createP05EmbeddingCache,createP05EmbeddingRuntime,expandP05CascadeWave,orderP05PairsByEmbedding,rankP05Pairs} from "./lib/p05_embed_rank.mjs";
import {createP05WarmIndex} from "./lib/p05_warm_index.mjs";
export {checkpointPair,TRANSPORT_FAILURE,ROUTE_DRIFT} from "./lib/p05_pair.mjs";
import {stagePauseRequested,stagePauseError} from "./lib/autopilot_drain.mjs";
import {P05_ASSET_LOG_TASK,P05_PLACEMENT_TASK,P05_ASSET_LOG_SCHEMA,P05_PLACEMENT_SCHEMA,createAssetLogStore,assetLogKey,buildPoolIndex,rankPool,candidateText,buildAssetLogRequest,parseAssetLogAnswer,logFromJudgeCaption,buildPlacementRequest,parsePlacementAnswer,createSemaphore,imageMimeOf} from "./lib/p05_pool.mjs";

const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
const sha=value=>crypto.createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
const set=(episodeId,runId,kind,items)=>({schemaVersion:"PipelineArtifactSetV1",episodeId,runId,kind,items});
export const P05_CONTENT_DEFER_MIN=10;
export const P05_CAPABILITY_OUTAGE_SHARE=0.25;
function mergeMaterialization(assets,incoming){const sameCandidate=assets.filter(row=>row.candidateId===incoming.candidateId);for(const row of sameCandidate)if(row.sourceHash!==incoming.sourceHash||row.kind!==incoming.kind||row.rightsReceiptHash!==incoming.rightsReceiptHash||sha(row.recipe)!==sha(incoming.recipe))throw Object.assign(new Error(`candidate ${incoming.candidateId} has conflicting bytes, rights, or refetch recipe`),{code:"SCHEMA_MISMATCH"});const key=`${incoming.candidateId}\0${incoming.sourceHash}\0${incoming.kind}`;if(!assets.some(row=>`${row.candidateId}\0${row.sourceHash}\0${row.kind}`===key))assets.push(incoming);}
const requirementId=row=>row?.opportunityId||row?.requirementId||row?.id;
// Match P04's tierClass exactly: contentClassFor over p03PlannerFields plus the requirement.
const contentClassForRequirement=requirement=>contentClassFor({...p03PlannerFields(requirement),...requirement,visualRole:requirement?.visualRole||requirement?.visualPlan?.visualRole});
const sameBytes=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
// A candidate record carries what found it (query terms, relevance, requestHash, provenance), so the same asset found by two
// queries has two records; only the asset's own identity may conflict (EP001 P05 2026-10-23: pexels:7623885 failed the stage).
const assetIdentity=row=>({providerId:row?.providerId,providerItemId:row?.providerItemId,mediaType:row?.mediaType,sourceUrl:row?.sourceUrl,directUrl:row?.directUrl,contentHash:row?.contentHash,rights:row?.rights});
const sameAsset=(a,b)=>sha(assetIdentity(a))===sha(assetIdentity(b));
function mergeLedgerRows(target,incoming,keyOf,label){
  const indexed=new Map(target.map(row=>[keyOf(row),row]));
  // A page deferred (rate limit, transport) in one round is completed in a later one: its later row supersedes the deferred
  // one. Only two different completed versions of one page are a conflict.
  for(const row of incoming||[]){const key=keyOf(row),prior=indexed.get(key);if(prior){if(sameBytes(prior,row))continue;if(prior.status!=="completed"){target[target.indexOf(prior)]=row;indexed.set(key,row);continue;}if(row.status!=="completed")continue;throw Object.assign(new Error(`${label} ${key} conflicts with its checkpointed bytes`),{code:"STALE_CHECKPOINT"});}indexed.set(key,row);target.push(row);}
}
function queueOrder(rows,options){const ordered=orderP05Options(rows,options);return [...ordered.filter(row=>row.shared),...ordered.filter(row=>!row.shared)];}
function embeddingQueueOrder(rows){return orderP05PairsByEmbedding(rows).sort((a,b)=>Number(isFallbackRightsBasis(a.candidate?.rights?.license))-Number(isFallbackRightsBasis(b.candidate?.rights?.license)));}
function candidateFitsRequirement(candidate,requirement,queryMediaType){
  // Match p04_discovery.mjs discoverMotionOptions: model3d candidates require an entity match.
  if(queryMediaType==="model3d"||candidate?.mediaType==="model3d")return p04Model3dCandidateMatchesEntity(requirement,candidate);
  return true;
}
export const p05DispatchAllowed=(root,budget,replay=false)=>!stagePauseRequested(root)&&(replay||!budget.expired());
export function createP05SearchAhead({enabled=false,maxInFlight=1,canStart=()=>true,prepareNext}={}){
  if(typeof enabled!=="boolean"||!Number.isSafeInteger(maxInFlight)||maxInFlight<1||enabled&&maxInFlight!==1||typeof canStart!=="function"||enabled&&typeof prepareNext!=="function")
    throw new TypeError("P05 search-ahead config or services are malformed");
  let pending=null;
  return {
    async waitForNextSearch(){
      if(!pending)return false;
      const current=pending,result=await current;
      if(pending===current)pending=null;
      if(result.failed)throw result.error;
      return true;
    },
    async runWave(wave,run){
      const wavePromise=Promise.resolve(run(wave));
      if(enabled&&!pending&&canStart()){
        const excludeRequirementIds=new Set(wave.map(pair=>requirementId(pair.requirement)).filter(Boolean));
        // Resolve into a result object immediately so a fast failure cannot become an unhandled rejection while the wave runs.
        pending=Promise.resolve().then(()=>prepareNext({excludeRequirementIds})).then(()=>({failed:false}),error=>({failed:true,error}));
      }
      try{return await wavePromise;}catch(error){if(pending)await pending;throw error;}
    }
  };
}

export function validateP05StopConfig(config){
  if(!config||!Number.isSafeInteger(config.windowRounds)||config.windowRounds<1||
    !Number.isSafeInteger(config.minNewMetBeats)||config.minNewMetBeats<1||
    !Number.isSafeInteger(config.maxMinutes)||config.maxMinutes<1)
    throw new TypeError("P05 stop config is malformed");
  return config;
}

export function createP05StopTracker({config,initialMet=0,startedAt=Date.now(),now=Date.now}={}){
  validateP05StopConfig(config);
  if(!Number.isSafeInteger(initialMet)||initialMet<0||!Number.isFinite(startedAt)||typeof now!=="function")
    throw new TypeError("P05 stop tracker inputs are malformed");
  const counts=[initialMet],maxMs=config.maxMinutes*60_000;
  let rounds=0,latestMet=initialMet,stopped=null;
  const elapsed=()=>Math.max(0,now()-startedAt);
  const timeStop=()=>{
    if(stopped)return stopped;
    const elapsedMs=elapsed();
    if(elapsedMs>=maxMs)stopped={reason:"time",met:latestMet,startMet:initialMet,newMet:latestMet-initialMet,rounds,windowRounds:config.windowRounds,elapsedMs};
    return stopped;
  };
  return {
    checkTime(){return timeStop();},
    record(met,completedRounds=1){
      if(!Number.isSafeInteger(met)||met<0||!Number.isSafeInteger(completedRounds)||completedRounds<0)
        throw new TypeError("P05 stop observation is malformed");
      latestMet=met;
      if(timeStop())return stopped;
      for(let index=0;index<completedRounds;index++){counts.push(met);rounds++;}
      if(rounds>=config.windowRounds){
        const startMet=counts[counts.length-config.windowRounds-1],newMet=met-startMet;
        if(newMet<config.minNewMetBeats)stopped={reason:"plateau",met,startMet,newMet,rounds,windowRounds:config.windowRounds,elapsedMs:elapsed()};
      }
      return stopped;
    }
  };
}

export function buildP05PrefilterUnit(context,pair,rejection){
  const requirement=pair.requirement,checkContext=buildCandidateCheckContext({requirement,rubric:context.policy?.relevanceRubric||context.profile?.relevanceRubric||requirement.relevanceRubric,adjudicationReceipt:requirement.adjudicationReceipt||null});
  const reason=`${rejection.code}: ${rejection.reason}`;
  const check=runCandidateChecks({candidate:pair.candidate,requirement,checkContext,capabilitySnapshot:context.capabilitySnapshot,mediaProbe:{status:"REJECT",reason}});
  check.decision="REJECT";
  return {status:"COMPLETE",cause:{code:rejection.code,reason:rejection.reason},reviewed:{check,checkContext,checkedCandidate:pair.candidate,materialization:null}};
}
export async function produceP05(context){
  const pausePending=()=>!p05DispatchAllowed(context.root,budget,true);
  const pauseAtBoundary=()=>{const error=stagePauseError(context.root);if(error)throw error;};
  const candidateSet=readPArtifact({context,stageId:"P04",role:"candidates",schema:"PipelineArtifactSetV1"});
  const optionSet=readPArtifact({context,stageId:"P04",role:"motion-options",schema:"PipelineArtifactSetV1"});
  const p04QueryLedger=readPArtifact({context,stageId:"P04",role:"query-ledger",schema:"PipelineArtifactSetV1"});
  const p04CandidateLedger=readPArtifact({context,stageId:"P04",role:"candidate-ledger",schema:"PipelineArtifactSetV1"});
  // W707: catalogue dates for the record-era gate. A P04 receipt from before W707 has none: era terms then stay UNKNOWN.
  const recordEvidence=new Map();try{for(const row of readPArtifact({context,stageId:"P04",role:"record-evidence",schema:"RecordEvidenceSetV1"}).items)recordEvidence.set(row.candidateId,row);}catch(error){if(!/lacks output role record-evidence/.test(String(error?.message)))throw error;}
  const requirements=readPArtifact({context,stageId:"P03",role:"opportunities",schema:"PipelineArtifactSetV1"}).items;
  const reqById=new Map(requirements.map(row=>[requirementId(row),row]));
  const candidateRecords=structuredClone(candidateSet.items),candidateById=new Map(candidateRecords.map(row=>[row.candidateId,row]));
  const queryLedger=structuredClone(p04QueryLedger.items),candidateLedger=structuredClone(p04CandidateLedger.items),optionLedgers=structuredClone(optionSet.items);
  const optionLedgerById=new Map(optionLedgers.map(row=>[row.requirementId,row]));
  const pairs=new Map();for(const ledger of optionSet.items)for(const option of ledger.options){const key=`${option.candidateId}\0${ledger.requirementId}`;pairs.set(key,{candidate:candidateById.get(option.candidateId),requirement:reqById.get(ledger.requirementId),dispatched:false});}
  const checks=[],contexts=[],measuredCandidates=new Map(),lunaCalls=[],observations=[],reviews=[];
  const sourceMaterializations=structuredClone(readPArtifact({context,stageId:"P04",role:"source-materializations",schema:"AssetMaterializationManifestV1"}));
  const config=loadP05DemandConfig(context.root);config.memory=readP05DemandMemory(context.root);
  validateP05PrefilterConfig(config.prefilter);
  if(typeof config.searchAhead?.enabled!=="boolean"||!Number.isSafeInteger(config.searchAhead?.maxInFlight)||config.searchAhead.maxInFlight<1||config.searchAhead.enabled&&config.searchAhead.maxInFlight!==1)throw new TypeError("P05 search-ahead config is malformed");
  validateP05StopConfig(config.stop);
  const wall=JSON.parse(fs.readFileSync(path.join(context.root,"build/config/duration_budgets.json"),"utf8")).stages?.P05?.budgetMs;
  if(!Number.isSafeInteger(wall)||wall<1)throw new TypeError("P05 wall budget is missing");
  const finished=new Map();
  const profile=context.profile||context.channelProfile;
  if(!profile?.channelId&&!profile?.channel_id)throw Object.assign(new Error("P05 channel identity is missing"),{code:"MISSING_FIELD"});
  const targets=loadChannelTargetLock({root:context.root,profile}).targets;
  const budget=createP05WallBudget({root:context.root,runId:context.runId,inputHashes:{candidates:`sha256:${sha(candidateSet.items)}`,options:`sha256:${sha(optionSet.items)}`,requirements:`sha256:${sha(requirements)}`,demandConfig:`sha256:${sha(config)}`,targetLock:`sha256:${sha(targets)}`,durationBudget:`sha256:${sha(wall)}`},budgetMs:wall,clock:context.services?.p05WallClock||Date.now});
  // W567: judge calls and requirement groups have their own configured concurrency (no Luna accounts in P05). W718: the judge
  // route is p05-gemini-judge (shared admission paces Gemini); the Haiku fallback inside the judge keeps p05-claude-judge.
  const hostLimit=createP05Limiter(config,{mode:"materialize"}),routeLimit=createP05Limiter(config,{mode:"judge"}),groupLimit=createP05Limiter(config,{mode:"groups"});
  const judgementCache=createP05JudgementCache({root:context.root,episode:context.episode}),batchJudge=createP05ClaudeBatchJudge({context,cache:judgementCache,haikuConcurrency:config.modelRouteConcurrency["p05-claude-judge"]});
  const candidateGate=createP05CandidateGate();
  const cascade=config.cascade||{enabled:false},cascadeWindows=new Map();
  let embeddingCache=null;
  let embeddingRuntimePromise=null;
  const getEmbeddingRuntime=async()=>{
    if(context.services?.p05EmbeddingRuntime)return context.services.p05EmbeddingRuntime;
    if(!embeddingRuntimePromise)embeddingRuntimePromise=createP05EmbeddingRuntime({root:context.root,modelId:cascade.modelId,revision:cascade.modelRevision,device:"auto",dtype:cascade.dtype||"q8"}).catch(error=>{error.code=error.code||"P05_EMBEDDING_UNAVAILABLE";throw error;});
    return embeddingRuntimePromise;
  };
  const rankAvailablePairs=async()=>{
    if(!cascade.enabled)return;
    const unranked=[...pairs.values()].filter(pair=>!pair.dispatched&&!pair.p05EmbeddingReady&&!pair.p05WarmVerdict);
    if(!unranked.length)return;
    const runtime=await getEmbeddingRuntime();
    if(!embeddingCache)embeddingCache=createP05EmbeddingCache({root:context.root,modelId:cascade.modelId,revision:cascade.modelRevision,dtype:runtime.dtype||cascade.dtype||"auto"});
    try{await rankP05Pairs(unranked,{root:context.root,runtime,cache:embeddingCache,previewResolver:context.services?.p05PreviewResolver,imageBatchSize:cascade.imageBatchSize||8,textBatchSize:cascade.textBatchSize||32});}
    catch(error){error.code=error.code||"P05_EMBEDDING_FAILED";throw error;}
    for(const pair of unranked)pair.p05EmbeddingReady=true;
  };
  const warmIndex=config.warmIndex?.enabled?createP05WarmIndex({root:context.root,judgePolicy:config.warmIndex.judgePolicy}):null;
  if(warmIndex)warmIndex.load();
  const refreshWarmMatches=()=>{if(!warmIndex)return;for(const pair of pairs.values())if(!pair.p05WarmChecked){pair.p05WarmChecked=true;pair.p05WarmVerdict=warmIndex.lookup(pair.candidate,pair.requirement);}};
  for(const pair of pairs.values())if(!pair.candidate||!pair.requirement)throw Object.assign(new Error("P04 option references a missing candidate or P03 requirement"),{code:"STALE_CHECKPOINT"});
  const queues=new Map(requirements.map(row=>[row.opportunityId,[]]));
  for(const pair of pairs.values())queues.get(pair.requirement.opportunityId).push(pair);
  // Fair-use admitted on relevance (credited_excerpt_policy admission "relevance") is ordered and dispatched with open licences.
  const fallbackOnly=fairUseFallbackOnlyAt(context.root);
  // W710 part B: sections and coverage classes decide when a beat needs no more judging (designed beats never search footage).
  const coverage=buildCoverageSections(requirements);
  for(const [id,rows] of queues)queues.set(id,orderP05Options(rows,{capabilities:context.capabilitySnapshot,targets,metadataBands:config.metadataBands,fallbackLast:fallbackOnly}));
  let reused=0,checked=0,contentDeferred=0,transportRequeued=0,transportDeferred=0,capabilityDeferred=0,checkOutcomes=0,rounds=0,roundsAwaitingJudgement=0,searchSteps=0,newCandidates=0,shared=0;
  const stats=new Map(),attempted=new Set();attempted.seedCounts=new Map();attempted.roundCounts=new Map();
  // Options are re-ranked by measured provider yield as judgements land (p05_demand.json yieldTiers; untested providers sit at the prior).
  const orderOptions=()=>({...{capabilities:context.capabilitySnapshot,targets,metadataBands:config.metadataBands,fallbackLast:fallbackOnly},yieldTiers:config.yieldTiers?.floors,yieldOf:(candidate,requirement)=>measuredAcceptRate(stats,candidate.providerId,contentClassForRequirement(requirement),{prior:config.replenish?.priorAcceptRate||0,weight:config.replenish?.priorWeight||0})});
  let searchPlan=null,searchStages=null,planRowByVariant=new Map();const fetchedRequests=new Set();
  const poolConfig=config.pool||{},poolEnabled=poolConfig.enabled===true;
  const fetchKey=(id,providerId,queryVariantId,page)=>{const row=planRowByVariant.get(`${id}\0${providerId}\0${queryVariantId}`),query=row?.queryVariant||row;if(!row)return null;return `${providerId}\0${sha(row.resolvedRequest?.nativeQuery||{query:query.query,filters:query.filters||[]})}\0${page}`;};
  const addRateEvidence=(pair,unit)=>{if(unit.status==="DEFERRED")return;const contentClass=contentClassForRequirement(pair.requirement),key=`${pair.candidate.providerId}\0${contentClass}`,row=stats.get(key)||{reviewed:0,accepted:0};row.reviewed++;if(unit.reviewed?.check?.decision==="ELIGIBLE_FOR_EDITORIAL_REVIEW")row.accepted++;stats.set(key,row);};
  const frontierForAccepted=()=>{
    const acceptedCandidatesLedger=new Map(),acceptedQueries=new Map(),acceptedRecords=new Map();
    for(const [id,entries] of finished)for(const entry of entries){
      if(entry.unit.status!=="COMPLETE"||entry.unit.reviewed?.check?.decision!=="ELIGIBLE_FOR_EDITORIAL_REVIEW")continue;
      const candidate=entry.pair.candidate,sourceRow=candidateLedger.find(row=>row.status==="completed"&&row.providerId===candidate.providerId&&(row.candidateIds||[]).includes(candidate.candidateId));
      if(!sourceRow)continue;
      const sourceQuery=queryLedger.find(row=>row.status==="completed"&&row.requirementId===sourceRow.requirementId&&row.providerId===sourceRow.providerId&&row.queryVariantId===sourceRow.queryVariantId&&row.pageKey===sourceRow.pageKey);
      if(!sourceQuery)continue;
      const candidateRow={...sourceRow,requirementId:id};acceptedCandidatesLedger.set(`${id}\0${candidateRow.providerId}\0${candidateRow.queryVariantId}\0${candidateRow.pageKey}\0${candidateRow.cursor}\0${candidateRow.candidateIds.join("|")}`,candidateRow);const query={...sourceQuery,requirementId:id};acceptedQueries.set(`${id}\0${query.providerId}\0${query.queryVariantId}\0${query.pageKey}`,query);acceptedRecords.set(`${candidate.providerId}\0${candidate.candidateId}`,candidate);
    }
    return {runId:context.runId,queryLedger:[...acceptedQueries.values()],candidateLedger:[...acceptedCandidatesLedger.values()],candidateRecords:[...acceptedRecords.values()]};
  };
  const shareAccepted=async(pair,check)=>{
    if(check?.decision!=="ELIGIBLE_FOR_EDITORIAL_REVIEW"||!config.replenish?.shareMaxBeats)return;
    // Shared offers use each beat's own state: a section-covered context beat still gets the section's accepted shots judged for it
    // (already downloaded, one judgement) so P07 has a per-beat option until the hold-or-cut allocation pass (W710 D) places spans.
    const states=requirements.map(row=>acceptedState(requirementNeed(row,config.memory||{decisions:[]},config),finished.get(requirementId(row))||[]));
    const stateById=new Map(states.map(row=>[row.requirementId,row]));let offered=0;
    // W712 (W711 item 7): the section's own context beats are offered first and outside the shareMaxBeats cap (a section is at most
    // 45 s of narration); the cap still bounds sharing to other sections. EP001 P06 2026-10-23: 23 context beats in sections holding
    // accepted footage were never offered a section shot because the episode-wide cap of 3 was spent elsewhere.
    const homeSection=coverage.sectionOf.get(requirementId(pair.requirement))?.sectionId;
    const sibling=target=>Boolean(homeSection)&&coverage.sectionOf.get(requirementId(target))?.sectionId===homeSection&&coverageClassOf(target)==="context";
    for(const target of [...requirements.filter(sibling),...requirements.filter(target=>!sibling(target))]){
      const targetId=requirementId(target),key=`${pair.candidate.candidateId}\0${targetId}`,inSection=sibling(target);
      if(!inSection&&offered>=config.replenish.shareMaxBeats)break;
      if(targetId===requirementId(pair.requirement)||stateById.get(targetId)?.met||pairs.has(key)||(!inSection&&!anchorOverlap(pair.requirement,target)))continue;
      const sourceCandidateRow=candidateLedger.find(row=>row.requirementId===requirementId(pair.requirement)&&row.providerId===pair.candidate.providerId&&(row.candidateIds||[]).includes(pair.candidate.candidateId)&&row.status==="completed");
      if(!sourceCandidateRow)continue;
      const sourceQueryRow=queryLedger.find(row=>row.requirementId===sourceCandidateRow.requirementId&&row.providerId===sourceCandidateRow.providerId&&row.queryVariantId===sourceCandidateRow.queryVariantId&&row.pageKey===sourceCandidateRow.pageKey&&row.status==="completed");
      if(!sourceQueryRow||!candidateFitsRequirement(pair.candidate,target,sourceQueryRow.mediaType))continue;
      const frontier={runId:context.runId,queryLedger:[{...sourceQueryRow,requirementId:targetId}],candidateLedger:[{...sourceCandidateRow,requirementId:targetId}],candidateRecords:[pair.candidate]};
      const discovered=discoverMotionOptions({requirements:[target],providerFrontier:frontier,channelProfile:profile,capabilitySnapshot:context.capabilitySnapshot});
      const option=discovered.motionOptionLedgers[0]?.options.find(row=>row.candidateId===pair.candidate.candidateId);if(!option)continue;
      let ledger=optionLedgerById.get(targetId);if(!ledger){ledger={runId:context.runId,requirementId:targetId,options:[]};optionLedgers.push(ledger);optionLedgerById.set(targetId,ledger);}
      if(ledger.options.some(row=>row.candidateId===option.candidateId))continue;
      ledger.options.push(option);const sharedPair={candidate:pair.candidate,requirement:target,dispatched:false,shared:true};pairs.set(key,sharedPair);
      const queue=queues.get(targetId)||[];queue.unshift(sharedPair);queues.set(targetId,queueOrder(queue,orderOptions()));
      shared++;if(!inSection)offered++;
    }
  };
  const record=async(pair,unit)=>{
    checkOutcomes++;if(unit.status==="DEFERRED"&&unit.cause?.code==="CAPABILITY_UNAVAILABLE")capabilityDeferred++;
    // W725 (EP001 P05 2026-10-24: 1,369 pairs ended the run deferred after two quick retries, ~340 of them on Gemini 503 overload
    // that clears within minutes; 174 NARA pairs retried a permanent 403 2,445 times): transient causes back off exponentially up to
    // p05_demand.json transportRetry.maxRequeues; a permanent HTTP status is not retried inside the run (the next run retries it).
    const retry=config.transportRetry||{},permanent=new Set(retry.permanentHttpStatuses||[]);
    if(unit.status==="DEFERRED"&&!candidateContentCodes.has(unit.cause?.code)&&!permanent.has(unit.cause?.httpStatus)&&(pair.deferAttempts||0)<(retry.maxRequeues??2)){const attempt=pair.deferAttempts||0;pair.deferAttempts=attempt+1;pair.dispatched=false;pair.notBefore=Math.max(Date.now()+Math.min(retry.maxDelayMs??30000,(retry.baseDelayMs??30000)*2**attempt),Date.parse(unit.cause?.nextEligibleAt||"")||0);transportRequeued++;return;}
    if(unit.status==="DEFERRED")transportDeferred++;
    addRateEvidence(pair,unit);
    checked++;if(unit.reused)reused++;if(unit.status==="DEFERRED"&&candidateContentCodes.has(unit.cause?.code))contentDeferred++;
    const list=finished.get(pair.requirement.opportunityId)||[];list.push({pair,unit});finished.set(pair.requirement.opportunityId,list);
    const reviewed=unit.reviewed;
    seedLog(pair.candidate,reviewed?.check?.visualAssessment?.caption);
    if(reviewed.materialization?.asset)mergeMaterialization(sourceMaterializations.assets,reviewed.materialization.asset);
    if(reviewed.fairUseDenied||unit.status==="DEFERRED"||closedBeforeContent(unit)){reviewed.check.candidateHash=sha(pair.candidate);checks.push(reviewed.check);if(reviewed.checkContext&&!contexts.some(row=>row.requirement.opportunityId===reviewed.checkContext.requirement.opportunityId&&row.contextHash===reviewed.checkContext.contextHash))contexts.push(reviewed.checkContext);return;}
    let measured=pair.candidate;if(reviewed.checkedCandidate){measured={...pair.candidate,contentHash:reviewed.checkedCandidate.contentHash,technical:reviewed.checkedCandidate.technical,fieldStates:reviewed.checkedCandidate.fieldStates,...(reviewed.checkedCandidate.perceptualFingerprint?{perceptualFingerprint:reviewed.checkedCandidate.perceptualFingerprint}:{})};const prior=measuredCandidates.get(measured.candidateId);if(prior&&(prior.contentHash!==measured.contentHash||sha(prior.technical)!==sha(measured.technical)||sha(prior.perceptualFingerprint||null)!==sha(measured.perceptualFingerprint||null)))throw Object.assign(new Error(`candidate ${measured.candidateId} produced conflicting measured technical evidence`),{code:"STALE_CHECKPOINT"});measuredCandidates.set(measured.candidateId,measured);}reviewed.check.candidateHash=sha(measured);if(reviewed.check.checkedPair)reviewed.check.checkedPair.check.candidateHash=reviewed.check.candidateHash;checks.push(reviewed.check);const judgeReceipt=reviewed.relevanceReceipt?{...reviewed.relevanceReceipt,candidateHash:`sha256:${reviewed.check.candidateHash}`}:null;if(judgeReceipt)lunaCalls.push(judgeReceipt);if(!contexts.some(row=>row.requirement.opportunityId===reviewed.checkContext.requirement.opportunityId&&row.contextHash===reviewed.checkContext.contextHash))contexts.push(reviewed.checkContext);
    const checkedPair=reviewed.check.checkedPair;if(!checkedPair?.sourceContentSha256||!checkedPair?.pairViewSha256)throw Object.assign(new Error("P05 attempted pair lacks source-content and pair-view identities"),{code:"SCHEMA_MISMATCH"});
    const observation={observationId:`p05-observation-${checkedPair.pairViewSha256}`,candidateId:measured.candidateId,requirementId:pair.requirement.opportunityId,sourceContentSha256:checkedPair.sourceContentSha256,pairViewSha256:checkedPair.pairViewSha256,measuredTechnical:reviewed.check.checks.find(row=>row.type==="technical")||null,relevance:reviewed.check.checkedPair.score||null,scoredBy:judgeReceipt?.envelope?.selectedModel||"local-candidate-checks",relevanceReceiptHash:judgeReceipt?sha(judgeReceipt):null};
    const reviewerReceipt={reviewId:`p05-review-${checkedPair.pairViewSha256}`,candidateId:measured.candidateId,requirementId:pair.requirement.opportunityId,sourceContentSha256:checkedPair.sourceContentSha256,pairViewSha256:checkedPair.pairViewSha256,checkHash:sha(reviewed.check),reviewerId:"p05-rubric-checks-v1",decision:reviewed.check.decision,recordedAt:new Date().toISOString()};
    observations.push(observation);reviews.push(reviewerReceipt);
    await shareAccepted(pair,reviewed.check);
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
      const dispatchVisual=async args=>{
        const pair=rows.find(row=>row.candidate.candidateId===args.candidate?.candidateId),cached=pair?.p05WarmVerdict;
        if(!cached)return coordinator.judge(args);
        const verdict=cached.verdict,grade=verdict.grade;
        if(!["IDEAL","SUBSTITUTE","GENERIC","REJECT"].includes(grade)||!Number.isFinite(verdict.score)||!Array.isArray(verdict.flags))return coordinator.judge(args);
        return {schemaVersion:"VisualAssessmentV1",verdict:grade==="IDEAL"?"MATCH":grade==="REJECT"?"MISMATCH":"PARTIAL",score:verdict.score,caption:String(verdict.caption||"").slice(0,160),shotScale:null,violated:grade==="REJECT"?[...verdict.flags,String(verdict.caption||"prior verified rejection")]:[],imageSha256:args.sheet.sha256,model:verdict.model,requestId:null,grade,flags:[...verdict.flags],judgementKey:args.judgementKey,...(verdict.protectedContextAssessment?{protectedContextAssessment:verdict.protectedContextAssessment}:{})};
      };
      const pairContext={...context,services:{...context.services,p05ClaudeVisualDispatch:dispatchVisual,p05ClaudeRelease:pair=>coordinator.complete(pair),p05JudgementCache:judgementCache,p05RecordEvidence:recordEvidence,p05MaterializationGate:(candidate,run)=>candidateGate(candidate,()=>hostLimit(candidate,run))}};
      const pairResults=await Promise.allSettled(rows.map(async pair=>{
        if(pausePending()){pair.dispatched=false;coordinator.complete(pair);return;}
        if(!replay&&budget.expired()){pair.dispatched=false;coordinator.complete(pair);return;}
        const fairUse=isFallbackRightsBasis(pair.candidate.rights?.license)?buildFairUseAdmission({root:context.root,candidate:pair.candidate,requirement:pair.requirement,openEligibleCandidateIds:openEligibleCandidateIds({checks,candidatesById:candidateById,requirementId:pair.requirement.opportunityId})}):null;
        try{const unit=await runP05CandidatePrefiltered({candidate:pair.candidate,config:config.prefilter,
          onReject:rejection=>buildP05PrefilterUnit(context,pair,rejection),
          onCandidate:()=>checkpointPair(pairContext,pair,fairUse)});results.set(pair,unit);}finally{coordinator.complete(pair);}
      }));
      const failed=pairResults.find(row=>row.status==="rejected");if(failed)throw failed.reason;
    })));
    const failed=groupResults.find(row=>row.status==="rejected");if(failed)throw failed.reason;
    for(const pair of wave)if(results.has(pair))await record(pair,results.get(pair));
    budget.save();
    pauseAtBoundary();
  };
  // W679 design: a beat whose queue holds no unreviewed option gets its next search step immediately (not after every other beat's
  // queue is exhausted); the final empty-wave call replenishes every open beat.
  const starved=id=>!(queues.get(id)||[]).some(pair=>!pair.dispatched&&(!fallbackOnly||!isFallbackRightsBasis(pair.candidate.rights?.license)));
  const replenish=async({starvedOnly=false,excludeRequirementIds=new Set()}={})=>{
    pauseAtBoundary();if(!p05DispatchAllowed(context.root,budget)||budget.expired())return false;
    if(!searchPlan){
      const planSearch=context.services?.p05SearchPlan??planProviderSearch;
      searchPlan=await planSearch({context,requirements});
      const capabilities=JSON.parse(fs.readFileSync(path.join(context.root,"build/config/provider_capabilities.json"),"utf8"));
      searchStages=orderDemandQueries(requirements,searchPlan.queryRows,capabilities,loadP04DemandConfig(context.root));
      planRowByVariant=new Map(searchPlan.queryRows.map(row=>{const query=row?.queryVariant||row;return [`${query.requirementId}\0${query.providerId}\0${query.variantId}`,row];}));
      const pagesByQuery=new Map();
      for(const stage of searchStages)for(const value of stage.queries||[]){const query=value?.queryVariant||value,key=`${query.requirementId}\0${query.providerId}\0${query.variantId}`,pages=pagesByQuery.get(key)||new Set();pages.add(stage.page);pagesByQuery.set(key,pages);}
      const ledgerByQuery=new Map();
      for(const row of p04QueryLedger.items){const key=`${row.requirementId}\0${row.providerId}\0${row.queryVariantId}`;if(!pagesByQuery.has(key))continue;const rows=ledgerByQuery.get(key)||[];rows.push(row);ledgerByQuery.set(key,rows);}
      for(const [key,rows] of ledgerByQuery){
        const pages=[...pagesByQuery.get(key)].sort((a,b)=>a-b),remaining=[...rows];let cursor=null,pageIndex=0;
        while(remaining.length&&pageIndex<pages.length){let rowIndex=remaining.findIndex(row=>row.cursor===cursor);if(rowIndex<0)rowIndex=0;const [row]=remaining.splice(rowIndex,1),page=pages[pageIndex++];
          const requirementId=row.requirementId,attemptKey=`${requirementId}\0${row.providerId}\0${row.queryVariantId}\0${page}`;
          if(!attempted.has(attemptKey)){attempted.add(attemptKey);attempted.seedCounts.set(requirementId,(attempted.seedCounts.get(requirementId)||0)+1);}
          if(poolEnabled&&row.status==="completed"){const fetched=fetchKey(requirementId,row.providerId,row.queryVariantId,page);if(fetched)fetchedRequests.add(fetched);}
          cursor=row.nextCursor;
        }
      }
    }
    const states=p05CoverageStates(requirements,finished,config,coverage);
    const acceptedFrontier=frontierForAccepted(),mix=projectP04VisualMix(requirements,acceptedFrontier,targets);
    const openStates=states.filter(state=>!excludeRequirementIds.has(state.requirementId)&&!state.closed&&!cascadeWindows.get(state.requirementId)?.blocked&&(!state.met||mixPriority(reqById.get(state.requirementId),state,mix)>0)&&(!starvedOnly||starved(state.requirementId)));
    if(!openStates.length)return false;
    const attemptedCount=new Map();for(const key of attempted){const id=key.split("\0",1)[0];attemptedCount.set(id,(attemptedCount.get(id)||0)+1);}
    const order=orderOpenBeats({states:openStates,requirementsById:reqById,mix,attemptedCount,finished});
    const orderedStages=orderMixDrivenStages(searchStages,requirements,states,mix);
    const plannedSteps=nextSearchSteps({order,stages:orderedStages,attempted,stats,contentClassOf:id=>contentClassForRequirement(reqById.get(id)),config});
    if(!plannedSteps.length)return false;
    // W742: a provider request another beat already sent is not sent again - its results are in the bin, and placement offers the bin
    // to every beat (EP001 2026-10-25: "hoover dam" was sent to DPLA 91 times, once per beat). It counts as asked for coverage (W741).
    const steps=[];let pooledNow=0;
    for(const step of plannedSteps){const key=poolEnabled?fetchKey(step.requirementId,step.providerId,step.queryVariantId,step.page):null;if(key&&fetchedRequests.has(key)){attempted.add(`${step.requirementId}\0${step.providerId}\0${step.queryVariantId}\0${step.page}`);pooledNow++;continue;}if(key){fetchedRequests.add(key);step.fetchKey=key;}steps.push(step);}
    poolStats.pooledSteps+=pooledNow;
    if(!steps.length)return pooledNow>0;
    pauseAtBoundary();if(!p05DispatchAllowed(context.root,budget)||budget.expired())return false;
    for(const step of steps)attempted.add(`${step.requirementId}\0${step.providerId}\0${step.queryVariantId}\0${step.page}`);
    for(const id of new Set(steps.map(step=>step.requirementId)))attempted.roundCounts.set(id,(attempted.roundCounts.get(id)||0)+1);
    searchSteps+=steps.length;rounds++;
    const allow=new Set(steps.map(step=>`${step.requirementId}\0${step.providerId}\0${step.queryVariantId}`));
    const dispatchSearch=context.services?.p05SearchDispatch??dispatchProviderSearch;
    let result;
    try{
      // One query can be stepped at two pages in a round; the frontier pages by pagesPerQuery and refuses a repeated query
      // identity (EP001 P05 SCHEMA_MISMATCH "duplicate query variant identity", 2026-10-22), so each query is sent once.
      const queries=[...new Map(steps.map(step=>{const query=step.query?.queryVariant||step.query;return [`${query.requirementId} ${query.providerId} ${query.canonicalKey}`,step.query];})).values()];
      result=await dispatchSearch({context,plan:searchPlan,queries,pagesPerQuery:Math.max(...steps.map(step=>step.page)),allowQuery:value=>{const query=value?.queryVariant||value;return allow.has(`${query.requirementId}\0${query.providerId}\0${query.variantId}`)&&p05DispatchAllowed(context.root,budget);}});
    }catch(error){budget.save();throw error;}
    budget.save();pauseAtBoundary();
    for(const step of steps)if(step.fetchKey&&!(result?.queryLedger||[]).some(row=>row.status==="completed"&&row.requirementId===step.requirementId&&row.providerId===step.providerId&&row.queryVariantId===step.queryVariantId))fetchedRequests.delete(step.fetchKey);
    const incomingQueries=result?.queryLedger||[],incomingCandidatesLedger=result?.candidateLedger||[],incomingRecords=(result?.candidateRecords||[]).map(reprojectCandidateRights);
    for(const row of result?.recordEvidence||[])if(!recordEvidence.has(row.candidateId))recordEvidence.set(row.candidateId,row);
    mergeLedgerRows(queryLedger,incomingQueries,row=>`${row.requirementId}\0${row.providerId}\0${row.queryVariantId}\0${row.pageKey}`,"P05 query-ledger row");
    mergeLedgerRows(candidateLedger,incomingCandidatesLedger,row=>row.edgeKey||`${row.requirementId}\0${row.providerId}\0${row.queryVariantId}\0${row.pageKey}\0${row.cursor}\0${(row.candidateIds||[]).join("|")}`,"P05 candidate-ledger row");
    const recordIndex=new Map(candidateRecords.map((row,index)=>[row.candidateId,index]));
    for(const candidate of incomingRecords){const index=recordIndex.get(candidate.candidateId);if(index!==undefined){if(!sameAsset(candidateRecords[index],candidate))console.error(`P05_CANDIDATE_CONFLICT ${candidate.candidateId} kept the reviewed record; the provider now describes a different asset under the same id`);}else{recordIndex.set(candidate.candidateId,candidateRecords.length);candidateRecords.push(candidate);candidateById.set(candidate.candidateId,candidate);newCandidates++;}}
    const touchedIds=[...new Set(steps.map(step=>step.requirementId))],touched=touchedIds.map(id=>reqById.get(id)).filter(Boolean);
    const usableQueries=incomingQueries.filter(row=>row.status==="completed"),completedPages=new Set(usableQueries.map(row=>`${row.requirementId}\0${row.providerId}\0${row.queryVariantId}\0${row.pageKey}`));
    const usableCandidateRows=incomingCandidatesLedger.filter(row=>row.status==="completed"&&completedPages.has(`${row.requirementId}\0${row.providerId}\0${row.queryVariantId}\0${row.pageKey}`));
    if(touched.length&&usableQueries.length&&usableCandidateRows.length&&incomingRecords.length){
      const frontier={runId:context.runId,queryLedger:usableQueries,candidateLedger:usableCandidateRows,candidateRecords:[...new Map(incomingRecords.map(row=>[`${row.providerId}\0${row.candidateId}`,row])).values()]};
      const discovered=discoverMotionOptions({requirements:touched,providerFrontier:frontier,channelProfile:profile,capabilitySnapshot:context.capabilitySnapshot});
      const memoryContext={memory:config.memory,episodeId:context.episode,subjectByRequirement:new Map(touched.map(row=>[requirementId(row),row.visualPlan?.subject||row.visualPlan?.idealShot||null]))};
      const shortlisted=shortlistMotionOptions(discovered.motionOptionLedgers,frontier.candidateRecords,memoryContext);
      for(const ledger of shortlisted){
        let target=optionLedgerById.get(ledger.requirementId);if(!target){target={runId:context.runId,requirementId:ledger.requirementId,options:[]};optionLedgers.push(target);optionLedgerById.set(ledger.requirementId,target);}
        for(const option of ledger.options){if(target.options.some(row=>row.candidateId===option.candidateId))continue;target.options.push(option);const candidate=candidateById.get(option.candidateId),requirement=reqById.get(ledger.requirementId);if(!candidate||!requirement)throw Object.assign(new Error("replenished option references a missing candidate or requirement"),{code:"STALE_CHECKPOINT"});const key=`${option.candidateId}\0${ledger.requirementId}`;if(pairs.has(key))continue;const pair={candidate,requirement,dispatched:false};pairs.set(key,pair);const queue=queues.get(ledger.requirementId)||[];queue.push(pair);queues.set(ledger.requirementId,queueOrder(queue,orderOptions()));}
      }
    }
    roundsAwaitingJudgement++;
    return true;
  };
  // W742 pool-first (lib/p05_pool.mjs; user 2026-10-25 "gather all relevant media and THEN place into beats"): every asset in the bin is
  // logged once, an editor pass places logged assets on open beats from the WHOLE bin a coverage section at a time, the pair judge
  // verifies only those placements, and search runs only for beats the bin cannot fill. EP001 P05 2026-10-25: 4,603 candidates, 1,643
  // judged, 114 of 379 beats never had a candidate checked, because a beat only saw its own search results.
  const poolStats={cachedLogs:0,seeded:0,logged:0,logCalls:0,logFailures:0,placementCalls:0,placementFailures:0,proposed:0,placedPairs:0,pooledSteps:0,lunaCalls:0,lunaFallbacks:0};
  const assetLogs=createAssetLogStore({root:context.root,episode:context.episode}),logByCandidate=new Map(),logAttempts=new Map(),placedAt=new Map();
  if(poolEnabled)for(const name of ["logBatchSize","logConcurrency","placementConcurrency","logMaxPreviewBytes","maxPlacementsPerBeat","beatsPerPlacement","prefilterPerBeat","candidatesPerPlacement","proposalsPerBeat"])if(!Number.isSafeInteger(poolConfig[name])||poolConfig[name]<1)throw new TypeError(`P05 pool config ${name} is malformed`);
  const previewOf=candidate=>candidate?.fieldStates?.thumbnailUrl==="VALUE"&&/^https?:\/\//i.test(String(candidate.thumbnailUrl||""))?String(candidate.thumbnailUrl).replace(/^http:\/\//i,"https://"):null;
  const poolEligible=candidate=>candidate?.rights?.status==="KNOWN"&&!["audio","music","sfx"].includes(String(candidate.mediaType||""));
  function seedLog(candidate,caption){if(!poolEnabled||!candidate||logByCandidate.has(candidate.candidateId))return;const log=logFromJudgeCaption(caption);if(log){logByCandidate.set(candidate.candidateId,log);poolStats.seeded++;}}
  if(poolEnabled)for(const candidate of candidateRecords){const row=assetLogs.read(assetLogKey(candidate,previewOf(candidate)));if(row){logByCandidate.set(candidate.candidateId,row.log);poolStats.cachedLogs++;}}
  const logGate=poolEnabled?createSemaphore(poolConfig.logConcurrency):null,placeGate=poolEnabled?createSemaphore(poolConfig.placementConcurrency):null;
  // W748 (user 2026-10-25: Luna first wherever P05 reviewed with the free Gemini keys): asset log and placement run on the Luna judge's
  // Codex slots (strict schema, previews attached as files); no eligible Codex account -> the declared Gemini route.
  const geminiPoolTask=(task,input)=>import("./lib/llm_client.mjs").then(module=>module.runLlmTask(context.root,task,input));
  const lunaPool=context.services?.p05PoolTransport?null:p05LunaJudgeSetup(context.root);
  const runPoolTask=async(task,input)=>{
    if(context.services?.p05PoolTransport)return context.services.p05PoolTransport(task,input);
    if(lunaPool){
      try{const answer=await lunaPool.transport({systemText:input.systemText,userText:input.userText,imageAttachments:(input.imageFiles||[]).map(file=>({path:file})),schema:strictAnswerSchema(input.responseJsonSchema),episode:context.episode,task:`${task}-luna`,reasoningEffort:lunaPool.config.poolReasoningEffort});
        poolStats.lunaCalls=(poolStats.lunaCalls||0)+1;return {text:answer.text,routeProvenance:{provider:"codex-subscription",model:lunaPool.config.model,requestId:answer.sessionId||null,accountId:answer.accountId||null}};}
      catch(error){if(error?.code==="SCHEMA_MISMATCH")throw error;poolStats.lunaFallbacks=(poolStats.lunaFallbacks||0)+1;}
    }
    const {imageFiles:_files,...geminiInput}=input;return geminiPoolTask(task,geminiInput);
  };
  const routeConfigError=error=>error?.code==="route-config-invalid"||error?.errorClass==="route-config-invalid";
  const fetchThumb=async candidate=>{
    const url=previewOf(candidate),work=path.resolve(context.root,"videos",context.episode,"_work",context.runId,"asset_log");fs.mkdirSync(work,{recursive:true});
    const file=path.join(work,`${crypto.createHash("sha256").update(`${candidate.candidateId}\0${url}`).digest("hex")}.img`);
    if(!fs.existsSync(file)){const downloader=context.services?.downloadMedia||(await import("./lib/p_production_media_services.mjs")).createProductionMediaServices({context}).downloadMedia;
      await hostLimit({...candidate,directUrl:url,sourceUrl:url},()=>downloader(url,`${file}.part`,{maxBytes:poolConfig.logMaxPreviewBytes,timeoutMs:60000,expectedKind:"image"}));fs.renameSync(`${file}.part`,file);}
    const bytes=fs.readFileSync(file),mimeType=imageMimeOf(bytes);if(!mimeType){fs.rmSync(file,{force:true});return null;}return {mimeType,base64:bytes.toString("base64"),file};
  };
  // One description per asset from its provider preview (batched); a failed fetch or answer is retried once in a later placement.
  const logAssets=async candidates=>{
    const todo=[...new Map(candidates.filter(candidate=>poolEligible(candidate)&&!logByCandidate.has(candidate.candidateId)&&previewOf(candidate)&&(logAttempts.get(candidate.candidateId)||0)<2).map(candidate=>[candidate.candidateId,candidate])).values()];
    const batches=[];for(let i=0;i<todo.length;i+=poolConfig.logBatchSize)batches.push(todo.slice(i,i+poolConfig.logBatchSize));
    await Promise.all(batches.map(batch=>logGate(async()=>{
      if(pausePending()||budget.expired())return;
      const items=[];for(const candidate of batch){logAttempts.set(candidate.candidateId,(logAttempts.get(candidate.candidateId)||0)+1);try{const image=await fetchThumb(candidate);if(image)items.push({candidate,...image});}catch{}}
      if(!items.length)return;
      const request=buildAssetLogRequest(items);let response=null;
      try{response=await runPoolTask(P05_ASSET_LOG_TASK,{episode:context.episode,systemText:request.systemText,userText:request.userText,media:request.media,imageFiles:items.map(item=>item.file),jsonMode:true,responseJsonSchema:P05_ASSET_LOG_SCHEMA,transmissionPurpose:"candidate-review",disableCache:true});}catch(error){if(routeConfigError(error))throw error;}
      if(routeConfigError(response))throw Object.assign(new Error(`P05 asset log route is invalid: ${response.reason||""}`),{code:"route-config-invalid"});
      poolStats.logCalls++;
      if(typeof response?.text!=="string"){poolStats.logFailures++;return;}
      parseAssetLogAnswer({text:response.text,count:items.length}).forEach((log,i)=>{if(!log)return;const candidate=items[i].candidate;fs.rmSync(items[i].file,{force:true});/* storage: a logged preview is not kept */logByCandidate.set(candidate.candidateId,log);assetLogs.write(assetLogKey(candidate,previewOf(candidate)),{candidateId:candidate.candidateId,log,requestId:response.routeProvenance?.requestId||null,loggedAt:new Date().toISOString()});poolStats.logged++;});
    })));
  };
  // A placed asset becomes a pair for the beat through its own search provenance (the shareAccepted rebinding), so P05 artifacts keep
  // one provider row behind every option.
  const bindPoolPair=(candidate,target,sourceRows)=>{
    const targetId=requirementId(target),key=`${candidate.candidateId}\0${targetId}`;if(pairs.has(key))return false;
    const sourceCandidateRow=sourceRows.get(candidate.candidateId);if(!sourceCandidateRow)return false;
    const sourceQueryRow=queryLedger.find(row=>row.requirementId===sourceCandidateRow.requirementId&&row.providerId===sourceCandidateRow.providerId&&row.queryVariantId===sourceCandidateRow.queryVariantId&&row.pageKey===sourceCandidateRow.pageKey&&row.status==="completed");
    if(!sourceQueryRow||!candidateFitsRequirement(candidate,target,sourceQueryRow.mediaType))return false;
    const discovered=discoverMotionOptions({requirements:[target],providerFrontier:{runId:context.runId,queryLedger:[{...sourceQueryRow,requirementId:targetId}],candidateLedger:[{...sourceCandidateRow,requirementId:targetId}],candidateRecords:[candidate]},channelProfile:profile,capabilitySnapshot:context.capabilitySnapshot});
    const option=discovered.motionOptionLedgers[0]?.options.find(row=>row.candidateId===candidate.candidateId);if(!option)return false;
    let ledger=optionLedgerById.get(targetId);if(!ledger){ledger={runId:context.runId,requirementId:targetId,options:[]};optionLedgers.push(ledger);optionLedgerById.set(targetId,ledger);}
    if(ledger.options.some(row=>row.candidateId===option.candidateId))return false;
    ledger.options.push(option);const pooledPair={candidate,requirement:target,dispatched:false,shared:true,pooled:true};pairs.set(key,pooledPair);
    const queue=queues.get(targetId)||[];queue.unshift(pooledPair);queues.set(targetId,queueOrder(queue,orderOptions()));return true;
  };
  // A beat is placed again only when the bin has grown since its last placement, at most maxPlacementsPerBeat times.
  const placeFromPool=async({starvedOnly=false,excludeRequirementIds=new Set()}={})=>{
    if(!poolEnabled||!p05DispatchAllowed(context.root,budget)||budget.expired())return false;
    const states=p05CoverageStates(requirements,finished,config,coverage),mix=projectP04VisualMix(requirements,frontierForAccepted(),targets);
    const bin=candidateRecords.filter(poolEligible),binSize=bin.length,byId=new Map(bin.map(candidate=>[candidate.candidateId,candidate]));
    const open=states.filter(state=>{if(excludeRequirementIds.has(state.requirementId)||state.closed||cascadeWindows.get(state.requirementId)?.blocked)return false;if(state.met&&!(mixPriority(reqById.get(state.requirementId),state,mix)>0))return false;if(starvedOnly&&!starved(state.requirementId))return false;const prior=placedAt.get(state.requirementId);return !prior||prior.binSize!==binSize&&prior.rounds<poolConfig.maxPlacementsPerBeat;});
    if(!open.length)return false;
    const index=buildPoolIndex(bin.map(candidate=>({candidateId:candidate.candidateId,mediaType:candidate.mediaType,text:candidateText(candidate,{evidence:recordEvidence.get(candidate.candidateId),log:logByCandidate.get(candidate.candidateId)})})));
    const pairedFor=new Map();for(const pair of pairs.values()){const id=requirementId(pair.requirement);if(!pairedFor.has(id))pairedFor.set(id,new Set());pairedFor.get(id).add(pair.candidate.candidateId);}
    const sourceRows=new Map();for(const row of candidateLedger)if(row.status==="completed")for(const id of row.candidateIds||[])if(!sourceRows.has(id))sourceRows.set(id,row);
    // Beats of one coverage section are placed together: an editor works a scene at a time, so shots spread and continue.
    const groups=new Map();for(const state of open){const sectionId=coverage.sectionOf.get(state.requirementId)?.sectionId||state.requirementId;if(!groups.has(sectionId))groups.set(sectionId,[]);groups.get(sectionId).push(state);}
    const batches=[];for(const rows of groups.values())for(let i=0;i<rows.length;i+=poolConfig.beatsPerPlacement)batches.push(rows.slice(i,i+poolConfig.beatsPerPlacement));
    let placed=0;
    await Promise.all(batches.map(batch=>placeGate(async()=>{
      if(pausePending()||budget.expired())return;
      const beats=batch.map(state=>({requirement:reqById.get(state.requirementId),wantsFootage:Number(state.footageNeeded)>Number(state.footage),exclude:pairedFor.get(state.requirementId)||new Set()}));
      for(const beat of beats){const id=requirementId(beat.requirement),prior=placedAt.get(id);placedAt.set(id,{rounds:(prior?.rounds||0)+1,binSize});}
      const ranked=new Map(beats.map(beat=>[requirementId(beat.requirement),rankPool({requirement:beat.requirement,index,exclude:beat.exclude,limit:poolConfig.prefilterPerBeat,wantsFootage:beat.wantsFootage})]));
      const scored=new Map();for(const rows of ranked.values())for(const row of rows)scored.set(row.candidateId,Math.max(scored.get(row.candidateId)||0,row.score));
      const chosen=[...scored].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).slice(0,poolConfig.candidatesPerPlacement).map(([id])=>byId.get(id)).filter(Boolean);
      if(!chosen.length)return;
      await logAssets(chosen);
      if(pausePending()||budget.expired())return;
      const assets=chosen.map(candidate=>({candidateId:candidate.candidateId,mediaType:candidate.mediaType,log:logByCandidate.get(candidate.candidateId)||null,name:candidateText(candidate,{evidence:recordEvidence.get(candidate.candidateId)}).slice(0,160)}));
      const request=buildPlacementRequest({beats,assets,perBeat:poolConfig.proposalsPerBeat});let response=null;
      try{response=await runPoolTask(P05_PLACEMENT_TASK,{episode:context.episode,systemText:request.systemText,userText:request.userText,jsonMode:true,responseJsonSchema:P05_PLACEMENT_SCHEMA,disableCache:true});}catch(error){if(routeConfigError(error))throw error;}
      if(routeConfigError(response))throw Object.assign(new Error(`P05 placement route is invalid: ${response.reason||""}`),{code:"route-config-invalid"});
      poolStats.placementCalls++;
      const parsed=typeof response?.text==="string"?parsePlacementAnswer({text:response.text,beats,assets,perBeat:poolConfig.proposalsPerBeat}):{ok:false};
      // No editor answer: the prefilter's best logged assets still go to the judge (it verifies every pair), so the bin keeps serving.
      if(!parsed.ok)poolStats.placementFailures++;
      for(const beat of beats){
        const id=requirementId(beat.requirement),ids=parsed.ok?parsed.placements.get(id)||[]:(ranked.get(id)||[]).map(row=>row.candidateId).filter(candidateId=>logByCandidate.has(candidateId)).slice(0,poolConfig.proposalsPerBeat);
        for(const candidateId of ids){poolStats.proposed++;const candidate=byId.get(candidateId);if(candidate&&bindPoolPair(candidate,beat.requirement,sourceRows)){placed++;poolStats.placedPairs++;}}
      }
    })));
    return placed>0;
  };
  let searchAheadAllowed=true;
  const searchAhead=createP05SearchAhead({
    ...config.searchAhead,
    canStart:()=>searchAheadAllowed&&p05DispatchAllowed(context.root,budget)&&!budget.expired(),
    prepareNext:async({excludeRequirementIds})=>{
      await placeFromPool({starvedOnly:true,excludeRequirementIds});
      pauseAtBoundary();if(!p05DispatchAllowed(context.root,budget)||budget.expired())return false;
      return replenish({starvedOnly:true,excludeRequirementIds});
    }
  });
  try{
  // Project completed open-rights checkpoints before selecting any new wave. Revalidation and current-run
  // materialization are still owned by checkpointPair; a missing or altered cache cannot count as accepted.
  const priorUnits=openStageRetryStore({root:context.root}).listWorkUnits({episode:context.episode,stageId:"P05"});
  const cachedOpen=[...pairs.values()].filter(pair=>!isFallbackRightsBasis(pair.candidate.rights?.license)&&priorUnits[`${context.episode}:P05:pair:${pairIdentity(context,pair,null)}`]);
  if(cachedOpen.length)await runWave(cachedOpen.map(pair=>(pair.dispatched=true,pair)),{replay:true});
  const cachedFallback=[...pairs.values()].filter(pair=>{if(!isFallbackRightsBasis(pair.candidate.rights?.license))return false;const fairUse=buildFairUseAdmission({root:context.root,candidate:pair.candidate,requirement:pair.requirement,openEligibleCandidateIds:openEligibleCandidateIds({checks,candidatesById:candidateById,requirementId:pair.requirement.opportunityId})});return fairUse.admitted&&Boolean(priorUnits[`${context.episode}:P05:pair:${pairIdentity(context,pair,fairUse)}`]);});
  if(cachedFallback.length)await runWave(cachedFallback.map(pair=>(pair.dispatched=true,pair)),{replay:true});
  refreshWarmMatches();
  if(warmIndex){
    const warmPairs=[...pairs.values()].filter(pair=>!pair.dispatched&&["IDEAL","SUBSTITUTE"].includes(pair.p05WarmVerdict?.verdict?.grade));
    if(warmPairs.length)await runWave(warmPairs.map(pair=>(pair.dispatched=true,pair)),{replay:true});
  }
  // W742: the editor pass runs over every open beat before the first new wave, so placed bin assets (queued first) are judged before
  // a beat spends judge calls on its own weaker search options.
  await placeFromPool();
  const metCount=()=>p05CoverageStates(requirements,finished,config,coverage).filter(state=>state.met).length;
  const stopTracker=createP05StopTracker({config:config.stop,initialMet:metCount(),startedAt:(context.services?.p05LoopClock||Date.now)(),now:context.services?.p05LoopClock||Date.now});
  let stopState=null;
  const logStop=state=>console.log(`P05_STOP reason=${state.reason} met=${state.met} startMet=${state.startMet} newMet=${state.newMet} rounds=${state.rounds} windowRounds=${state.windowRounds} elapsedMinutes=${(state.elapsedMs/60000).toFixed(2)}`);
  for(let fallback=false;;){
    const searchedAhead=await searchAhead.waitForNextSearch();
    stopState=stopState||stopTracker.checkTime();
    if(stopState){logStop(stopState);break;}
    pauseAtBoundary();
    if(!p05DispatchAllowed(context.root,budget))break;
    if(budget.expired())break;
    if(!fallback&&!searchedAhead){await placeFromPool({starvedOnly:true});await replenish({starvedOnly:true});}
    stopState=stopState||stopTracker.checkTime();
    if(stopState){logStop(stopState);break;}
    if(!p05DispatchAllowed(context.root,budget)||budget.expired())break;
    refreshWarmMatches();
    await rankAvailablePairs();
    const selectionQueues=new Map(),allowFallback=fallback||!fallbackOnly;
    for(const [id,rows] of queues){
      const ordered=queueOrder(rows,orderOptions());
      if(!cascade.enabled){selectionQueues.set(id,ordered);continue;}
      const rankable=ordered.filter(pair=>allowFallback||!isFallbackRightsBasis(pair.candidate.rights?.license)),ranked=embeddingQueueOrder(rankable),ranks=new Map();
      for(const pair of ranked){pair.embeddingRank=pair.p05WarmVerdict?-1:(ranks.get(id)||0);if(!pair.p05WarmVerdict)ranks.set(id,pair.embeddingRank+1);}
      const window=cascadeWindows.get(id)||{k:cascade.initialK,blocked:false};
      selectionQueues.set(id,ranked.filter(pair=>pair.dispatched||!window.blocked&&(pair.p05WarmVerdict||pair.embeddingRank<window.k)));
    }
    const selectionRequirements=orderP05StarvedRequirements(requirements,finished),selectionConfig=cascade.enabled?{...config,maxWaveOptionsPerRequirement:1}:config;
    let wave=orderP05WavePairs(selectP05Wave({requirements:selectionRequirements,queues:selectionQueues,finished,config:selectionConfig,allowFallback,coverage}),selectionRequirements,finished);
    if(cascade.enabled)wave=expandP05CascadeWave(wave,{queues,windowByRequirement:cascadeWindows,initialK:cascade.initialK,eligible:pair=>allowFallback||!isFallbackRightsBasis(pair.candidate.rights?.license),orderPairs:embeddingQueueOrder});
    if(!wave.length){const waiting=[...pairs.values()].filter(pair=>!pair.dispatched&&Number(pair.notBefore)>Date.now());if(waiting.length&&!budget.expired()){const minNotBefore=Math.min(...waiting.map(pair=>Number(pair.notBefore)));await (context.services?.p05Sleep||(ms=>new Promise(r=>setTimeout(r,ms))))(Math.min(60000,Math.max(1000,minNotBefore-Date.now())));continue;}if(!fallback){if(await placeFromPool())continue;if(await replenish())continue;fallback=true;continue;}break;}
    const roundsForWave=roundsAwaitingJudgement;roundsAwaitingJudgement=0;
    searchAheadAllowed=!fallback;
    await searchAhead.runWave(wave,runWave);
    if(cascade.enabled){
      const outcomes=wave.map(pair=>[...(finished.get(requirementId(pair.requirement))||[])].reverse().find(entry=>entry.pair===pair)?.unit||null);
      const updates=advanceP05CascadeWindow(cascadeWindows,wave,outcomes,{initialK:cascade.initialK,widenTo:cascade.widenTo});
      for(const update of updates)console.log(`P05_CASCADE requirement=${update.requirementId} k=${update.k} widened=${Boolean(update.widened)} blocked=${Boolean(update.blocked)}`);
    }
    stopState=roundsForWave?stopTracker.record(metCount(),roundsForWave):stopTracker.checkTime();
  }
  budget.save();
  pauseAtBoundary();
  // A capability outage is infrastructure, not editorial scarcity: completing would hand P07 an empty pool as if it were
  // the market (EP001 2026-10-23: 2415 of 2745 checks deferred CAPABILITY_UNAVAILABLE, met 3 of 379, stage COMPLETED_VALID).
  if(checkOutcomes>=5&&capabilityDeferred/checkOutcomes>P05_CAPABILITY_OUTAGE_SHARE)throw Object.assign(new Error(`P05 capability outage: ${capabilityDeferred} of ${checkOutcomes} candidate check outcomes deferred CAPABILITY_UNAVAILABLE`),{code:"CAPABILITY_UNAVAILABLE"});
  const reason=budget.expired()?"budget":"options-exhausted";
  const demand=p05Handoff(requirements,queues,finished,config,reason,coverage);
  // W741: an open beat whose planned providers were not all asked is coverage-incomplete, never options-exhausted (EP001
  // 2026-10-25: 528 of 1,432 planned beat/provider pairs asked; web-discovery and openverse never). A missing plan is unknown coverage.
  const providerCov=providerCoverage({requirementIds:demand.gaps.map(gap=>gap.requirementId),stages:searchStages,attempted});
  const providerCovByReq=new Map(providerCov.rows.map(row=>[row.requirementId,row]));
  for(const gap of demand.gaps){const row=providerCovByReq.get(gap.requirementId);gap.providerCoverage={planned:row?.planned??null,asked:row?.asked??null,unasked:row?.unasked??null};if(gap.reason==="options-exhausted"&&(!Array.isArray(row?.unasked)||row.unasked.length))gap.reason="coverage-incomplete";}
  console.log(coverageLine(providerCov));
  const notNeeded=new Map(demand.notNeeded.map(row=>[`${row.candidateId}\0${row.requirementId}`,row.reason]));
  const markedOptions=set(context.episode,context.runId,"motionOptions",optionLedgers.map(ledger=>({...ledger,options:ledger.options.map(option=>{const reason=notNeeded.get(`${option.candidateId}\0${ledger.requirementId}`);return reason?{...option,status:"not-needed",reason}:option;})})));
  const notNeededOptions=markedOptions.items.flatMap(ledger=>ledger.options.filter(option=>option.status==="not-needed").map(option=>({optionId:option.optionId,requirementId:ledger.requirementId,candidateId:option.candidateId,status:option.status,reason:option.reason})));
  // W582: per-pair content deferral is for a few unusable candidates; when most pairs fail that way the cause is the engine
  // (for example a broken sheet filter), so the stage fails typed instead of completing with silently empty demand.
  if(contentDeferred>=P05_CONTENT_DEFER_MIN&&contentDeferred*2>checked)throw Object.assign(new Error(`P05 closed ${contentDeferred} of ${checked} pairs as unusable media; this is an engine defect, not candidate content`),{code:"TECHNICAL_REJECT"});
  const providerRates=[...stats].map(([key])=>{const [providerId,contentClass]=key.split("\0");return `${providerId}/${contentClass}=${measuredAcceptRate(stats,providerId,contentClass,{prior:config.replenish?.priorAcceptRate,weight:config.replenish?.priorWeight}).toFixed(3)}`;}).sort().join(",");
  console.log(`P05_LOOP rounds=${rounds} searchSteps=${searchSteps} newCandidates=${newCandidates} shared=${shared} providerAcceptRates=${providerRates||"none"}`);
  console.log(`P05_DEMAND contentDeferred=${contentDeferred} met=${demand.met} unmet=${demand.unmet} notNeeded=${notNeededOptions.length} checked=${checked} reused=${reused} transportRequeued=${transportRequeued} transportDeferred=${transportDeferred}`);
  // W712: a context beat's rejected pair on a section shot that is admissible for it becomes an auditable borrowed ELIGIBLE record.
  const borrow=applySectionBorrows({checks,requirements,coverage}),finalChecks=borrow.checks;
  console.log(`P05_SECTION_BORROW pairs=${borrow.borrowed.length} beats=${new Set(borrow.borrowed.map(row=>row.requirementId)).size} refused=${Object.entries(borrow.refused).map(([reason,count])=>`${reason}:${count}`).sort().join(",")||"none"}`);
  console.log(poolEnabled?`P05_POOL bin=${candidateRecords.filter(poolEligible).length} logs=${logByCandidate.size} cachedLogs=${poolStats.cachedLogs} seeded=${poolStats.seeded} logged=${poolStats.logged} logCalls=${poolStats.logCalls} logFailures=${poolStats.logFailures} placementCalls=${poolStats.placementCalls} placementFailures=${poolStats.placementFailures} proposed=${poolStats.proposed} placedPairs=${poolStats.placedPairs} pooledSteps=${poolStats.pooledSteps}`:"P05_POOL disabled");
  if(warmIndex)warmIndex.append([...finished.values()].flat());
  const candidateHash=sha(candidateRecords),requirementHash=sha(requirements),generatedAt=new Date().toISOString();
  const rejections=buildRejectionLedger({checks:finalChecks,candidateHash,requirementHash,generatedAt});
  const uncertainties=buildUncertaintyLedger({checks:finalChecks,candidateHash,requirementHash,generatedAt});
  const observationSet=set(context.episode,context.runId,"pairObservations",observations),reviewSet=set(context.episode,context.runId,"pairReviews",reviews);
  const base=`build/runtime/pipeline/${context.episode}/runs/${context.runId}/checks`;
  return {outputs:[
    {role:"query-ledger",relativePath:`${base}/query_ledger.json`,payload:set(context.episode,context.runId,"queryLedger",queryLedger),schema:"PipelineArtifactSetV1"},
    {role:"candidate-ledger",relativePath:`${base}/candidate_ledger.json`,payload:set(context.episode,context.runId,"candidateLedger",candidateLedger),schema:"PipelineArtifactSetV1"},
    {role:"candidates",relativePath:`${base}/candidates.json`,payload:set(context.episode,context.runId,"candidates",candidateRecords.map(row=>measuredCandidates.get(row.candidateId)||row)),schema:"PipelineArtifactSetV1"},
    {role:"motion-options",relativePath:`${base}/motion_options.json`,payload:markedOptions,schema:"PipelineArtifactSetV1"},
    {role:"demand",relativePath:`${base}/demand.json`,payload:{schemaVersion:"P05DemandSetV1",episodeId:context.episode,runId:context.runId,summary:{met:demand.met,unmet:demand.unmet,notNeeded:notNeededOptions.length,checked,reused,reason,providerCoverage:{status:providerCov.status,planned:providerCov.planned,asked:providerCov.asked,byProvider:providerCov.byProvider}},requirements:demand.states,gaps:demand.gaps,notNeeded:notNeededOptions},schema:"P05DemandSetV1"},
    {role:"checks",relativePath:`${base}/checks.json`,payload:set(context.episode,context.runId,"checks",finalChecks),schema:"PipelineArtifactSetV1"},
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
