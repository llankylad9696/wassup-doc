import {isProviderMaterializationError} from "./lib/candidate_batch_integrity.mjs";
import {TRANSIENT_FAILURE_CODES} from "./lib/p_stage_runtime.mjs";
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
import {retryableTransportError} from "./lib/http.mjs";
import {loadMomentPolicy,indexVideoScenesConcurrent,selectMoments} from "./lib/p05_moment_index.mjs";
import {createP05ClaudeVisualJudge,createP05ClaudeBatchJudge,createP05JudgementCache,P05_JUDGE_MODEL,P05_JUDGE_VERSION} from "./lib/p05_claude_judge.mjs";
import {loadP05DemandConfig,readP05DemandMemory,orderP05Options,selectP05Wave,p05Handoff,createP05Limiter,createP05RelevanceCoordinator,createP05CandidateGate,createP05WallBudget} from "./lib/p05_demand.mjs";
import {loadChannelTargetLock} from "./lib/p00_context.mjs";

const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
const sha=value=>crypto.createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
const set=(episodeId,runId,kind,items)=>({schemaVersion:"PipelineArtifactSetV1",episodeId,runId,kind,items});
export const P05_CONTENT_DEFER_MIN=10;
const candidateContentCodes=new Set(["PROVIDER_CONTENT_TOO_LARGE","PROVIDER_CONTENT_EMPTY","PROVIDER_CONTENT_ERROR"]);
const deferredCodes=new Set(["TRANSPORT_FAILURE","RATE_LIMIT","AUTH_UNAVAILABLE","QUOTA_EXHAUSTED","CAPABILITY_UNAVAILABLE","claude-desktop-unavailable","claude-usage-limit","claude-timeout"]);
// W567: the P05 acceptance route is the Haiku visual judge (Luna text relevance is no longer an input to P05 pairs).
const P05_JUDGE_ROUTE=Object.freeze({provider:"claude-desktop",model:P05_JUDGE_MODEL,version:P05_JUDGE_VERSION});
const implementationHash=sha(["p05_checks.mjs","lib/p_media_adapters.mjs","lib/candidate_checks.mjs","lib/p05_moment_index.mjs","lib/p05_claude_judge.mjs","../config/p05_moment_index.json"].map(relative=>crypto.createHash("sha256").update(fs.readFileSync(new URL(relative,import.meta.url))).digest("hex")));
const pairIdentity=(context,pair,fairUse)=>sha({candidate:pair.candidate,requirement:pair.requirement,fairUseAdmission:fairUse?.admitted?fairUse.admission:null,fairUseDenialReason:fairUse?.reason||null,capabilitySnapshot:context.capabilitySnapshot,rubric:context.policy?.relevanceRubric||context.profile?.relevanceRubric||pair.requirement.relevanceRubric,routePolicy:P05_JUDGE_ROUTE,implementationHash});
export async function checkpointPair(context,pair,fairUse){
  const identity=pairIdentity(context,pair,fairUse);
  const artifact={relativePath:`build/runtime/pipeline/${context.episode}/checks_cache/${identity}.json`,schemaName:"P05PairCheckpointV1"};
  const store=context.retryStore||openStageRetryStore({root:context.root});
  let result,reused=false;
  try{
    const producePair=async()=>{
      // W510: a materialized video longer than the policy threshold is indexed by scene once (cached by content hash) and the
      // scene-level judgement replaces the 3-frame sample; the best windows are recorded on the check as `moments`.
      // Fair-use fallback pairs keep their own excerpt window and never use the moment index.
      const momentState={result:null,deferred:null},momentIndexed=!isFallbackRightsBasis(pair.candidate?.rights?.license);
      // W567: every visual pair is judged by Haiku through the requirement coordinator (dispatch/release from runWave); a pair
      // checked on its own (no coordinator) is a batch of one. A test may inject p05VisualJudge explicitly.
      const policy=loadMomentPolicy(),cache=context.services?.p05JudgementCache||createP05JudgementCache({root:context.root,episode:context.episode});
      const dispatch=context.services?.p05ClaudeVisualDispatch||(row=>createP05ClaudeBatchJudge({context,cache})([row]).then(rows=>rows[0]));
      const visualJudge=context.services?.p05VisualJudge||createP05ClaudeVisualJudge({context,state:momentState,cache,dispatch,release:context.services?.p05ClaudeRelease||(()=>{}),policy:momentIndexed?policy:{...policy,minimumDurationMs:Number.POSITIVE_INFINITY},indexScenes:context.services?.p05IndexScenes||indexVideoScenesConcurrent,selectMoments});
      const checkContext={...context,services:{...context.services,p05VisualJudge:visualJudge,p05ClaudeJudgeActive:!context.services?.p05VisualJudge}};
      const reviewed=await adaptS13S15CandidateChecks({context:checkContext,candidate:pair.candidate,requirement:pair.requirement,capabilitySnapshot:context.capabilitySnapshot,...(fairUse?{fairUseAdmission:fairUse.admitted?fairUse.admission:null,fairUseDenialReason:fairUse.reason||null}:{})});
      if(momentState.deferred)throw momentState.deferred;
      // W578: in production (no injected judge) every visual verdict must come from the Haiku judge; any other model is route drift.
      if(!context.services?.p05VisualJudge&&reviewed?.visualAssessment&&reviewed.visualAssessment.model!==P05_JUDGE_MODEL)throw Object.assign(new Error(`P05 visual verdict came from ${reviewed.visualAssessment.model}, not the ${P05_JUDGE_MODEL} judge`),{code:"ROUTE_DRIFT"});
      if(momentState.result&&reviewed?.check){reviewed.check.moments=momentState.result.moments;reviewed.check.momentIndex=momentState.result.momentIndex;}
      return {bytes:JSON.stringify({status:"COMPLETE",reviewed})};
    };
    const unit=await reuseOrCreateWorkUnit({store,workUnitId:`${context.episode}:P05:pair:${identity}`,inputIdentityHash:`sha256:${identity}`,inputHashes:{candidate:sha(pair.candidate),requirement:sha(pair.requirement)},dependencyIdentities:{fairUse:sha(fairUse||null),capability:sha(context.capabilitySnapshot||null),route:sha(P05_JUDGE_ROUTE)},artifact,produce:producePair});
    reused=unit.reused===true;
    result=JSON.parse(unit.outputBytes.toString("utf8"));
    if(result.status==="COMPLETE"){
      const asset=result.reviewed?.materialization?.asset;
      if(asset){
        const base=path.resolve(context.root),oldFile=path.resolve(base,asset.path),workspace=path.resolve(base,"videos",context.episode,"_work"),current=path.resolve(workspace,context.runId);
        if(!oldFile.startsWith(`${workspace}${path.sep}`))throw Object.assign(new Error("P05 cached pair media is outside the episode workspace"),{code:"STALE_CHECKPOINT"});
        const cachedMediaUsable=fs.existsSync(oldFile)&&fs.lstatSync(oldFile).isFile()&&!fs.lstatSync(oldFile).isSymbolicLink()&&crypto.createHash("sha256").update(fs.readFileSync(oldFile)).digest("hex")===asset.sourceHash;
        // A prior run's media can be purged (P13) or changed; re-check this pair once for the current run instead of aborting P05.
        if(!cachedMediaUsable){if(!unit.reused)throw Object.assign(new Error("P05 cached pair media is stale"),{code:"STALE_CHECKPOINT"});reused=false;
          const fresh=await reuseOrCreateWorkUnit({store,workUnitId:`${context.episode}:P05:pair:${identity}:run:${context.runId}`,inputIdentityHash:`sha256:${identity}`,inputHashes:{candidate:sha(pair.candidate),requirement:sha(pair.requirement)},dependencyIdentities:{fairUse:sha(fairUse||null),capability:sha(context.capabilitySnapshot||null),route:sha(P05_JUDGE_ROUTE)},artifact:{relativePath:`build/runtime/pipeline/${context.episode}/runs/${context.runId}/checks/units/recheck-${identity}.json`,schemaName:"P05PairCheckpointV1"},produce:producePair});
          reused=fresh.reused===true;result=JSON.parse(fresh.outputBytes.toString("utf8"));}else{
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
    // EP001 2026-10-14: a raw undici "fetch failed" (no code) failed the whole stage as nonretryable after 13 minutes.
    // A network failure on one pair is a typed transport deferral of that pair, never a stage failure.
    if(!error?.code&&retryableTransportError(error))error.code="TRANSPORT_FAILURE";
    // W581: one candidate whose bytes are unusable (over the size cap, empty, undecodable) closes that pair only. EP001 P05
    // 2026-10-15 was BLOCKED as a whole stage by one 100 MB+ Wikimedia panorama (PROVIDER_CONTENT_TOO_LARGE).
    // W583: every provider content error (isProviderMaterializationError: truncated, wrong type, missing body, ...) closes its pair.
    if(!deferredCodes.has(error?.code)&&!candidateContentCodes.has(error?.code)&&!isProviderMaterializationError(error)&&!TRANSIENT_FAILURE_CODES.has(error?.code))throw error;
    if(!candidateContentCodes.has(error?.code)&&!deferredCodes.has(error?.code))error.code=TRANSIENT_FAILURE_CODES.has(error?.code)?"TRANSPORT_FAILURE":"PROVIDER_CONTENT_ERROR";
    const checkContext=buildCandidateCheckContext({requirement:pair.requirement,rubric:context.policy?.relevanceRubric||context.profile?.relevanceRubric||pair.requirement.relevanceRubric,adjudicationReceipt:pair.requirement.adjudicationReceipt||null});
    const check=runCandidateChecks({candidate:pair.candidate,requirement:pair.requirement,checkContext,capabilitySnapshot:context.capabilitySnapshot,mediaProbe:{status:"UNKNOWN",reason:`deferred ${error.code}`,evidenceRef:null}});
    // A transport failure cannot turn a prior metadata score into an eligible pair.
    const relevance=check.checks.find(row=>row.type==="relevance");relevance.status="UNKNOWN";relevance.reason=`deferred ${error.code}; no current relevance decision`;check.decision="REJECT";
    result={status:"DEFERRED",cause:{code:error.code,nextEligibleAt:error.nextEligibleAt||null},reviewed:{check,checkContext,checkedCandidate:pair.candidate,materialization:null}};
    const deferredIdentity=sha({identity,cause:result.cause,at:new Date().toISOString(),nonce:crypto.randomUUID()});
    await reuseOrCreateWorkUnit({store,workUnitId:`${context.episode}:P05:deferred:${deferredIdentity}`,inputIdentityHash:`sha256:${identity}`,inputHashes:{candidate:sha(pair.candidate),requirement:sha(pair.requirement)},dependencyIdentities:{route:sha(P05_JUDGE_ROUTE)},artifact:{relativePath:`build/runtime/pipeline/${context.episode}/runs/${context.runId}/checks/units/deferred-${deferredIdentity}.json`,schemaName:"P05DeferredPairV1"},produce:async()=>({bytes:JSON.stringify(result)})});
  }
  if(result.status==="COMPLETE"&&result.reviewed?.materialization?.asset){const asset=result.reviewed.materialization.asset,file=path.resolve(context.root,asset.path),base=path.resolve(context.root);if(!file.startsWith(`${base}${path.sep}`)||!fs.existsSync(file)||crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex")!==asset.sourceHash)throw Object.assign(new Error("P05 completed pair materialization is stale"),{code:"STALE_CHECKPOINT"});}
  return {...result,reused};
}
function mergeMaterialization(assets,incoming){const sameCandidate=assets.filter(row=>row.candidateId===incoming.candidateId);for(const row of sameCandidate)if(row.sourceHash!==incoming.sourceHash||row.kind!==incoming.kind||row.rightsReceiptHash!==incoming.rightsReceiptHash||sha(row.recipe)!==sha(incoming.recipe))throw Object.assign(new Error(`candidate ${incoming.candidateId} has conflicting bytes, rights, or refetch recipe`),{code:"SCHEMA_MISMATCH"});const key=`${incoming.candidateId}\0${incoming.sourceHash}\0${incoming.kind}`;if(!assets.some(row=>`${row.candidateId}\0${row.sourceHash}\0${row.kind}`===key))assets.push(incoming);}
export async function produceP05(context){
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
  for(const [id,rows] of queues)queues.set(id,orderP05Options(rows,{capabilities:context.capabilitySnapshot,targets}));
  let reused=0,checked=0,contentDeferred=0;
  const record=async(pair,unit)=>{
    checked++;if(unit.reused)reused++;if(unit.status==="DEFERRED"&&candidateContentCodes.has(unit.cause?.code))contentDeferred++;
    const list=finished.get(pair.requirement.opportunityId)||[];list.push({pair,unit});finished.set(pair.requirement.opportunityId,list);
    const reviewed=unit.reviewed;
    if(reviewed.materialization?.asset)mergeMaterialization(sourceMaterializations.assets,reviewed.materialization.asset);
    if(reviewed.fairUseDenied||unit.status==="DEFERRED"){reviewed.check.candidateHash=sha(pair.candidate);checks.push(reviewed.check);if(reviewed.checkContext&&!contexts.some(row=>row.requirement.opportunityId===reviewed.checkContext.requirement.opportunityId&&row.contextHash===reviewed.checkContext.contextHash))contexts.push(reviewed.checkContext);return;}
    let measured=pair.candidate;if(reviewed.checkedCandidate){measured={...pair.candidate,contentHash:reviewed.checkedCandidate.contentHash,technical:reviewed.checkedCandidate.technical,fieldStates:reviewed.checkedCandidate.fieldStates,...(reviewed.checkedCandidate.perceptualFingerprint?{perceptualFingerprint:reviewed.checkedCandidate.perceptualFingerprint}:{})};const prior=measuredCandidates.get(measured.candidateId);if(prior&&(prior.contentHash!==measured.contentHash||sha(prior.technical)!==sha(measured.technical)||sha(prior.perceptualFingerprint||null)!==sha(measured.perceptualFingerprint||null)))throw Object.assign(new Error(`candidate ${measured.candidateId} produced conflicting measured technical evidence`),{code:"STALE_CHECKPOINT"});measuredCandidates.set(measured.candidateId,measured);}reviewed.check.candidateHash=sha(measured);if(reviewed.check.checkedPair)reviewed.check.checkedPair.check.candidateHash=reviewed.check.candidateHash;checks.push(reviewed.check);if(reviewed.relevanceReceipt)lunaCalls.push(reviewed.relevanceReceipt);if(!contexts.some(row=>row.requirement.opportunityId===reviewed.checkContext.requirement.opportunityId&&row.contextHash===reviewed.checkContext.contextHash))contexts.push(reviewed.checkContext);
    const checkedPair=reviewed.check.checkedPair;if(!checkedPair?.sourceContentSha256||!checkedPair?.pairViewSha256)throw Object.assign(new Error("P05 attempted pair lacks source-content and pair-view identities"),{code:"SCHEMA_MISMATCH"});
    const observation={observationId:`p05-observation-${checkedPair.pairViewSha256}`,candidateId:measured.candidateId,requirementId:pair.requirement.opportunityId,sourceContentSha256:checkedPair.sourceContentSha256,pairViewSha256:checkedPair.pairViewSha256,measuredTechnical:reviewed.check.checks.find(row=>row.type==="technical")||null,relevance:reviewed.check.checkedPair.score||null,scoredBy:reviewed.relevanceReceipt?.envelope?.selectedModel||"local-candidate-checks",relevanceReceiptHash:reviewed.relevanceReceipt?sha(reviewed.relevanceReceipt):null};
    const reviewerReceipt={reviewId:`p05-review-${checkedPair.pairViewSha256}`,candidateId:measured.candidateId,requirementId:pair.requirement.opportunityId,sourceContentSha256:checkedPair.sourceContentSha256,pairViewSha256:checkedPair.pairViewSha256,checkHash:sha(reviewed.check),reviewerId:"p05-rubric-checks-v1",decision:reviewed.check.decision,recordedAt:new Date().toISOString()};
    observations.push(observation);reviews.push(reviewerReceipt);
  };
  const runWave=async(wave,{replay=false}={})=>{
    const results=new Map();
    const groups=new Map();for(const pair of wave){const rows=groups.get(pair.requirement.opportunityId)||[];rows.push(pair);groups.set(pair.requirement.opportunityId,rows);}
    const groupResults=await Promise.allSettled([...groups.values()].map(rows=>groupLimit(null,async()=>{
      if(!replay&&budget.expired()){for(const pair of rows)pair.dispatched=false;return;}
      // One Haiku call judges the requirement's wave (cheap-band split inside the batch judge); identical sheets+shots are cached.
      const coordinator=createP05RelevanceCoordinator(rows,{config,judge:items=>batchJudge(items),dispatch:run=>routeLimit(null,run)});
      const pairContext={...context,services:{...context.services,p05ClaudeVisualDispatch:args=>coordinator.judge(args),p05ClaudeRelease:pair=>coordinator.complete(pair),p05JudgementCache:judgementCache,p05MaterializationGate:(candidate,run)=>candidateGate(candidate,()=>hostLimit(candidate,run))}};
      const pairResults=await Promise.allSettled(rows.map(async pair=>{
        if(!replay&&budget.expired()){pair.dispatched=false;coordinator.complete(pair);return;}
        const fairUse=isFallbackRightsBasis(pair.candidate.rights?.license)?buildFairUseAdmission({root:context.root,candidate:pair.candidate,requirement:pair.requirement,openEligibleCandidateIds:openEligibleCandidateIds({checks,candidatesById:candidateById,requirementId:pair.requirement.opportunityId})}):null;
        try{const unit=await checkpointPair(pairContext,pair,fairUse);results.set(pair,unit);}finally{coordinator.complete(pair);}
      }));
      const failed=pairResults.find(row=>row.status==="rejected");if(failed)throw failed.reason;
    })));
    const failed=groupResults.find(row=>row.status==="rejected");if(failed)throw failed.reason;
    for(const pair of wave)if(results.has(pair))await record(pair,results.get(pair));
    budget.save();
  };
  try{
  // Project completed open-rights checkpoints before selecting any new wave. Revalidation and current-run
  // materialization are still owned by checkpointPair; a missing or altered cache cannot count as accepted.
  const retryFile=path.join(context.root,"build/runtime/pipeline/stage_retries.json");
  const priorUnits=fs.existsSync(retryFile)?JSON.parse(fs.readFileSync(retryFile,"utf8")).workUnits||{}:{};
  const cachedOpen=[...pairs.values()].filter(pair=>!isFallbackRightsBasis(pair.candidate.rights?.license)&&priorUnits[`${context.episode}:P05:pair:${pairIdentity(context,pair,null)}`]);
  if(cachedOpen.length)await runWave(cachedOpen.map(pair=>(pair.dispatched=true,pair)),{replay:true});
  const cachedFallback=[...pairs.values()].filter(pair=>{if(!isFallbackRightsBasis(pair.candidate.rights?.license))return false;const fairUse=buildFairUseAdmission({root:context.root,candidate:pair.candidate,requirement:pair.requirement,openEligibleCandidateIds:openEligibleCandidateIds({checks,candidatesById:candidateById,requirementId:pair.requirement.opportunityId})});return fairUse.admitted&&Boolean(priorUnits[`${context.episode}:P05:pair:${pairIdentity(context,pair,fairUse)}`]);});
  if(cachedFallback.length)await runWave(cachedFallback.map(pair=>(pair.dispatched=true,pair)),{replay:true});
  for(let fallback=false;;){
    if(budget.expired())break;
    const wave=selectP05Wave({requirements,queues,finished,config,allowFallback:fallback});
    if(!wave.length){if(!fallback){fallback=true;continue;}break;}
    await runWave(wave);
  }
  const reason=budget.expired()?"budget":"options-exhausted";
  const demand=p05Handoff(requirements,queues,finished,config,reason);
  const notNeeded=new Map(demand.notNeeded.map(row=>[`${row.candidateId}\0${row.requirementId}`,row.reason]));
  const markedOptions={...optionSet,items:optionSet.items.map(ledger=>({...ledger,options:ledger.options.map(option=>{const reason=notNeeded.get(`${option.candidateId}\0${ledger.requirementId}`);return reason?{...option,status:"not-needed",reason}:option;})}))};
  const notNeededOptions=markedOptions.items.flatMap(ledger=>ledger.options.filter(option=>option.status==="not-needed").map(option=>({optionId:option.optionId,requirementId:ledger.requirementId,candidateId:option.candidateId,status:option.status,reason:option.reason})));
  // W582: per-pair content deferral is for a few unusable candidates; when most pairs fail that way the cause is the engine
  // (for example a broken sheet filter), so the stage fails typed instead of completing with silently empty demand.
  if(contentDeferred>=P05_CONTENT_DEFER_MIN&&contentDeferred*2>checked)throw Object.assign(new Error(`P05 closed ${contentDeferred} of ${checked} pairs as unusable media; this is an engine defect, not candidate content`),{code:"TECHNICAL_REJECT"});
  console.log(`P05_DEMAND contentDeferred=${contentDeferred} met=${demand.met} unmet=${demand.unmet} notNeeded=${notNeededOptions.length} checked=${checked} reused=${reused}`);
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
    {role:"luna-call-receipts",relativePath:`${base}/luna_call_receipts.json`,payload:{schemaVersion:"PLunaReceiptSetV1",episodeId:context.episode,runId:context.runId,calls:lunaCalls},schema:"PLunaReceiptSetV1"},
    {role:"source-materializations",relativePath:`${base}/source_materializations.json`,payload:sourceMaterializations,schema:"AssetMaterializationManifestV1"},
  ],workUnits:[]};
  }finally{budget.close();}
}
export async function main(argv=process.argv.slice(2)){const result=await runPStage({stageId:"P05",argv,produce:produceP05});return result.status==="COMPLETE"?0:["DEFERRED","BACKOFF"].includes(result.status)?75:1;}
// No top-level await: libraries import helpers from stage entry files (p_stage_gates <- p03/p08/p09/p11, p_delivery_adapters <- p12/p13);
// a pending entry-module evaluation deadlocked any later dynamic import of those libraries (P03 exit 13, 2026-10-11).
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)main().then(code=>{process.exitCode=code;},error=>{console.error(error);process.exitCode=1;});
