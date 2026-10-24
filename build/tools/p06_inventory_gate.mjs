import {isProviderMaterializationError} from "./lib/candidate_batch_integrity.mjs";
import {TRANSIENT_FAILURE_CODES} from "./lib/p_stage_runtime.mjs";
import {planTrackedAnchors,TRACKED_TREATMENT_IDS} from "./lib/p_subject_grounding.mjs";
import {loadDeliveryProfile} from "./lib/delivery_profiles.mjs";
import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import {pathToFileURL} from "node:url";
import {runPStage,readPArtifact} from "./lib/p_stage_runtime.mjs";
import {buildCoverageMatrix,buildInventorySummary,projectInventoryMix,validateInventoryGate} from "./lib/inventory_summary.mjs";
import {loadChannelTargetLock} from "./lib/p00_context.mjs";
import {recoverPInventory} from "./lib/p_gap_recovery.mjs";
import {loadFallbackLadderPolicy} from "./lib/fallback_ladder.mjs";
import {adaptS13S15CandidateChecks} from "./lib/p_media_adapters.mjs";
import {qualifyProviderRoutes} from "./lib/p_media_adapters.mjs";
import {readAdoptedProviderQualification} from "./lib/provider_qualification_release.mjs";
import {validate as validateJsonSchema} from "./lib/schema_check.mjs";
import {validatePCheckedPair} from "./lib/p_candidate_evidence.mjs";
import {applyFairUseFallbackFilter,buildFairUseAdmission,openEligibleCandidateIds,orderFallbackLast} from "./lib/fair_use_fallback.mjs";
import {isFallbackRightsBasis} from "./lib/rights_licenses.mjs";
import {emitCoverageFeedback} from "./lib/coverage_feedback.mjs";
import {EVIDENCE_FED_DATA_KINDS,NON_ROUTED_DATA_KINDS} from "./lib/data_source_router.mjs";

const sha=value=>crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const set=(episodeId,runId,kind,items)=>({schemaVersion:"PipelineArtifactSetV1",episodeId,runId,kind,items});
const overlaySchema=JSON.parse(fs.readFileSync(new URL("../schemas/POverlayOptionSetV1.schema.json",import.meta.url),"utf8"));
export function validatePOverlayOptionSet(value){const errors=validateJsonSchema(value,overlaySchema);if(!errors.length){for(const row of value.items){const fields=["media","transform","anchor","groundingRef"].filter(key=>row[key]!==undefined);if(row.kind==="tracked"?fields.length!==4:fields.length)errors.push(`option ${row.optionId}: a tracked option carries media, transform, anchor and groundingRef; no other option does`);}const optionIds=value.items.map(row=>row.optionId),sourceRefs=value.items.map(row=>row.sourceRef);if(new Set(optionIds).size!==optionIds.length)errors.push("optionId values must be unique");if(new Set(sourceRefs).size!==sourceRefs.length)errors.push("sourceRef values must be unique");}return {ok:errors.length===0,errors};}
export function indexPRecoveryResultsByGap(gaps,results){if(!Array.isArray(gaps)||!Array.isArray(results)||results.length!==gaps.length)throw Object.assign(new Error("P06 recovery result count differs from current gaps"),{code:"SCHEMA_MISMATCH"});const byGap=new Map();for(const row of results){if(typeof row?.gapId!=="string"||!gaps.some(gap=>gap.opportunityId===row.gapId)||byGap.has(row.gapId))throw Object.assign(new Error("P06 recovery results must uniquely bind current gapId values"),{code:"SCHEMA_MISMATCH"});byGap.set(row.gapId,row);}if(byGap.size!==gaps.length)throw Object.assign(new Error("P06 recovery omitted a current gapId"),{code:"SCHEMA_MISMATCH"});return byGap;}
function mergeMaterialization(assets,incoming){const rows=assets.filter(row=>row.candidateId===incoming.candidateId);for(const row of rows)if(row.sourceHash!==incoming.sourceHash||row.kind!==incoming.kind||row.rightsReceiptHash!==incoming.rightsReceiptHash||sha(row.recipe)!==sha(incoming.recipe))throw Object.assign(new Error(`candidate ${incoming.candidateId} has conflicting content, rights, or recipe identity`),{code:"STALE_CHECKPOINT"});const key=`${incoming.candidateId}\0${incoming.sourceHash}\0${incoming.kind}`;if(!assets.some(row=>`${row.candidateId}\0${row.sourceHash}\0${row.kind}`===key))assets.push(incoming);}
function mergeCandidate(candidates,incoming){const prior=candidates.find(row=>row.candidateId===incoming.candidateId);if(!prior){candidates.push(incoming);return;}if(prior.contentHash!==incoming.contentHash||sha(prior.rights)!==sha(incoming.rights)||prior.providerId!==incoming.providerId||prior.providerItemId!==incoming.providerItemId)throw Object.assign(new Error(`candidate ${incoming.candidateId} has conflicting bytes or rights across P06 recovery`),{code:"STALE_CHECKPOINT"});}
function currentP05Evidence(context) {
  const receiptSchema = JSON.parse(fs.readFileSync(
    new URL("../schemas/PipelineStageReceiptV1.schema.json", import.meta.url),
    "utf8"
  ));
  const readCurrent = stageId => {
    try {
      const bytes = fs.readFileSync(path.join(context.paths.receipts, `${stageId}.json`));
      const receipt = JSON.parse(bytes.toString("utf8"));
      if (validateJsonSchema(receipt, receiptSchema).length ||
          receipt.stageId !== stageId ||
          receipt.runId !== context.runId ||
          receipt.episodeId !== context.episode ||
          receipt.jobId !== context.jobId ||
          receipt.gate?.status !== "PASS" ||
          receipt.gate?.id !== `${stageId.toLowerCase()}-gate-v1`) {
        throw new Error("receipt contract mismatch");
      }
      return {bytes, receipt};
    } catch {
      throw Object.assign(
        new Error("P06 current P04/P05 receipt is missing or stale"),
        {code: "STALE_CHECKPOINT"}
      );
    }
  };
  const p05 = readCurrent("P05"), p04 = readCurrent("P04");
  return {
    p05ReceiptHash: crypto.createHash("sha256").update(p05.bytes).digest("hex"),
    inputManifestHashes: [
      `sha256:${crypto.createHash("sha256").update(p04.bytes).digest("hex")}`,
      ...p05.receipt.outputs.map(row => `sha256:${row.sha256}`),
    ].sort(),
  };
}

/** Build the pair-checked options contract consumed by P07. */
export function buildPOverlayOptionSet({motionOptionLedgers,dataSourceLedger,checks,materializations,requirements,trackedAnchors=new Map()}={}){
  if(!Array.isArray(motionOptionLedgers)||!Array.isArray(dataSourceLedger?.sources)||!Array.isArray(checks)||!Array.isArray(materializations?.assets)||!Array.isArray(requirements))throw Object.assign(new Error("POverlayOptionSetV1 inputs are incomplete"),{code:"MISSING_FIELD"});
  const episodeId=materializations.episodeId,runId=materializations.runId;
  if(!/^EP\d{3}$/.test(String(episodeId||""))||!/^run-v1-[a-f0-9]{64}$/.test(String(runId||""))||motionOptionLedgers.some(row=>row.runId!==runId)||dataSourceLedger.runId!==runId)throw Object.assign(new Error("POverlayOptionSetV1 current episode/run identity is stale"),{code:"STALE_CHECKPOINT"});
  const requirementById=new Map(),checkByPair=new Map(),assetByCandidate=new Map(),dataByHash=new Map();
  for(const requirement of requirements){if(!requirement?.opportunityId||requirementById.has(requirement.opportunityId))throw Object.assign(new Error("current requirements contain a missing or duplicate opportunityId"),{code:"SCHEMA_MISMATCH"});requirementById.set(requirement.opportunityId,requirement);}
  for(const check of checks){const key=`${check?.requirementId}\0${check?.candidateId}`;if(!check?.requirementId||!check?.candidateId||checkByPair.has(key))throw Object.assign(new Error("P05 checks contain a missing or ambiguous candidate/requirement pair"),{code:"SCHEMA_MISMATCH"});checkByPair.set(key,check);}
  for(const asset of materializations.assets){if(!asset?.candidateId||assetByCandidate.has(asset.candidateId))throw Object.assign(new Error("P05 materializations contain a missing or ambiguous candidate identity"),{code:"SCHEMA_MISMATCH"});assetByCandidate.set(asset.candidateId,asset);}
  for(const source of dataSourceLedger.sources){if(source?.runId!==runId||!source?.dataSourceHash||dataByHash.has(source.dataSourceHash))throw Object.assign(new Error("P04 data source ledger contains a stale or ambiguous source identity"),{code:"STALE_CHECKPOINT"});dataByHash.set(source.dataSourceHash,source);}
  const items=[],optionIds=new Set(),sourceRefs=new Set();
  for(const ledger of motionOptionLedgers){if(ledger.runId!==runId||!Array.isArray(ledger.options))throw Object.assign(new Error("P04 motion option ledger is stale or malformed"),{code:"STALE_CHECKPOINT"});const requirement=requirementById.get(ledger.requirementId);if(!requirement)throw Object.assign(new Error("P04 option references a missing current requirement"),{code:"STALE_CHECKPOINT"});const candidateTreatments=new Set();for(const option of ledger.options){const candidateTreatment=`${option?.candidateId} ${option?.treatmentId}`;if(!option?.optionId||!option?.candidateId||!option?.treatmentId||candidateTreatments.has(candidateTreatment))throw Object.assign(new Error("P04 options contain a missing or ambiguous candidate/requirement row"),{code:"SCHEMA_MISMATCH"});candidateTreatments.add(candidateTreatment);if(optionIds.has(option.optionId))throw Object.assign(new Error("P04 option identity is duplicated"),{code:"SCHEMA_MISMATCH"});optionIds.add(option.optionId);const check=checkByPair.get(`${ledger.requirementId}\0${option.candidateId}`);if(!check){if(option.status==="not-needed")continue;throw Object.assign(new Error("P04 option has no exact P05 candidate/requirement check"),{code:"STALE_CHECKPOINT"});}if(option.status==="not-needed")throw Object.assign(new Error("P05 not-needed option has a check"),{code:"SCHEMA_MISMATCH"});if(check.decision!=="ELIGIBLE_FOR_EDITORIAL_REVIEW")continue;const pair=check.checkedPair,asset=assetByCandidate.get(option.candidateId),pairValidation=validatePCheckedPair(pair);if(!pair||!pairValidation.ok||pair.candidateId!==option.candidateId||pair.requirementId!==ledger.requirementId||!asset||asset.sourceHash!==pair.sourceContentSha256)throw Object.assign(new Error("eligible P04 option lacks matching measured pair bytes or valid pair-view evidence"),{code:"STALE_CHECKPOINT"});const rights=check.checks?.find(row=>row.type==="rights"&&row.status==="PASS");if(!rights?.evidenceRef?.sha256)throw Object.assign(new Error("eligible P04 option lacks current rights evidence"),{code:"STALE_CHECKPOINT"});const routedRefs=(requirement.dataRefs||[]).filter(ref=>!EVIDENCE_FED_DATA_KINDS.includes(ref.kind)&&!NON_ROUTED_DATA_KINDS.includes(ref.kind)),isData=routedRefs.length>0,source=isData?dataByHash.get(option.dataSourceHash):null;if(isData&&(!source||source.status!=="completed"||source.requirementId!==ledger.requirementId||source.candidateId!==option.candidateId||source.runId!==runId||!Array.isArray(source.dataKinds)||!routedRefs.every(ref=>source.dataKinds.includes(ref.kind))))throw Object.assign(new Error("eligible data option does not bind a complete current P04 data source row"),{code:"STALE_CHECKPOINT"});const sourceRef=`source-v1-${sha({p04OptionId:option.optionId,requirementId:ledger.requirementId,candidateId:option.candidateId,sourceContentSha256:pair.sourceContentSha256})}`;if(sourceRefs.has(sourceRef))throw Object.assign(new Error("POverlayOptionSetV1 source identities must be unique"),{code:"SCHEMA_MISMATCH"});sourceRefs.add(sourceRef);// F21 part B: a tracking treatment is offered only on a candidate whose subject was grounded (two-model agreement) at its source moment.
const tracked=TRACKED_TREATMENT_IDS.includes(option.treatmentId),anchor=tracked?trackedAnchors.get(`${ledger.requirementId}\0${option.candidateId}`):null;if(tracked&&!anchor){sourceRefs.delete(sourceRef);continue;}
items.push({optionId:option.optionId,requirementId:ledger.requirementId,candidateId:option.candidateId,treatmentId:option.treatmentId,kind:tracked?"tracked":isData?"data":"motion",...(anchor?{media:anchor.media,transform:anchor.transform,anchor:anchor.anchor,groundingRef:anchor.groundingRef}:{}),sourceRef,sourceContentSha256:pair.sourceContentSha256,pairViewSha256:pair.pairViewSha256,rightsRef:rights.evidenceRef.sha256,materializationRef:sha(asset),checkRef:pair.pairViewSha256});}}
  const value={schemaVersion:"POverlayOptionSetV1",episodeId,runId,items};const valid=validatePOverlayOptionSet(value);if(!valid.ok)throw Object.assign(new Error(`POverlayOptionSetV1 is invalid: ${valid.errors.join("; ")}`),{code:"SCHEMA_MISMATCH"});return value;
}
function currentQualification(context){try{return readAdoptedProviderQualification({root:context.root,episodeId:context.episode});}catch{return null;}}
const P_UNIT_CONTENT_CODES=new Set(["PROVIDER_CONTENT_TOO_LARGE","PROVIDER_CONTENT_EMPTY","PROVIDER_CONTENT_ERROR","PROVIDER_CONTENT_TRUNCATED","PROVIDER_CONTENT_TYPE_MISMATCH","PROVIDER_CONTENT_BODY_MISSING"]);
const isPUnitContentError=error=>P_UNIT_CONTENT_CODES.has(error?.code)||(isProviderMaterializationError(error)&&!TRANSIENT_FAILURE_CODES.has(error?.code));
export async function produceP06(context){
  const candidatesArtifact=readPArtifact({context,stageId:"P05",role:"candidates",schema:"PipelineArtifactSetV1"});
  const checksArtifact=readPArtifact({context,stageId:"P05",role:"checks",schema:"PipelineArtifactSetV1"});
  const contextsArtifact=readPArtifact({context,stageId:"P05",role:"check-contexts",schema:"PipelineArtifactSetV1"});
  const optionsArtifact=readPArtifact({context,stageId:"P05",role:"motion-options",schema:"PipelineArtifactSetV1"});
  const opportunities=readPArtifact({context,stageId:"P03",role:"opportunities",schema:"PipelineArtifactSetV1"}).items;
  const dataValues=readPArtifact({context,stageId:"P04",role:"data-values",schema:"DataValueSetV1"});
  const material=structuredClone(readPArtifact({context,stageId:"P05",role:"source-materializations",schema:"AssetMaterializationManifestV1"}));
  const p05Queries=readPArtifact({context,stageId:"P05",role:"query-ledger",schema:"PipelineArtifactSetV1"}).items;
  const p05CandidateLedger=readPArtifact({context,stageId:"P05",role:"candidate-ledger",schema:"PipelineArtifactSetV1"}).items;
  const frontierHash=sha({runId:context.runId,queryLedger:p05Queries,candidateLedger:p05CandidateLedger,candidates:readPArtifact({context,stageId:"P05",role:"candidates",schema:"PipelineArtifactSetV1"}).items});
  let candidates=[...candidatesArtifact.items],checks=[...checksArtifact.items],checkContexts=[...contextsArtifact.items],options=structuredClone(optionsArtifact.items);
  const mixTargets = context?.runConfig?.inputHashes?.["build/config/channel_target_locks.json"] ? loadChannelTargetLock({root: context.root, profile: context.profile}).targets : null;
  const recoveryEntries=[],lunaCalls=[],recoveredDataSources=[];const currentEvidence={...currentP05Evidence(context),qualification:currentQualification(context)};checks=applyFairUseFallbackFilter({root:context.root,candidates,checks,opportunities,capabilitySnapshot:context.capabilitySnapshot,checkContexts,summarize:input=>buildInventorySummary({...input,dataValues})}).checks;let summary=buildInventorySummary({candidates,checks,opportunities,capabilitySnapshot:context.capabilitySnapshot,checkContexts,dataValues});let matrix=buildCoverageMatrix(summary);let gate=validateInventoryGate({summary,coverageMatrix:matrix,mixTargets,opportunities,checks});
  try{for(let round=1;gate.status!=="PASS"&&round<=context.policy.maxWideningRounds;round++){
    const gapIds=new Set(summary.terminalGap.map(row=>row.opportunityId));const gaps=summary.terminalGap.map(row=>opportunities.find(op=>op.opportunityId===row.opportunityId)).filter(Boolean);const projection=projectInventoryMix(summary,mixTargets,{opportunities});if(projection.violations.length){/* W710 C: recover the longest designed-only narration spans first. */const order=new Map((projection.designedOnlySpans||[]).map((row,index)=>[row.opportunityId,index]));for(const row of [...summary.baseCoverage.opportunities].sort((a,b)=>(order.get(a.opportunityId)??Infinity)-(order.get(b.opportunityId)??Infinity))){if(row.required&&row.status==="COVERED"&&row.candidateIds.every(candidateId=>candidateId.startsWith("designed:"))&&!gapIds.has(row.opportunityId)){const opportunity=opportunities.find(op=>op.opportunityId===row.opportunityId);if(opportunity){gapIds.add(row.opportunityId);gaps.push(opportunity);}}}}if(!gaps.length)break;
    const suppliedRecovery=context.services?.p06GapRecovery;const recoveryContext={...context,services:{...context.services,p06GapRecovery:async request=>{let rows;if(typeof suppliedRecovery==="function")rows=await suppliedRecovery(request);else{const {createProductionMediaServices}=await import("./lib/p_production_media_services.mjs");rows=await createProductionMediaServices({context}).p06GapRecovery({...request,context});}const byGap=indexPRecoveryResultsByGap(request.gaps,rows);return request.gaps.map(gap=>byGap.get(gap.opportunityId));}}};
    const recovered=await recoverPInventory({context:recoveryContext,gaps,round,frontierHash,currentEvidence});recoveryEntries.push(...recovered.entries);
    if(recovered.results?.length){const byGap=indexPRecoveryResultsByGap(gaps,recovered.results);for(const requirement of gaps){const row=byGap.get(requirement.opportunityId);if(row.disposition==="DEFERRED")continue;recoveredDataSources.push(...(row.dataSources||[]));const cached=row.checkpointResult,checkStart=checks.length;let checkedCandidates=[];if(cached){for(const item of cached.candidates||[])mergeCandidate(candidates,item);checks.push(...(cached.checks||[]));for(const item of cached.checkContexts||[])if(!checkContexts.some(ctx=>ctx.requirement.opportunityId===item.requirement.opportunityId&&ctx.contextHash===item.contextHash))checkContexts.push(item);for(const asset of cached.materializations||[])mergeMaterialization(material.assets,asset);if(cached.options)options=mergeOptions(options,cached.options);checkedCandidates=cached.candidates||[];}else{for(const candidate of orderFallbackLast(row.candidates||[],c=>c?.rights?.license)){const prior=checks.find(item=>item.candidateId===candidate.candidateId&&item.requirementId===requirement.opportunityId&&item.candidateHash===sha(candidate)&&item.checkedPair?.sourceHash&&item.checkedPair?.contentHash===candidate.contentHash&&item.checkedPair?.requirementHash===sha(requirement));if(prior){checkedCandidates.push(candidate);continue;}const fairUse=isFallbackRightsBasis(candidate?.rights?.license)?buildFairUseAdmission({root:context.root,candidate,requirement,openEligibleCandidateIds:openEligibleCandidateIds({checks,candidatesById:new Map(candidates.map(item=>[item.candidateId,item])),requirementId:requirement.opportunityId})}):null;let reviewed;try{reviewed=await adaptS13S15CandidateChecks({context,candidate,requirement,capabilitySnapshot:context.capabilitySnapshot,...(fairUse?{fairUseAdmission:fairUse.admitted?fairUse.admission:null,fairUseDenialReason:fairUse.reason||null}:{})});}catch(error){/* W583: one recovered candidate whose bytes are unusable closes only that candidate (as P05 W581/W582); transport errors still reach the stage classifier and back off. */if(isPUnitContentError(error)){process.stderr.write(`P06_CANDIDATE_SKIPPED round=${round} requirement=${requirement.opportunityId} candidate=${candidate.candidateId} code=${error.code}
`);continue;}throw error;}const checked=reviewed.checkedCandidate||candidate;mergeCandidate(candidates,checked);reviewed.check.candidateHash=sha(checked);if(reviewed.check.checkedPair)reviewed.check.checkedPair.check.candidateHash=reviewed.check.candidateHash;checks.push(reviewed.check);if(reviewed.relevanceReceipt)lunaCalls.push(reviewed.relevanceReceipt);if(reviewed.materialization?.asset)mergeMaterialization(material.assets,reviewed.materialization.asset);if(!checkContexts.some(item=>item.requirement.opportunityId===reviewed.checkContext.requirement.opportunityId&&item.contextHash===reviewed.checkContext.contextHash))checkContexts.push(reviewed.checkContext);if(!reviewed.fairUseDenied&&reviewed.check.checks.some(item=>item.status==="UNKNOWN"&&item.type==="technical"))throw Object.assign(new Error("recovered candidate lacks bounded technical evidence"),{code:"AUTH_UNAVAILABLE"});checkedCandidates.push(checked);}}for(const asset of row.materializations||[])mergeMaterialization(material.assets,asset);if(row.materialization)mergeMaterialization(material.assets,row.materialization.asset||row.materialization);if(row.motionOptions)options=mergeOptions(options,row.motionOptions);if(!cached)recovered.persistGapResult?.(requirement.opportunityId,{candidates:checkedCandidates,checks:checks.slice(checkStart),checkContexts:checkContexts.filter(item=>item.requirement.opportunityId===requirement.opportunityId),materializations:material.assets.filter(item=>checkedCandidates.some(candidate=>candidate.candidateId===item.candidateId)),options:row.motionOptions||[],frontierHash,nextRound:round+1});}}
    if(recovered.status==="DEFERRED")throw Object.assign(new Error("P06 transport or decision route is deferred; semantic widening round was not consumed"),{code:"AUTH_UNAVAILABLE"});
    checks=applyFairUseFallbackFilter({root:context.root,candidates,checks,opportunities,capabilitySnapshot:context.capabilitySnapshot,checkContexts,summarize:input=>buildInventorySummary({...input,dataValues})}).checks;summary=buildInventorySummary({candidates,checks,opportunities,capabilitySnapshot:context.capabilitySnapshot,checkContexts,dataValues});matrix=buildCoverageMatrix(summary);gate=validateInventoryGate({summary,coverageMatrix:matrix,mixTargets,opportunities,checks});
    if(gate.status!=="PASS"&&round===context.policy.maxWideningRounds)break;
  }}catch(error){
    // A recovery that blocks (not a transport deferral) is still a coverage conclusion: report it before the stage fails.
    if(error?.code==="COVERAGE_BLOCK"||/blocked/i.test(String(error?.message)))emitCoverageFeedback({context,opportunities,summary});
    throw error;
  }
  summary=buildInventorySummary({candidates,checks,opportunities,capabilitySnapshot:context.capabilitySnapshot,checkContexts,dataValues,fallbackLadderPolicy:loadFallbackLadderPolicy(context.root)});
  matrix=buildCoverageMatrix(summary);gate=validateInventoryGate({summary,coverageMatrix:matrix,mixTargets,opportunities,checks});
  // W512: per-chapter coverage report; below the configured ratio it feeds the P03 visual planner on the next run (advisory, never changes this gate).
  emitCoverageFeedback({context,opportunities,summary});
  if(gate.status!=="PASS")throw Object.assign(new Error(`P06 essential inventory is blocked: ${gate.errors.join("; ")}`),{code:"COVERAGE_BLOCK"});
  const recovery={schemaVersion:"PRecoveryLedgerV1",episodeId:context.episode,runId:context.runId,entries:recoveryEntries};
  const dataSourceLedger=readPArtifact({context,stageId:"P04",role:"data-sources",schema:"DataSourceLedgerV1"});
  for(const source of recoveredDataSources)if(!dataSourceLedger.sources.some(row=>row.dataSourceHash===source.dataSourceHash&&row.requirementId===source.requirementId))dataSourceLedger.sources.push(source);
  // F21 part B: ground each tracked requirement's subject on its best eligible video candidates (cached, two-model agreement).
  const routing=JSON.parse(fs.readFileSync(path.join(context.root,"build/config/llm_routing.json"),"utf8")),video=loadDeliveryProfile(context.root).profile.video;
  const tracking=await planTrackedAnchors({root:context.root,episode:context.episode,routing,requirements:opportunities,checks,assets:material.assets,candidates,render:{width:video.width,height:video.height},...(typeof context.services?.subjectGrounding==="function"?{ground:context.services.subjectGrounding}:{}),...(typeof context.services?.groundingFrame==="function"?{extractFrame:context.services.groundingFrame}:{})});
  if(tracking.report.length)console.log(`P06_SUBJECT_GROUNDING ${JSON.stringify(Object.entries(tracking.report.reduce((sum,row)=>({...sum,[row.status]:(sum[row.status]||0)+1}),{})))}`);
  const overlayOptions=buildPOverlayOptionSet({motionOptionLedgers:options,dataSourceLedger,checks,materializations:material,requirements:opportunities,trackedAnchors:tracking.anchors});
  const base=`build/runtime/pipeline/${context.episode}/runs/${context.runId}/inventory`;
  return {outputs:[
    {role:"inventory-summary",relativePath:`${base}/summary.json`,payload:summary,schema:"InventorySummaryV1"},
    {role:"coverage-matrix",relativePath:`${base}/coverage.json`,payload:matrix,schema:"CoverageMatrixV1"},
    {role:"inventory-gate",relativePath:`${base}/gate.json`,payload:gate,schema:"InventoryGateV1"},
    {role:"recovery",relativePath:`${base}/recovery.json`,payload:recovery,schema:"PRecoveryLedgerV1"},
    {role:"overlay-options",relativePath:`${base}/overlay_options.json`,payload:overlayOptions,schema:"POverlayOptionSetV1"},
    {role:"candidates",relativePath:`${base}/candidates.json`,payload:set(context.episode,context.runId,"candidates",candidates),schema:"PipelineArtifactSetV1"},
    {role:"checks",relativePath:`${base}/checks.json`,payload:set(context.episode,context.runId,"checks",checks),schema:"PipelineArtifactSetV1"},
    {role:"check-contexts",relativePath:`${base}/check_contexts.json`,payload:set(context.episode,context.runId,"checkContexts",checkContexts),schema:"PipelineArtifactSetV1"},
    {role:"luna-call-receipts",relativePath:`${base}/luna_call_receipts.json`,payload:{schemaVersion:"PLunaReceiptSetV1",episodeId:context.episode,runId:context.runId,calls:lunaCalls},schema:"PLunaReceiptSetV1"},
    {role:"motion-options",relativePath:`${base}/motion_options.json`,payload:set(context.episode,context.runId,"motionOptions",options),schema:"PipelineArtifactSetV1"},
    {role:"observations",relativePath:`${base}/observations.json`,payload:readPArtifact({context,stageId:"P05",role:"observations",schema:"PipelineArtifactSetV1"}),schema:"PipelineArtifactSetV1"},
    {role:"review-receipts",relativePath:`${base}/review_receipts.json`,payload:readPArtifact({context,stageId:"P05",role:"review-receipts",schema:"PipelineArtifactSetV1"}),schema:"PipelineArtifactSetV1"},
    {role:"source-materializations",relativePath:`${base}/source_materializations.json`,payload:material,schema:"AssetMaterializationManifestV1"},
  ],workUnits:[]};
}
function mergeOptions(current,delta){const map=new Map(current.map(row=>[row.requirementId,row]));for(const row of delta){const prior=map.get(row.requirementId);if(!prior)map.set(row.requirementId,structuredClone(row));else{const ids=new Set(prior.options.map(x=>x.optionId));prior.options.push(...row.options.filter(x=>!ids.has(x.optionId)));}}return [...map.values()];}
export async function main(argv=process.argv.slice(2)){const result=await runPStage({stageId:"P06",argv,produce:produceP06});return result.status==="COMPLETE"?0:["DEFERRED","BACKOFF"].includes(result.status)?75:1;}
// No top-level await: libraries import helpers from stage entry files (p_stage_gates <- p03/p08/p09/p11, p_delivery_adapters <- p12/p13);
// a pending entry-module evaluation deadlocked any later dynamic import of those libraries (P03 exit 13, 2026-10-11).
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)main().then(code=>{process.exitCode=code;},error=>{console.error(error);process.exitCode=1;});
