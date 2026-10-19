import {isProviderMaterializationError} from "./candidate_batch_integrity.mjs";
import {TRANSIENT_FAILURE_CODES} from "./p_stage_runtime.mjs";
import path from "node:path";
import crypto from "node:crypto";
import fs from "node:fs";
import {adaptS13S15CandidateChecks} from "./p_media_adapters.mjs";
import {buildCandidateCheckContext,runCandidateChecks} from "./candidate_checks.mjs";
import {openStageRetryStore,reuseOrCreateWorkUnit} from "./stage_retry_store.mjs";
import {isFallbackRightsBasis} from "./rights_licenses.mjs";
import {retryableTransportError} from "./http.mjs";
import {loadMomentPolicy,indexVideoScenesConcurrent,selectMoments} from "./p05_moment_index.mjs";
import {createP05ClaudeVisualJudge,createP05ClaudeBatchJudge,createP05JudgementCache,P05_JUDGE_MODEL,P05_JUDGE_MODELS,P05_JUDGE_VERSION,p05JudgeSemanticsDigest} from "./p05_claude_judge.mjs";

const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
const sha=value=>crypto.createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");

export const candidateContentCodes=new Set(["PROVIDER_CONTENT_TOO_LARGE","PROVIDER_CONTENT_EMPTY","PROVIDER_CONTENT_ERROR"]);
// A pair the checks rejected before any media was read (e.g. rights INVALID blocks the transfer) has no source-content or
// pair-view identity: it is a closed rejection, never a schema error (ship #9 canary: 3 such pairs failed P05 after 30 min).
// Anything that is not a rejection still needs both identities (fail closed).
export function closedBeforeContent(unit){const check=unit?.reviewed?.check;return unit?.status==="COMPLETE"&&check?.decision==="REJECT"&&!check.checkedPair?.sourceContentSha256&&!check.checkedPair?.pairViewSha256;}
export const TRANSPORT_FAILURE="TRANSPORT_FAILURE",ROUTE_DRIFT="ROUTE_DRIFT";
const deferredCodes=new Set([TRANSPORT_FAILURE,"RATE_LIMIT","AUTH_UNAVAILABLE","QUOTA_EXHAUSTED","CAPABILITY_UNAVAILABLE","claude-desktop-unavailable","claude-usage-limit","claude-timeout"]);
// W567: the P05 acceptance route is the Haiku visual judge (Luna text relevance is no longer an input to P05 pairs).
// W602: the judge set (Gemini first pass, Haiku confirmation) and the judge semantics, never transport code.
const P05_JUDGE_ROUTE=Object.freeze({judges:P05_JUDGE_MODELS,version:P05_JUDGE_VERSION,semantics:p05JudgeSemanticsDigest()});
export const P05_PAIR_IMPLEMENTATION_FILES=Object.freeze(["lib/p05_pair.mjs","lib/p_media_adapters.mjs","lib/candidate_checks.mjs","lib/p05_moment_index.mjs","../config/p05_moment_index.json"]);
// W602: lib/p05_claude_judge.mjs is bound through p05JudgeSemanticsDigest (prompt, request/answer shapes, judge models), so judge
// transport edits (CLI flags, key pacing, fallback) no longer invalidate checkpointed pairs.
export const p05PairImplementationHash=(readFile=fs.readFileSync)=>sha([p05JudgeSemanticsDigest(),...P05_PAIR_IMPLEMENTATION_FILES.map(relative=>crypto.createHash("sha256").update(readFile(new URL(`../${relative}`,import.meta.url))).digest("hex"))]);
export const implementationHash=p05PairImplementationHash();
// Pair checks consume capabilityStatus (registry/profile/treatments), never the release commit.
// Keep the dependency digest and the work-unit identity on the same projection.
export const pairCapabilityProjection=snapshot=>snapshot==null?null:{schemaVersion:snapshot.schemaVersion,registryHash:snapshot.registryHash,profileId:snapshot.profileId,treatments:snapshot.treatments};
export const pairIdentity=(context,pair,fairUse)=>sha({candidate:pair.candidate,requirement:pair.requirement,fairUseAdmission:fairUse?.admitted?fairUse.admission:null,fairUseDenialReason:fairUse?.reason||null,capabilitySnapshot:pairCapabilityProjection(context.capabilitySnapshot),rubric:context.policy?.relevanceRubric||context.profile?.relevanceRubric||pair.requirement.relevanceRubric,routePolicy:P05_JUDGE_ROUTE,implementationHash});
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
      const batchDispatch=row=>createP05ClaudeBatchJudge({context,cache})([row]).then(rows=>rows[0]);
      const dispatch=context.services?.p05ClaudeVisualDispatch||batchDispatch;
      const visualJudge=context.services?.p05VisualJudge||createP05ClaudeVisualJudge({context,state:momentState,cache,dispatch,previewDispatch:batchDispatch,release:context.services?.p05ClaudeRelease||(()=>{}),policy:momentIndexed?policy:{...policy,minimumDurationMs:Number.POSITIVE_INFINITY},indexScenes:context.services?.p05IndexScenes||indexVideoScenesConcurrent,selectMoments});
      const checkContext={...context,services:{...context.services,p05VisualJudge:visualJudge,p05ClaudeJudgeActive:!context.services?.p05VisualJudge}};
      const reviewed=await adaptS13S15CandidateChecks({context:checkContext,candidate:pair.candidate,requirement:pair.requirement,capabilitySnapshot:context.capabilitySnapshot,...(fairUse?{fairUseAdmission:fairUse.admitted?fairUse.admission:null,fairUseDenialReason:fairUse.reason||null}:{})});
      if(momentState.deferred)throw momentState.deferred;
      // W578: in production (no injected judge) every visual verdict must come from the Haiku judge; any other model is route drift.
      if(!context.services?.p05VisualJudge&&reviewed?.visualAssessment&&!P05_JUDGE_MODELS.includes(reviewed.visualAssessment.model))throw Object.assign(new Error(`P05 visual verdict came from ${reviewed.visualAssessment.model}, not a P05 judge (${P05_JUDGE_MODELS.join(", ")})`),{code:ROUTE_DRIFT});
      if(momentState.result&&reviewed?.check){reviewed.check.moments=momentState.result.moments;reviewed.check.momentIndex=momentState.result.momentIndex;}
      return {bytes:JSON.stringify({status:"COMPLETE",reviewed})};
    };
    const unit=await reuseOrCreateWorkUnit({store,workUnitId:`${context.episode}:P05:pair:${identity}`,inputIdentityHash:`sha256:${identity}`,inputHashes:{candidate:sha(pair.candidate),requirement:sha(pair.requirement)},dependencyIdentities:{fairUse:sha(fairUse||null),capability:sha(pairCapabilityProjection(context.capabilitySnapshot)),route:sha(P05_JUDGE_ROUTE)},artifact,produce:producePair});
    reused=unit.reused===true;
    result=JSON.parse(unit.outputBytes.toString("utf8"));
    if(result.status==="COMPLETE"){
      const asset=result.reviewed?.materialization?.asset;
      if(asset){
        const base=path.resolve(context.root),oldFile=path.resolve(base,asset.path),workspace=path.resolve(base,"videos",context.episode,"_work"),current=path.resolve(workspace,context.runId);
        if(!oldFile.startsWith(`${workspace}${path.sep}`))throw Object.assign(new Error("P05 cached pair media is outside the episode workspace"),{code:"STALE_CHECKPOINT"});
        const usableMedia=file=>fs.existsSync(file)&&fs.lstatSync(file).isFile()&&!fs.lstatSync(file).isSymbolicLink()&&crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex")===asset.sourceHash;
        // A superseded run's media may be purged once the current run holds its own copy (storage HARD RULE); that copy then serves.
        const currentCopy=path.join(current,path.basename(oldFile)),oldUsable=usableMedia(oldFile),cachedMediaUsable=oldUsable||(oldFile!==currentCopy&&usableMedia(currentCopy));
        // A prior run's media can be purged (P13) or changed; re-check this pair once for the current run instead of aborting P05.
        if(!cachedMediaUsable){if(!unit.reused)throw Object.assign(new Error("P05 cached pair media is stale"),{code:"STALE_CHECKPOINT"});reused=false;
          const fresh=await reuseOrCreateWorkUnit({store,workUnitId:`${context.episode}:P05:pair:${identity}:run:${context.runId}`,inputIdentityHash:`sha256:${identity}`,inputHashes:{candidate:sha(pair.candidate),requirement:sha(pair.requirement)},dependencyIdentities:{fairUse:sha(fairUse||null),capability:sha(pairCapabilityProjection(context.capabilitySnapshot)),route:sha(P05_JUDGE_ROUTE)},artifact:{relativePath:`build/runtime/pipeline/${context.episode}/runs/${context.runId}/checks/units/recheck-${identity}.json`,schemaName:"P05PairCheckpointV1"},produce:producePair});
          reused=fresh.reused===true;result=JSON.parse(fresh.outputBytes.toString("utf8"));}else{
        // The current run takes a hard link to the prior run's immutable, hash-checked bytes instead of a duplicate copy (copy only where linking fails).
        const newFile=path.join(current,path.basename(oldFile));
        if(oldFile!==newFile){fs.mkdirSync(current,{recursive:true});if(fs.existsSync(newFile)){if(!fs.lstatSync(newFile).isFile()||fs.lstatSync(newFile).isSymbolicLink()||crypto.createHash("sha256").update(fs.readFileSync(newFile)).digest("hex")!==asset.sourceHash)throw Object.assign(new Error("P05 current run media conflicts with cached pair"),{code:"STALE_CHECKPOINT"});}else if(oldUsable){try{fs.linkSync(oldFile,newFile);}catch{fs.copyFileSync(oldFile,newFile);}}}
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
    if(!error?.code&&retryableTransportError(error))error.code=TRANSPORT_FAILURE;
    // W581: one candidate whose bytes are unusable (over the size cap, empty, undecodable) closes that pair only. EP001 P05
    // 2026-10-15 was BLOCKED as a whole stage by one 100 MB+ Wikimedia panorama (PROVIDER_CONTENT_TOO_LARGE).
    // W583: every provider content error (isProviderMaterializationError: truncated, wrong type, missing body, ...) closes its pair.
    if(!deferredCodes.has(error?.code)&&!candidateContentCodes.has(error?.code)&&!isProviderMaterializationError(error)&&!TRANSIENT_FAILURE_CODES.has(error?.code))throw error;
    if(!candidateContentCodes.has(error?.code)&&!deferredCodes.has(error?.code))error.code=TRANSIENT_FAILURE_CODES.has(error?.code)?TRANSPORT_FAILURE:"PROVIDER_CONTENT_ERROR";
    const checkContext=buildCandidateCheckContext({requirement:pair.requirement,rubric:context.policy?.relevanceRubric||context.profile?.relevanceRubric||pair.requirement.relevanceRubric,adjudicationReceipt:pair.requirement.adjudicationReceipt||null});
    const check=runCandidateChecks({candidate:pair.candidate,requirement:pair.requirement,checkContext,capabilitySnapshot:context.capabilitySnapshot,mediaProbe:{status:"UNKNOWN",reason:`deferred ${error.code}`,evidenceRef:null}});
    // A transport failure cannot turn a prior metadata score into an eligible pair.
    const relevance=check.checks.find(row=>row.type==="relevance");relevance.status="UNKNOWN";relevance.reason=`deferred ${error.code}; no current relevance decision`;check.decision="REJECT";
    let host=null;try{const value=error.url||error.host||pair.candidate?.directUrl||pair.candidate?.sourceUrl;if(value)host=new URL(String(value).includes("://")?String(value):`https://${value}`).host;}catch{}
    result={status:"DEFERRED",cause:{code:error.code,nextEligibleAt:error.nextEligibleAt||null,host,httpStatus:error.status??null,retryAfterMs:Number.isFinite(error.retryAfterMs)?error.retryAfterMs:null},reviewed:{check,checkContext,checkedCandidate:pair.candidate,materialization:null}};
    const deferredIdentity=sha({identity,cause:result.cause,at:new Date().toISOString(),nonce:crypto.randomUUID()});
    await reuseOrCreateWorkUnit({store,workUnitId:`${context.episode}:P05:deferred:${deferredIdentity}`,inputIdentityHash:`sha256:${identity}`,inputHashes:{candidate:sha(pair.candidate),requirement:sha(pair.requirement)},dependencyIdentities:{route:sha(P05_JUDGE_ROUTE)},artifact:{relativePath:`build/runtime/pipeline/${context.episode}/runs/${context.runId}/checks/units/deferred-${deferredIdentity}.json`,schemaName:"P05DeferredPairV1"},produce:async()=>({bytes:JSON.stringify(result)})});
  }
  if(result.status==="COMPLETE"&&result.reviewed?.materialization?.asset){const asset=result.reviewed.materialization.asset,file=path.resolve(context.root,asset.path),base=path.resolve(context.root);if(!file.startsWith(`${base}${path.sep}`)||!fs.existsSync(file)||crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex")!==asset.sourceHash)throw Object.assign(new Error("P05 completed pair materialization is stale"),{code:"STALE_CHECKPOINT"});}
  return {...result,reused};
}
