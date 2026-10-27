import crypto from "node:crypto";
import {readChannelMediaMemory,priorUseFlag} from "./lib/channel_media_memory.mjs";
import fs from "node:fs";
import path from "node:path";
import {allocateBaseAndSignature,validateStoryboardAllocation,projectBaseAllocationInputs,previousBeatsOf,REVIEW_REPAIR_TEXT,baseAllocationUnits,rankCatalogTreatmentsForBeat,catalogHistoryFromRows,catalogHistoryCapReason} from "./p07_base_allocation.mjs";
import {resolveOverlays,validateOverlayResolution,validateBaseOverlayIntentPairs,mergedOverlayResolutionId,projectOverlayInputs,bindMergedOverlayInputs,pendingShotRows,rebindOverlayResolution} from "./p07_overlay_resolution.mjs";
import {reuseValueHash} from "./lib/reuse_identity.mjs";
import {renderGraphHash} from "./lib/render_graph.mjs";
import {renameWithRetry} from "./lib/files.mjs";
import {pathToFileURL} from "node:url";
import {runPStage,readPArtifact} from "./lib/p_stage_runtime.mjs";
import {createPRouteClients} from "./lib/p_route_clients.mjs";
import {editorialProducerIdentity,reviewFindingObjects} from "./lib/p_editorial_options.mjs";
import {parsePModelJson} from "./lib/p_model_json.mjs";
import {validateLunaReceipt} from "./lib/p_luna_routes.mjs";
import {validate as validateSchema} from "./lib/schema_check.mjs";
import {loadNoveltySnapshot,rankEpisodeTreatments,rankedTreatmentIdsFor,treatmentFitCatalogFor} from "./lib/treatment_ranking.mjs";
import {opportunityUnitKey,requiresOverlay} from "./lib/shot_units.mjs";
import {buildAssetUse,buildVarietyProfile,evaluateStoryboardVariety,pacingBands} from "./lib/storyboard_variety.mjs";
import {buildHoldContext} from "./lib/editorial_shots.mjs";
import {loadPersistedAdaptiveContract} from "./lib/adaptive_contract.mjs";
import {planVisualMixRepair} from "./lib/p07_mix_repair.mjs";
import {loadTreatmentRegistry,resolveEnabledTreatments} from "./lib/treatment_registry.mjs";
import {isFallbackRightsBasis} from "./lib/rights_licenses.mjs";
import {assessAllocationVisualMix,loadTreatmentCategories,requireVisualMixTargets} from "./lib/media_role_policy.mjs";
import {loadChannelTargetLock} from "./lib/p00_context.mjs";
import {loadPlatformCompliance,segmentsFromAllocation,narrationSpans,assessOriginality} from "./lib/platform_compliance.mjs";
import {loadChannelStandards} from "./lib/channel_standards.mjs";
import {resolveDomainStrategy} from "./lib/domain_strategy.mjs";
import {loadEditRhythmPolicy,deriveEditRhythmBudgets,materializeEditRhythmPlan,validateAllocationFitsRhythm,verifyEditRhythmPlanSources,hashFile as rhythmHashFile} from "./lib/edit_rhythm.mjs";
import {loadTreatmentEditorialIntents,findUnmappedQualifiedTreatments} from "./lib/treatment_editorial_intents.mjs";
import {EDITORIAL_CHECK_TASK,EDITORIAL_CHECK_SYSTEM_TEXT,validateEditorialCheck,reviewAndRedecideOnce} from "./lib/p07_editorial_check.mjs";
import {skillSections} from "./lib/official_skill_sections.mjs";

// UPSTREAM-DOCS: https://hyperframes.heygen.com/developers/catalog-search and https://hyperframes.heygen.com/packages/cli — P07 ranks each catalog unit with the pinned official search.

const sha=value=>crypto.createHash("sha256").update(value).digest("hex");
export function p07CatalogReuseIdentity({base,officialSkillSectionsHash,catalogSearchEvidence=[]}={}) {
  return renderGraphHash({base,officialSkillSectionsHash,catalogSearchEvidence});
}
function atomicJson(file,value){fs.mkdirSync(path.dirname(file),{recursive:true});const temp=`${file}.${process.pid}.${crypto.randomUUID()}.tmp`;fs.writeFileSync(temp,`${JSON.stringify(value,null,2)}\n`,{flag:"wx"});renameWithRetry(temp,file,{removeSourceOnFailure:true});}
function pacingBenchmarkFor(context){
  const inputHashes=context?.runConfig?.inputHashes||{},entries=Object.entries(inputHashes).filter(([inputPath])=>{
    const normalized=String(inputPath).replaceAll("\\","/").replace(/^\.\//,"");
    return /^research\/channels\/[^/]+\/benchmark\/benchmark\.json$/.test(normalized);
  });
  if(!entries.length)return {benchmark:null,source:"default"};
  if(entries.length!==1)throw Object.assign(new Error("P07 has ambiguous frozen channel benchmark inputs"),{code:"SCHEMA_MISMATCH"});
  const [relativePath,expectedHash]=entries[0],normalized=relativePath.replaceAll("\\","/").replace(/^\.\//,""),file=path.resolve(context.root,normalized),relative=path.relative(context.root,file);
  if(relative.startsWith("..")||path.isAbsolute(relative))throw Object.assign(new Error("P07 channel benchmark path escapes the checkout"),{code:"STALE_CHECKPOINT"});
  const bytes=fs.readFileSync(file);
  if(typeof expectedHash!=="string"||`sha256:${sha(bytes)}`!==expectedHash)throw Object.assign(new Error("P07 channel benchmark changed after P00"),{code:"STALE_CHECKPOINT"});
  const benchmark=JSON.parse(bytes.toString("utf8"));
  if(benchmark?.schemaVersion!=="BenchmarkV1")throw Object.assign(new Error("P07 channel benchmark is not BenchmarkV1"),{code:"SCHEMA_MISMATCH"});
  return {benchmark,source:"benchmark"};
}
function canonical(value){if(Array.isArray(value))return `[${value.map(canonical).join(",")}]`;if(value&&typeof value==="object")return `{${Object.keys(value).sort().map(key=>`${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;return JSON.stringify(value);}
function frozenSource(context,relative){
  const normalized=relative.replaceAll("\\","/"),file=path.resolve(context.root,normalized),inside=path.relative(context.root,file);
  if(inside.startsWith("..")||path.isAbsolute(inside)||!fs.existsSync(file)||!fs.statSync(file).isFile())throw Object.assign(new Error(`P07 rhythm input is missing or escapes the checkout: ${normalized}`),{code:"STALE_CHECKPOINT"});
  const actual=`sha256:${sha(fs.readFileSync(file))}`,expected=context.runConfig?.inputHashes?.[normalized];
  if(expected!==actual){
    const engineOwned=["build/config/domain_strategies.json","build/config/edit_rhythm_policy.json"].includes(normalized),tree=context.runConfig?.adoptedEngineTreeHash;
    if(!engineOwned||! /^[a-f0-9]{64}$/.test(tree||"")||(context.adoptedEngineTreeHash||tree)!==tree)throw Object.assign(new Error(`P07 rhythm input is not frozen by P00: ${normalized}`),{code:"STALE_CHECKPOINT"});
  }
  return {path:normalized,sha256:actual.slice(7)};
}
function timedRhythmRows(requirements,alignment){
  const words=new Map((alignment.words||[]).map(row=>[row.wordId,row])),chapters=alignment.chapters||[],beats=new Map();
  for(const requirement of requirements){
    const ids=requirement.sourceSpan?.wordIds||requirement.wordIds||[],timed=ids.map(id=>words.get(id)).filter(Boolean);
    if(!requirement.beatId||!timed.length)throw Object.assign(new Error(`P07 rhythm input lacks a timed beat for ${requirement.opportunityId||"unknown opportunity"}`),{code:"SCHEMA_MISMATCH"});
    const startMs=Math.min(...timed.map(row=>row.startMs)),endMs=Math.max(...timed.map(row=>row.endMs)),chapter=chapters.find(row=>Number(row.startMs)<=startMs&&Number(row.endMs)>=endMs),sectionId=requirement.sectionId||requirement.sectionName||chapter?.sectionId||chapter?.chapterId||"main";
    const current=beats.get(requirement.beatId)||{beatId:requirement.beatId,sectionId,startMs,endMs,opportunities:[],narration:[]};
    if(current.sectionId!==sectionId)throw Object.assign(new Error(`P07 rhythm beat ${requirement.beatId} crosses script sections`),{code:"SCHEMA_MISMATCH"});
    current.startMs=Math.min(current.startMs,startMs);current.endMs=Math.max(current.endMs,endMs);current.opportunities.push({opportunityId:requirement.opportunityId,kind:requirement.kind,requiredness:requirement.requiredness,visualIntent:requirement.visualIntent||requirement.viewerTakeaway||requirement.claim||null,mustShow:requirement.mustShow||[]});
    current.narration.push(timed.map(row=>row.word||row.text||"").join(" ").trim());beats.set(requirement.beatId,current);
  }
  const rows=[...beats.values()].sort((a,b)=>a.startMs-b.startMs||a.beatId.localeCompare(b.beatId)),bySection=new Map();
  for(const beat of rows){const section=bySection.get(beat.sectionId)||{sectionId:beat.sectionId,startMs:beat.startMs,endMs:beat.endMs,beatIds:[]};section.startMs=Math.min(section.startMs,beat.startMs);section.endMs=Math.max(section.endMs,beat.endMs);section.beatIds.push(beat.beatId);bySection.set(beat.sectionId,section);}
  return {beats:rows,sections:[...bySection.values()].sort((a,b)=>a.startMs-b.startMs)};
}
async function createRhythmPlan({context,requirements,alignment,route}){
  const engineTree=context.runConfig?.adoptedEngineTreeHash;if(!/^[a-f0-9]{64}$/.test(engineTree||"")||(context.adoptedEngineTreeHash||engineTree)!==engineTree)throw Object.assign(new Error("P07 rhythm derivation is not bound to the current P00 engine tree"),{code:"STALE_CHECKPOINT"});
  const standards=loadChannelStandards(context.root,context.profile,{required:true}),standardsPath=standards.__file;
  if(!context.runConfig?.inputHashes?.[standardsPath]||context.runConfig.inputHashes[standardsPath]!==`sha256:${standards.__sha256}`)throw Object.assign(new Error("P07 channel standards are not frozen by P00"),{code:"STALE_CHECKPOINT"});
  const audienceBriefPath="production/AUDIENCE_STYLE.md",audienceBrief=fs.readFileSync(path.join(context.root,audienceBriefPath),"utf8"),briefHash=rhythmHashFile(path.join(context.root,audienceBriefPath));
  const briefEvidence=standards.audience?.provenance?.find(row=>row.path===audienceBriefPath);
  if(!briefEvidence||briefEvidence.sha256!==briefHash)throw Object.assign(new Error("P07 audience brief does not match current channel standards evidence"),{code:"STALE_CHECKPOINT"});
  const profilePath="build/intelligence/channel_profile.json",profileSource=frozenSource(context,profilePath),strategyPath="build/config/domain_strategies.json",strategySource=frozenSource(context,strategyPath);
  if(canonical(standards.audience?.profile)!==canonical(context.profile?.audience))throw Object.assign(new Error("P07 channel standards audience differs from the P00 approved profile"),{code:"STALE_CHECKPOINT"});
  const policyLoaded=loadEditRhythmPolicy(context.root),policySource=frozenSource(context,policyLoaded.source.path),rhythmImplementation={path:"build/tools/lib/edit_rhythm.mjs",sha256:rhythmHashFile(path.join(context.root,"build/tools/lib/edit_rhythm.mjs"))};
  const strategy=resolveDomainStrategy(context.root,{channelProfile:context.profile}),strategyConfig=JSON.parse(fs.readFileSync(path.join(context.root,strategyPath),"utf8")),strategyRaw=strategyConfig.strategies[strategy.id];
  const timed=timedRhythmRows(requirements,alignment),sourceHashes={channelStandards:{path:standardsPath,sha256:standards.__sha256},channelProfile:profileSource,audienceBrief:{path:audienceBriefPath,sha256:briefHash},domainStrategy:strategySource,rhythmPolicy:policySource,rhythmImplementation};
  const bounds=deriveEditRhythmBudgets({standards,strategyRaw,strategyId:strategy.id,audienceProfile:context.profile.audience,audienceBrief,sections:timed.sections,sourceHashes,policy:policyLoaded.policy,policySource});
  const requestPayload={episodeId:context.episode,strategyId:strategy.id,sourceEvidence:Object.entries(sourceHashes).map(([name,row])=>({name,path:row.path,sha256:row.sha256})),derivedBounds:{episodeDurationMs:bounds.episodeDurationMs,heroMomentCount:bounds.heroMomentCount,heroSpacingMinSec:bounds.heroSpacingMinSec,readingSpeedWpm:bounds.readingSpeedWpm,restWindowMinSec:bounds.restWindowMinSec,hookPayoffMaxSec:bounds.hookPayoffSec,patternChangeSec:bounds.patternChangeSec},sections:bounds.sections.map(section=>({sectionId:section.sectionId,startMs:section.startMs,endMs:section.endMs,beatIds:section.beatIds,graphicsBudget:section.graphicsBudget,readingTimeFloorSecPerWord:section.readingTimeFloorSecPerWord,heroMomentCountBand:section.heroMomentCountBand})),beats:timed.beats.map(({narration,...row})=>({...row,narration:narration.filter(Boolean).join(" ")}))};
  const requestHash=sha(JSON.stringify(requestPayload)),systemText=[
    "You are the edit rhythm director. Decide the edit rhythm before any shot or overlay is selected.",
    "Return strict JSON only: {\"sections\":[{\"sectionId\",\"heroBeatIds\":[...],\"intensityCurve\":[{\"beatId\",\"intensity\":0.0}],\"restWindows\":[{\"afterBeatId\",\"beatId\"}]}],\"hookPlan\":{\"openingBeatId\",\"payoffBeatId\",\"patternChangeBeatIds\":[...]}}.",
    "Use every supplied beat exactly once in one intensity curve. Put hero beats only at story peaks and stay within the supplied strategy count and spacing bounds. A high-intensity beat needs a following rest window on the next suitable beat. Make the climax follow stillness. Keep rest windows quiet: clean footage or a still with a gentle move.",
    "The numeric graphics, reading, hero, and rest budgets are derived and locked in the supplied data. Do not alter them or invent section, beat, claim, or timing identifiers. Signature and heavy treatments belong only on declared hero beats. The hook payoff and pattern changes must meet the supplied bounds."
  ].join("\n");
  let response;
  let budgetReservation=null;
  try{
    const reservation=route.opusBudget?.reserve?.({task:"p07-base-allocation"});
    if(!reservation||reservation.ok!==true||(!reservation.managedEditorialBudget&&!reservation.reservationId))throw Object.assign(new Error("P07 rhythm director budget reservation is unavailable"),{code:"QUOTA_EXHAUSTED"});
    if(!reservation.managedEditorialBudget)budgetReservation={reservationId:reservation.reservationId};
    response=await route.opusClient({task:"p07-base-allocation",requestId:`p07-rhythm-${requestHash.slice(0,24)}`,systemText,userText:JSON.stringify(requestPayload),jsonMode:true,requestedOutputTokens:4000,reasoningEffort:"high",...(budgetReservation?{budgetReservation}:{})});
  }
  catch(error){throw Object.assign(new Error(`P07 rhythm director request failed: ${error.message}`),{code:error.code||"AUTH_UNAVAILABLE",errorClass:error.errorClass||null,nextEligibleAt:error.nextEligibleAt||null});}
  if(response?.transportStatus!=="complete"||response?.errorClass||response?.error)throw Object.assign(new Error("P07 rhythm director transport failed"),{code:response?.code||"AUTH_UNAVAILABLE",errorClass:response?.errorClass||"AUTH_UNAVAILABLE",nextEligibleAt:response?.nextEligibleAt||null});
  const parsed=parsePModelJson(response,{root:context.root,taskName:"p07-base-allocation"}).value;
  const directorReceipt={provider:response.provider,model:response.model,requestId:response.requestId,decisionHash:sha(JSON.stringify(parsed)),budgetReservationId:response.routeEvidence?.budgetReservationId||budgetReservation?.reservationId||null,routeEvidence:response.routeEvidence};
  const plan=materializeEditRhythmPlan({draft:parsed,bounds,episodeId:context.episode,beats:timed.beats,directorReceipt,policy:policyLoaded.policy});
  verifyEditRhythmPlanSources({rhythmPlan:plan,root:context.root,runConfig:context.runConfig,adoptedEngineTreeHash:context.adoptedEngineTreeHash});
  return {plan,bounds,beats:timed.beats,policy:policyLoaded.policy,sourceHashes};
}
function p07SemanticPromptProjection(request){let payload;try{payload=JSON.parse(request.userText);}catch{throw new TypeError("P07 editorial prompt must be JSON for reuse");}return {systemText:request.systemText,userPayload:payload,responseContract:{jsonMode:request.jsonMode,requestedOutputTokens:request.requestedOutputTokens}};}
function catalogTreatmentPromptRows(beatIds, requirements, choicesByOpportunity) {
  const selected = new Set(beatIds), byBeat = new Map();
  for (const requirement of requirements.filter(row => selected.has(row.beatId))) {
    const rows = byBeat.get(requirement.beatId) || new Map();
    for (const item of choicesByOpportunity[requirement.opportunityId] || []) {
      if (!rows.has(item.catalogItemId)) rows.set(item.catalogItemId, {id: item.treatmentId, catalogItemId: item.catalogItemId, treatmentId: item.treatmentId, whenToUse: item.whenToUse, slots: item.slots, rank: item.rank, rankSource: item.rankSource});
    }
    byBeat.set(requirement.beatId, rows);
  }
  return [...byBeat.entries()].map(([beatId, rows]) => ({beatId, items: [...rows.values()].sort((a, b) => a.rank - b.rank || a.id.localeCompare(b.id)).slice(0, 24)}));
}
function catalogChoicesForPart({inputOps,baseChoices,baseDrops,priorRows,catalogTreatments,wordAlignment,sectionOf={}}={}) {
  const history=catalogHistoryFromRows(priorRows||[],catalogTreatments||[]),choices={},drops={};
  for(const requirement of inputOps||[]){
    const wordIds=requirement.sourceSpan?.wordIds||requirement.wordIds||[],words=wordIds.map(id=>wordAlignment.words.find(word=>word.wordId===id)).filter(Boolean),startMs=words.length?Math.min(...words.map(word=>word.startMs)):0;
    const beat={...requirement,startSec:startMs/1000,sectionId:requirement.sectionId||sectionOf[requirement.opportunityId]||requirement.sectionName||null};
    const kept=[],rejected=[...(baseDrops?.[requirement.opportunityId]||[])];
    for(const choice of baseChoices?.[requirement.opportunityId]||[]){const reason=catalogHistoryCapReason(choice,beat,history);if(reason)rejected.push({treatmentId:choice.treatmentId,catalogItemId:choice.catalogItemId,code:"CATALOG_HISTORY_CAP",reason});else kept.push(choice);}
    choices[requirement.opportunityId]=kept;drops[requirement.opportunityId]=rejected;
  }
  return {choices,drops};
}
// Clients are either callables or {complete(request)} (allocateBaseAndSignature accepts both); keep the shape. An
// ineligible projection (non-JSON prompt) is a reuse miss with the owner's default projection, never a failed call.
function withP07Projection(request){try{return {...request,reuseProjection:p07SemanticPromptProjection(request)};}catch{return request;}}
function withP07EditorialReuse(client){let wrapped;if(typeof client==="function")wrapped=request=>client(withP07Projection(request));else if(typeof client?.complete==="function")wrapped={...client,complete(request){return client.complete(withP07Projection(request));}};else return client;if(client?.managedEditorialBudget)Object.defineProperty(wrapped,"managedEditorialBudget",{value:true});return wrapped;}
function readCheckpoint(file,{kind,inputHash,episodeId,runId}={}){if(!fs.existsSync(file))return null;const value=JSON.parse(fs.readFileSync(file,"utf8"));if(value.schemaVersion!==1||value.kind!==kind||value.episodeId!==episodeId||value.runId!==runId||value.payloadHash!==renderGraphHash(value.payload))throw Object.assign(new Error(`STALE_CHECKPOINT: ${kind} checkpoint identity or bytes changed`),{code:"STALE_CHECKPOINT"});return value.inputHash===inputHash?value.payload:null;}

function validIndependentReview(review,{context,episodeId,runId,scope,producerIdentity,inputHash,partId=null}={}){
  const routeCheck=validateLunaReceipt(review?.routeEvidence,{context,taskName:"p07-independent-review",policyHash:context?.policy?.productionLunaTransport?.policyHash});
  if(!routeCheck.ok||!review||review.episodeId!==episodeId||review.runId!==runId||review.scope!==scope||!["PASS","FAIL"].includes(review.verdict)||review.producerIdentity?.sessionId!==producerIdentity.sessionId||review.reviewerIdentity?.sessionId===producerIdentity.sessionId||review.reviewerIdentity?.requestId===producerIdentity.requestId||review.inputHashes?.allocation!==`sha256:${inputHash}`)throw new TypeError("P07 independent review is stale, self-reviewed, or incomplete");
  // W583: a reviewer FAIL is a typed verdict on that part (the producer gets one repair re-ask), never a SCHEMA_MISMATCH TypeError.
  if(review.verdict==="FAIL")throw Object.assign(new Error(`P07 independent reviewer rejected ${scope} part ${partId??"unknown"}: ${(review.findings||[]).join("; ")||"no findings"}`),{code:"QA_BLOCK",reviewVerdict:"FAIL",partId,findings:review.findings||[]});
  return review;
}
// W583: produce one part, review it, and on a reviewer FAIL re-ask once with the findings when the part's single repair is unused.
async function producedAndReviewed({produce,review,previous}){
  const repairs={left:1},first=await produce({repairBudget:repairs});
  try{return await review(first);}catch(error){
    if(error?.reviewVerdict!=="FAIL"||repairs.left<1)throw error;
    repairs.left--;return review(await produce({repairBudget:repairs,repair:{instruction:REVIEW_REPAIR_TEXT,findings:error.findings.slice(0,20).map(row=>String(row).slice(0,500)),...previous(first)}}));
  }
}

function chapterGroups({allocation,opportunities,wordAlignment}={}){
  const alignment=wordAlignment,chapters=alignment?.chapters||[];
  if(!chapters.length)return [{chapterId:"all",beats:allocation?.beats||[],opportunities}];
  const groups=chapters.map(chapter=>({chapterId:chapter.chapterId,beats:allocation.beats.filter(beat=>beat.wordStartMs<chapter.endMs&&beat.wordEndMs>chapter.startMs),opportunities:[]}));
  if(!(allocation?.beats||[]).length){
    for(const row of opportunities){const group=groups.find(item=>row.wordStartMs<alignment.chapters.find(ch=>ch.chapterId===item.chapterId).endMs&&row.wordEndMs>alignment.chapters.find(ch=>ch.chapterId===item.chapterId).startMs);if(!group)throw Object.assign(new Error(`P07 opportunity ${row.opportunityId} has no current P02 chapter`),{code:"STALE_CHECKPOINT"});group.opportunities.push(row);}
    if(groups.some(group=>!group.opportunities.length))throw Object.assign(new Error("P07 chapter split has an empty opportunity chapter"),{code:"COVERAGE_BLOCK"});
    return groups;
  }
  const beatToGroup=new Map();for(const group of groups)for(const beat of group.beats){if(beatToGroup.has(beat.beatId)&&beatToGroup.get(beat.beatId)!==group)throw new TypeError(`P07 beat ${beat.beatId} overlaps multiple P02 chapters`);beatToGroup.set(beat.beatId,group);}
  for(const row of opportunities){const group=groups.find(item=>item.beats.some(beat=>beat.beatId===row.beatId));if(!group)throw Object.assign(new Error(`P07 opportunity ${row.opportunityId} has no current P02 chapter`),{code:"STALE_CHECKPOINT"});group.opportunities.push(row);}
  if(groups.some(group=>!group.beats.length||!group.opportunities.length))throw Object.assign(new Error("P07 chapter split has an empty or uncovered chapter"),{code:"COVERAGE_BLOCK"});
  return groups;
}

/** W442 (D9): at most this many allocation units (whole beats or shots) per editorial base-allocation call; beats are never split across calls. */
export const P07_MAX_UNITS_PER_CALL=16;
export function batchAllocationGroups(groups){
  return groups.flatMap(group=>{
    const ordered=[...group.opportunities].sort((a,b)=>a.wordStartMs-b.wordStartMs||a.opportunityId.localeCompare(b.opportunityId)),beats=[];
    for(const row of ordered){let beat=beats.find(item=>item.beatId===row.beatId);if(!beat){beat={beatId:row.beatId,units:new Set(),opportunities:[]};beats.push(beat);}beat.units.add(opportunityUnitKey(row));beat.opportunities.push(row);}
    const batches=[];
    for(const beat of beats){const current=batches.at(-1);if(current&&current.units+beat.units.size<=P07_MAX_UNITS_PER_CALL){current.units+=beat.units.size;current.opportunities.push(...beat.opportunities);}else batches.push({units:beat.units.size,opportunities:[...beat.opportunities]});}
    if(batches.length<=1)return [group];
    return batches.map((batch,index)=>({...group,chapterId:`${group.chapterId}:part-${String(index+1).padStart(2,"0")}`,opportunities:batch.opportunities}));
  });
}

/** Base and overlays have separate hash-bound checkpoints; an overlay defer reuses the base decision. */
export async function allocateWithSeparateCheckpoints({root,episodeId,runId,stageRunId,inventory,opportunities,wordAlignment,overlayOptions=[],pendingShots=[],candidates=[],checks=[],baseClient,overlayClient,opusBudget,reviewAllocation,reviewOverlays,editorialCheck=null,editorialPolicyHash=null,treatmentRanking=null,treatmentEditorialIntents=null,variety=null,rhythmPlan=null,rhythmPolicy=null,rhythmRequirements=[],treatmentCategories={},platformCompliance=null,designedOverlaySpans=[],catalogTreatments=[],catalogTreatmentChoices={},catalogTreatmentDrops={},catalogRegistryHash=null,catalogSearchEvidence=[],context}={}){
  if(!root||!/^EP\d{3}$/.test(episodeId||"")||!/^run-v1-[a-f0-9]{64}$/.test(runId||"")||!stageRunId)throw new TypeError("P07 requires current project, episode, run and stage identities");
  const visualMixTargets=context?.runConfig?.inputHashes?.["build/config/channel_target_locks.json"] ? loadChannelTargetLock({root,profile:context.profile}).targets : null;
  const allocationContext={inventory,opportunities:{episodeId,requirements:opportunities},wordAlignment,capabilitySnapshot:inventory?.capabilitySnapshot,treatmentRanking,catalogTreatmentChoices};
  const implementation=Object.fromEntries(["p07_allocate.mjs","p07_base_allocation.mjs","p07_overlay_resolution.mjs","lib/p07_editorial_check.mjs","lib/treatment_editorial_intents.mjs"].map(name=>[name,sha(fs.readFileSync(new URL(name,import.meta.url)))]));
  const episodeUnits=new Set(opportunities.map(opportunityUnitKey)).size,designedOverlay=visualMixTargets&&designedOverlaySpans.length?{spans:designedOverlaySpans,episodeUnits}:null;
  if(!rhythmPlan||rhythmPlan.schemaVersion!=="EditRhythmPlanV1")throw Object.assign(new Error("P07 allocation requires an EditRhythmPlanV1"),{code:"SCHEMA_MISMATCH"});
  const treatmentEditorialIntentsHash=treatmentEditorialIntents?sha(fs.readFileSync(path.join(root,"build/config/treatment_editorial_intents.json"))):null;
  const officialSkills=skillSections("P07",{root});
  const policy={editorialPolicyHash,lunaPolicy:context?.policy?.productionLunaTransport,opusBudget:opusBudget?.estimatedUsd??null,implementation,rhythmPlanHash:renderGraphHash(rhythmPlan),officialSkillSectionsHash:officialSkills.hash,...(treatmentEditorialIntents?{treatmentEditorialIntentsHash,comparableFitBand:treatmentEditorialIntents.comparableFitBand.value}:{}),...(visualMixTargets?{visualMixTargets}:{}),...(platformCompliance?{platformCompliance}:{}),...(designedOverlay?{designedOverlay}:{})};
  const baseInputHash=p07CatalogReuseIdentity({base:{inventory,opportunities,alignment:wordAlignment,capability:inventory?.capabilitySnapshot,policy,rhythmPlan,...(treatmentRanking?{rankingHash:treatmentRanking.rankingHash}:{}),catalogTreatmentChoices,catalogTreatmentDrops,catalogRegistryHash,...(variety?{variety}:{})},officialSkillSectionsHash:officialSkills.hash,catalogSearchEvidence});
  const partCheckpoint=async(kind,chapterId,inputs,produce)=>{
    const inputHash=reuseValueHash({inputs,policy}),file=path.join(root,"build/runtime/pipeline",episodeId,"runs",runId,"allocation/parts",`${kind}-${reuseValueHash(chapterId)}-${inputHash}.json`);
    const prior=readCheckpoint(file,{kind,inputHash,episodeId,runId});
    if(prior)return prior;
    const payload=await produce(inputHash);
    atomicJson(file,{schemaVersion:1,kind,episodeId,runId,stageRunId,inputHash,payload,payloadHash:renderGraphHash(payload)});
    return payload;
  };
  const reviewBasePart=async(part,inputHash,chapterId)=>{
    const partHash=renderGraphHash({input:inputHash,chapterId,allocation:part});
    const review=validIndependentReview(await reviewAllocation({allocation:part,episodeId,runId,scope:"P07_BASE",inputHash:partHash,chapterId}),{context,episodeId,runId,scope:"P07_BASE",producerIdentity:editorialProducerIdentity(part.opusDecisionReceipt),inputHash:partHash,partId:chapterId});
    return {chapterId,allocation:part,review,inputHash:partHash};
  };
  const editorialCheckRecords=new WeakMap();
  const partVarietyFor=(inputOps,inputs,parts)=>variety?{...variety,signatureOpportunityIds:(variety.signatureOpportunityIds||[]).filter(id=>inputOps.some(row=>row.opportunityId===id)||parts.some(part=>part.allocation.beats.some(row=>row.opportunityIds.includes(id)))),chapters:(wordAlignment.chapters||[]).filter(ch=>ch.startMs<=Math.max(...inputs.wordAlignment.words.map(word=>word.startMs))),priorRows:parts.flatMap(row=>row.allocation.beats),fairUseCandidateIds:(variety.fairUseCandidateIds||[]).filter(id=>inputs.inventory.usable.some(row=>row.candidateId===id)||parts.some(part=>part.allocation.beats.some(row=>row.candidateId===id)))}:null;
  const editoriallyCheckedProduction=(inputOps,inputs,partVariety,chapterId,initialRepair=null)=>{
    let checkUsed=false,editorialRecord=null;
    const produce=async extra=>{
      const make=repair=>{
        const combined=initialRepair||repair?{...(initialRepair||{}),...(repair||{}),instruction:[initialRepair?.instruction,repair?.instruction].filter(Boolean).join("\n")}:null;
        return allocateBaseAndSignature({root,episodeId,...inputs,officialSkillSections:officialSkills,opusClient:withP07EditorialReuse(baseClient),opusBudget,treatmentRanking,treatmentEditorialIntents,variety:partVariety,rhythmPlan,rhythmPolicy,treatmentCategories,visualMixTargets,platformCompliance,designedOverlay,partId:chapterId,...extra,...(combined?{repair:combined}:{})});
      };
      const first=await make(extra.repair||null);
      if(checkUsed){if(editorialRecord)editorialCheckRecords.set(first,editorialRecord);return first;}
      if(typeof editorialCheck!=="function"||!treatmentEditorialIntents)return first;
      checkUsed=true;
      const result=await reviewAndRedecideOnce({allocation:first,
        check:value=>editorialCheck({allocation:value,opportunities:inputOps,inputs,chapterId,treatmentEditorialIntents}),
        redecide:request=>make({...extra.repair,...request,previousBeats:first.beats.map(({opusDecisionReceipt:_receipt,...row})=>row),instruction:[extra.repair?.instruction,request.instruction].filter(Boolean).join("\n")})});
      const fitGroups=baseAllocationUnits({...inputs,treatmentRanking,pacing:partVariety?.pacing||null,treatmentEditorialIntents}).groups;
      const perBeatIntentFit=result.allocation.beats.flatMap(beat=>{
        const plan=inputOps.find(row=>row.beatId===beat.beatId&&row.visualPlan?.schemaVersion==="VisualPlanV2")?.visualPlan;
        if(!plan)return [];
        const unit=fitGroups.get(`${beat.beatId}@${beat.wordStartMs}`),selected=unit?.options.find(option=>option.candidateId===beat.candidateId&&option.treatmentId===beat.treatmentId);
        const fit=selected?.intentFit||{score:0,optionRank:null,mapped:false,reason:"selected pair has no mapped editorial fit"};
        return [{beatId:beat.beatId,wordStartMs:beat.wordStartMs,intentServed:Number(/editorial intent option (\d+)/i.exec(beat.rationale||"")?.[1]||0)||null,score:fit.score,fitOptionRank:fit.optionRank,mapped:fit.mapped,reason:fit.reason}];
      });
      editorialRecord={flags:result.review.flags,redecidedBeatIds:result.redecidedBeatIds,reviewEvidence:result.review.evidence,perBeatIntentFit};
      editorialCheckRecords.set(result.allocation,editorialRecord);
      return result.allocation;
    };
    return produce;
  };
  const baseFile=path.join(root,"build/runtime/pipeline",episodeId,"runs",runId,"allocation/base.checkpoint.json");
  let allocationCheckpoint=readCheckpoint(baseFile,{kind:"P07_BASE",inputHash:baseInputHash,episodeId,runId});
  let allocation=allocationCheckpoint?.allocation;
  const boundedOpportunities=opportunities.map(row=>{
    const ids=row.sourceSpan?.wordIds||row.wordIds||[],words=ids.map(id=>wordAlignment.words.find(word=>word.wordId===id)).filter(Boolean);
    return {...row,wordStartMs:Math.min(...words.map(word=>word.startMs)),wordEndMs:Math.max(...words.map(word=>word.endMs))};
  });
  const groups=batchAllocationGroups(chapterGroups({allocation:{beats:[]},opportunities:boundedOpportunities,wordAlignment}));
  if(designedOverlay){const units=new Map();for(const row of boundedOpportunities){const key=opportunityUnitKey(row),unit=units.get(key)||{wordStartMs:Infinity,wordEndMs:-Infinity};unit.wordStartMs=Math.min(unit.wordStartMs,row.wordStartMs);unit.wordEndMs=Math.max(unit.wordEndMs,row.wordEndMs);units.set(key,unit);}designedOverlay.carryingUnits=[...units.values()].filter(unit=>designedOverlay.spans.some(span=>unit.wordStartMs<=span.wordStartMs&&span.wordEndMs<=unit.wordEndMs)).length;}
  if(!allocation){
    const parts=[];
    for(const group of groups){
      const inputOps=group.opportunities.map(({wordStartMs,wordEndMs,...row})=>row),priorRows=[...(variety?.priorRows||[]),...parts.flatMap(row=>row.allocation.beats)],catalog= catalogChoicesForPart({inputOps,baseChoices:catalogTreatmentChoices,baseDrops:catalogTreatmentDrops,priorRows,catalogTreatments,wordAlignment,sectionOf:variety?.holds?.sectionOf}),partSearchEvidence=catalogSearchEvidence.filter(row=>inputOps.some(op=>op.opportunityId===row.opportunityId)),inputs=projectBaseAllocationInputs({inventory,opportunities:inputOps,wordAlignment,treatmentRanking,candidates,checks,catalogTreatmentChoices:catalog.choices,catalogTreatmentDrops:catalog.drops,catalogRegistryHash,catalogSearchEvidence:partSearchEvidence});
      const partVariety=partVarietyFor(inputOps,inputs,parts);
      const saved=await partCheckpoint("P07_BASE_PART",group.chapterId,{...inputs,variety:partVariety,rhythmPlan,prefix:variety?parts.map(row=>row.inputHash):[]},async inputHash=>producedAndReviewed({
        produce:editoriallyCheckedProduction(inputOps,inputs,partVariety,group.chapterId),
        previous:part=>({previousBeats:previousBeatsOf(part)}),
        review:async part=>({...await reviewBasePart(part,inputHash,group.chapterId),...(editorialCheckRecords.has(part)?{editorialCheck:editorialCheckRecords.get(part)}:{})})}));
      const check=validateStoryboardAllocation(saved.allocation,{...allocationContext,inventory:inputs.inventory,opportunities:inputs.opportunities,wordAlignment:inputs.wordAlignment,catalogTreatmentChoices:inputs.catalogTreatmentChoices});
      if(!check.ok)throw Object.assign(new Error(`P07 part is stale: ${check.errors.join("; ")}`),{code:"STALE_CHECKPOINT"});
      validIndependentReview(saved.review,{context,episodeId,runId,scope:"P07_BASE",producerIdentity:editorialProducerIdentity(saved.allocation.opusDecisionReceipt),inputHash:saved.inputHash});
      parts.push(saved);
    }
    const beats=parts.flatMap(row=>row.allocation.beats).sort((a,b)=>a.wordStartMs-b.wordStartMs||a.beatId.localeCompare(b.beatId));
    allocation={...parts[0].allocation,allocationId:`alloc-v1-${renderGraphHash(parts.map(row=>({chapterId:row.chapterId,allocationId:row.allocation.allocationId}))).slice(0,24)}`,beats};
    const checked=validateStoryboardAllocation(allocation,allocationContext);if(!checked.ok)throw new TypeError(`P07 merged chapter allocation rejected: ${checked.errors.join("; ")}`);
    allocationCheckpoint={allocation,reviews:parts};atomicJson(baseFile,{schemaVersion:1,kind:"P07_BASE",episodeId,runId,stageRunId,inputHash:baseInputHash,payload:allocationCheckpoint,payloadHash:renderGraphHash(allocationCheckpoint)});
  }
  const checkedBase=validateStoryboardAllocation(allocation,allocationContext);if(!checkedBase.ok)throw Object.assign(new Error(`P07 base checkpoint failed current validation: ${checkedBase.errors.join("; ")}`),{code:"STALE_CHECKPOINT"});
  if(!Array.isArray(allocationCheckpoint.reviews)||!allocationCheckpoint.reviews.length)throw Object.assign(new Error("P07 base checkpoint lacks per-chapter independent reviews"),{code:"STALE_CHECKPOINT"});
  for(const row of allocationCheckpoint.reviews)validIndependentReview(row.review,{context,episodeId,runId,scope:"P07_BASE",producerIdentity:editorialProducerIdentity(row.allocation.opusDecisionReceipt),inputHash:row.inputHash});
  const overlayInputHash=renderGraphHash({base:allocation,options:overlayOptions,alignment:wordAlignment,policy,rhythmPlan,...(pendingShots.length?{pendingShots}:{})});
  const overlayFile=path.join(root,"build/runtime/pipeline",episodeId,"runs",runId,"allocation/overlays.checkpoint.json");
  let overlayCheckpoint=readCheckpoint(overlayFile,{kind:"P07_OVERLAYS",inputHash:overlayInputHash,episodeId,runId});
  let overlays=overlayCheckpoint?.overlays;
  // Overlays on ladder-pending shots are decided with their chapter on the pending shot's span (P08 fills the base and rebinds).
  const overlayGroupsFor=base=>chapterGroups({allocation:{...base,beats:[...base.beats,...pendingShots]},opportunities:opportunities.map(row=>({...row,wordStartMs:base.beats.find(beat=>beat.beatId===row.beatId)?.wordStartMs,wordEndMs:base.beats.find(beat=>beat.beatId===row.beatId)?.wordEndMs})),wordAlignment});
  const reviewOverlayPart=async(part,inputHash,chapterId,baseAllocation)=>{
    const partHash=renderGraphHash({input:inputHash,chapterId,overlays:part});
    const review=validIndependentReview(await reviewOverlays({allocation:baseAllocation,overlays:part,episodeId,runId,scope:"P07_OVERLAY",inputHash:partHash,chapterId}),{context,episodeId,runId,scope:"P07_OVERLAY",producerIdentity:editorialProducerIdentity(part.opusDecisionReceipt),inputHash:partHash,partId:chapterId});
    return {chapterId,overlays:part,review,inputHash:partHash};
  };
  const mergeOverlayParts=(parts,base)=>bindMergedOverlayInputs(parts.length===1?parts[0].overlays:{...parts[0].overlays,resolutionId:mergedOverlayResolutionId(parts.map(row=>row.overlays.resolutionId)),overlays:parts.flatMap(row=>row.overlays.overlays).sort((a,b)=>a.optionId.localeCompare(b.optionId)),partResolutions:parts.map(row=>({chapterId:row.chapterId,resolutionId:row.overlays.resolutionId,opusDecisionReceipt:row.overlays.opusDecisionReceipt,selectedOptionIds:row.overlays.overlays.map(item=>item.optionId).sort()}))},{baseAllocation:base,options:overlayOptions,wordAlignment});
  if(!overlays){
    const groups=overlayGroupsFor(allocation),parts=[];
    const resolvePart=async(chapterId,options)=>{
      const inputs=projectOverlayInputs({baseAllocation:allocation,options,wordAlignment,pendingShots});
      const saved=await partCheckpoint("P07_OVERLAY_PART",chapterId,{...inputs,rhythmPlan},async inputHash=>producedAndReviewed({
      produce:extra=>resolveOverlays({...inputs,opusClient:withP07EditorialReuse(overlayClient),partId:chapterId,capabilityFloors:visualMixTargets?.capabilityFloors||null,rhythmPlan,rhythmPolicy,rhythmRequirements,treatmentCategories,treatmentEditorialIntents,...extra}),
        previous:part=>({previousSelectedOptionIds:part.overlays.map(row=>row.optionId)}),
        review:async part=>reviewOverlayPart(part,inputHash,chapterId,inputs.baseAllocation)}));
      const checked=validateOverlayResolution(saved.overlays,inputs);
      if(!checked.valid)throw Object.assign(new Error(`P07 overlay part is stale: ${checked.errors.join("; ")}`),{code:"STALE_CHECKPOINT"});
      validIndependentReview(saved.review,{context,episodeId,runId,scope:"P07_OVERLAY",producerIdentity:editorialProducerIdentity(saved.overlays.opusDecisionReceipt),inputHash:saved.inputHash});
      parts.push(saved);
    };
    for(const group of groups){const ids=new Set(group.beats.map(row=>row.beatId)),options=overlayOptions.filter(row=>ids.has(row.beatId));if(options.length)await resolvePart(group.chapterId,options);}
    if(!parts.length)await resolvePart("empty",[]);
    overlays=mergeOverlayParts(parts,allocation);
    const checked=validateOverlayResolution(overlays,{baseAllocation:allocation,options:overlayOptions,wordAlignment,pendingShots});if(!checked.valid)throw new TypeError(`P07 merged overlay resolution rejected: ${checked.errors.join("; ")}`);
    overlayCheckpoint={overlays,reviews:parts};atomicJson(overlayFile,{schemaVersion:1,kind:"P07_OVERLAYS",episodeId,runId,stageRunId,inputHash:overlayInputHash,payload:overlayCheckpoint,payloadHash:renderGraphHash(overlayCheckpoint)});
  }
  const checkedOverlay=validateOverlayResolution(overlays,{baseAllocation:allocation,options:overlayOptions,wordAlignment,pendingShots});if(!checkedOverlay.valid)throw Object.assign(new Error(`P07 overlay checkpoint failed current validation: ${checkedOverlay.errors.join("; ")}`),{code:"STALE_CHECKPOINT"});
  if(!Array.isArray(overlayCheckpoint.reviews)||!overlayCheckpoint.reviews.length)throw Object.assign(new Error("P07 overlay checkpoint lacks per-chapter independent reviews"),{code:"STALE_CHECKPOINT"});
  for(const row of overlayCheckpoint.reviews)validIndependentReview(row.review,{context,episodeId,runId,scope:"P07_OVERLAY",producerIdentity:editorialProducerIdentity(row.overlays.opusDecisionReceipt),inputHash:row.inputHash});
  // F22 mix repair round (rule p07-mix-repair-round): the per-part editor rarely meets the episode-wide locked mix exactly, so once
  // per episode the planner proposes the fewest single-shot swaps among options P07 already offered (overlays held fixed; a shot whose
  // overlay is tracked on its own base clip is never swapped), the editor re-decides each touched part with them, the part is reviewed
  // independently as usual, overlays are rebound to the new base, and the round is recorded in the base checkpoint. The gate decides.
  async function mixRepairRound(){
    const registry=loadTreatmentRegistry(root);
    const assessMix=(value,selectedOverlays=overlays)=>visualMixTargets?assessAllocationVisualMix({allocation:value,candidates,overlays:selectedOverlays,registry,targets:visualMixTargets,root,pendingShotCount:pendingShots.length}):{violations:[],rows:[]};
    const assessOriginalityFor=(value,selectedOverlays=overlays)=>platformCompliance?assessOriginality({segments:segmentsFromAllocation({allocation:value,candidates,overlays:selectedOverlays,registry}),narration:narrationSpans(wordAlignment),runtimeMs:wordAlignment.audio.durationMs,policy:platformCompliance}):{violations:[]};
    const before=assessMix(allocation),beforeOriginality=assessOriginalityFor(allocation);
    if(!before.violations.length&&!beforeOriginality.violations.length)return null;
    const pinned=new Set(allocation.beats.filter(beat=>(overlays.overlays||[]).some(row=>row.beatId===beat.beatId&&row.wordStartMs>=beat.wordStartMs&&row.wordEndMs<=beat.wordEndMs&&(row.requiresTracking||row.selectedCandidateId===beat.candidateId))).map(beat=>`${beat.beatId}@${beat.wordStartMs}`));
    const unitOptions=new Map(),partOf=new Map(),partInputs=new Map();
    for(const group of groups){
      const inputOps=group.opportunities.map(({wordStartMs,wordEndMs,...row})=>row),groupStart=Math.min(...group.opportunities.map(row=>row.wordStartMs)),priorRows=[...(variety?.priorRows||[]),...(allocationCheckpoint?.reviews||[]).filter(part=>part.allocation.beats.every(beat=>beat.wordStartMs<groupStart)).flatMap(part=>part.allocation.beats)],catalog=catalogChoicesForPart({inputOps,baseChoices:catalogTreatmentChoices,baseDrops:catalogTreatmentDrops,priorRows,catalogTreatments,wordAlignment,sectionOf:variety?.holds?.sectionOf}),partSearchEvidence=catalogSearchEvidence.filter(row=>inputOps.some(op=>op.opportunityId===row.opportunityId)),inputs=projectBaseAllocationInputs({inventory,opportunities:inputOps,wordAlignment,treatmentRanking,candidates,checks,catalogTreatmentChoices:catalog.choices,catalogTreatmentDrops:catalog.drops,catalogRegistryHash,catalogSearchEvidence:partSearchEvidence});
      partInputs.set(group.chapterId,{inputOps,inputs});
      for(const unit of baseAllocationUnits({...inputs,treatmentRanking,pacing:variety?.pacing||null,treatmentEditorialIntents}).groups.values()){const key=`${unit.beatId}@${unit.wordStartMs}`;partOf.set(key,group.chapterId);if(!pinned.has(key))unitOptions.set(key,unit.options.map(({candidateId,treatmentId,intentFit})=>({candidateId,treatmentId,...(intentFit?{intentFit}:{})})));}
    }
    const varietyViolations=variety?rows=>evaluateStoryboardVariety({holds:variety.holds||null,rows,priorRows:[],chapters:wordAlignment.chapters||[],profile:variety.profile,signatureOpportunityIds:variety.signatureOpportunityIds||[],fairUseCandidateIds:variety.fairUseCandidateIds||[],assetUse:variety.assetUse,bands:variety.pacing?.bands||null,episodeDurationMs:variety.pacing?.episodeDurationMs||null}).violations.length:()=>0;
    const plan=planVisualMixRepair({allocation,unitOptions,overlays,candidates,registry,targets:visualMixTargets,varietyViolations,
      rhythmViolations:beats=>validateAllocationFitsRhythm({allocation:{...allocation,beats},overlays,rhythmPlan,requirements:rhythmRequirements,treatmentCategories,policy:rhythmPolicy}).length,
      originalityViolations:platformCompliance?value=>assessOriginalityFor(value).violations.length:null,
      originalityViolationKeys:platformCompliance?value=>assessOriginalityFor(value).violations.map(({rule,actual,limit,atMs})=>({key:rule,actual,target:limit,atMs})):null,
      comparableFitBand:treatmentEditorialIntents?.comparableFitBand?.value,
      root,pendingShotCount:pendingShots.length});
    if(!plan.swaps.length){
      if(!plan.misses?.length)return null;
      const mixRepair={swaps:[],overlaySwaps:[],repairedParts:[],misses:plan.misses,before:plan.before,after:plan.after,fromAllocationId:allocation.allocationId};
      const nextBase={...allocationCheckpoint,mixRepair};atomicJson(baseFile,{schemaVersion:1,kind:"P07_BASE",episodeId,runId,stageRunId,inputHash:baseInputHash,payload:nextBase,payloadHash:renderGraphHash(nextBase)});
      return {allocation,overlays,allocationCheckpoint:nextBase,overlayCheckpoint};
    }
    const swapsByPart=new Map();for(const swap of plan.swaps){const id=partOf.get(swap.unitKey);swapsByPart.set(id,[...(swapsByPart.get(id)||[]),swap]);}
    const originalityBefore=beforeOriginality.violations.map(({rule,actual,limit})=>({key:rule,actual,target:limit}));
    const combinedBefore=[...before.violations.map(({key,actual,target})=>({key,actual,target})),...originalityBefore];
    const constraintNames=combinedBefore.map(row=>row.key).join(", ");
    const instruction=`MIX/ORIGINALITY REPAIR: the merged episode violates locked channel constraints (${constraintNames}). proposedSwaps are among options already offered for those shots and must not increase originality violations or storyboard variety violations. Apply each swap unless it clearly harms the narration; if you reject one, choose another offered option for that shot that respects the supplied platformCompliance limits. Keep every other unit exactly as in previousBeats.`;
    const newParts=[];
    for(const row of allocationCheckpoint.reviews){
      const swaps=swapsByPart.get(row.chapterId);
      if(!swaps){newParts.push(row);continue;}
      const {inputOps,inputs}=partInputs.get(row.chapterId),partVariety=partVarietyFor(inputOps,inputs,newParts);
      const repairRequest={instruction,violations:combinedBefore.slice(0,20),proposedSwaps:swaps.map(({beatId,wordStartMs,from,to})=>({beatId,wordStartMs,from,to})),previousBeats:previousBeatsOf(row.allocation)};
      const saved=await partCheckpoint("P07_BASE_MIX_REPAIR",row.chapterId,{part:row.inputHash,repair:repairRequest,variety:partVariety,rhythmPlan},async inputHash=>producedAndReviewed({
        produce:editoriallyCheckedProduction(inputOps,inputs,partVariety,row.chapterId,repairRequest),
        previous:part=>({previousBeats:previousBeatsOf(part)}),
        review:async part=>({...await reviewBasePart(part,inputHash,row.chapterId),...(editorialCheckRecords.has(part)?{editorialCheck:editorialCheckRecords.get(part)}:{})})}));
      const check=validateStoryboardAllocation(saved.allocation,{...allocationContext,inventory:inputs.inventory,opportunities:inputs.opportunities,wordAlignment:inputs.wordAlignment,catalogTreatmentChoices:inputs.catalogTreatmentChoices});
      if(!check.ok)throw Object.assign(new Error(`P07 mix-repair part is invalid: ${check.errors.join("; ")}`),{code:"QA_BLOCK"});
      newParts.push(saved);
    }
    const beats=newParts.flatMap(row=>row.allocation.beats).sort((a,b)=>a.wordStartMs-b.wordStartMs||a.beatId.localeCompare(b.beatId));
    const next={...newParts[0].allocation,allocationId:`alloc-v1-${renderGraphHash(newParts.map(row=>({chapterId:row.chapterId,allocationId:row.allocation.allocationId}))).slice(0,24)}`,beats};
    const checked=validateStoryboardAllocation(next,allocationContext);if(!checked.ok)throw Object.assign(new Error(`P07 mix-repaired allocation rejected: ${checked.errors.join("; ")}`),{code:"QA_BLOCK"});
    // Overlays on ladder-pending shots have no base row yet (P08 fills them): rebind against base + pending spans, bind to the base.
    const reboundOverlays=bindMergedOverlayInputs(rebindOverlayResolution(overlays,{fromAllocation:allocation,toAllocation:{...next,beats:[...next.beats,...pendingShots]}}),{baseAllocation:next,wordAlignment});
    let after=assessMix(next,reboundOverlays);
    // Overlay step: an overlay that repeats the treatment of the adjacent shot gets a proposed alternative (same requirement, another
    // offered treatment that neither neighbour shows) and its chapter's overlay editor
    // re-decides that part with the proposal; the part is reviewed independently as usual.
    let finalOverlays=reboundOverlays,overlayParts=overlayCheckpoint.reviews;const overlaySwaps=[];
    if(after.violations.some(row=>row.key==="noConsecutiveSameTreatment")){
      const sorted=[...next.beats].sort((a,b)=>a.wordStartMs-b.wordStartMs||String(a.beatId).localeCompare(String(b.beatId))),rows=after.rows;
      for(let index=1;index<rows.length;index++){
        for(const treatmentId of (rows[index].treatmentIds||[]).filter(id=>(rows[index-1].treatmentIds||[]).includes(id))){
          const beat=sorted[index],overlay=(finalOverlays.overlays||[]).find(row=>row.beatId===beat.beatId&&row.treatmentId===treatmentId&&row.wordStartMs>=beat.wordStartMs&&row.wordEndMs<=beat.wordEndMs);
          if(!overlay||overlaySwaps.some(row=>row.fromOptionId===overlay.optionId))continue;
          const neighbours=new Set([...(rows[index-1].treatmentIds||[]),...(rows[index+1]?.treatmentIds||[])]);
          const requirementId=overlayOptions.find(row=>row.optionId===overlay.optionId)?.requirementId,alternative=requirementId&&overlayOptions.find(row=>row.requirementId===requirementId&&row.optionId!==overlay.optionId&&!neighbours.has(row.treatmentId)&&row.beatId===overlay.beatId);
          if(alternative)overlaySwaps.push({fromOptionId:overlay.optionId,toOptionId:alternative.optionId,beatId:overlay.beatId,treatmentId});
        }
      }
      if(overlaySwaps.length){
        const groupsO=overlayGroupsFor(next),overlayInstruction=`MIX REPAIR: these selected overlays repeat the treatment of the adjacent shot (noConsecutiveSameTreatment). proposedOverlaySwaps replace each with another offered option for the same requirement (toOptionId). Apply them unless one clearly harms the narration; keep every other selection in previousSelectedOptionIds.`;
        const touched=new Map();for(const swap of overlaySwaps){const part=overlayParts.find(row=>row.overlays.overlays.some(item=>item.optionId===swap.fromOptionId));if(part)touched.set(part.chapterId,[...(touched.get(part.chapterId)||[]),swap]);}
        const nextParts=[];
        for(const part of overlayParts){
          const swaps=touched.get(part.chapterId);if(!swaps){nextParts.push(part);continue;}
          const group=groupsO.find(row=>row.chapterId===part.chapterId),ids=new Set((group?.beats||[]).map(row=>row.beatId)),options=overlayOptions.filter(row=>ids.has(row.beatId));
          const inputs=projectOverlayInputs({baseAllocation:next,options,wordAlignment,pendingShots}),repairRequest={instruction:overlayInstruction,proposedOverlaySwaps:swaps.map(({fromOptionId,toOptionId})=>({fromOptionId,toOptionId})),previousSelectedOptionIds:part.overlays.overlays.map(row=>row.optionId).sort()};
          const saved=await partCheckpoint("P07_OVERLAY_MIX_REPAIR",part.chapterId,{...inputs,rhythmPlan,repair:repairRequest},async inputHash=>producedAndReviewed({
            produce:extra=>resolveOverlays({...inputs,opusClient:withP07EditorialReuse(overlayClient),partId:part.chapterId,capabilityFloors:visualMixTargets?.capabilityFloors||null,rhythmPlan,rhythmPolicy,rhythmRequirements,treatmentCategories,treatmentEditorialIntents,...extra,repair:extra.repair?{...repairRequest,...extra.repair,instruction:`${overlayInstruction}\n${extra.repair.instruction}`}:repairRequest}),
            previous:value=>({previousSelectedOptionIds:value.overlays.map(row=>row.optionId)}),
            review:async value=>reviewOverlayPart(value,inputHash,part.chapterId,inputs.baseAllocation)}));
          const checkedPart=validateOverlayResolution(saved.overlays,inputs);if(!checkedPart.valid)throw Object.assign(new Error(`P07 mix-repair overlay part is invalid: ${checkedPart.errors.join("; ")}`),{code:"QA_BLOCK"});
          nextParts.push(saved);
        }
        overlayParts=nextParts;finalOverlays=mergeOverlayParts(overlayParts,next);
        after=assessMix(next,finalOverlays);
      }
    }
    const checkedOverlay=validateOverlayResolution(finalOverlays,{baseAllocation:next,options:overlayOptions,wordAlignment,pendingShots});if(!checkedOverlay.valid)throw Object.assign(new Error(`P07 overlays do not fit the mix-repaired base: ${checkedOverlay.errors.join("; ")}`),{code:"QA_BLOCK"});
    if(treatmentEditorialIntents){const pairCheck=validateBaseOverlayIntentPairs({baseAllocation:next,overlays:finalOverlays,options:overlayOptions,requirements:rhythmRequirements,map:treatmentEditorialIntents});if(!pairCheck.ok)throw Object.assign(new Error(`P07 mix repair broke a base+overlay intent pairing: ${pairCheck.errors.join("; ")}`),{code:"QA_BLOCK",pairErrors:pairCheck.errors});}
    const afterOriginality=assessOriginalityFor(next,finalOverlays);
    const mixRepair={swaps:plan.swaps.map(({unitKey,from,to})=>({unitKey,from,to})),overlaySwaps,repairedParts:[...swapsByPart.keys()],misses:plan.misses||[],before:combinedBefore,after:[...after.violations.map(({key,actual,target})=>({key,actual,target})),...afterOriginality.violations.map(({rule,actual,limit,atMs})=>({key:rule,actual,target:limit,atMs}))],fromAllocationId:allocation.allocationId};
    const nextBase={allocation:next,reviews:newParts,mixRepair};atomicJson(baseFile,{schemaVersion:1,kind:"P07_BASE",episodeId,runId,stageRunId,inputHash:baseInputHash,payload:nextBase,payloadHash:renderGraphHash(nextBase)});
    const nextOverlayHash=renderGraphHash({base:next,options:overlayOptions,alignment:wordAlignment,policy,rhythmPlan,...(pendingShots.length?{pendingShots}:{})});
    const nextOverlay={...overlayCheckpoint,overlays:finalOverlays,reviews:overlayParts,reboundFromBase:allocation.allocationId};atomicJson(overlayFile,{schemaVersion:1,kind:"P07_OVERLAYS",episodeId,runId,stageRunId,inputHash:nextOverlayHash,payload:nextOverlay,payloadHash:renderGraphHash(nextOverlay)});
    return {allocation:next,overlays:finalOverlays,allocationCheckpoint:nextBase,overlayCheckpoint:nextOverlay};
  }
  if((visualMixTargets||platformCompliance)&&!allocationCheckpoint.mixRepair){
    const repaired=await mixRepairRound();
    if(repaired){allocation=repaired.allocation;overlays=repaired.overlays;allocationCheckpoint=repaired.allocationCheckpoint;overlayCheckpoint=repaired.overlayCheckpoint;}
  }
  return {allocation,overlays,allocationCheckpoint,overlayCheckpoint,baseInputHash,overlayInputHash:renderGraphHash({base:allocation,options:overlayOptions,alignment:wordAlignment,policy,rhythmPlan,...(pendingShots.length?{pendingShots}:{})}),baseCheckpointPath:path.relative(root,baseFile).replaceAll("\\","/"),overlayCheckpointPath:path.relative(root,overlayFile).replaceAll("\\","/")};
}

const digest=value=>crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
export function buildOverlayOptions({options,requirements,allocation,alignment,inventory,treatmentRanking=null,pendingShots=[],root=null}={}){
  const words=new Map((alignment.words||[]).map(row=>[row.wordId,row]));
  const rows=[];
  for(const op of requirements){
    const treatmentIds=new Set(op.candidateTreatmentIds||[]);
    const dedicated=requiresOverlay(op);
    if(!op.beatId)continue;
    const optionRows=(options||[]).filter(row=>row.requirementId===op.opportunityId);
    for(const row of optionRows){
      // P06 sourceRef is opaque lineage (source-v1-...); the candidate and treatment are their own fields (W494 F2).
      const candidateId=row.candidateId;
      if(!row.optionId||!row.sourceRef||! /^[a-f0-9]{64}$/.test(row.sourceContentSha256||"")||! /^[a-f0-9]{64}$/.test(row.pairViewSha256||"")||!row.rightsRef||!row.materializationRef||!row.checkRef||!candidateId)continue;
      const inventoryRow=inventory.usable.find(item=>item.opportunityId===op.opportunityId&&item.candidateId===candidateId);
      const treatmentOptions=row.treatmentId?(treatmentIds.has(row.treatmentId)?[row.treatmentId]:[]):treatmentIds.has(row.kind)?[row.kind]:(inventoryRow?.treatmentOptions||[]).filter(id=>treatmentIds.has(id));
      const wordIds=op.sourceSpan?.wordIds||op.wordIds||[];if(!wordIds.length||wordIds.some(id=>!words.has(id)))continue;
      const interval=[...wordIds].map(id=>words.get(id)).sort((a,b)=>a.startMs-b.startMs);
      for(const treatmentId of treatmentOptions.length===1?treatmentOptions:treatmentRanking?rankedTreatmentIdsFor({ranking:treatmentRanking,opportunityId:op.opportunityId}).filter(id=>treatmentOptions.includes(id)).slice(0,1):[]){
      const tracked=row.kind==="tracked"||treatmentId==="tracked-annotation"||String(op.kind||"").includes("tracked");
      const option={optionId:row.optionId,requirementId:row.requirementId,sourceRef:row.sourceRef,sourceContentSha256:row.sourceContentSha256,pairViewSha256:row.pairViewSha256,rightsRef:row.rightsRef,materializationRef:row.materializationRef,checkRef:row.checkRef,beatId:op.beatId,selectedCandidateId:candidateId,treatmentId,kind:row.kind||op.kind||"overlay",requiresTracking:tracked,startWordId:interval[0].wordId,endWordId:interval.at(-1).wordId,cooldownGroup:op.cooldownGroup||op.ruleId||op.opportunityId,...(op.entityId?{entityId:op.entityId}:{})};
      if(tracked&&pendingShots.some(shot=>shot.beatId===op.beatId&&shot.wordStartMs<=interval[0].startMs&&interval.at(-1).endMs<=shot.wordEndMs))continue;
      if(tracked){if(!row.media||!row.transform||!row.anchor)continue;option.media=root&&row.media.path?{path:path.resolve(root,row.media.path)}:row.media;option.transform=row.transform;option.anchor=row.anchor;if(row.trackingResult)option.trackingResult=row.trackingResult;}
      if(dedicated||op.kind==="overlay")rows.push(option);
      }
    }
  }
  return rows.sort((a,b)=>a.optionId.localeCompare(b.optionId));
}
export async function produceP07(context){
  const inv=readPArtifact({context,stageId:"P06",role:"inventory-summary",schema:"InventorySummaryV1"});
  const optionSet=readPArtifact({context,stageId:"P06",role:"overlay-options",schema:"POverlayOptionSetV1"});
  if(optionSet?.schemaVersion!=="POverlayOptionSetV1"||!Array.isArray(optionSet.items))throw Object.assign(new Error("P07 requires the current P06 POverlayOptionSetV1 options"),{code:"SCHEMA_MISMATCH"});
  const requirements=readPArtifact({context,stageId:"P03",role:"opportunities",schema:"PipelineArtifactSetV1"}).items;
  const treatmentEditorialIntents=loadTreatmentEditorialIntents(context.root);
  const alignment=readPArtifact({context,stageId:"P02",role:"narration-alignment",schema:"NarrationAlignmentV1"});
  const route=context.services?.pRouteClients||createPRouteClients({context});
  const rhythm=createRhythmPlan({context,requirements,alignment,route});
  const rhythmResult=await rhythm, rhythmPlan=rhythmResult.plan, rhythmPolicy=rhythmResult.policy;
  const episodeDurationMs=Math.max(...alignment.words.map(word=>word.endMs)),{benchmark,source}=pacingBenchmarkFor(context),bands=pacingBands({benchmark,episodeDurationMs}),pacing={bands,episodeDurationMs};
  console.error(`P07 pacing bands: ${source} ${JSON.stringify(bands)}`);
  let platformCompliance=null;
  const frozenComplianceHash=context.runConfig?.inputHashes?.["build/config/platform_compliance_policy.json"];
  if(frozenComplianceHash){
    const compliancePath=path.join(context.root,"build/config/platform_compliance_policy.json");
    if(`sha256:${sha(fs.readFileSync(compliancePath))}`!==frozenComplianceHash)throw Object.assign(new Error("P07 platform compliance policy changed after P00"),{code:"STALE_CHECKPOINT"});
    platformCompliance=loadPlatformCompliance({root:context.root,profile:context.profile}).policy.originality;
  }
  const inventory={...inv,episodeId:context.episode,capabilitySnapshot:context.capabilitySnapshot};
  const fitCatalog=treatmentFitCatalogFor(context),noveltySnapshot=loadNoveltySnapshot({root:context.root,channelId:context.profile.channelId,episodeId:context.episode,runId:context.runId,policy:fitCatalog.policy}),treatmentRanking=rankEpisodeTreatments({episodeId:context.episode,runId:context.runId,opportunities:requirements,inventory:inv,profile:context.profile,catalog:fitCatalog,noveltySnapshot});
  // W511: flag media that earlier episodes of this channel already used so Opus can prefer fresh alternatives; the flag is part of the hash-bound candidates.
  const channelMemory=readChannelMediaMemory(context.root),p06Candidates=readPArtifact({context,stageId:"P06",role:"candidates",schema:"PipelineArtifactSetV1"}).items.map(row=>{const priorUse=priorUseFlag(channelMemory,row,{episodeId:context.episode});return priorUse?{...row,priorUse}:row;});
  const p06Checks=readPArtifact({context,stageId:"P06",role:"checks",schema:"PipelineArtifactSetV1"}).items;
  const adaptiveContract=loadPersistedAdaptiveContract(context.root),assetUse=buildAssetUse({inventory,checks:p06Checks,contract:adaptiveContract});
  const treatmentRegistry=loadTreatmentRegistry(context.root),enabledTreatments=resolveEnabledTreatments(context.root),enabledTreatmentIds=new Set(enabledTreatments.ids);
  const variety={profile:buildVarietyProfile({registry:treatmentRegistry,fitPolicy:fitCatalog.policy,capabilitySnapshot:context.capabilitySnapshot}),signatureOpportunityIds:requirements.filter(row=>row.kind==="signature").map(row=>row.opportunityId).sort(),fairUseCandidateIds:p06Candidates.filter(row=>isFallbackRightsBasis(row?.rights?.license)).map(row=>row.candidateId).sort(),assetUse,pacing,rhythmPlan};
  // W710 D: footage continuing across a beat boundary inside its section is one held shot (lib/editorial_shots.mjs).
  variety.holds=buildHoldContext({candidates:p06Candidates,requirements});
  const catalogTreatments=treatmentRegistry.treatments.filter(row=>row.kind==="catalog-generic"&&enabledTreatmentIds.has(row.id)),catalogHistory=catalogHistoryFromRows(variety.priorRows||[],catalogTreatments),catalogTreatmentChoices={},catalogTreatmentDrops={},catalogSearchEvidence=[];
  for(const requirement of requirements){
    const words=(requirement.sourceSpan?.wordIds||requirement.wordIds||[]).map(id=>alignment.words.find(word=>word.wordId===id)).filter(Boolean);
    const wordStartMs=words.length?Math.min(...words.map(word=>word.startMs)):Number(requirement.timing?.startMs||0);
    const sectionId=requirement.sectionId||variety.holds?.sectionOf?.[requirement.opportunityId]||requirement.sectionName||null;
    const ranked=rankCatalogTreatmentsForBeat({root:context.root,beat:{...requirement,wordStartMs,startSec:wordStartMs/1000,sectionId},catalogTreatments,profile:context.profile,history:catalogHistory,topK:24});
    catalogTreatmentChoices[requirement.opportunityId]=ranked.items;
    catalogTreatmentDrops[requirement.opportunityId]=ranked.dropped;
    for(const row of ranked.searchEvidence||[])catalogSearchEvidence.push({opportunityId:requirement.opportunityId,query:row.query??"",type:row.type,tier:row.tier,dropped:row.dropped??0,unindexed:row.unindexed??0,shown:row.shown??0,total:row.total??null,report_gap:row.report_gap??null,...(row.reason?{reason:row.reason}:{}),...(row.error?{error:row.error}:{})});
  }
  const unmappedQualifiedTreatments=findUnmappedQualifiedTreatments({treatments:context.capabilitySnapshot?.treatments||[],catalogOptions:Object.values(catalogTreatmentChoices).flat().map(row=>({id:row.catalogItemId||row.treatmentId,family:row.family||row.editorialFamily,status:"qualified"})),map:treatmentEditorialIntents});
  console.error(`P07_UNMAPPED_QUALIFIED_TREATMENTS ${JSON.stringify({count:unmappedQualifiedTreatments.length,items:unmappedQualifiedTreatments})}`);
  const pendingShots=pendingShotRows({requirements,ladderPending:inv.ladderPending||[],wordAlignment:alignment,isOverlayRequirement:requiresOverlay});
  const overlayOptions=buildOverlayOptions({options:optionSet.items,requirements,alignment,inventory:inv,treatmentRanking,pendingShots,root:context.root});
  const checkpointReview=async({scope,payload,inputHash,baseAllocation=null,chapterId=null})=>{
    const beatIds=[...new Set((payload?.beats||payload?.overlays||[]).map(row=>row.beatId).filter(Boolean))].sort(),overlayOptionIds=(payload?.overlays||[]).map(row=>row.optionId).sort();
    const selectedLineage=scope==="P07_OVERLAY"?overlayOptions.filter(option=>overlayOptionIds.includes(option.optionId)):[];
    const catalogTreatmentOptions=catalogTreatmentPromptRows(beatIds,requirements,catalogTreatmentChoices);
    const reviewWords=alignment.words.filter(word=>(payload?.beats||payload?.overlays||[]).some(row=>word.startMs<row.wordEndMs&&word.endMs>row.wordStartMs));
    const response=await route.lunaClient.complete({task:"p07-independent-review",systemText:"Independently inspect only the supplied current hash-bound P07 chapter substep. Return strict JSON verdict PASS or FAIL, bounded findings, and exact beatIds and overlayOptionIds reviewed. Do not include reviewer, model, session, request, response, or usage provenance.",userText:JSON.stringify({episodeId:context.episode,runId:context.runId,scope,chapterId,payload,baseAllocation,selectedLineage,catalogTreatmentOptions,expectedBeatIds:beatIds,expectedOverlayOptionIds:overlayOptionIds,requirements:requirements.filter(row=>beatIds.includes(row.beatId)),alignment:{...alignment,words:reviewWords},profile:context.profile,capabilitySnapshot:context.capabilitySnapshot}),jsonMode:true,responseJsonSchema:{type:"object",additionalProperties:false,required:["verdict","findings","beatIds","overlayOptionIds"],properties:{verdict:{enum:["PASS","FAIL"]},findings:{type:"array",maxItems:12,items:{type:"string",maxLength:500}},beatIds:{type:"array",items:{type:"string",maxLength:120}},overlayOptionIds:{type:"array",items:{type:"string",maxLength:240}}}},requestedOutputTokens:route.getTaskSpec("p07-independent-review").maxTokens});
    if(response?.transportStatus&&response.transportStatus!=="complete"||response?.errorClass||response?.error)throw Object.assign(new Error(response.reason||"P07 independent substep review transport failed"),{code:response.code||response.errorClass||"AUTH_UNAVAILABLE",errorClass:response.errorClass});
    const decision=typeof response?.text==="string"?parsePModelJson(response,{root:context.root,taskName:"p07-independent-review"}).value:response,receipt=response.routeEvidence,check=validateLunaReceipt(receipt,{context,taskName:"p07-independent-review",policyHash:context.policy?.productionLunaTransport?.policyHash});if(!check.ok)throw Object.assign(new Error(check.reason),{code:"QA_BLOCK"});
    if(JSON.stringify([...(decision.beatIds||[])].sort())!==JSON.stringify(beatIds)||JSON.stringify([...(decision.overlayOptionIds||[])].sort())!==JSON.stringify(overlayOptionIds))throw Object.assign(new Error("P07 reviewer did not attest complete exact beat and overlay option coverage"),{code:"QA_BLOCK"});
    const producer=editorialProducerIdentity(payload.opusDecisionReceipt);return {episodeId:context.episode,runId:context.runId,scope,producerIdentity:producer,reviewerIdentity:{provider:receipt.provider,model:receipt.selectedModel,sessionId:receipt.sessionId,requestId:receipt.requestId,accountId:receipt.accountId,transport:receipt.transport},route:{provider:receipt.provider,model:receipt.selectedModel,reasoningEffort:receipt.reasoningEffort,accountId:receipt.accountId,transport:receipt.transport},routeEvidence:receipt,inputHashes:{allocation:`sha256:${inputHash}`},observedMediaHashes:[],findings:decision.findings||[],verdict:decision.verdict,requestId:receipt.requestId,responseId:receipt.responseId,usage:receipt.usage||{},reviewedAt:receipt.completedAt};
  };
  const editorialCheck=async({allocation,opportunities:inputOps,inputs,chapterId})=>{
    const v2Beats=allocation.beats.map(beat=>{
      const opportunity=inputOps.find(row=>row.beatId===beat.beatId&&row.visualPlan?.schemaVersion==="VisualPlanV2");
      if(!opportunity)return null;
      const unit=baseAllocationUnits({...inputs,treatmentRanking,pacing:variety.pacing,treatmentEditorialIntents}).groups.get(`${beat.beatId}@${beat.wordStartMs}`);
      if(!unit)throw Object.assign(new Error(`P07 editorial check cannot rebuild offered pairs for ${beat.beatId}`),{code:"STALE_CHECKPOINT"});
      return {beatId:beat.beatId,wordStartMs:beat.wordStartMs,selected:{candidateId:beat.candidateId,treatmentId:beat.treatmentId,rationale:beat.rationale},visualPlan:opportunity.visualPlan,offeredOptions:unit.options.map(option=>({candidateId:option.candidateId,treatmentId:option.treatmentId,catalogItemId:option.catalogItemId||null,candidateSummary:option.candidateSummary,intentFit:option.intentFit||null}))};
    }).filter(Boolean);
    if(!v2Beats.length)return {flags:[],evidence:null};
    const expectedBeatIds=[...new Set(v2Beats.map(row=>row.beatId))].sort();
    const response=await route.lunaClient.complete({
      task:EDITORIAL_CHECK_TASK,
      systemText:EDITORIAL_CHECK_SYSTEM_TEXT,
      userText:JSON.stringify({episodeId:context.episode,runId:context.runId,chapterId,beats:v2Beats,expectedBeatIds}),
      jsonMode:true,
      responseJsonSchema:{
        type:"object",additionalProperties:false,required:["flags"],
        properties:{flags:{
          type:"array",maxItems:expectedBeatIds.length,
          items:{type:"object",additionalProperties:false,required:["beatId","optionRank","note"],properties:{
            beatId:{type:"string",maxLength:120},optionRank:{type:"integer",minimum:1,maximum:3},note:{type:"string",minLength:32,maxLength:500}
          }}
        }}
      },
      requestedOutputTokens:route.getTaskSpec(EDITORIAL_CHECK_TASK).maxTokens
    });
    if(response?.transportStatus&&response.transportStatus!=="complete"||response?.errorClass||response?.error)throw Object.assign(new Error(response.reason||"P07 editorial option check transport failed"),{code:response.code||response.errorClass||"AUTH_UNAVAILABLE",errorClass:response.errorClass});
    const parsed=typeof response?.text==="string"?parsePModelJson(response,{root:context.root,taskName:EDITORIAL_CHECK_TASK}).value:response,receipt=response.routeEvidence,routeCheck=validateLunaReceipt(receipt,{context,taskName:EDITORIAL_CHECK_TASK,policyHash:context.policy?.productionLunaTransport?.policyHash});
    if(!routeCheck.ok)throw Object.assign(new Error(routeCheck.reason),{code:"QA_BLOCK"});
    const validated=validateEditorialCheck(parsed,{expectedBeatIds});
    if(!validated.ok)throw Object.assign(new Error(`P07 editorial check response is invalid: ${validated.errors.join("; ")}`),{code:"SCHEMA_MISMATCH"});
    for(const flag of parsed.flags){const beat=v2Beats.find(row=>row.beatId===flag.beatId);if(!beat?.visualPlan.options.some(option=>option.rank===flag.optionRank))throw Object.assign(new Error(`P07 editorial check named an unplanned source option for ${flag.beatId}`),{code:"SCHEMA_MISMATCH"});}
    return {flags:parsed.flags,evidence:{task:EDITORIAL_CHECK_TASK,requestId:receipt.requestId,responseId:receipt.responseId,decisionHash:sha(JSON.stringify(parsed)),routeEvidence:receipt}};
  };
  // W498: the allocator sees what each candidate shows (P05 visual assessment, carried by the P06 checks) and its media facts.
  const pendingIds=new Set((inv.ladderPending||[]).map(row=>row.opportunityId));
  // The visual-mix gate counts a shot carrying a map, chart or 3D overlay as designed, but overlays are resolved after the base:
  // tell the base editor which shots will carry an essential designed overlay so it budgets designed bases for the rest.
  const designedCategories=new Set(["maps","threeDimensional","data","designed"]),treatmentCategories=loadTreatmentCategories(context.root),wordById=new Map(alignment.words.map(word=>[word.wordId,word]));
  const designedOverlaySpans=requirements.filter(row=>requiresOverlay(row)&&row.requiredness==="essential"&&(row.candidateTreatmentIds||[]).length&&row.candidateTreatmentIds.every(id=>designedCategories.has(treatmentCategories[id]?.category))).map(row=>{const words=(row.sourceSpan?.wordIds||row.wordIds||[]).map(id=>wordById.get(id)).filter(Boolean);return words.length?{opportunityId:row.opportunityId,wordStartMs:Math.min(...words.map(word=>word.startMs)),wordEndMs:Math.max(...words.map(word=>word.endMs))}:null;}).filter(Boolean);
  const stepped=await allocateWithSeparateCheckpoints({treatmentRanking,treatmentEditorialIntents,variety,rhythmPlan,rhythmPolicy,rhythmRequirements:requirements,treatmentCategories,platformCompliance,designedOverlaySpans,catalogTreatments,catalogTreatmentChoices,catalogTreatmentDrops,catalogRegistryHash:treatmentRegistry.metadata?.sha256||null,catalogSearchEvidence,candidates:p06Candidates,checks:p06Checks,root:context.root,episodeId:context.episode,runId:context.runId,stageRunId:context.stageRunId,inventory,opportunities:requirements.filter(row=>!pendingIds.has(row.opportunityId)&&!requiresOverlay(row)),wordAlignment:alignment,overlayOptions,pendingShots,baseClient:route.opusClient,overlayClient:route.opusClient,opusBudget,editorialCheck,editorialPolicyHash:context.policy?.editorialModelOptions?.policyHash||null,context,reviewAllocation:args=>checkpointReview({scope:"P07_BASE",payload:args.allocation,inputHash:args.inputHash,chapterId:args.chapterId}),reviewOverlays:args=>checkpointReview({scope:"P07_OVERLAY",payload:args.overlays,inputHash:args.inputHash,chapterId:args.chapterId,baseAllocation:args.allocation.beats.filter(beat=>args.overlays.overlays.some(row=>row.beatId===beat.beatId))})});
  const allocation=stepped.allocation,overlays=stepped.overlays;const {allocationCheckpoint,overlayCheckpoint}=stepped;
  if(treatmentEditorialIntents){const pairCheck=validateBaseOverlayIntentPairs({baseAllocation:allocation,overlays,options:overlayOptions,requirements,map:treatmentEditorialIntents});if(!pairCheck.ok)throw Object.assign(new Error(`P07 final base+overlay intent pairing failed: ${pairCheck.errors.join("; ")}`),{code:"QA_BLOCK",pairErrors:pairCheck.errors});}
  const rhythmAllocationErrors=validateAllocationFitsRhythm({allocation,overlays,rhythmPlan,requirements,treatmentCategories,policy:rhythmPolicy});
  if(rhythmAllocationErrors.length)throw Object.assign(new Error(`P07 allocation does not fit its edit rhythm plan: ${rhythmAllocationErrors.join("; ")}`),{code:"QA_BLOCK",rhythmErrors:rhythmAllocationErrors});
  if(context.runConfig?.inputHashes?.["build/config/channel_target_locks.json"]){
    const {targets}=loadChannelTargetLock({root:context.root,profile:context.profile});
    requireVisualMixTargets(assessAllocationVisualMix({allocation,candidates:p06Candidates,overlays,registry:loadTreatmentRegistry(context.root),targets,pendingShotCount:pendingShots.length}));
  }
  const baseHash=renderGraphHash(allocation),overlayHash=renderGraphHash(overlays);
  const allReviews=[...allocationCheckpoint.reviews,...overlayCheckpoint.reviews],first=allReviews[0]?.review;if(!first)throw Object.assign(new Error("P07 chapter review aggregate is empty"),{code:"QA_BLOCK"});
  const producerIdentities=[...allocationCheckpoint.reviews.map(row=>({role:"allocation",...editorialProducerIdentity(row.allocation.opusDecisionReceipt)})),...overlayCheckpoint.reviews.map(row=>({role:"overlays",...editorialProducerIdentity(row.overlays.opusDecisionReceipt)}))];
  const review={episodeId:context.episode,runId:context.runId,reviewId:`p07-${renderGraphHash({baseHash,overlayHash,reviewIds:allReviews.map(row=>row.review.reviewId)}).slice(0,24)}`,scope:"P07_COMPLETE",producerIdentity:editorialProducerIdentity(allocation.opusDecisionReceipt),producerIdentities,reviewerIdentity:first.reviewerIdentity,route:first.route,routeEvidence:first.routeEvidence,inputHashes:{allocation:`sha256:${baseHash}`,overlays:`sha256:${overlayHash}`},observedMediaHashes:[],findings:allReviews.flatMap(row=>reviewFindingObjects(row.review.findings,row.review.scope||"P07",row.review.verdict)),verdict:allReviews.every(row=>row.review.verdict==="PASS")?"PASS":"FAIL",requestId:first.requestId,responseId:first.responseId,usage:first.usage||{},reviewedAt:allReviews.map(row=>row.review.reviewedAt).sort().at(-1)};
  const reviewSchema=JSON.parse(fs.readFileSync(new URL("../schemas/PIndependentReviewV1.schema.json",import.meta.url),"utf8"));{const errors=validateSchema(review,reviewSchema);if(errors.length)errors.push(...validateSchema(review,reviewSchema.oneOf?.[0]||reviewSchema));if(errors.length)throw Object.assign(new Error(`P07 independent review artifact failed schema validation: ${errors.slice(0,8).join("; ")}`),{code:"QA_BLOCK"});}
  if(review.verdict!=="PASS")throw Object.assign(new Error("P07 independent reviewer rejected the allocation or overlays"),{code:"QA_BLOCK"});
  const covered=row=>{const dedicated=requiresOverlay(row);const base=!dedicated&&allocation.beats.some(beat=>beat.beatId===row.beatId&&beat.opportunityIds.includes(row.opportunityId)&&row.candidateTreatmentIds.includes(beat.treatmentId));const overlay=overlays.overlays.some(item=>overlayOptions.some(option=>option.optionId===item.optionId&&option.beatId===row.beatId&&option.treatmentId===item.treatmentId&&row.candidateTreatmentIds.includes(item.treatmentId)));return base||overlay;};
  const essentialMisses=requirements.filter(row=>(row.requiredness==="essential"||String(row.requiredness||"").toUpperCase()==="MANDATORY"||row.evidenceRequired||row.namedEntityRequired||row.actionRequired)&&!covered(row));
  if(essentialMisses.some(row=>!pendingIds.has(row.opportunityId)))throw Object.assign(new Error(`P07 essential opportunities are not covered by selected base or overlays: ${essentialMisses.filter(row=>!pendingIds.has(row.opportunityId)).map(row=>row.opportunityId).join(", ")}`),{code:"COVERAGE_BLOCK"});
  const optional=buildP07GapSlots({requirements,ladderPending:inv.ladderPending||[],alignment,covered});
  const tracking=overlays.overlays.filter(row=>row.trackingResult).map(row=>row.trackingResult);
  const base=`build/runtime/pipeline/${context.episode}/runs/${context.runId}/allocation`;
  return {outputs:[{role:"allocation",relativePath:`${base}/base.json`,payload:allocation,schema:"StoryboardAllocationV1"},{role:"catalog-search-evidence",relativePath:`${base}/catalog_search_evidence.json`,payload:{schemaVersion:"PipelineArtifactSetV1",episodeId:context.episode,runId:context.runId,items:catalogSearchEvidence},schema:"PipelineArtifactSetV1"},{role:"treatment-ranking",relativePath:`${base}/treatment_ranking.json`,payload:treatmentRanking,schema:"TreatmentRankingV1"},{role:"overlays",relativePath:`${base}/overlays.json`,payload:overlays,schema:"OverlayResolutionV1"},{role:"tracking",relativePath:`${base}/tracking.json`,payload:{schemaVersion:"TrackingResultSetV1",episodeId:context.episode,runId:context.runId,items:tracking},schema:"TrackingResultSetV1"},{role:"rhythm-plan",relativePath:`${base}/rhythm_plan.json`,payload:rhythmPlan,schema:"EditRhythmPlanV1"},{role:"review",relativePath:`${base}/review.json`,payload:review,schema:"PIndependentReviewV1"},{role:"optional-gaps",relativePath:`${base}/optional_gaps.json`,payload:{schemaVersion:"PGapSetV1",episodeId:context.episode,runId:context.runId,items:optional},schema:"PGapSetV1"}],workUnits:[]};
}
export function buildP07GapSlots({requirements,ladderPending=[],alignment,covered}={}){
  if(!Array.isArray(requirements)||!Array.isArray(ladderPending)||!Array.isArray(alignment?.words)||typeof covered!=="function")throw new TypeError("P07 gap slot inputs are malformed");
  const pendingIds=new Set(ladderPending.map(row=>row.opportunityId));
  const slots=requirements.filter(row=>row.requiredness==="optional"&&!covered(row)).map(row=>({opportunityId:row.opportunityId,eligibility:"OPTIONAL_OMISSION",reason:"no selected qualified option"}));
  const wordById=new Map(alignment.words.map(word=>[word.wordId,word]));
  for(const row of requirements.filter(row=>pendingIds.has(row.opportunityId)&&!covered(row))){const words=(row.sourceSpan?.wordIds||[]).map(id=>wordById.get(id));if(!words.length||words.some(word=>!word))throw Object.assign(new Error(`P07 pending gap ${row.opportunityId} lacks current word timing`),{code:"STALE_CHECKPOINT"});slots.push({opportunityId:row.opportunityId,eligibility:"REQUIRED_LADDER",reason:"P06 bounded recovery ended with a ladder-pending required opportunity",wordStartMs:Math.min(...words.map(word=>word.startMs)),wordEndMs:Math.max(...words.map(word=>word.endMs)),requirement:row});}
  return slots;
}
export async function main(argv=process.argv.slice(2)){const result=await runPStage({stageId:"P07",argv,produce:produceP07});return result.status==="COMPLETE"?0:["DEFERRED","BACKOFF"].includes(result.status)?75:1;}
// No top-level await: libraries import helpers from stage entry files (p_stage_gates <- p03/p08/p09/p11, p_delivery_adapters <- p12/p13);
// a pending entry-module evaluation deadlocked any later dynamic import of those libraries (P03 exit 13, 2026-10-11).
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)main().then(code=>{process.exitCode=code;},error=>{console.error(error);process.exitCode=1;});
