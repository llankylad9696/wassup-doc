#!/usr/bin/env node
// Contained EP001 downstream rehearsal. Every output is synthetic and stays in scratch.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {createRequire} from "node:module";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {createContainedCopy,installNetworkGuard,runStageInProcess} from "./offline_p00_p13_rehearsal.mjs";
import {buildCandidateCheckContext,runCandidateChecks,validateCandidateCheck} from "../../build/tools/lib/candidate_checks.mjs";
import {buildPCheckedPair} from "../../build/tools/lib/p_candidate_evidence.mjs";
import {candidateDataKinds,treatmentDataSatisfied} from "../../build/tools/lib/treatment_data.mjs";
import {createArtifactManifest} from "../../build/tools/lib/artifact_manifest.mjs";
import {commitPStage,validatePStageReceipt} from "../../build/tools/lib/p_stage_runtime.mjs";
import {TRACKED_TREATMENT_IDS} from "../../build/tools/lib/p_subject_grounding.mjs";
import {dataDemandValueIds,sealDataValueRow,sealDataValueSet,valueIdFor} from "../../build/tools/lib/p_data_values.mjs";
import {loadFallbackLadderPolicy,planLadder} from "../../build/tools/lib/fallback_ladder.mjs";
import {assessP00Currency} from "../../build/tools/lib/p00_context.mjs";
import {canonicalizeForHash} from "../../build/tools/lib/stage_input_fingerprint.mjs";
import {makeLunaReceipt} from "../../build/tools/fixtures/p_luna_transport_fixture.mjs";
import {materializeDesignedBeat} from "../../build/tools/lib/p_designed_assets.mjs";
import {bindAndMaterializeAllocation,lockAndCompileStoryboard} from "../../build/tools/p10_lock_compile.mjs";
import {allocateBaseAndSignature,validateStoryboardAllocation} from "../../build/tools/p07_base_allocation.mjs";
import {buildInventorySummary} from "../../build/tools/lib/inventory_summary.mjs";
import {renderGraphHash,validateRenderGraph} from "../../build/tools/lib/render_graph.mjs";
import {adaptS22RenderGraphInputs} from "../../build/tools/lib/p_render_adapters.mjs";
import {auditPVisualSequence,bindPVisualIntegrity,fingerprintSelectedAssets,requirePVisualSequence} from "../../build/tools/lib/p_visual_integrity.mjs";
import {loadFramingPolicy} from "../../build/tools/lib/media_geometry.mjs";
import {enhancePSelectedMedia} from "../../build/tools/lib/p_media_enhance.mjs";
import {assessAllocationVisualMix,assessRenderGraphVisualMix,loadTreatmentCategories} from "../../build/tools/lib/media_role_policy.mjs";
import {buildPChapterInputIndex} from "../../build/tools/lib/p_chapter_inputs.mjs";
import {emitPChapter} from "../../build/tools/lib/p_render_adapters.mjs";
import {loadDeliveryProfile} from "../../build/tools/lib/delivery_profiles.mjs";
import {loadTreatmentRegistry} from "../../build/tools/lib/treatment_registry.mjs";
import {renderHyperFramesGpu} from "../../build/tools/lib/hyperframes_render_wrapper.mjs";
import {reopenPStages} from "../../build/tools/lib/p_engine_rebind.mjs";
import {buildVarietyProfile,evaluateStoryboardVariety} from "../../build/tools/lib/storyboard_variety.mjs";
import {loadTreatmentFitPolicy} from "../../build/tools/lib/treatment_ranking.mjs";
import {visualPlanCacheEntry,visualPlanRequestKind} from "../../build/tools/lib/p03_visual_plan.mjs";
import {validateGapResolution} from "../../build/tools/p08_gap_resolution.mjs";

const engineRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
// The channel sits beside the engine checkout (../channels) or beside the checkout that owns a lane worktree (../../../channels);
// REHEARSAL_CHANNEL_ROOT overrides. Fail closed when none holds the channel.
const liveRoot=(()=>{const candidates=[process.env.REHEARSAL_CHANNEL_ROOT,path.resolve(engineRoot,"../channels/titanic-works"),path.resolve(engineRoot,"../../../channels/titanic-works")].filter(Boolean);
  const found=candidates.find(dir=>fs.existsSync(path.join(dir,"build","intake","current_input_binding.json")));
  if(!found)throw new Error(`rehearsal: no channel root with build/intake/current_input_binding.json among ${candidates.join(", ")}`);return found;})();
const scratchRoot=path.join(engineRoot,".tmp/w624-rehearsal");
const prefix="run-v1-ff3d1146";
const read=file=>JSON.parse(fs.readFileSync(file,"utf8"));
const hash=value=>crypto.createHash("sha256").update(typeof value==="string"||Buffer.isBuffer(value)?value:JSON.stringify(value)).digest("hex");
const require=createRequire(import.meta.url);
const write=(file,value)=>{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify(value,null,2)+"\n");};
const receiptPath=(root,episode,stage)=>path.join(root,"build/runtime/pipeline",episode,"receipts",`${stage}.json`);
const rolePayload=(root,receipt,role)=>read(path.join(root,receipt.outputs.find(row=>row.role===role).path));
const taggedHash=value=>`sha256:${hash(typeof value==="string"?value:canonicalizeForHash(value))}`;
const REHEARSAL_STAGE_CHAIN=Object.freeze(["P06","P07","P08","P09","P10","P11","P12","P13"]);
// SYNTHETIC P06 subject grounding: the synthetic clips are test patterns and the network guard blocks the grounding models, so every
// grounded subject sits at a fixed centre box (labelled). Real grounding is covered by test_p_subject_grounding and the live probe.
const syntheticSubjectGrounding=async({subject,frame})=>({schemaVersion:"SubjectGroundingV1",identity:hash({synthetic:true,subject,frame:frame.sha256}),subject,frameSha256:frame.sha256,frameTimeMs:frame.timeMs,status:"GROUNDED",bbox:{x:0.4,y:0.3,w:0.2,h:0.3},iou:1,synthetic:true});

/**
 * SYNTHETIC P08: each ladder-pending required gap resolves to a synthetic owned clip checked by the engine's own P05 pair checks; the real
 * P08 then runs its ladder-pick evidence, widened-pick review, allocation update and the overlay rebind onto the filled shots.
 */
function syntheticP08Services({copyRoot,episode,runId,responses}){
  const p00=read(receiptPath(copyRoot,episode,"P00")),policy=rolePayload(copyRoot,p00,"policy"),capabilities=rolePayload(copyRoot,p00,"capability-snapshot"),capById=new Map(capabilities.treatments.map(row=>[row.id,row]));
  const p05=read(receiptPath(copyRoot,episode,"P05")),candidates=rolePayload(copyRoot,p05,"candidates").items,material=rolePayload(copyRoot,p05,"source-materializations").assets;
  const kit={still:{...syntheticStill(copyRoot,episode,runId),codec:"mjpeg",durationMs:null},clip:syntheticClip(copyRoot,episode,runId),template:candidates.find(row=>row.mediaType==="image"&&row.contentHash&&row.fieldStates?.mimeType==="VALUE"),videoTemplate:candidates.find(row=>row.mediaType==="video"&&row.contentHash&&row.fieldStates?.mimeType==="VALUE"),templateAsset:material.find(row=>row.kind==="image"),videoTemplateAsset:material.find(row=>row.kind==="video")};
  for(const [key,value] of Object.entries(kit))if(!value)throw new Error(`synthetic P08 template ${key} is unavailable`);
  const built=new Map(),log=(responses.responses.P08??={pRouteClients:{opus:{},luna:{}}}).pRouteClients;let serial=0;
  const p08ResolveGaps=async({gaps})=>{
    const resolutions=[],ladder=[],ladderCandidates={};
    for(const gap of gaps){
      const pick=syntheticCheckedPair({requirement:gap.originalRequirement,motion:true,kit,capabilities,capById,salt:"P08:"});built.set(pick.candidateId,pick);ladderCandidates[pick.candidateId]=pick.candidate;
      const decision={candidateId:pick.candidateId,terminalCode:"RESOLVED"},response=syntheticEditorialResponse({request:{task:"p08-gap-resolution",systemText:"SYNTHETIC P08 ladder pick",userText:JSON.stringify({gapId:gap.gapId,options:[pick.candidateId]})},decision,stageId:"P08",runId,policy,id:`${++serial}`});
      const row={schemaVersion:"GapResolutionV1",gapId:gap.gapId,originalRequirement:gap.originalRequirement,completedVariants:gap.completedVariants,providersTried:gap.providersTried,rejectionReasons:gap.rejectionReasons,protectedContext:gap.protectedContext,allowableWidening:gap.allowableWidening,opusDecisionReceipt:{provider:response.provider,model:response.model,requestId:response.requestId,budgetReservationId:response.budgetReservationId,routeEvidence:response.routeEvidence,decisionHash:hash(decision)},terminalCode:"RESOLVED",selectedCandidateId:pick.candidateId};
      const checked=validateGapResolution(row,{gap});if(!checked.ok)throw new Error(`synthetic P08 resolution is invalid: ${checked.errors.join("; ")}`);
      resolutions.push(row);(log.opus["p08-gap-resolution"]??=[]).push({decision,synthetic:true});
      ladder.push({gapId:gap.gapId,opportunityId:gap.originalRequirement.opportunityId,selectedRung:"synthetic-owned",acceptedRung:"synthetic-owned",rungs:[{rung:"synthetic-owned",status:"accepted",attempts:[{providerId:"owned-library",family:"synthetic",key:"synthetic-owned",query:"SYNTHETIC",variantId:null,outcome:"searched",candidates:1,accepted:1}],acceptedCandidateIds:[pick.candidateId]}],generated:{eligible:false,reason:"SYNTHETIC rehearsal pick"}});
    }
    return {resolutions,deferred:[],ladder,ladderCandidates,terminalLedger:{schemaVersion:"TerminalGapLedgerV1",rows:[]}};
  };
  // A rerun reuses the resolver checkpoint, so the pick is rebuilt deterministically (same requirement + salt) when not cached.
  const p08CandidateCheck=async({candidate,requirement})=>{let pick=built.get(candidate.candidateId);if(!pick&&requirement){const again=syntheticCheckedPair({requirement,motion:true,kit,capabilities,capById,salt:"P08:"});if(again.candidateId===candidate.candidateId){built.set(again.candidateId,again);pick=again;}}if(!pick)return {status:"DEFERRED",cause:{code:"TRANSPORT_FAILURE"}};return {status:"COMPLETE",reviewed:{check:pick.check,checkContext:pick.checkContext,materialization:{asset:pick.asset}}};};
  const lunaClient={complete:async request=>{
    if(request.task!=="p08-independent-review")throw Object.assign(new Error(`no synthetic P08 reviewer response for ${request.task}`),{code:"AUTH_UNAVAILABLE"});
    const input=JSON.parse(request.userText),decision={verdict:"PASS",findings:[],gapIds:input.expectedGapIds,failedGapIds:[]},text=JSON.stringify(decision),id=++serial,receipt=makeLunaReceipt({context:{stageId:"P08",runId,policy},taskName:request.task,accountId:"codex-b",transport:"codex-session",sessionId:`w624p08-review-session-${id}`,requestId:`w624p08-review-request-${id}`,responseId:`w624p08-review-response-${id}`,text,requestedOutputTokens:request.requestedOutputTokens});
    (log.luna[request.task]??=[]).push({decision,synthetic:true});
    return {text,provider:"codex-subscription",model:"gpt-6-luna",requestId:receipt.requestId,responseId:receipt.responseId,routeEvidence:receipt};
  }};
  const opusClient={managedEditorialBudget:true,complete:async request=>{throw Object.assign(new Error(`no synthetic P08 editorial response for ${request.task}`),{code:"AUTH_UNAVAILABLE"});}};
  return {p08ResolveGaps,p08CandidateCheck,pRouteClients:{opusClient,lunaClient,opusBudget:{remainingUsd:100,estimatedUsd:0},getTaskSpec:()=>({maxTokens:8000})}};
}

/**
 * P09 stand-ins: only the editorial calls are SYNTHETIC (the Opus selection takes each requirement's first audited option, else its
 * approved silence reason; the Luna review passes every expected cue). Free Openverse/Freesound sourcing and the Gemini auditions run
 * for real when P09 is a live stage (W624_LIVE_STAGES), which shadow-tests the live P09 adapters; so does the paid Suno (AI33Pro) bed route
 * (user 2026-10-18: "you can use paid suno its fine suno from ai33pro").
 */
function syntheticP09Services({copyRoot,episode,runId,responses}){
  const policy=rolePayload(copyRoot,read(receiptPath(copyRoot,episode,"P00")),"policy"),log=(responses.responses.P09??={pRouteClients:{opus:{},luna:{}}}).pRouteClients;let serial=0;
  const opusClient={managedEditorialBudget:true,complete:async request=>{
    if(request.task!=="p09-audio-selection")throw Object.assign(new Error(`no synthetic P09 editorial response for ${request.task}`),{code:"AUTH_UNAVAILABLE"});
    const input=JSON.parse(request.userText),selections=input.available.map(row=>{if(row.options.length)return {kind:row.kind,requirementId:row.requirementId,optionId:row.options[0],silenceReason:null};const silence=input.approvedSilenceReasons.find(item=>item.kind===row.kind&&item.requirementId===row.requirementId);return {kind:row.kind,requirementId:row.requirementId,optionId:null,silenceReason:silence?.reason??null};});
    const decision={selections},response=syntheticEditorialResponse({request,decision,stageId:"P09",runId,policy,id:`${++serial}`});
    (log.opus[request.task]??=[]).push({decision,synthetic:true});
    return response;
  }};
  const lunaClient={getTaskSpec:()=>({maxTokens:8000}),complete:async request=>{
    if(request.task!=="p09-independent-review")throw Object.assign(new Error(`no synthetic P09 reviewer response for ${request.task}`),{code:"AUTH_UNAVAILABLE"});
    const input=JSON.parse(request.userText),decision={verdict:"PASS",cueReviews:input.expectedCueIds.map(cueId=>({cueId,verdict:"PASS",findings:[]}))},text=JSON.stringify(decision),id=++serial;
    const receipt=makeLunaReceipt({context:{stageId:"P09",runId,policy},taskName:request.task,accountId:"codex-b",transport:"codex-session",sessionId:`w624p09-review-session-${id}`,requestId:`w624p09-review-request-${id}`,responseId:`w624p09-review-response-${id}`,text,requestedOutputTokens:request.requestedOutputTokens});
    (log.luna[request.task]??=[]).push({decision,synthetic:true});
    return {text,provider:"codex-subscription",model:"gpt-6-luna",sessionId:receipt.sessionId,requestId:receipt.requestId,responseId:receipt.responseId,accountId:receipt.accountId,transport:receipt.transport,routeEvidence:receipt};
  }};
  return {pRouteClients:{opusClient,lunaClient,opusBudget:{remainingUsd:100,estimatedUsd:0},getTaskSpec:()=>({maxTokens:8000})}};
}

/** A SYNTHETIC editorial (Opus-route) response with production-shaped route evidence for the given stage. */
function syntheticEditorialResponse({request,decision,stageId,runId,policy,id}){
  const text=JSON.stringify(decision),taskName=request.task,now=new Date().toISOString(),tag=stageId==="P07"?"w624":`w624${stageId.toLowerCase()}`,requestId=`${tag}-editorial-${id}`,responseId=`${tag}-editorial-response-${id}`,sessionId=`${tag}-editorial-session-${id}`,budgetReservationId=`${tag}-synthetic-budget-${id}`;
  const attempt={attemptId:`${tag}-attempt-${id}`,provider:"claude-local",transport:"claude-desktop-session",model:"claude-opus-5-5",accountId:null,status:"completed",code:null,nextEligibleAt:null,requestId,responseId,usage:{available:false},startedAt:now,completedAt:now};
  const body={schemaVersion:"PEditorialRouteEvidenceV1",taskName,stageId,runId,policyHash:policy.editorialModelOptions.policyHash,logicalUnitId:taggedHash({taskName,id}),configuredModels:[...policy.editorialModelOptions.group.models],selectedModel:"claude-opus-5-5",provider:"claude-local",transport:"claude-desktop-session",accountId:null,reasoningEffort:"high",returnedModel:"claude-opus-5-5",modelEvidence:"invocation",identitySource:"engine",sessionId,requestId,responseId,providerRequestId:null,providerResponseId:null,budgetReservationId,promptHash:taggedHash({systemText:request.systemText,userText:request.userText}),responseHash:taggedHash(text),usage:{available:false},startedAt:now,completedAt:now,attempts:[attempt]};
  const routeEvidence={...body,executionHash:taggedHash(body)};
  return {text,provider:"claude-local",model:"claude-opus-5-5",requestId,responseId,budgetReservationId,routeEvidence};
}

function syntheticP07Services({copyRoot,episode,runId,responses}){
  let profile=null;
  const varietyProfile=()=>profile??=buildVarietyProfile({registry:loadTreatmentRegistry(copyRoot),fitPolicy:loadTreatmentFitPolicy(),capabilitySnapshot:rolePayload(copyRoot,read(receiptPath(copyRoot,episode,"P00")),"capability-snapshot")});
  const policy=rolePayload(copyRoot,read(receiptPath(copyRoot,episode,"P00")),"policy");
  let serial=0;
  // Like a real editor given visualMixTargets, the synthetic editor steers the running episode mix toward the locked targets
  // (designed ceiling, moving-footage and capability floors, single-treatment cap) after the variety rules.
  let categories=null;const overlayUses={};const mix={n:0,designed:0,moving:0,byCategory:{},byTreatment:{}};
  const categoryOf=o=>(categories??=loadTreatmentCategories(copyRoot))[o.treatmentId]?.category||"other";
  const isMoving=o=>["video","footage"].includes(o.candidateSummary?.mediaType);
  const isDesigned=o=>["maps","threeDimensional","data","designed"].includes(categoryOf(o))||!["video","image"].includes(o.candidateSummary?.mediaType);
  const mixCost=(o,t={},unit={},budget=null)=>{const n=mix.n+1,cat=categoryOf(o);let c=0;
    // A unit carrying an essential designed overlay is designed already: give it a real base; others share the remaining budget.
    if(unit.carriesDesignedOverlay){if(isDesigned(o))c+=6;}else if(isDesigned(o)&&(mix.designed+1)/n>(budget?.designedShareLeftForOtherUnits??t.maximumDesignedShare??1))c+=6;
    if(isMoving(o)&&mix.moving/n<(t.minimumMovingFootageShare??0))c-=4;
    const floor=t.capabilityFloors?.[cat];if(Number.isFinite(floor)&&(mix.byCategory[cat]||0)/n<floor)c-=3;
    if(((mix.byTreatment[o.treatmentId]||0)+1)/n>(t.variety?.maximumSingleTreatmentShare??1)&&n>12)c+=6;return c;};
  const mixPlace=(o,unit={})=>{mix.n++;if(isDesigned(o)&&!unit.carriesDesignedOverlay)mix.designed++;if(isMoving(o))mix.moving++;const cat=categoryOf(o);mix.byCategory[cat]=(mix.byCategory[cat]||0)+1;mix.byTreatment[o.treatmentId]=(mix.byTreatment[o.treatmentId]||0)+1;};
  const makeEditorial=(request,decision)=>{
    const response=syntheticEditorialResponse({request,decision,stageId:"P07",runId,policy,id:`${++serial}`});
    (responses.responses.P07.pRouteClients.opus[request.task]??=[]).push({requestSchema:request.responseJsonSchema||null,request:JSON.parse(request.userText),decision,synthetic:true});
    return response;
  };
  const opusClient={managedEditorialBudget:true,complete:async request=>{
    const input=JSON.parse(request.userText);
    // The synthetic editor stands in for Opus: per unit, in order, it takes the option that adds the fewest engine variety violations
    // (the engine's own evaluateStoryboardVariety and profile, built as P07 builds them), so the rehearsal exercises P07's gates with a
    // plausible allocation instead of re-implementing the caps. The same pass answers the repair round.
    // P07 mix-repair round: the synthetic editor accepts every proposed swap and keeps the other units as they were.
    if(request.task==="p07-base-allocation"&&Array.isArray(input.repair?.proposedSwaps)){
      const swaps=new Map(input.repair.proposedSwaps.map(row=>[`${row.beatId}@${row.wordStartMs}`,row.to]));
      return makeEditorial(request,{beats:input.repair.previousBeats.map(row=>{const to=swaps.get(`${row.beatId}@${row.wordStartMs}`);return to?{...row,candidateId:to.candidateId,treatmentId:to.treatmentId,parameterOptions:to.parameterOptions||[],rationale:"SYNTHETIC: accepted mix-repair swap",fallbackChain:[]}:{...row,fallbackChain:[]};})});
    }
    if(request.task==="p07-base-allocation"){
      const chapters=input.alignment?.chapters||[],prior=(input.variety?.priorUnits||[]).map(row=>({beatId:String(row.unitKey).split("@")[0],wordStartMs:row.wordStartMs,wordEndMs:row.wordEndMs,candidateId:row.candidateId,treatmentId:row.treatmentId,opportunityIds:[],rationale:"SYNTHETIC: prior part",fallbackChain:[],parameterOptions:[]})),placed=[];
      const cost=rows=>evaluateStoryboardVariety({rows,priorRows:prior,chapters,profile:varietyProfile()}).violations.length;
      return makeEditorial(request,{beats:input.options.map(unit=>{const rowFor=o=>({beatId:unit.beatId,wordStartMs:unit.wordStartMs,wordEndMs:unit.wordEndMs,candidateId:o.candidateId,treatmentId:o.treatmentId,opportunityIds:unit.opportunityIds,rationale:"SYNTHETIC: engine-variety-aware judged option for this rehearsal unit",fallbackChain:[],parameterOptions:o.treatmentId==="still-motion"?[{name:"variant",value:o.variant||["push-in","pan","pull-out","parallax"][(mix.byTreatment["still-motion"]||0)%4]}]:[]});const episodeFull=t=>{const max=input.variety?.caps?.[t]?.maxPerEpisode;return Number.isInteger(max)&&(input.variety?.episodeUses?.[t]||0)+placed.filter(row=>row.treatmentId===t).length>=max;};const expanded=unit.options.flatMap(o=>o.treatmentId==="still-motion"?["push-in","pan","pull-out","parallax"].map(variant=>({...o,variant})):[o]);const scored=expanded.map((o,index)=>({o,index,cost:100*cost([...placed,rowFor(o)])+mixCost(o,input.visualMixTargets,unit,input.designedBudget)+(episodeFull(o.treatmentId)?1000:0)}));const pick=scored.sort((a,b)=>a.cost-b.cost||a.index-b.index)[0]?.o;const row=pick?rowFor(pick):rowFor({});if(pick){placed.push(row);mixPlace(pick,unit);}return row;})});
    }
    // Synthetic overlay editor: every essential overlay requirement (charts, numbers) gets its first offered option, as an editor must.
    if(request.task==="p07-overlay-resolution"&&Array.isArray(input.repair?.proposedOverlaySwaps)){
      const swaps=new Map(input.repair.proposedOverlaySwaps.map(row=>[row.fromOptionId,row.toOptionId]));
      return makeEditorial(request,{selectedOptionIds:[...new Set(input.repair.previousSelectedOptionIds.map(id=>swaps.has(id)?swaps.get(id):id).filter(Boolean))].sort()});
    }
    if(request.task==="p07-overlay-resolution"){
      const p06=read(receiptPath(copyRoot,episode,"P06")),requirementOf=new Map(rolePayload(copyRoot,p06,"overlay-options").items.map(row=>[row.optionId,row.requirementId])),essential=new Set(rolePayload(copyRoot,read(receiptPath(copyRoot,episode,"P03")),"opportunities").items.filter(row=>row.requiredness==="essential").map(row=>row.opportunityId)),picked=new Map();
      // Per essential requirement: a tracked option first, then the least-used treatment so far (the per-treatment share cap).
      const byRequirement=new Map();for(const option of [...input.options].sort((a,b)=>a.optionId.localeCompare(b.optionId))){const requirementId=requirementOf.get(option.optionId);if(essential.has(requirementId))byRequirement.set(requirementId,[...(byRequirement.get(requirementId)||[]),option]);}
      for(const [requirementId,rows] of [...byRequirement].sort((a,b)=>a[0].localeCompare(b[0]))){const best=[...rows].sort((a,b)=>(a.kind==="tracked"?0:1)-(b.kind==="tracked"?0:1)||(overlayUses[a.treatmentId]||0)-(overlayUses[b.treatmentId]||0)||a.optionId.localeCompare(b.optionId))[0];picked.set(requirementId,best.optionId);overlayUses[best.treatmentId]=(overlayUses[best.treatmentId]||0)+1;}
      return makeEditorial(request,{selectedOptionIds:[...picked.values()].sort()});
    }
    throw Object.assign(new Error(`no synthetic P07 editorial response for ${request.task}`),{code:"AUTH_UNAVAILABLE"});
  }};
  const lunaClient={complete:async request=>{
    if(request.task!=="p07-independent-review")throw Object.assign(new Error(`no synthetic P07 reviewer response for ${request.task}`),{code:"AUTH_UNAVAILABLE"});
    const input=JSON.parse(request.userText),decision={verdict:"PASS",findings:[],beatIds:input.expectedBeatIds,overlayOptionIds:input.expectedOverlayOptionIds},text=JSON.stringify(decision),id=++serial,receipt=makeLunaReceipt({context:{stageId:"P07",runId,policy},taskName:request.task,accountId:"codex-b",transport:"codex-session",sessionId:`w624-review-session-${id}`,requestId:`w624-review-request-${id}`,responseId:`w624-review-response-${id}`,text,requestedOutputTokens:request.requestedOutputTokens});
    (responses.responses.P07.pRouteClients.luna[request.task]??=[]).push({requestSchema:request.responseJsonSchema||null,decision,synthetic:true});
    return {text,provider:"codex-subscription",model:"gpt-6-luna",requestId:receipt.requestId,responseId:receipt.responseId,routeEvidence:receipt};
  }};
  return {pRouteClients:{opusClient,lunaClient,opusBudget:{remainingUsd:100,estimatedUsd:0},getTaskSpec:()=>({maxTokens:8000})}};
}
function git(cwd,args,input){const result=spawnSync("git",args,{cwd,input,encoding:"utf8",shell:false,windowsHide:true,timeout:120000});if(result.error||result.status!==0)throw new Error(`contained git setup failed: ${result.error?.message||result.stderr}`);return result.stdout.trim();}
export function isolateCopyGit({copyRoot,sourceRoot}){
  const dotGit=path.join(copyRoot,".git"),marker=path.join(copyRoot,"W623_ISOLATED_GIT.json");if(fs.existsSync(marker))return read(marker);
  if(fs.existsSync(dotGit)){const st=fs.lstatSync(dotGit);if(st.isSymbolicLink()||!st.isFile()&&!st.isDirectory())throw new Error("copy .git has an unsafe file type");if(st.isFile())fs.unlinkSync(dotGit);}
  const source=fs.realpathSync(sourceRoot),common=git(source,["-c",`safe.directory=${source}`,"rev-parse","--git-common-dir"]),commonPath=path.isAbsolute(common)?common:path.resolve(source,common),objects=path.join(commonPath,"objects");
  if(!fs.existsSync(objects))throw new Error("source Git object directory is unavailable");
  const gitDir=path.join(engineRoot,".tmp",`w623-git-${hash(copyRoot).slice(0,12)}`);
  fs.mkdirSync(path.dirname(gitDir),{recursive:true});
  git(copyRoot,["init","-q",`--separate-git-dir=${gitDir}`]);
  const info=path.join(gitDir,"objects/info");fs.mkdirSync(info,{recursive:true});fs.writeFileSync(path.join(info,"alternates"),objects.replaceAll("\\","/")+"\n");
  const refs=git(source,["-c",`safe.directory=${source}`,"show-ref"]).split("\n").filter(Boolean).map(line=>line.split(" "));
  fs.writeFileSync(path.join(gitDir,"packed-refs"),"# pack-refs with: fully-peeled sorted\n"+refs.sort((a,b)=>a[1]<b[1]?-1:a[1]>b[1]?1:0).map(([oid,ref])=>`${oid} ${ref}`).join("\n")+"\n");
  const head=git(source,["-c",`safe.directory=${source}`,"rev-parse","HEAD"]);git(copyRoot,["update-ref","refs/heads/w623-rehearsal",head]);git(copyRoot,["symbolic-ref","HEAD","refs/heads/w623-rehearsal"]);
  const value={synthetic:true,isolated:true,gitDir,sourceObjectsReadOnly:objects,sourceHead:head,refsCopied:refs.length};write(marker,value);return value;
}

export function bindCopiedQualificationLedger({copyRoot,sourceRoot,episode}){
  const ref=`refs/wassup-doc/provider-qualification/titanic-works/${episode}`;
  const blob=git(copyRoot,["cat-file","blob",ref]);
  const anchor=JSON.parse(blob.slice(blob.indexOf("\n")+1));
  const relative=path.join("research/channel/provider-qualification",episode,"lineage.jsonl");
  const bytes=fs.readFileSync(path.join(sourceRoot,relative));
  const prefix=bytes.subarray(0,anchor.ledgerByteLength);
  if(prefix.length!==anchor.ledgerByteLength||hash(prefix)!==anchor.ledgerSha256)throw new Error("source qualification ledger changed across the copied anchor");
  const destination=path.join(copyRoot,relative);
  fs.mkdirSync(path.dirname(destination),{recursive:true});
  fs.writeFileSync(destination,prefix);
  const tail=JSON.parse(prefix.toString("utf8").trim().split("\n").at(-1));
  const projectionRelative="build/audit/provider_qualification_release.json";
  const projection=fs.readFileSync(path.join(sourceRoot,projectionRelative));
  if(hash(projection)!==tail.acceptedIdentity?.projectionDigest)throw new Error("source qualification projection changed across the copied anchor");
  const projectionPath=path.join(copyRoot,projectionRelative);
  fs.mkdirSync(path.dirname(projectionPath),{recursive:true});
  fs.writeFileSync(projectionPath,projection);
  return {synthetic:true,anchorRef:ref,ledgerBytes:prefix.length,ledgerSha256:anchor.ledgerSha256,projectionSha256:hash(projection)};
}

function replaceArtifact(root,receipt,role,payload){
  const row=receipt.outputs.find(item=>item.role===role);if(!row)throw new Error(`missing ${receipt.stageId}/${role}`);
  const file=path.join(root,row.path),old=read(path.join(root,row.manifestPath));
  write(file,payload);const digest=`sha256:${hash(fs.readFileSync(file))}`;
  const manifest=createArtifactManifest({runId:receipt.runId,artifactType:role,producerVersion:old.producerVersion,contentHash:digest,payloadSchema:old.payloadSchema,sourceRefs:old.sourceRefs,metadata:old.metadata});
  write(path.join(root,row.manifestPath),manifest);
  row.sha256=digest;row.bytes=fs.statSync(file).size;row.manifestHash=`sha256:${hash(fs.readFileSync(path.join(root,row.manifestPath)))}`;
  write(file+".synthetic.json",{synthetic:true,sourceStage:receipt.stageId,role,sha256:digest});
}

function syntheticStill(root,episode,runId){
  const relative=`videos/${episode}/_work/${runId}/W623_SYNTHETIC_owned_still.jpg`,file=path.join(root,relative);
  fs.mkdirSync(path.dirname(file),{recursive:true});
  if(!fs.existsSync(file)){
    const ffmpeg=require("ffmpeg-static"),result=spawnSync(ffmpeg,["-hide_banner","-loglevel","error","-f","lavfi","-i","color=c=navy:s=1920x1080","-frames:v","1","-q:v","3","-y",file],{shell:false,windowsHide:true,encoding:"utf8",timeout:60000});
    if(result.error||result.status!==0)throw new Error(`synthetic still generation failed: ${result.error?.message||result.stderr}`);
  }
  write(file+".synthetic.json",{synthetic:true,kind:"owned-test-still",sha256:`sha256:${hash(fs.readFileSync(file))}`});
  return {relative,sha256:hash(fs.readFileSync(file)),bytes:fs.statSync(file).size};
}

// The synthetic stand-in for a requirement whose real candidates include video is a moving clip, so the rehearsal keeps the real media mix
// (2026-10-17: an all-still seed made P07 miss the channel's moving-footage floor, an artifact of the seed rather than the engine).
const SYNTHETIC_CLIP_MS=30000;
function syntheticClip(root,episode,runId){
  const relative=`videos/${episode}/_work/${runId}/W623_SYNTHETIC_owned_clip.mp4`,file=path.join(root,relative);
  fs.mkdirSync(path.dirname(file),{recursive:true});
  if(!fs.existsSync(file)){
    const ffmpeg=require("ffmpeg-static"),result=spawnSync(ffmpeg,["-hide_banner","-loglevel","error","-f","lavfi","-i",`testsrc2=s=1920x1080:r=30:d=${SYNTHETIC_CLIP_MS/1000}`,"-c:v","libx264","-preset","veryfast","-crf","38","-pix_fmt","yuv420p","-an","-movflags","+faststart","-y",file],{shell:false,windowsHide:true,encoding:"utf8",timeout:180000});
    if(result.error||result.status!==0)throw new Error(`synthetic clip generation failed: ${result.error?.message||result.stderr}`);
  }
  write(file+".synthetic.json",{synthetic:true,kind:"owned-test-clip",sha256:`sha256:${hash(fs.readFileSync(file))}`});
  return {relative,sha256:hash(fs.readFileSync(file)),bytes:fs.statSync(file).size,durationMs:SYNTHETIC_CLIP_MS,codec:"h264"};
}

/** One synthetic owned candidate for a requirement, checked by the engine's own P05 pair checks (shared by the P05 seed and the P08 ladder picks). */
function syntheticCheckedPair({requirement,motion,kit,capabilities,capById,salt=""}){
  const {still,clip,template,videoTemplate,templateAsset,videoTemplateAsset}=kit;
  const itemId=`SYNTHETIC-${hash(salt+requirement.opportunityId).slice(0,20)}`,candidateId=`owned-library:${itemId}`,rightUrl=`https://synthetic.invalid/rights/${itemId}`,directUrl=`https://synthetic.invalid/media/${itemId}.jpg`;
  const media=motion?clip:still;
  const candidate=structuredClone(motion?videoTemplate:template);candidate.candidateId=candidateId;candidate.providerId="owned-library";candidate.providerItemId=itemId;candidate.mediaType="image";candidate.sourceUrl=null;candidate.directUrl=directUrl;candidate.thumbnailUrl=null;candidate.rights={status:"KNOWN",license:"owned",statement:"SYNTHETIC W623 owned test still",evidenceUri:rightUrl};candidate.technical={mimeType:"image/jpeg",codec:"mjpeg",bytes:still.bytes,width:1920,height:1080,durationMs:null,frameRate:null,colorSpace:null,audioChannels:null};candidate.relevance={queryTerms:[],matchedTerms:[],coverage:1,score:100,warning:false};candidate.contentHash=still.sha256;candidate.requestHash=hash(`SYNTHETIC:${candidateId}`);candidate.fieldStates={mediaType:"VALUE",sourceUrl:"NOT_APPLICABLE",directUrl:"VALUE",thumbnailUrl:"NOT_APPLICABLE",rights:"VALUE",mimeType:"VALUE",codec:"VALUE",bytes:"VALUE",width:"VALUE",height:"VALUE",durationMs:"NOT_APPLICABLE",frameRate:"NOT_APPLICABLE",colorSpace:"UNKNOWN",audioChannels:"NOT_APPLICABLE",contentHash:"VALUE"};candidate.provenance={contractHash:hash("SYNTHETIC-owned-contract"),requestHash:candidate.requestHash,rawRecordHash:hash(candidateId),queryVariantId:hash(candidateId).slice(0,24),retrievedAt:new Date().toISOString()};candidate.transferRecipe={providerId:"owned-library",providerItemId:itemId,recordUri:null,adapterHash:hash("SYNTHETIC-adapter"),contractHash:candidate.provenance.contractHash,sourceKind:"image",renditionPolicy:"selected",providerMetadata:{}};
  if(motion){candidate.mediaType="video";candidate.directUrl=`https://synthetic.invalid/media/${itemId}.mp4`;candidate.rights.statement="SYNTHETIC rehearsal owned test clip";candidate.technical={mimeType:"video/mp4",codec:"h264",bytes:clip.bytes,width:1920,height:1080,durationMs:clip.durationMs,frameRate:30,colorSpace:null,audioChannels:null};candidate.contentHash=clip.sha256;candidate.fieldStates={...candidate.fieldStates,durationMs:"VALUE",frameRate:"VALUE"};candidate.transferRecipe.sourceKind="video";}
  const rubric={...(requirement.relevanceRubric||{}),minimumScore:0,minimumCoverage:0,observationRequired:false},checkContext=buildCandidateCheckContext({requirement,rubric}),probe={status:"PASS",measured:{durationMs:media.durationMs,bytes:media.bytes,codec:media.codec,width:1920,height:1080,mediaKind:"video",fileSha256:media.sha256},evidenceRef:{kind:"media-probe",sha256:media.sha256,source:"local-file",path:path.basename(media.relative)}};
  const check=runCandidateChecks({candidate,requirement,checkContext,capabilitySnapshot:capabilities,mediaProbe:probe});if(check.decision!=="ELIGIBLE_FOR_EDITORIAL_REVIEW")throw new Error(`synthetic check rejected ${requirement.opportunityId}: ${check.checks.filter(row=>row.status!=="PASS"&&row.status!=="NOT_APPLICABLE").map(row=>row.type+":"+row.reason).join(";")}`);
  const asset=structuredClone(motion?videoTemplateAsset:templateAsset);asset.assetId=`asset-v1-${hash(candidateId)}`;asset.candidateId=candidateId;asset.kind=motion?"video":"image";asset.path=media.relative;asset.sourceHash=media.sha256;asset.rightsReceiptHash=check.checks.find(row=>row.type==="rights").evidenceRef.sha256;asset.recipe={providerId:"owned-library",sourceUrl:null,providerItemId:itemId,contractHash:candidate.provenance.contractHash,parametersHash:hash(motion?"SYNTHETIC-clip":"SYNTHETIC-still")};asset.geometry={width:1920,height:1080};asset.probeHash=media.sha256;asset.lifetime="transient-candidate";asset.inputHashes={candidate:hash(candidate)};
  check.checkedPair=buildPCheckedPair({candidate,requirement,check,checkContext,materialization:{sourceHash:media.sha256,probe}});if(validateCandidateCheck(check).length)throw new Error(`synthetic pair is invalid for ${requirement.opportunityId}`);
  // Every qualified treatment the requirement lists (as real P05 offers candidate x treatment), bounded like a real option ledger.
  const treatmentIds=(requirement.candidateTreatmentIds||[]).filter(id=>{const row=capById.get(id);return row?.status==="qualified"&&treatmentDataSatisfied(row,candidateDataKinds(requirement));}).slice(0,4),treatmentId=treatmentIds[0];if(!treatmentId)throw new Error(`no qualified synthetic still treatment for ${requirement.opportunityId}`);
  return {candidate,check,checkContext,asset,treatmentId,treatmentIds,itemId,candidateId};
}

export async function seedSyntheticP05({copyRoot,sourceRoot=liveRoot,episode,runId}){
  const p00=read(receiptPath(copyRoot,episode,"P00")),p03=read(receiptPath(copyRoot,episode,"P03")),p04=read(receiptPath(copyRoot,episode,"P04")),p05=read(receiptPath(copyRoot,episode,"P05"));
  const requirements=rolePayload(copyRoot,p03,"opportunities").items,candidates=rolePayload(copyRoot,p05,"candidates"),checks=rolePayload(copyRoot,p05,"checks"),contexts=rolePayload(copyRoot,p05,"check-contexts"),options=rolePayload(copyRoot,p05,"motion-options"),material=rolePayload(copyRoot,p05,"source-materializations"),demand=rolePayload(copyRoot,p05,"demand"),dataSources=rolePayload(copyRoot,p04,"data-sources"),dataValues=rolePayload(copyRoot,p04,"data-values"),capabilities=rolePayload(copyRoot,p00,"capability-snapshot");
  const still=syntheticStill(copyRoot,episode,runId),template=candidates.items.find(row=>row.mediaType==="image"&&row.contentHash&&row.fieldStates?.mimeType==="VALUE"),templateAsset=material.assets.find(row=>row.kind==="image");
  if(!template||!templateAsset)throw new Error("no checked image template is available for synthetic stills");
  still.codec="mjpeg";still.durationMs=null;
  const clip=syntheticClip(copyRoot,episode,runId),videoTemplate=candidates.items.find(row=>row.mediaType==="video"&&row.contentHash&&row.fieldStates?.mimeType==="VALUE"),videoTemplateAsset=material.assets.find(row=>row.kind==="video");
  if(!videoTemplate||!videoTemplateAsset)throw new Error("no checked video template is available for synthetic clips");
  const videoCandidateIds=new Set(candidates.items.filter(row=>row.mediaType==="video").map(row=>row.candidateId)),motionRequirementIds=new Set(checks.items.filter(row=>videoCandidateIds.has(row.candidateId)).map(row=>row.requirementId));
  const ladderPolicy=loadFallbackLadderPolicy(copyRoot),held=new Set(requirements.filter(row=>row.kind==="base"&&["MANDATORY","REQUIRED","essential"].includes(row.requiredness)&&row.claimLevel!=="abstract"&&planLadder(row,ladderPolicy).length).filter((_,index)=>index%10===0).map(row=>row.opportunityId));
  // Held = simulated base-footage gaps (ladder-pending shots); essential overlays (data, maps, tracked) are never budget-dropped by P05.
  const currentById=new Map(requirements.map(row=>[row.opportunityId,row]));
  // The archived templates were produced for the old P03; the re-derived P03 keeps a subset of its opportunities, so every row of a
  // requirement the current P03 no longer has is dropped (P06 refuses an option that names a missing current requirement).
  const current=row=>currentById.has(row?.requirementId);
  const pruneDemand=value=>{for(const key of ["requirements","gaps","notNeeded","deferred"])if(Array.isArray(value[key]))value[key]=value[key].filter(current);return value;};
  options.items=options.items.filter(current);checks.items=checks.items.filter(current);contexts.items=contexts.items.filter(ctx=>currentById.has(ctx.requirement?.opportunityId));dataSources.sources=dataSources.sources.filter(current);pruneDemand(demand);
  const accepted=checks.items.filter(row=>row.decision==="ELIGIBLE_FOR_EDITORIAL_REVIEW"&&!held.has(row.requirementId)&&contexts.items.some(ctx=>ctx.requirement?.opportunityId===row.requirementId&&JSON.stringify(ctx.requirement)===JSON.stringify(currentById.get(row.requirementId))&&ctx.contextHash===row.checkContextHash)),acceptedByReq=new Map();for(const row of accepted){const prior=acceptedByReq.get(row.requirementId);if(!prior||(row.visualAssessment?.score||row.luna?.score||0)>(prior.visualAssessment?.score||prior.luna?.score||0))acceptedByReq.set(row.requirementId,row);}
  if(held.size){checks.items=checks.items.filter(row=>!held.has(row.requirementId));for(const ledger of options.items.filter(row=>held.has(row.requirementId)))for(const option of ledger.options){option.status="not-needed";option.reason="budget";}demand.notNeeded=options.items.flatMap(row=>row.options.filter(option=>option.status==="not-needed").map(option=>({optionId:option.optionId,requirementId:row.requirementId,candidateId:option.candidateId,status:"not-needed",reason:option.reason||"budget"})));demand.summary.notNeeded=demand.notNeeded.length;}
  // Every accepted real candidate can be chosen by P07 (not only the best per requirement), so all of their files are copied.
  const usedRealIds=new Set(checks.items.filter(row=>row.decision==="ELIGIBLE_FOR_EDITORIAL_REVIEW").map(row=>row.candidateId));for(const asset of material.assets.filter(row=>usedRealIds.has(row.candidateId))){const from=path.join(sourceRoot,asset.path),to=path.join(copyRoot,asset.path);if(!fs.existsSync(from))throw new Error(`accepted source material is absent: ${asset.candidateId}`);fs.mkdirSync(path.dirname(to),{recursive:true});if(fs.existsSync(to))continue;try{fs.linkSync(from,to);}catch{fs.copyFileSync(from,to);}}
  const capById=new Map(capabilities.treatments.map(row=>[row.id,row]));let syntheticCount=0;
  for(const requirement of requirements){
    if(acceptedByReq.has(requirement.opportunityId)||held.has(requirement.opportunityId))continue;
    // A tracked-annotation requirement (F21 part B) is grounded on video only, so its synthetic source is the clip; a further
    // deterministic 35% of rows get the clip so the seed is not capped below the moving-footage target by the OLD P03 video set.
    const motion=motionRequirementIds.has(requirement.opportunityId)||(requirement.candidateTreatmentIds||[]).some(id=>TRACKED_TREATMENT_IDS.includes(id))||parseInt(hash(`SYNTHETIC-motion:${requirement.opportunityId}`).slice(0,4),16)%100<35,{candidate,check,checkContext,asset,treatmentId,treatmentIds,candidateId}=syntheticCheckedPair({requirement,motion,kit:{still,clip,template,videoTemplate,templateAsset,videoTemplateAsset},capabilities,capById});
    // A requirement the archived P04 never saw (new F21 map/tracked rows, re-anchored shots) gets an empty ledger from a template row.
    let ledger=options.items.find(row=>row.requirementId===requirement.opportunityId);if(!ledger){const template=options.items.find(row=>row.options.length);if(!template)throw new Error("no motion option ledger template");ledger={...structuredClone(template),requirementId:requirement.opportunityId,options:[]};options.items.push(ledger);}const option=structuredClone(ledger.options[0]||options.items.find(row=>row.options.length)?.options[0]);if(!option)throw new Error("no motion option template");option.optionId=`motion-v1-${hash(candidateId+treatmentId).slice(0,32)}`;option.providerId="owned-library";option.queryVariantId=candidate.provenance.queryVariantId;option.pageKey=`page-v1-${hash(candidateId)}`;option.candidateId=candidateId;option.treatmentId=treatmentId;option.dataSourceHash=null;option.audioOption={kind:"none",candidateId:null,sourceHash:null};option.generationEligibility={eligible:false,reason:"POLICY_NOT_ELIGIBLE"};delete option.status;delete option.reason;
    if((requirement.dataRefs||[]).length){const dataSourceHash=hash(`SYNTHETIC-data:${candidateId}`),source={runId,requirementId:requirement.opportunityId,providerId:"owned-library",queryVariantId:candidate.provenance.queryVariantId,pageKey:option.pageKey,candidateId,dataSourceHash,dataKinds:[...new Set(requirement.dataRefs.map(row=>row.kind))],status:"completed",frontierEvidence:{status:"completed",attempt:1,nextEligibleAt:null,errors:[]}};dataSources.sources.push(source);option.dataSourceHash=dataSourceHash;}
    candidates.items.push(candidate);checks.items.push(check);contexts.items.push(checkContext);material.assets.push(asset);ledger.options.push(option);for(const extra of treatmentIds.slice(1))ledger.options.push({...structuredClone(option),optionId:`motion-v1-${hash(candidateId+extra).slice(0,32)}`,treatmentId:extra});syntheticCount++;
  }
  // The P05 gate recounts the handoff census from the (pruned + synthetic) options, checks and gaps.
  demand.notNeeded=options.items.flatMap(row=>row.options.filter(option=>option.status==="not-needed").map(option=>({optionId:option.optionId,requirementId:row.requirementId,candidateId:option.candidateId,status:"not-needed",reason:option.reason||"budget"})));
  demand.summary.notNeeded=demand.notNeeded.length;demand.summary.unmet=demand.gaps.length;
  demand.summary.checked=checks.items.length;
  const known={"Arizona":[-111.9,34.2],"Nevada":[-116.9,39.3],"Hoover Dam":[-114.74,36.02],"Lake Mead":[-114.6,36.15],"Colorado River":[-114.73,36.01],"Boulder City":[-114.83,35.98],"Ragtown":[-114.75,36.03],"Hualapai ancestral homelands":[-113.4,35.9],"Mexico":[-102.5,23.6]};let syntheticCoordinates=0;
  // The P04 gate demands exactly the routed data demands of the CURRENT P03 (re-derived above); the archived template covers a superset.
  const demanded=dataDemandValueIds({opportunities:requirements,registryRoot:copyRoot}),templateById=new Map(dataValues.values.map(row=>[row.valueId,row])),absent=demanded.filter(id=>!templateById.has(id));
  // F20b folds a replacement rule's data needs into its shot's base row, so the same (dataKind, refId) demand now carries the base row's
  // opportunityId: rebuild it from the archived row of the same kind and ref. A demand with no archived kind/ref still fails closed.
  for(const id of absent){const match=requirements.flatMap(op=>(op.dataRefs||[]).flatMap(ref=>(ref.refIds?.length?ref.refIds:[null]).map(refId=>({op,dataKind:ref.kind,refId})))).find(row=>valueIdFor({opportunityId:row.op.opportunityId,dataKind:row.dataKind,refId:row.refId})===id);const template=match&&dataValues.values.find(row=>row.dataKind===match.dataKind&&(row.refId??null)===(match.refId??null));if(template){templateById.set(id,sealDataValueRow({...template,opportunityId:match.op.opportunityId}));continue;}
    // A (kind, ref) the archived P04 never saw (F21 places such as Boulder City): an honest UNRESOLVED row built like P04's own demand
    // (label from the opportunity context); coordinates are then resolved synthetically below, any other kind stays an unresolved miss.
    const kindTemplate=match&&dataValues.values.find(row=>row.dataKind===match.dataKind);if(!kindTemplate)throw new Error(`synthetic seed: data demand ${id} (${match?.dataKind||"unknown kind"} ${match?.refId||""}) of the current P03 has no archived P04 row of the same kind`);
    const context=match.op.context||{},label=["coordinates","region-geometry"].includes(match.dataKind)?(context.places||[]).find(row=>row.placeId===match.refId)?.label:match.dataKind==="model3d"?(context.entities||[]).find(row=>row.entityId===match.refId)?.name:null;if(!label)throw new Error(`synthetic seed: data demand ${id} has no context label for ${match.refId}`);
    const contextTerms=[...new Set([...(context.places||[]).map(row=>row.label),...(context.entities||[]).map(row=>row.name)].map(value=>String(value||"").trim()).filter(value=>value.length>=3&&value!==label))].sort();
    templateById.set(id,sealDataValueRow({...kindTemplate,opportunityId:match.op.opportunityId,refId:match.refId,query:{label,contextTerms},status:"UNRESOLVED",sourceId:null,value:null,provenance:null,rights:null,attempts:[],code:"NOT_RESOLVED"}));}
  const rows=demanded.map(id=>templateById.get(id)).map(row=>{if(row.dataKind!=="coordinates"||row.status==="RESOLVED")return row;const label=row.query.label||row.refId,coords=known[label]||[-110+(parseInt(hash(label).slice(0,4),16)%2000)/100,30+(parseInt(hash(label).slice(4,8),16)%1500)/100],url=`https://synthetic.invalid/coordinates/${encodeURIComponent(label)}`,exchange={url,sha256:hash(`SYNTHETIC:${label}`)};syntheticCoordinates++;return sealDataValueRow({...row,status:"RESOLVED",sourceId:"w623-synthetic",value:{type:"coordinate-point",crs:"OGC:CRS84",lon:coords[0],lat:coords[1],label,externalId:null},provenance:{sourceUrl:url,adapter:"w623-synthetic",contractRef:{file:"W623_SYNTHETIC.json",path:null},transport:"synthetic",exchanges:[exchange],disambiguation:{method:"exact-unique-label",matchedTerms:[label]},retrievedAt:new Date().toISOString()},rights:{license:"owned",attribution:"SYNTHETIC W623 coordinate",commercialUse:false,evidenceRef:url},attempts:[{sourceId:"w623-synthetic",rank:1,status:"resolved",code:null,message:"SYNTHETIC rehearsal coordinate",cached:false,nextEligibleAt:null,exchanges:[exchange]}],code:null});});
  const sealedValues=sealDataValueSet({episodeId:episode,runId,registryHash:dataValues.registryHash,values:rows});
  replaceArtifact(copyRoot,p04,"data-sources",dataSources);replaceArtifact(copyRoot,p04,"data-values",sealedValues);
  const discoveryDemand=pruneDemand(rolePayload(copyRoot,p04,"demand"));for(const row of discoveryDemand.requirements)row.expectedAccepts=Math.max(0,row.have*row.acceptRate);replaceArtifact(copyRoot,p04,"demand",discoveryDemand);
  const judgeCalls=rolePayload(copyRoot,p05,"luna-call-receipts");judgeCalls.calls=judgeCalls.calls.filter(call=>checks.items.some(check=>check.candidateHash===String(call.candidateHash||"").replace(/^sha256:/,"")&&check.requirementHash===String(call.requirementHash||"").replace(/^sha256:/,"")));
  for(const [role,payload] of [["candidates",candidates],["checks",checks],["check-contexts",contexts],["motion-options",options],["source-materializations",material],["demand",demand],["luna-call-receipts",judgeCalls]])replaceArtifact(copyRoot,p05,role,payload);
  const currency=assessP00Currency({root:copyRoot,episode,runId});if(!currency.ok)throw new Error(`synthetic seed cannot bind current P00: ${currency.errors.join("; ")}`);
  const runConfig={...currency.context.runConfig,inputHashes:currency.context.inputHashes},base=path.join(copyRoot,"build/runtime/pipeline",episode);
  for(const [stage,template] of [["P04",p04],["P05",p05]]){
    for(const row of template.outputs)write(path.join(copyRoot,row.path)+".synthetic.json",{synthetic:true,stage,role:row.role,sha256:row.sha256});
    fs.unlinkSync(receiptPath(copyRoot,episode,stage));
    const context={root:copyRoot,episode,jobId:template.jobId,runId,stageId:stage,stageRunId:template.stageRunId,runConfig,paths:{base,run:path.join(base,"runs",runId),receipts:path.join(base,"receipts")}};
    const outputs=template.outputs.map(row=>({...row,manifest:read(path.join(copyRoot,row.manifestPath))}));
    const receipt=await commitPStage({context,outputs,workUnits:[]});
    write(receiptPath(copyRoot,episode,stage)+".synthetic.json",{synthetic:true,reason:"W624 contained P04/P05 bridge",receiptHash:hash(fs.readFileSync(receiptPath(copyRoot,episode,stage)))});
    const valid=await validatePStageReceipt({root:copyRoot,episode,jobId:receipt.jobId,runId,stageId:stage,receipt,phase:"resume"});if(!valid.ok)throw new Error(`synthetic ${stage} receipt rejected: ${valid.errors.slice(0,8).join("; ")}`);
  }
  return {synthetic:true,syntheticCount,heldRequired:held.size,syntheticCoordinates,retainedJudgedRequirements:acceptedByReq.size,sourceAssetsCopied:material.assets.filter(row=>usedRealIds.has(row.candidateId)).length};
}

export function rehearsalCopyFilter(relative,isDirectory,runId,episode){
  const p=relative.replaceAll("\\","/");
  if(p==="archive"||p.startsWith("archive/")||p==="assets/history"||p.startsWith("assets/history/")||p==="assets/vendor"||p.startsWith("assets/vendor/"))return false;
  if(p==="videos")return true;
  if(p.startsWith("videos/"))return p==="videos/"+episode||p==="videos/"+episode+"/build"||p==="videos/"+episode+"/build/transcript"||p.startsWith("videos/"+episode+"/build/transcript/");
  if(p==="assets")return true;
  if(p.startsWith("assets/"))return isDirectory||p==="assets/TH_Converted.mp3";
  const runtime="build/runtime/";
  if(p.startsWith(runtime)){
    const rest=p.slice(runtime.length);
    for(const excluded of ["episode-media","provider_pages","loc-cache","venv-cv","claude_bridge","codex-text","checkpoints"]){if(rest===excluded||rest.startsWith(excluded+"/"))return false;}
    const runs=`pipeline/${episode}/runs/`;
    if(rest.startsWith(runs)){const tail=rest.slice(runs.length);if(tail&&tail.split("/")[0]!==runId)return false;}
  }
  return true;
}

// The archived P04/P05 receipts of the source run are the synthetic seed's templates (W624).
export function restoreP04P05Templates({copyRoot,episode,archiveRelative,force=false}){
  // force: a reseed on a reused copy starts again from the archived templates, never from its own earlier synthetic output.
  if(!force&&fs.existsSync(receiptPath(copyRoot,episode,"P04")))return;
  const copy={copyRoot};
  for(const stage of ["P04","P05"]){const archived=read(path.join(copy.copyRoot,archiveRelative,`build/runtime/pipeline/${episode}/receipts/${stage}.json`));for(const row of archived.outputs){for(const relative of [row.path,row.manifestPath]){const from=path.join(copy.copyRoot,archiveRelative,relative),to=path.join(copy.copyRoot,relative);if(!fs.existsSync(from))throw new Error(`archived ${stage} template is missing ${relative}`);fs.mkdirSync(path.dirname(to),{recursive:true});fs.copyFileSync(from,to);}}write(receiptPath(copy.copyRoot,episode,stage),archived);}
}

export function prepareCopy({sourceRoot=liveRoot,scratch=scratchRoot,rederiveP03=false}={}){
  const reuse=process.env.W624_COPY_ROOT;
  if(reuse&&!path.resolve(reuse).startsWith(path.resolve(scratch)+path.sep))throw new Error("W624_COPY_ROOT must be inside rehearsal scratch");
  // 2026-10-19: a reused copy carries its own source run; the live channel has moved on to a newer run, so read the pointer and the
  // archived P05 receipt from the copy instead of refusing.
  const pointerRoot=reuse?path.resolve(reuse):sourceRoot;
  const binding=read(path.join(pointerRoot,"build/intake/current_input_binding.json"));
  const pointer=read(path.join(pointerRoot,"build/runtime/pipeline",binding.episode,"current.json"));
  const {episodeId:episode,runId}=pointer;
  if(!runId.startsWith(prefix))throw new Error(`expected the W623 source run ${prefix}, got ${runId}`);
  const archiveRelative=path.join("build/runtime/pipeline",episode,"runs",runId,"reopen_archive/1/files");
  if(!fs.existsSync(path.join(pointerRoot,archiveRelative,"build/runtime/pipeline",episode,"receipts/P05.json")))throw new Error("archived P05 receipt missing");
  const copy=reuse?{copyRoot:path.resolve(reuse),runDir:path.dirname(path.resolve(reuse)),stats:{reused:true}}:createContainedCopy({sourceRoot,scratchRoot:scratch,withCodexCli:false,shouldCopy:(relative,isDirectory)=>rehearsalCopyFilter(relative,isDirectory,runId,episode)});
  isolateCopyGit({copyRoot:copy.copyRoot,sourceRoot});
  // A reused copy already holds its bound ledger + projection; re-verify them against the copy's own anchor (the live channel moved on).
  bindCopiedQualificationLedger({copyRoot:copy.copyRoot,sourceRoot:reuse?copy.copyRoot:sourceRoot,episode});
  if(!rederiveP03)restoreP04P05Templates({copyRoot:copy.copyRoot,episode,archiveRelative});
  const jobRoot=path.join(copy.copyRoot,"production/jobs"),jobFolder=fs.readdirSync(jobRoot,{withFileTypes:true}).filter(row=>row.isDirectory()).find(row=>{try{return read(path.join(jobRoot,row.name,"job.json")).jobId===pointer.jobId;}catch{return false;}});
  if(!jobFolder)throw new Error(`job missing: ${pointer.jobId}`);
  const jobPath=path.join("production/jobs",jobFolder.name);
  const marker={schemaVersion:"W624DownstreamRehearsalV1",synthetic:true,episode,runId,sourceRunPrefix:prefix,sourceArchive:archiveRelative,preparedAt:new Date().toISOString()};
  fs.writeFileSync(path.join(copy.copyRoot,"W623_SYNTHETIC.json"),JSON.stringify(marker,null,2)+"\n");
  return {...copy,episode,runId,jobPath,marker,archiveRelative,jobId:pointer.jobId};
}

/**
 * Mirror the adoption of the current engine: the next ship's engine rebind reopens EP001 at or before P03 (P03's traced reads changed,
 * e.g. F20 501133b), so the copy reopens from P03 through the production reopen and re-derives P03 with the current engine. Visual
 * plans come only from the content-addressed cache; a miss fails closed (a rehearsal never makes a model call and never completes P03
 * with a beat that lost its plan).
 */
export async function rederiveP03({copy}){
  const marker=path.join(copy.runDir,"p03-rederive.json");
  if(fs.existsSync(marker)&&fs.existsSync(receiptPath(copy.copyRoot,copy.episode,"P03"))){restoreP04P05Templates({...copy,force:process.env.W624_RESEED==="1"});return read(marker);}
  // A previous attempt that failed after the reopen leaves P03 without a receipt; re-derive again (nothing to reopen twice).
  const p03Receipt=receiptPath(copy.copyRoot,copy.episode,"P03"),before=fs.existsSync(p03Receipt)?hash(fs.readFileSync(p03Receipt)):null;
  const reopen=before===null?{reopened:false,reason:"P03 already reopened by an earlier attempt"}:reopenPStages({root:copy.copyRoot,episode:copy.episode,job:{jobId:copy.jobId},firstStage:"P03",cause:"director-reopen",details:{reason:"W624 rehearsal: current engine adoption re-derives P03",synthetic:true}});
  const misses=[],opusClient={getTaskSpec:()=>({model:null,provider:null}),call:async(task,request)=>{misses.push({task,request});throw Object.assign(new Error("rehearsal visual-plan cache miss"),{code:"REHEARSAL_CACHE_MISS"});}};
  const start=performance.now(),result=await runStageInProcess({copyRoot:copy.copyRoot,stageId:"P03",episode:copy.episode,jobPath:copy.jobPath,services:{pRouteClients:{opusClient,lunaClient:null}}});
  if(misses.length){
    // Each miss becomes a prompt file named by its cache entry; plan/tools/p03_plan_requests.mjs installs validated answers into the
    // content-addressed plan cache (the same entries the live P03 reads after adoption), then the rehearsal runs again.
    const dir=path.join(copy.runDir,"p03-plan-requests");fs.mkdirSync(dir,{recursive:true});
    for(const {request} of misses){
      const kind=visualPlanRequestKind(request.systemText);if(!kind)throw new Error("P03 asked for a model call that is not a visual plan");
      const entry=visualPlanCacheEntry({replan:kind==="replan",payload:JSON.parse(request.userText)}),stem=entry.name.replace(/\.json$/,"");
      write(path.join(dir,`${stem}.request.json`),{schemaVersion:"P03PlanRequestV1",kind,cacheName:entry.name,identity:entry.identity,cacheSchemaVersion:entry.schemaVersion,shotIds:(kind==="replan"?JSON.parse(request.userText).replan:JSON.parse(request.userText).shots).map(row=>row.shotId),systemText:request.systemText,userText:request.userText});
      fs.writeFileSync(path.join(dir,`${stem}.md`),["# P03 visual plan request (Opus, JSON only)","","## System","",request.systemText,"","## User","",request.userText,"","## Output","",`Write ONLY the JSON answer to: ${path.join(dir,`${stem}.answer.json`)}`,""].join("\n"));
    }
    throw new Error(`P03 re-derive needs ${misses.length} visual plan(s) that are not cached; prompts in ${dir}`);
  }
  if(result.status!=="COMPLETE")throw new Error(`P03 re-derive did not complete: ${result.status} ${result.error?.code||""} ${result.error?.message||""}`);
  const receipt=read(receiptPath(copy.copyRoot,copy.episode,"P03")),opportunities=rolePayload(copy.copyRoot,receipt,"opportunities").items;
  const summary={stageId:"P03",status:result.status,wallClockMs:Math.round(performance.now()-start),reopenSeq:reopen.seq,reopenedStages:reopen.reopenedStages,receiptChanged:hash(fs.readFileSync(receiptPath(copy.copyRoot,copy.episode,"P03")))!==before,opportunities:opportunities.length};
  restoreP04P05Templates(copy);
  write(marker,summary);
  return summary;
}

export async function main(){
  const copy=prepareCopy({rederiveP03:true});
  const ledger={network:[]},offline=process.env.W626_CHAIN_LIVE!=="1",liveStages=new Set(String(process.env.W624_LIVE_STAGES||"").split(",").map(row=>row.trim()).filter(Boolean));
  let guard=offline?installNetworkGuard({ledger}):{restore(){}};
  try{
    const p03=await rederiveP03({copy});
    console.log(JSON.stringify(p03));
    const seedMarker=path.join(copy.runDir,"synthetic-p05-seed.json");
    const seed=process.env.W624_RESEED==="1"||!fs.existsSync(seedMarker)?await seedSyntheticP05({copyRoot:copy.copyRoot,episode:copy.episode,runId:copy.runId}):read(seedMarker);
    // A new synthetic P05 changes P06's inputs: reopen P06 onward through production reopenPStages, as an adoption would, so no stale work unit survives.
    if(process.env.W624_RESEED==="1"||!fs.existsSync(seedMarker)){write(seedMarker,seed);reopenPStages({root:copy.copyRoot,episode:copy.episode,job:{jobId:copy.jobId},firstStage:"P06",cause:"director-reopen",details:{reason:"W624 rehearsal: synthetic P05 reseed reopens P06 onward",synthetic:true}});}
    // W624_REOPEN_FROM=<Pxx>: an engine fix changed that stage's inputs, so reopen it onward through production reopenPStages (as the
    // ship's adoption does), which retires its stale checkpoints instead of hand-deleting them.
    if(/^P(0[6-9]|1[0-3])$/.test(process.env.W624_REOPEN_FROM||""))console.log(JSON.stringify({reopen:reopenPStages({root:copy.copyRoot,episode:copy.episode,job:{jobId:copy.jobId},firstStage:process.env.W624_REOPEN_FROM,cause:"director-reopen",details:{reason:`W624 rehearsal: engine fix reopens ${process.env.W624_REOPEN_FROM} onward`,synthetic:true}})}).slice(0,400));
    const responses={schemaVersion:"OfflineRehearsalResponsesV1",label:"SYNTHETIC",episode:copy.episode,responses:{P07:{pRouteClients:{opus:{},luna:{}}}}},priorReportPath=path.join(copy.runDir,"report.json");
    // W624_START_STAGE resumes the stage chain; every earlier stage must already hold a COMPLETE contained receipt.
    const chainStages=REHEARSAL_STAGE_CHAIN,startAt=process.env.W624_START_STAGE?chainStages.indexOf(process.env.W624_START_STAGE):0;
    if(startAt<0)throw new Error(`W624_START_STAGE must be one of ${chainStages.join(", ")}`);
    const prior=startAt>0&&fs.existsSync(priorReportPath)?read(priorReportPath):null,stages=Array.isArray(prior?.stages)?prior.stages.filter(row=>chainStages.indexOf(row.stageId)>-1&&chainStages.indexOf(row.stageId)<startAt&&row.status==="COMPLETE"):[];
    for(const earlier of chainStages.slice(0,startAt))if(!stages.some(row=>row.stageId===earlier)){const file=receiptPath(copy.copyRoot,copy.episode,earlier);if(!fs.existsSync(file))throw new Error(`resume at ${chainStages[startAt]} requires a contained ${earlier} receipt`);if(earlier==="P06"&&rolePayload(copy.copyRoot,read(file),"inventory-gate").status!=="PASS")throw new Error("resume requires a passing contained P06 gate");stages.push({stageId:earlier,status:"COMPLETE",error:null,wallClockMs:null,receiptHash:hash(fs.readFileSync(file))});}
    for(const stageId of chainStages.slice(startAt)){
      const services=stageId==="P09"?syntheticP09Services({copyRoot:copy.copyRoot,episode:copy.episode,runId:copy.runId,responses}):stageId==="P08"?syntheticP08Services({copyRoot:copy.copyRoot,episode:copy.episode,runId:copy.runId,responses}):stageId==="P06"?{subjectGrounding:syntheticSubjectGrounding,p06GapRecovery:async({gaps})=>gaps.map(gap=>({gapId:gap.opportunityId,disposition:"BLOCKED",variantKeys:[],inputManifestHashes:[],outputManifestHashes:[],actualDecisionReceipt:null,error:{schemaVersion:"CommonErrorV1",code:"COVERAGE_BLOCK",action:"STOP",message:"SYNTHETIC rehearsal gap",retryable:false}}))}:syntheticP07Services({copyRoot:copy.copyRoot,episode:copy.episode,runId:copy.runId,responses});
      // W624_LIVE_STAGES=P09,...: that stage runs with the network guard lifted (free providers + Gemini for real); every other stage stays offline.
      const live=offline&&liveStages.has(stageId);if(live)guard.restore();
      let result;const start=performance.now();
      try{result=await runStageInProcess({copyRoot:copy.copyRoot,stageId,episode:copy.episode,jobPath:copy.jobPath,services});}finally{if(live)guard=installNetworkGuard({ledger});}
      stages.push({stageId,status:result.status,error:result.error||null,live,wallClockMs:Math.round(performance.now()-start)});
      write(path.join(copy.runDir,"offline-responses.json"),responses);
      write(path.join(copy.runDir,"report.json"),{schemaVersion:"W624DownstreamRehearsalReportV1",synthetic:true,copyRoot:copy.copyRoot,p03,seed,stages,networkAttempts:ledger.network});
      console.log(JSON.stringify(stages.at(-1)));
      if(result.status==="COMPLETE")continue;
      // P03 is re-derived on the current engine above, so every stage failure is a finding.
      return 1;
    }
    const chain=await runDesignedChain({copyRoot:copy.copyRoot,episode:copy.episode,runId:copy.runId});
    write(path.join(copy.runDir,"designed-chain.json"),chain);
    write(path.join(copy.runDir,"report.json"),{schemaVersion:"W624DownstreamRehearsalReportV1",synthetic:true,copyRoot:copy.copyRoot,p03,seed,stages,designedChain:{file:"designed-chain.json",wallClockMs:chain.wallClockMs},networkAttempts:ledger.network});
    console.log(JSON.stringify({designedChain:"COMPLETE",wallClockMs:chain.wallClockMs,p06:chain.p06,p07:chain.p07,graphHash:chain.p10.graphHash,treatments:chain.p10.nodes.map(node=>node.treatmentId),visualClasses:chain.p10.visualClasses}));
    return 0;
  }finally{guard.restore();}
}
/**
 * W626 designed-beat chain on the contained copy's REAL P03/P04/P06 state (the stale-P03 shot conflict W624 found blocks the stage-level P07, so the
 * chain picks one data-fed map, one chart and one evidence-card opportunity from DIFFERENT beats). Stages exercised: the P06 inventory builder
 * (designed rows), the real P07 allocator with a SYNTHETIC editorial client, and the P10 binder/materializer/compiler + the P10 visual-integrity
 * steps. Map bundles use a recorded fixture tile source (no network). The evidence-card opportunity is a labelled SYNTHETIC clone of a real
 * source-claim opportunity because evidence-card is blocked in the live capability snapshot and absent from EP001's candidate treatments.
 */
export async function runDesignedChain({copyRoot,episode,runId}){
  const started=performance.now(),report={schemaVersion:"W626DesignedChainV1",synthetic:true,episode,runId,notes:[]};
  // W626_CHAIN_LIVE=1: build the map bundles from the real tile source (bounded network) instead of the recorded fixture; the fixture bundle is dropped first.
  const live=process.env.W626_CHAIN_LIVE==="1";report.mapSource=live?"live NASA GIBS tiles + live Natural Earth":"recorded fixture tile bundle";
  if(live){const designedDir=path.join(copyRoot,"videos",episode,"_work",runId,"designed");if(designedDir.startsWith(path.resolve(copyRoot)+path.sep)&&fs.existsSync(designedDir)){if(fs.lstatSync(designedDir).isSymbolicLink())throw new Error("designed dir is a link");fs.rmSync(designedDir,{recursive:true,force:true});}}
  // The contained copy omits assets/vendor and node_modules (size); P11 stages GSAP and the map/3D vendor bundles from the project root, so link/copy them in.
  const gsapCopy=path.join(copyRoot,"assets/vendor/gsap.min.js");if(!fs.existsSync(gsapCopy)){fs.mkdirSync(path.dirname(gsapCopy),{recursive:true});fs.copyFileSync(path.join(engineRoot,"assets/vendor/gsap.min.js"),gsapCopy);}
  const modulesLink=path.join(copyRoot,"node_modules");if(!fs.existsSync(modulesLink))fs.symlinkSync(path.join(engineRoot,"node_modules"),modulesLink,"junction");
  const rc=stage=>read(receiptPath(copyRoot,episode,stage)),p03=rc("P03"),p00=rc("P00"),p02=rc("P02"),p04=rc("P04"),p06=rc("P06");
  const requirements=rolePayload(copyRoot,p03,"opportunities").items,dataValues=rolePayload(copyRoot,p04,"data-values"),capabilities=rolePayload(copyRoot,p00,"capability-snapshot"),alignment=rolePayload(copyRoot,p02,"narration-alignment"),realInventory=rolePayload(copyRoot,p06,"inventory-summary");
  const registry=loadTreatmentRegistry(copyRoot),designedByOp=new Map(realInventory.usable.filter(row=>row.kind==="designed").map(row=>[row.opportunityId,row]));
  report.p06={usable:realInventory.usable.length,designed:designedByOp.size,designedByTreatment:Object.fromEntries([...new Set([...designedByOp.values()].flatMap(row=>row.treatmentOptions))].sort().map(id=>[id,[...designedByOp.values()].filter(row=>row.treatmentOptions.includes(id)).length])),terminalGaps:realInventory.terminalGap.length,ladderPending:realInventory.ladderPending.length};
  const usedBeats=new Set(),pick=(treatmentId,filter=()=>true)=>{const op=requirements.find(row=>!usedBeats.has(row.beatId)&&filter(row)&&designedByOp.get(row.opportunityId)?.treatmentOptions.includes(treatmentId));if(!op)return null;usedBeats.add(op.beatId);return op;};
  const hooverOps=new Set(dataValues.values.filter(row=>row.status==="RESOLVED"&&row.value?.label==="Hoover Dam").map(row=>row.opportunityId));
  const mapOp=pick("map-locator",op=>hooverOps.has(op.opportunityId))||pick("map-locator"),chartOp=pick("chart");if(!mapOp||!chartOp)throw new Error("no real EP001 opportunity has a designed map-locator and chart row");
  const claimBase=requirements.find(row=>!usedBeats.has(row.beatId)&&row.chapterId!==mapOp.chapterId&&row.chapterId!==chartOp.chapterId&&row.kind==="base"&&(row.dataRefs||[]).some(ref=>ref.kind==="source-claim"&&ref.refIds?.length));if(!claimBase)throw new Error("no real source-claim opportunity to clone for the evidence-card beat");usedBeats.add(claimBase.beatId);
  const evidenceOp={...structuredClone(claimBase),opportunityId:"opp-w626-synthetic-evidence",candidateTreatmentIds:["evidence-card"],dataRefs:claimBase.dataRefs.filter(ref=>ref.kind==="source-claim"),requiredness:"MANDATORY",kind:"data"};
  report.notes.push("SYNTHETIC: evidence-card opportunity is a clone of real source-claim opportunity "+claimBase.opportunityId+"; evidence-card forced qualified in this chain's capability snapshot only");
  const snapshot=structuredClone(capabilities);snapshot.treatments=snapshot.treatments.map(row=>row.id==="evidence-card"?{...row,status:"qualified",qualificationRefs:["1".repeat(64)]}:row);
  const ops=[mapOp,chartOp,evidenceOp],summarize=list=>buildInventorySummary({candidates:[],checks:[],opportunities:list,capabilitySnapshot:snapshot,checkContexts:list.map(requirement=>buildCandidateCheckContext({requirement,rubric:{minimumScore:50,minimumCoverage:0.5}})),dataValues});
  const inventory=summarize(ops),designed=inventory.usable.filter(row=>row.kind==="designed");
  if(designed.length!==3)throw new Error(`designed rows must exist for the three data-fed opportunities (got ${designed.length})`);
  const unfed=requirements.find(row=>!(row.dataRefs||[]).length&&row.kind==="base");
  if(unfed&&summarize([unfed]).usable.some(row=>row.kind==="designed"))throw new Error("a designed row was emitted for an opportunity with no data feed");
  report.negativeControl=unfed?{opportunityId:unfed.opportunityId,designedRows:0}:null;
  for(const op of [mapOp,chartOp])if(designed.find(row=>row.opportunityId===op.opportunityId).candidateId!==designedByOp.get(op.opportunityId).candidateId)throw new Error("designed candidate identity is not deterministic across the P06 stage and the chain");
  const desired=new Map([[mapOp.opportunityId,"map-locator"],[chartOp.opportunityId,"chart"],[evidenceOp.opportunityId,"evidence-card"]]);
  const source={sourceId:"w626-synthetic-source",citation:"SYNTHETIC W626 rehearsal citation for a bound claim",sha256:hash("w626-synthetic-source")};
  const editorial={chart:[{name:"variant",value:"bar"},{name:"series",value:[{label:"Lake Mead low",value:1040,unit:"feet",sourceId:source.sourceId,claimId:"C50"},{label:"Lake Mead full",value:1229,unit:"feet",sourceId:source.sourceId,claimId:"C50"}]},{name:"source",value:source},{name:"claimId",value:"C50"},{name:"locale",value:"en-US"},{name:"numberFormat",value:{style:"decimal"}},{name:"durationSec",value:3},{name:"easing",value:"power2.out"},{name:"missingDataPolicy",value:"error"},{name:"sourceLine",value:"SYNTHETIC rehearsal source line"}],"evidence-card":[{name:"claimText",value:"SYNTHETIC bound claim text for the evidence-card rehearsal beat"},{name:"source",value:source}]};
  const opusClient=async request=>{const input=JSON.parse(request.userText);const beats=input.options.map(unit=>{const want=desired.get(unit.opportunityIds[0]),option=unit.options.find(row=>row.treatmentId===want&&String(row.candidateId).startsWith("designed:"));if(!option)throw new Error(`no designed ${want} option offered for ${unit.beatId}`);return {beatId:unit.beatId,candidateId:option.candidateId,treatmentId:want,opportunityIds:unit.opportunityIds,rationale:"SYNTHETIC: the data-driven graphic fits the bound claim",fallbackChain:[],parameterOptions:editorial[want]||[]};});return {text:JSON.stringify({beats}),authoredBy:{provider:"claude-local",model:"claude-opus-5-5",requestId:request.requestId},routeProvenance:{routeId:"claude-local/claude-opus-5-5"}};};
  const p07Inventory={...inventory,episodeId:episode,capabilitySnapshot:snapshot},p07Start=performance.now();
  const allocation=await allocateBaseAndSignature({episodeId:episode,inventory:p07Inventory,opportunities:{episodeId:episode,requirements:ops},wordAlignment:alignment,opusClient,opusBudget:{remainingUsd:1,estimatedUsd:0.2,reservationId:"w626-synthetic-budget"}});
  const checked=validateStoryboardAllocation(allocation,{inventory:p07Inventory,opportunities:{episodeId:episode,requirements:ops},wordAlignment:alignment});if(!checked.ok)throw new Error("P07 allocation rejected: "+checked.errors.join("; "));
  report.p07={wallClockMs:Math.round(performance.now()-p07Start),beats:allocation.beats.map(row=>({beatId:row.beatId,candidateId:row.candidateId,treatmentId:row.treatmentId}))};
  const fixtures=path.join(engineRoot,"build/fixtures"),mini=read(path.join(fixtures,"geodata/natural-earth-mini.json")),fontBytes=fs.readFileSync(path.join(fixtures,"maps/cape-town/glyphs/LabelFont.woff2"));
  const context={root:copyRoot,episode,runId,capabilitySnapshot:snapshot},p10Start=performance.now();
  const bound=await bindAndMaterializeAllocation({context,allocation,opportunities:ops,inventory,registry,dataValuesFor:()=>dataValues,geodataOptions:live?{fontBytes}:{landGeoJson:mini,adminGeoJson:mini,fontBytes,fetchTile:async row=>Buffer.from([0xff,0xd8,row.z,row.x,row.y,0xff,0xd9])}});
  const boundAllocation=bound.treatmentFallbacks.allocation,assets={schemaVersion:"AssetMaterializationManifestV1",episodeId:episode,runId,assets:bound.designedAssets};
  if(assets.assets.length!==3)throw new Error(`expected three designed assets, got ${assets.assets.length}`);
  const overlays={schemaVersion:"OverlayResolutionV1",episodeId:episode,baseAllocationHash:renderGraphHash(boundAllocation),overlays:[]},audio={music:{schemaVersion:"MusicPlanV2",allocationHash:renderGraphHash(boundAllocation),cues:[]},sfx:{schemaVersion:"SfxPlanV2",allocationHash:renderGraphHash(boundAllocation),cues:[]}};
  const h="f".repeat(64),censusBase={schemaVersion:3,episode,status:"ready",plan:"plan",planSha256:h,registry:"registry",registrySha256:h,contracts:"contracts",contractsSha256:h,providerPreflight:"preflight",providerPreflightSha256:h,providerDocsAudit:"docs",providerDocsAuditSha256:h,allocations:[]};
  const census=adaptS22RenderGraphInputs({context,allocation:boundAllocation,overlays,audio,assets,census:censusBase,capabilitySnapshot:snapshot});
  const compiled=lockAndCompileStoryboard({allocation:boundAllocation,overlays,audio,census,capabilitySnapshot:snapshot,assetManifest:assets,root:copyRoot});
  const graphCheck=validateRenderGraph(compiled.renderGraph);if(!graphCheck.ok)throw new Error("compiled render graph invalid: "+graphCheck.errors.join("; "));
  const policy=read(path.join(copyRoot,"build/config/storyboard_intelligence.json")).timeline||{},fingerprints=await fingerprintSelectedAssets({root:copyRoot,assetManifest:assets});
  requirePVisualSequence(auditPVisualSequence({renderGraph:compiled.renderGraph,allocation:boundAllocation,assetManifest:assets,candidates:[],opportunities:ops,fingerprints,policy,locationKeywords:policy.locationKeywords}));
  const framingPolicy=loadFramingPolicy(copyRoot),visual=await bindPVisualIntegrity({renderGraph:compiled.renderGraph,assetManifest:assets,allocation:boundAllocation,opportunities:ops,profile:{},fingerprints,framingPolicy,root:copyRoot});
  const enhanced=await enhancePSelectedMedia({root:copyRoot,episodeId:episode,runId,renderGraph:visual.renderGraph,assetManifest:assets,candidates:[],framingPolicy});
  if(enhanced.changed)throw new Error("designed assets must not be media-enhanced");
  const targets={minimumRealVisualShare:0,minimumMovingFootageShare:0,maximumDesignedShare:1,maximumGeneratedShare:0},mix=assessRenderGraphVisualMix({graph:visual.renderGraph,assetManifest:assets,candidates:[],registry,targets,expectedAllocation:boundAllocation});
  const allocationMix=assessAllocationVisualMix({allocation:boundAllocation,candidates:[],overlays:[],registry,targets});
  const nodes=visual.renderGraph.nodes.filter(node=>node.kind==="visual");
  report.p10={wallClockMs:Math.round(performance.now()-p10Start),graphHash:visual.renderGraph.graphHash,closureHash:visual.assetClosure.closureHash||null,nodes:nodes.map(node=>({nodeId:node.nodeId,treatmentId:node.treatmentId,assetId:node.assetId,sourceHash:node.sourceHash,rendererDependencies:node.rendererDependencies.length})),assets:assets.assets.map(row=>({assetId:row.assetId,path:row.path,sourceHash:row.sourceHash,lifetime:row.lifetime})),mapBundle:Object.fromEntries(assets.assets.filter(row=>row.inputHashes.bundle).map(row=>[row.assetId,row.inputHashes.bundle])),visualClasses:mix.rows.map(row=>row.visualClass),allocationVisualClasses:allocationMix.rows.map(row=>row.visualClass),fallbackAttempts:bound.treatmentFallbacks.receipt.rows.map(row=>row.attempts.map(a=>a.code||a.outcome))};
  // P10 chapter inputs and the P11 composition for the chapter that carries the designed map (SYNTHETIC chapter mix; the render itself is separate).
  const deliveryProfile=loadDeliveryProfile(copyRoot),alignmentBinding=rolePayload(copyRoot,p02,"alignment-binding"),pctx={root:copyRoot,episode,runId,stageRunId:"w626-chain-stage",contextHash:"c".repeat(64),deliveryProfile,profile:{}};
  const chapterSet=buildPChapterInputIndex({context:pctx,renderGraph:visual.renderGraph,assetClosure:visual.assetClosure,alignment,alignmentBinding,deliveryProfile,assetManifest:assets,allocation:boundAllocation,overlays,audio,excerptCredits:new Map(),excerptWindows:new Map(),chapterDir:`videos/${episode}/_work/${runId}/chain-chapters`});
  report.p10.chapterInputs={chapters:chapterSet.children.length,designedChapters:chapterSet.children.filter(row=>row.payload.assets.some(asset=>asset.assetKind==="designed")).map(row=>row.payload.chapterId),assetKinds:[...new Set(chapterSet.children.flatMap(row=>row.payload.assets.map(asset=>asset.assetKind)))]};
  const emitted=[];
  for(const child of chapterSet.children.filter(row=>row.payload.assets.some(asset=>asset.assetKind==="designed"))){
    const carried=nodes.filter(node=>child.payload.assets.some(asset=>asset.assetId===node.assetId)).map(node=>node.treatmentId);
    const mixRel=`videos/${episode}/_work/${runId}/chain-chapters/${child.payload.chapterId}-mix.wav`,mixFile=path.join(copyRoot,mixRel);fs.mkdirSync(path.dirname(mixFile),{recursive:true});const silence=spawnSync(require("ffmpeg-static"),["-hide_banner","-loglevel","error","-f","lavfi","-i","anullsrc=r=48000:cl=stereo","-t",((child.payload.presentationEndMs-child.payload.presentationStartMs)/1000).toFixed(3),"-y",mixFile],{shell:false,windowsHide:true,encoding:"utf8",timeout:120000});if(silence.status!==0)throw new Error("SYNTHETIC silent chapter mix failed: "+(silence.stderr||silence.error?.message));
    const mixHash=hash(fs.readFileSync(mixFile)),chapterAudio={path:mixRel,sha256:mixHash,receipt:{outputHash:mixHash,durationMs:child.payload.presentationEndMs-child.payload.presentationStartMs,synthetic:true}};
    try{
      const manifest=await emitPChapter({context:pctx,renderGraph:visual.renderGraph,chapterInput:child.payload,assetManifest:assets,rendererRegistry:{},chapterAudio});
      const html=fs.readFileSync(path.join(copyRoot,manifest.html.path),"utf8"),layers=[...html.matchAll(/data-designed-asset="([^"]+)"/g)].map(match=>match[1]);
      if(!layers.length)throw new Error("P11 chapter HTML lacks a designed layer");
      emitted.push({chapterId:child.payload.chapterId,treatments:carried,status:"EMITTED",presentationStartMs:child.payload.presentationStartMs,nodeWindows:nodes.filter(node=>child.payload.assets.some(asset=>asset.assetId===node.assetId)).map(node=>({treatmentId:node.treatmentId,startSec:(Math.max(node.wordStartMs,child.payload.presentationStartMs)-child.payload.presentationStartMs)/1000,endSec:(Math.min(node.wordEndMs,child.payload.presentationEndMs)-child.payload.presentationStartMs)/1000})),designedLayers:layers.length,htmlSha256:manifest.html.sha256,supportingAssets:manifest.supportingAssets.length});
    }catch(error){emitted.push({chapterId:child.payload.chapterId,treatments:carried,status:"FAILED",error:String(error.message||error).slice(0,300)});}
  }
  report.p11={chapters:emitted,note:"evidence-card is status=blocked in the engine treatment registry until the pending qualification publishes, so a chapter carrying it cannot dispatch; the evidence-card beat is placed in its own chapter so the map and chart chapters still prove the designed branch"};
  if(!emitted.some(row=>row.status==="EMITTED"&&row.treatments.includes("map-locator")))throw new Error("P11 could not emit the chapter carrying the designed map: "+JSON.stringify(emitted));
  const kinds=new Set(nodes.map(node=>node.treatmentId));for(const id of ["map-locator","chart","evidence-card"])if(!kinds.has(id))throw new Error(`compiled graph lacks a designed ${id} node`);
  report.wallClockMs=Math.round(performance.now()-started);
  return report;
}
/** GPU render of the P11-emitted chapter that carries the designed map, then one frame inside the map window. */
export async function renderChainChapter(){
  const runDir=path.dirname(path.resolve(process.env.W624_COPY_ROOT||""));
  const chain=read(path.join(runDir,"designed-chain.json")),copyRoot=path.resolve(process.env.W624_COPY_ROOT),row=chain.p11.chapters.find(item=>item.status==="EMITTED"&&item.treatments.includes("map-locator"));
  if(!row)throw new Error("no emitted chapter carries the designed map");
  const dir=path.join(copyRoot,"videos",chain.episode,"chapters",row.chapterId),out=path.join(runDir,`${row.chapterId}-designed-map.mp4`),window=row.nodeWindows.find(item=>item.treatmentId==="map-locator");
  const rendered=renderHyperFramesGpu({root:engineRoot,projectDir:dir,outputFile:out,fps:30,quality:"draft"});
  const frame=path.join(runDir,`${row.chapterId}-designed-map-frame.png`),mid=((window.startSec+window.endSec)/2).toFixed(3);
  const grab=spawnSync(require("ffmpeg-static"),["-hide_banner","-loglevel","error","-ss",mid,"-i",out,"-frames:v","1","-y",frame],{shell:false,windowsHide:true,encoding:"utf8",timeout:120000});
  if(grab.status!==0||!fs.existsSync(frame))throw new Error("chapter frame extraction failed: "+(grab.stderr||grab.error?.message));
  const evidence={chapterId:row.chapterId,mapWindow:window,frameAtSec:Number(mid),video:out,frame,gpu:rendered.gpu,renderWallClockMs:Math.round(rendered.elapsedSeconds*1000)};
  write(path.join(runDir,"chapter-render.json"),evidence);console.log(JSON.stringify(evidence));return evidence;
}
export async function runLiveMapProof(){
  const episodeId="EP"+"901",runId=`run-v1-${"a".repeat(64)}`,candidateId=`designed:${"a".repeat(24)}`;
  const coordinate=[-114.7377,36.0156],valueId="dv-hoover-recorded",root=engineRoot,assetBaseDir=`.tmp/w626-live/assets/${episodeId}`;
  const beat={beatId:"hoover-dam-map",candidateId,treatmentId:"map-locator",opportunityIds:["hoover-dam-location"],wordStartMs:0,wordEndMs:4000,parameterOptions:[{name:"coordinateCrs",value:"OGC:CRS84"},{name:"dataValueBinding",value:{dataValueSetHash:hash("recorded-hoover-coordinate"),valueIds:[valueId]}},{name:"label",value:"Hoover Dam"},{name:"targetCamera",value:{center:coordinate}}]};
  const value={valueId,value:{type:"coordinate-point",crs:"OGC:CRS84",lon:coordinate[0],lat:coordinate[1],label:"Hoover Dam",externalId:null},provenance:{sourceUrl:"https://www.openstreetmap.org/?mlat=36.0156&mlon=-114.7377"},rights:{license:"ODbL",attribution:"OpenStreetMap contributors",commercialUse:true,evidenceRef:"https://www.openstreetmap.org/copyright"}};
  const maps=path.join(root,"build/fixtures/maps"),landGeoJson=read(path.join(maps,"natural-earth-land-110m.geojson")),adminGeoJson=read(path.join(maps,"natural-earth-admin0-southern-africa.geojson")),fontBytes=fs.readFileSync(path.join(maps,"cape-town/glyphs/LabelFont.woff2"));
  const started=performance.now();
  const build=geodataOptions=>materializeDesignedBeat({root,episodeId,runId,beat,inventory:{usable:[{candidateId,kind:"designed",provenance:"project-designed",treatmentOptions:["map-locator"]}]},dataValues:{dataValueSetHash:hash("recorded-hoover-coordinate"),values:[value]},registry:loadTreatmentRegistry(root),assetBaseDir,geodataOptions});
  // Real tile fetch always. Natural Earth layers are fetched live too; only if that single fetch fails are the checked-in Natural Earth fixtures used, and the error is recorded.
  let result,naturalEarth="live",naturalEarthError=null;
  try{result=await build({fontBytes});}catch(error){naturalEarthError=String(error?.message||error).slice(0,400);naturalEarth="fixture";fs.rmSync(path.join(root,assetBaseDir),{recursive:true,force:true});result=await build({landGeoJson,adminGeoJson,fontBytes});}
  const report={schemaVersion:"W626LiveMapProofV1",source:"recorded Hoover Dam coordinate; live NASA GIBS tile; Natural Earth "+naturalEarth,naturalEarthError,candidateId,asset:result.asset,manifestHash:result.manifest.registrationSha256,tiles:result.manifest.mapTiles,wallClockMs:Math.round(performance.now()-started)};
  write(path.join(root,".tmp/w626-live/report.json"),report);
  console.log(JSON.stringify({status:"COMPLETE",wallClockMs:report.wallClockMs,manifestHash:report.manifestHash,tileManifest:report.tiles.manifestFile}));
  return report;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))process.exitCode=process.argv.includes("--render-chain-chapter")?await renderChainChapter().then(()=>0):process.argv.includes("--live-map")?await runLiveMapProof().then(()=>0):await main();
