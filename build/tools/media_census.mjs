#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import sharp from "sharp";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {attemptCoverageErrors, flattenedQueries, validateExhaustionAttestation, validateSearchPasses, apiTiers, applicableTiersFor, sourcingTierOrder, mediaTypeFallbackLadder} from "./lib/sourcing_policy.mjs";
import {planBindingValid, stampPlanBinding} from "./lib/plan_binding.mjs";
import {assessProviderCoverage, coverageStampBinding} from "./lib/provider_essentiality.mjs";
import {computeBatchHash} from "./lib/batch_hash.mjs";
import {EVIDENCE_CARD_TIER, EVIDENCE_CARD_MANIFEST, evidenceCardEligibility, evidenceCardManifestEntry, validateEvidenceCardSpec} from "./lib/evidence_card.mjs";
import {isModel3dFormat} from "./lib/model3d_asset_class.mjs";
import {prepareImageTreatmentEvidence} from "./lib/image_treatment.mjs";
import {planTreatment, treatmentFallbackContext} from "./lib/treatment_planner.mjs";
import {chooseVisualFill, validateVisualFillPriority, loadVisualFillPolicy, loadSourcingMixBands, validateSourcingMixBands} from "./lib/visual_fill_priority.mjs";
import {flagValue, readJson as readSharedJson, renameWithRetry} from "./lib/files.mjs";
import {resolveDomainStrategy} from "./lib/domain_strategy.mjs";
import {youtubeSourceVarietyErrors} from "./lib/youtube_source_variety.mjs";
const ROOT=process.cwd(),args=process.argv.slice(2),value=flag=>flagValue(args,flag);
verifyGateIntegrity("media_census.mjs");
const PLAN=path.resolve(ROOT,value("--plan")||"build/media_plan.json"),OUT=path.join(ROOT,"build","storyboard","media_census.json");
const REVIEW=path.join(ROOT,"assets","history","_review"),CANDIDATES=path.join(REVIEW,"candidates.json"),ATTESTATION=path.join(REVIEW,"review_attestation.json"),HISTORY=path.join(ROOT,"assets","history","history_manifest.json"),MISSES=path.join(REVIEW,"misses.json"),SHORTLIST=path.join(REVIEW,"shortlist.json");
const PREFLIGHT=path.join(ROOT,"build","media_preflight_pass.json"),REGISTRY=path.join(ROOT,"build","config","provider_registry.json"),CONTRACTS=path.join(ROOT,"build","config","provider_contracts.json"),DOCS_AUDIT=path.join(ROOT,"build","config","provider_docs_audit.json");
const GENERATED_POLICY=path.join(ROOT,"build","config","generated_image_profile.json"),EVIDENCE_CARDS=path.join(ROOT,EVIDENCE_CARD_MANIFEST);
const GENERATED_ATTESTATION=path.join(ROOT,"assets","generated","_review","generated_review_attestation.json");
const read=readSharedJson,sha=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"),hash=value=>crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const substantive=(value,min)=>typeof value==="string"&&value.trim().length>=min,inside=file=>{const p=path.resolve(ROOT,file);if(p===ROOT||!p.startsWith(`${ROOT}${path.sep}`))throw new Error(`unsafe path outside project: ${file}`);return p;};
if(process.env.W181_SHADOW_ONLY==="1"){
  const markerFile=path.join(ROOT,".shadow-channel.json"),rootText=path.resolve(ROOT).replaceAll("\\","/");
  if(!fs.existsSync(markerFile)||!/\/\.tmp\/shadow\//i.test(`${rootText}/`))throw new Error("W181 shadow S18 requires a copied-channel marker under .tmp/shadow");
  const marker=read(markerFile),plan=read(PLAN),history=read(HISTORY),attestation=read(ATTESTATION),receipt=read(path.join(REVIEW,"treatment_ladder_receipt.json"));
  const generatedManifest=read(path.join(ROOT,"assets/generated/generated_image_manifest.json")),generatedAttestation=read(GENERATED_ATTESTATION);
  if(marker.kind!=="copied-channel-state"||marker.mediaBytesCopied!==false||marker.orderId!=="W181-S16-S18-FINISH"||String(marker.episode||"").toUpperCase()!==String(plan.episode||"").toUpperCase())throw new Error("W181 shadow S18 marker does not authorize this copied episode");
  if(history.shadowOnly?.orderId!==marker.orderId||history.shadowOnly.mediaBytesWritten!==false||!Array.isArray(history.visualAssignments)||attestation.shadowOnly!==true||attestation.orderId!==marker.orderId)throw new Error("W181 shadow S18 requires current S15/S16 shadow evidence");
  if(generatedManifest.shadowOnly?.orderId!==marker.orderId||generatedManifest.shadowOnly?.mediaBytesWritten!==false||generatedAttestation.shadowOnly!==true||generatedAttestation.orderId!==marker.orderId)throw new Error("W181 shadow S18 requires provider-free S17 residual stubs");
  const ids=[...new Set((plan.items||[]).filter(row=>row.lane==="visual-primary").map(row=>String(row.allocationId||"")).filter(Boolean))].sort();
  const assignments=history.visualAssignments,assigned=assignments.map(row=>String(row.allocationId||"")).sort();
  if(ids.length!==assigned.length||JSON.stringify(ids)!==JSON.stringify(assigned)||assignments.some(row=>row.status!=="resolved"||!row.selectedRung||!row.outcome))throw new Error("W181 shadow S18 refuses missing or nonterminal ladder assignments");
  const generatedIds=new Set((generatedManifest.assets||[]).map(row=>String(row.allocationId||"")));
  const expectedGenerated=new Set(assignments.filter(row=>row.outcome==="generated-residual").map(row=>String(row.allocationId)));
  if(expectedGenerated.size!==generatedIds.size||[...expectedGenerated].some(id=>!generatedIds.has(id)))throw new Error("W181 shadow S18 generated residuals differ from the applied S16 plan");
  const planAllocation=new Map();
  for(const item of plan.items||[])if(item.lane==="visual-primary"&&!planAllocation.has(String(item.allocationId)))planAllocation.set(String(item.allocationId),item);
  const fillRows=assignments.map(row=>{const item=planAllocation.get(String(row.allocationId))||{};return {allocationId:row.allocationId,beatId:row.beatId||item.beatId,lane:"visual-primary",timelineStartSec:Number(item.timelineStartSec),selectedMediaType:row.outcome==="reviewed-footage"?"video":row.outcome==="still-motion"?"image":row.outcome==="generated-residual"?"generated":"designed",outcome:row.outcome==="generated-residual"?"generated-selected":row.outcome==="designed-registry"?"designed-selected":row.outcome,fillRung:row.fillRung,treatmentId:row.treatmentId,heavy:row.heavy===true};});
  const sourceMixConfig=loadSourcingMixBands(ROOT);
  const visualFillPriority=validateVisualFillPriority({allocations:fillRows,policy:loadVisualFillPolicy(ROOT),profile:{channelId:plan.channelId,formatId:plan.formatId||plan.format},sourcingMixBands:sourceMixConfig});
  if(visualFillPriority.violations.length)throw new Error(`W181 shadow S18 visual fill contract refused: ${visualFillPriority.violations.join("; ")}`);
  const rungMix={reviewedFootage:0,stillMotion:0,designedRegistry:0,generatedResidual:0};
  for(const row of assignments){if(row.outcome==="reviewed-footage")rungMix.reviewedFootage++;else if(row.outcome==="still-motion")rungMix.stillMotion++;else if(row.outcome==="designed-registry")rungMix.designedRegistry++;else if(row.outcome==="generated-residual")rungMix.generatedResidual++;else throw new Error(`unsupported W181 shadow rung ${row.outcome}`);}
  const movingFootageShare=assignments.length?rungMix.reviewedFootage/assignments.length:0;
  const doc={schemaVersion:3,episode:plan.episode,durationSec:Number(plan.durationSec),status:"ready",allocations:fillRows.map(row=>({...row,status:"ready"})),visualFillPriority,
    treatmentLadder:{receiptSha256:receipt.receiptSha256,rungMix,movingFootageShare,mixWarnings:receipt.visualMixAssessment?.warnings||[],visualAssignments:assignments},
    shadowOnly:true,orderId:marker.orderId,providerCalls:0,mediaBytesWritten:false,generatedAt:new Date().toISOString()};
  doc.censusHash=hash({...doc,generatedAt:undefined,censusHash:undefined});
  fs.mkdirSync(path.dirname(OUT),{recursive:true});fs.writeFileSync(OUT,`${JSON.stringify(doc,null,2)}\n`);
  const treatmentEvidenceFile=path.join(ROOT,"build/storyboard/image_treatment_evidence.json");fs.mkdirSync(path.dirname(treatmentEvidenceFile),{recursive:true});fs.writeFileSync(treatmentEvidenceFile,`${JSON.stringify({schemaVersion:1,episode:plan.episode,assets:[],itemCount:0,eligibleCount:0,shadowOnly:true,orderId:marker.orderId},null,2)}\n`);
  console.log(`W181 SHADOW S18 CENSUS PASS: ${assignments.length}/${ids.length} terminal assignments; moving-footage ${(movingFootageShare*100).toFixed(1)}%; mix warnings=${visualFillPriority.warnings.length}`);process.exit(0);
}
if(!fs.existsSync(PLAN))throw new Error("MEDIA CENSUS BLOCKED: schema-v3 build/media_plan.json is required");
for(const file of [PREFLIGHT,REGISTRY,CONTRACTS,DOCS_AUDIT,GENERATED_POLICY])if(!fs.existsSync(file))throw new Error(`MEDIA CENSUS BLOCKED: ${path.relative(ROOT,file)} missing`);
const plan=read(PLAN),registry=read(REGISTRY),generatedPolicy=read(GENERATED_POLICY),preflight=read(PREFLIGHT);
if(plan.schemaVersion!==3||!/^EP\d{3}$/i.test(plan.episode||"")||!Array.isArray(plan.items)||!plan.items.length||!(Number(plan.durationSec)>0))throw new Error("media plan must be schemaVersion 3 with EP### episode, positive durationSec, and items[]");
const scriptBeatsFile=path.join(ROOT,"scripts",String(plan.episode||""),"beats.json");
let scriptBeatIds,scriptBeatById;
try{const scriptDoc=read(scriptBeatsFile),scriptBeats=Array.isArray(scriptDoc)?scriptDoc:scriptDoc.beats||[];scriptBeatIds=new Set(scriptBeats.map(beat=>beat?.id).filter(Boolean));scriptBeatById=new Map(scriptBeats.map(beat=>[beat?.id,beat]).filter(([id])=>id));}catch(error){throw new Error(`MEDIA CENSUS BLOCKED: cannot read canonical script beats for lineage (${error.message})`);}
// FAIL CLOSED on a preflight this check cannot evaluate. The preflight is acquisition evidence,
// not a census-time network lease: it must be schema-v4 and bind the exact episode/plan/configuration.
// There are two valid evidence modes: live acquisition-window coverage, or an exact current-batch
// attestation after a stamp was lost/replaced. The latter recomputes coverage from the current
// candidate file and never claims a provider was live-probed.
const preflightAt=Date.parse(preflight.at),preflightExpiry=Date.parse(preflight.expiresAt),planSha256=sha(PLAN);
if(!Number.isFinite(preflightAt)||!Number.isFinite(preflightExpiry)||preflightExpiry<=preflightAt)throw new Error("media provider preflight has missing/unparseable acquisition timestamps or an invalid expiry window");
if(preflight.schemaVersion!==4||preflight.status!=="PASS"||preflight.episode!==plan.episode||preflight.planSha256!==planSha256||preflight.registrySha256!==sha(REGISTRY)||preflight.contractsSha256!==sha(CONTRACTS)||preflight.providerDocsAuditSha256!==sha(DOCS_AUDIT)||preflight.coverageVerified!==true)throw new Error("media provider preflight is schema-invalid or stale for the current episode/plan/registry/contracts");
const API_TIERS=apiTiers(ROOT),evidenceCardItems=plan.items.filter(item=>item.tier===EVIDENCE_CARD_TIER),apiItems=plan.items.filter(item=>API_TIERS.has(item.tier)),hasMisses=apiItems.some(item=>item.outcome==="documented-miss"),hasApiSelected=apiItems.some(item=>item.outcome==="selected"),generatedItems=plan.items.filter(item=>item.outcome==="generated-selected");
for(const file of apiItems.length?[CANDIDATES,ATTESTATION,...(hasApiSelected?[HISTORY]:[])]:[])if(!fs.existsSync(file))throw new Error(`API media evidence missing: ${path.relative(ROOT,file)}`);
if(hasMisses)for(const file of [MISSES,SHORTLIST])if(!fs.existsSync(file))throw new Error(`documented miss evidence missing: ${path.relative(ROOT,file)}`);
if(generatedItems.length&&!fs.existsSync(GENERATED_ATTESTATION))throw new Error("generated media review attestation missing; run separate registration and review stages");
if(evidenceCardItems.length&&!fs.existsSync(EVIDENCE_CARDS))throw new Error(`evidence-card registry missing: ${EVIDENCE_CARD_MANIFEST}`);
const candidates=apiItems.length?read(CANDIDATES):{items:{},batchHash:null,planSha256:null},attestation=apiItems.length?read(ATTESTATION):null,selectionDoc=apiItems.length?read(path.join(REVIEW,"selections.json")):{candidateVerdicts:{}},history=hasApiSelected?read(HISTORY):{assets:[]},misses=hasMisses?read(MISSES):{items:{}},shortlist=hasMisses?read(SHORTLIST):{items:{}},evidenceCardManifest=evidenceCardItems.length?read(EVIDENCE_CARDS):null;
const generatedAttestation=generatedItems.length?read(GENERATED_ATTESTATION):null;
const treatmentRegistry=read(path.join(ROOT,"build","config","treatment_registry.json"));
const mediaReviewPolicy=read(path.join(ROOT,"build","config","media_review_policy.json"));
const catalogIndex=read(path.join(ROOT,"build","runtime","maintenance","hyperframes_catalog_index.json"),{items:[]});
const liveProviderIds=new Set((preflight.providers||[]).filter(provider=>provider.status==="pass"&&provider.liveProbe===true).map(provider=>provider.id));
const coverage=preflight.coverage,coverageShape=coverage&&coverage.episode===plan.episode&&coverage.planSha256===planSha256&&coverage.priorCandidatesSha256===(preflight.priorCandidatesSha256||null)&&Array.isArray(coverage.liveProviderIds)&&Number.isInteger(coverage.selectedItemCount)&&Number.isInteger(coverage.coveredItemCount)&&Number.isInteger(coverage.uncoveredItemCount)&&coverage.uncoveredItemCount===0&&coverage.selectedItemCount===coverage.coveredItemCount+coverage.uncoveredItemCount&&JSON.stringify(coverage.liveProviderIds)===JSON.stringify([...liveProviderIds].sort());
const currentCandidatesSha=apiItems.length?sha(CANDIDATES):null;
const currentCoverage=apiItems.length&&candidates.schemaVersion===2&&candidates.episode===plan.episode&&typeof candidates.producerRunId==="string"&&candidates.producerRunId.trim().length>0&&candidates.batchHash===computeBatchHash(candidates)&&planBindingValid(candidates,PLAN)&&preflight.priorCandidatesSha256===currentCandidatesSha
  ? assessProviderCoverage({registry,plan,priorCandidates:candidates,planSha256,liveProviderIds:new Set()}) : null;
const currentBinding=currentCoverage?coverageStampBinding({episode:plan.episode,planSha256,priorCandidatesSha256:currentCandidatesSha,coverage:currentCoverage,liveProviderIds:new Set()}):null;
const exactCurrentBatch=preflight.coverageMode==="current-batch"&&Boolean(currentCoverage?.ok&&JSON.stringify(preflight.coverage)===JSON.stringify(currentBinding)&&(preflight.providers||[]).every(provider=>provider.status==="skipped"&&provider.liveProbe===false&&provider.coveredByCurrentBatch===true));
const acquisitionWindow=preflight.coverageMode!=="current-batch"&&Array.isArray(preflight.providers)&&preflight.providers.length>0&&coverageShape&&preflight.providers.every(provider=>provider.status==="pass"&&provider.liveProbe===true);
if(!exactCurrentBatch&&!acquisitionWindow)throw new Error("media provider preflight is incomplete, lacks exact current-batch coverage, or has no live acquisition evidence");
if(apiItems.length&&!exactCurrentBatch){const candidatesGeneratedAt=Date.parse(candidates.generatedAt);if(!Number.isFinite(candidatesGeneratedAt)||preflightAt>candidatesGeneratedAt||candidatesGeneratedAt>preflightExpiry)throw new Error("candidate batch was not generated inside the current provider-preflight acquisition window");}
if(apiItems.length&&(candidates.schemaVersion!==2||!planBindingValid(candidates,PLAN)||!candidates.batchHash||!Array.isArray(history.assets)))throw new Error("candidate batch/history manifest is legacy, stale, or not bound to this exact plan (raw hash or a valid timing-only-replan content hash required)");
 if(apiItems.length&&(attestation?.schemaVersion!==2||attestation.batchHash!==candidates.batchHash||attestation.candidateFileSha256!==sha(CANDIDATES)||attestation.selectionFileSha256!==sha(path.join(REVIEW,"selections.json"))||attestation.candidateProducerRunId!==candidates.producerRunId||attestation.reviewerRunId===candidates.producerRunId||attestation.completionState!==(hasMisses?"COMPLETE_WITH_TERMINAL_MISSES":"COMPLETE")||(hasMisses&&(attestation.missFileSha256!==sha(MISSES)||attestation.shortlistFileSha256!==sha(SHORTLIST)))))throw new Error("independent media review attestation is missing, stale, self-reviewed, or has the wrong sourced/miss completion state");
const generatedAttestationManifestFile=generatedAttestation?path.resolve(ROOT,generatedAttestation.manifest||""):null;
if(generatedItems.length&&(generatedAttestation?.schemaVersion!==1||!planBindingValid(generatedAttestation,PLAN)||!generatedAttestationManifestFile||!fs.existsSync(generatedAttestationManifestFile)||!fs.statSync(generatedAttestationManifestFile).isFile()||generatedAttestation.manifestSha256!==sha(generatedAttestationManifestFile)||!Array.isArray(generatedAttestation.producerRunIds)||generatedAttestation.producerRunIds.includes(generatedAttestation.reviewerRunId)||generatedItems.some(item=>!generatedAttestation.itemNames?.includes(item.name))))throw new Error("generated media critique attestation is stale, self-stage-reviewed, or incomplete");
if(hasMisses&&(misses.batchHash!==candidates.batchHash||shortlist.batchHash!==candidates.batchHash))throw new Error("miss/shortlist evidence is stale for the current candidate batch");
const manifests=new Map(),manifestRows=rel=>{const file=inside(rel);if(!fs.existsSync(file))throw new Error(`manifest missing: ${rel}`);if(!manifests.has(file)){const doc=read(file),rows=Array.isArray(doc)?doc:doc.assets;if(!Array.isArray(rows))throw new Error(`unsupported manifest shape: ${rel}`);manifests.set(file,{file,sha256:sha(file),rows});}return manifests.get(file).rows;};
const kindOf=(file,entry={})=>{if(entry.actualMedia?.kind)return entry.actualMedia.kind;const ext=path.extname(file).toLowerCase();if(/\.(mp4|mov|webm|m4v)$/.test(ext))return"video";if(/\.(png|jpe?g|webp|gif|svg|tiff?)$/.test(ext))return"image";if(/\.(mp3|wav|ogg|m4a|flac)$/.test(ext))return"audio";if(/\.pdf$/.test(ext))return"document";if(isModel3dFormat(ext))return"model3d";return"unknown";};
const kindMatches=(wanted,actual)=>wanted==="map"?["image","document","map"].includes(actual):wanted==="document"?["image","document"].includes(actual):["sfx","ambience","foley"].includes(wanted)?actual==="audio":wanted===actual;
const selectedKindMatches=(item,actual,selected,record)=>{
  if(kindMatches(item.mediaType,actual))return true;
  if(!mediaTypeFallbackLadder(item.mediaType, item).includes(actual))return false;
  const candidate=(record?.candidates||[]).find(row=>row.id===selected?.candidateId);
  return candidate?.mediaType===actual&&String(candidate?.queryPass||"").includes(`-mediatype-fallback-${actual}`);
};
const checked=[];let blocked=0;
for(const item of plan.items){
  const errors=[],queries=flattenedQueries(item);
  if(!item.name||!item.beatId||typeof item.scriptBeatId!=="string"||!scriptBeatIds.has(item.scriptBeatId)||!item.allocationId||!Number.isInteger(Number(item.rung))||Number(item.rung)<1||!item.tier||!item.mediaType||!item.lane||!item.productionClass||!Number.isFinite(item.timelineStartSec)||!Number.isFinite(item.timelineEndSec)||item.timelineEndSec<=item.timelineStartSec)errors.push("missing/unknown exact scriptBeatId, identity, rung, tier, media type, lane/class, or exact positive timeline");
  if(!Array.isArray(item.fallbackLadder)||!item.fallbackLadder.length||new Set(item.fallbackLadder).size!==item.fallbackLadder.length||!item.fallbackLadder.includes(item.tier))errors.push("fallbackLadder must be a non-empty unique ordered tier list containing this rung");
  if(!substantive(item.narrativeContext,40)||!substantive(item.visualIntent||item.intendedUse,30)||!Array.isArray(item.mustShow)||!item.mustShow.length||!Array.isArray(item.mustAvoid)||!item.mustAvoid.length)errors.push("context-first narrativeContext, visualIntent, mustShow[], and mustAvoid[] are mandatory");
  if(API_TIERS.has(item.tier))errors.push(...validateSearchPasses(item,item.name));
  const record=candidates.items?.[item.name];let selected=null,miss=null;
  if(API_TIERS.has(item.tier)){
    if(!record)errors.push("current candidate record missing");
    else{
      if(item.outcome==="selected")errors.push(...attemptCoverageErrors(record,item.name));
      if((record.unavailableProviders||[]).length)errors.push(`relevant providers unavailable: ${record.unavailableProviders.map(row=>row.provider).join(", ")}`);
    }
    selected=(history.assets||[]).find(asset=>asset.name===item.name)||null;
    if(item.outcome==="selected"){
      if(!selected)errors.push("no independently reviewed current-batch asset applied");
      else{const file=inside(selected.file||""),actualKind=kindOf(file,selected);if(!fs.existsSync(file)||selected.fileSha256!==sha(file))errors.push("selected file/hash missing or changed");if(!selectedKindMatches(item,actualKind,selected,record))errors.push(`requested ${item.mediaType}, received ${actualKind} without a current media-type fallback query`);if(selected.candidateBatchHash!==candidates.batchHash||!(record?.candidates||[]).some(candidate=>candidate.id===selected.candidateId))errors.push("selection is not from the current immutable candidate batch");if(selected.reviewAttestationSha256!==sha(ATTESTATION)||selected.reviewerRunId!==attestation.reviewerRunId||selected.candidateProducerRunId!==candidates.producerRunId)errors.push("selection does not carry the current independent review provenance");if(!selected.relevance?.scorecard||!selected.selectionFileSha256||!substantive(selected.verifiedContent,20)||!Array.isArray(selected.mustShowEvidence)||!Array.isArray(selected.mustAvoidEvidence))errors.push("selection lacks scorecard, exact selection hash, verified content, or contextual evidence");selected.actualMedia={...(selected.actualMedia||{}),kind:actualKind};}
    }else if(item.outcome==="documented-miss"){
      if(selected)errors.push("documented miss cannot also be selected");miss=misses.items?.[item.name];const current=record?.candidates||[],ids=shortlist.items?.[item.name]||[],required=Math.min(5,current.length);if(!miss||miss.status!=="verified-miss"||misses.reviewerRole!=="independent-media-critic"||!substantive(miss.reason,30)||Number(miss.nextRung)!==Number(item.rung)+1)errors.push("miss lacks independent substantive evidence and immediate next rung");else errors.push(...validateExhaustionAttestation(miss,record,item.name,{root:ROOT,episode:plan.episode,currentBatchHash:candidates.batchHash}));if(current.length&&ids.length<required)errors.push(`miss must review top ${required} current candidates`);for(const id of ids.slice(0,required)){const review=miss?.reviewedCandidates?.find(row=>row.id===id);if(!review||!review.failedDimensions?.length||!substantive(review.verifiedContent,20)||!substantive(review.reason,24))errors.push(`candidate rejection incomplete: ${id}`);}if(!current.length&&miss?.verifiedZeroResult!==true)errors.push("zero-result miss requires verifiedZeroResult=true");
    }else errors.push("API rung outcome must be selected or documented-miss");
  }else if(item.tier==="owned-library"&&item.outcome==="documented-miss"){
    const evidenceFile=item.localSearchEvidenceFile?inside(item.localSearchEvidenceFile):null;if(!evidenceFile||!fs.existsSync(evidenceFile))errors.push("owned-library miss requires localSearchEvidenceFile");else{const evidence=read(evidenceFile),inventoryFile=evidence.inventory?inside(evidence.inventory):null;if(!planBindingValid(evidence,PLAN)||!inventoryFile||!fs.existsSync(inventoryFile)||evidence.inventorySha256!==sha(inventoryFile)||evidence.inventoryBatchHash!==read(inventoryFile).batchHash||evidence.reviewerRunId===evidence.inventoryProducerRunId||evidence.reviewerRole!=="independent-media-critic"||!Array.isArray(evidence.searchedRoots)||!evidence.searchedRoots.length||!Number.isInteger(evidence.candidateCount)||!Array.isArray(evidence.rejected)||evidence.rejected.length!==evidence.candidateCount||!Array.isArray(evidence.deterministicExclusions)||!Number.isInteger(evidence.inventoryConsidered)||!Number.isInteger(evidence.kindCompatibleCount)||evidence.deterministicExclusions.some(row=>!row.id||row.failedDimension!=="mediaRole"||!substantive(row.reason,24))||evidence.deterministicExclusions.some(row=>evidence.rejected.some(seen=>seen.id===row.id))||!substantive(evidence.reason,30))errors.push("owned-library miss evidence must bind the frozen plan/inventory, independently review every role-compatible candidate, and record every deterministic role exclusion separately from those reviewed verdicts");miss={status:"verified-local-miss",nextRung:Number(item.rung)+1,evidenceFile:item.localSearchEvidenceFile};manifests.set(evidenceFile,{file:evidenceFile,sha256:sha(evidenceFile),rows:[]});}
  }else if(item.tier===EVIDENCE_CARD_TIER){
    const eligibility=evidenceCardEligibility(item);
    const entry=evidenceCardManifestEntry(evidenceCardManifest,item.manifestName||item.beatId||item.name);
    if(item.outcome!=="designed-selected"||item.assignmentResolution!=="evidence-card")errors.push("evidence-card terminal must be designed-selected with assignmentResolution=evidence-card");
    if(!eligibility.eligible)errors.push(`evidence-card is not eligible (${eligibility.reason})`);
    if(!entry?.spec||entry.specSha256!==entry.spec.specSha256)errors.push("evidence-card manifest entry is missing its hash-bound spec");
    if(entry?.spec){
      errors.push(...validateEvidenceCardSpec(entry.spec,{episode:plan.episode,root:ROOT}));
      if(entry.name!==item.manifestName&&entry.beatId!==item.beatId)errors.push("evidence-card manifestName does not bind the planned beat");
      if(item.evidenceCardSpecSha256&&item.evidenceCardSpecSha256!==entry.spec.specSha256)errors.push("evidence-card plan hash differs from the registered spec");
    }
    selected=entry?.spec?{file:null,fileSha256:null,source:EVIDENCE_CARD_TIER,candidateId:null,specSha256:entry.spec.specSha256,spec:entry.spec}:null;
  }else if(item.outcome==="designed-selected"&&item.productionClass==="designed-takeover"&&!item.file){
    // native-render class: itemTakeover()/gen.mjs card templates default to no external asset
    // file (PRODUCTION_MASTER.md §10 motion-graphics catalog). If the user has since approved a
    // bespoke SVG for this exact beat in the gate-pinned allowlist (naming convention
    // assets/designed/<episode-lowercase>_<beatId>.svg), bind to it by convention -- the plan
    // doesn't need to declare it (that would churn the plan hash and invalidate the whole
    // independent-review chain for the unrelated API-sourced items). Otherwise this stays a
    // legitimate file-less native card; identity/timeline/context fields are already validated.
    const allowFile=path.join(ROOT,"build","approved_designed_assets.json");
    if(fs.existsSync(allowFile)){
      const allow=(read(allowFile).assets||[]).filter(a=>a&&a.approvedBy==="user"&&a.file);
      const conventionRel=path.join("assets","designed",`${String(plan.episode||"").toLowerCase()}_${item.beatId}.svg`);
      const match=allow.find(a=>path.resolve(ROOT,a.file)===path.resolve(ROOT,conventionRel));
      if(match){const file=inside(match.file);if(!fs.existsSync(file))errors.push(`approved designed asset missing on disk: ${match.file}`);else selected={file:match.file,fileSha256:sha(file),source:"designed-scene",candidateId:null};}
    }
  }else if(["generated-selected","designed-selected","owned-selected"].includes(item.outcome)){
    if(!item.file||!item.manifest||!item.manifestName)errors.push("terminal non-API selection requires file, manifest, and manifestName");
    else{
      const file=inside(item.file),userApproved=path.resolve(ROOT,item.manifest)===path.resolve(ROOT,"build","approved_designed_assets.json");
      const entry=userApproved?(()=>{const doc=read(inside(item.manifest));return (doc.assets||[]).find(row=>row.approvedBy==="user"&&path.resolve(ROOT,row.file||"")===file);})():manifestRows(item.manifest).find(row=>row.name===item.manifestName||path.resolve(ROOT,row.file||"")===file);
      if(!entry||!fs.existsSync(file)||(!userApproved&&entry.fileSha256!==sha(file)))errors.push("terminal asset is missing or not hash-bound to its manifest");
      else{
        selected={...entry,fileSha256:sha(file)};
        if(!kindMatches(item.mediaType,kindOf(file,entry)))errors.push(`terminal requested ${item.mediaType}, received ${kindOf(file,entry)}`);
        if(userApproved){if(!substantive(item.verifiedContent,20))errors.push("user-approved designed asset lacks a substantive verifiedContent description on the plan item");}
        else if(!entry.relevance?.scorecard||!substantive(entry.verifiedContent||item.verifiedContent,20))errors.push("terminal asset lacks reviewed relevance and verified content");
        if(item.outcome==="owned-selected"&&item.treatmentClass==="credited-commentary-excerpt"){
          const excerpt=entry.creditedExcerpt;
          if(!excerpt||excerpt.id!==item.excerptId||excerpt.episode!==plan.episode||entry.creditEntireExcerpt!==true||entry.creditText!==excerpt.creditText||entry.creditPosition!==excerpt.creditPosition)errors.push("credited excerpt is not bound to its current-episode registration and entire-excerpt credit contract");
          if(Number(item.timelineEndSec)-Number(item.timelineStartSec)>6.05)errors.push("credited excerpt allocation exceeds 6 seconds");
        }else if(item.outcome==="owned-selected"&&entry.creditedExcerpt)errors.push("registered credited excerpt cannot pass as ordinary uncredited owned media");
        if(item.outcome==="generated-selected"){
          if(!generatedPolicy.routes?.[entry.generationRoute]||!substantive(entry.prompt,Number(generatedPolicy.minimumPromptCharacters||80)))errors.push("generated terminal must use an approved generation route declared in generated_image_profile.json with a substantive exact prompt");
          if(kindOf(file,entry)==="image"){
            const meta=await sharp(file).metadata(),landscape=(meta.width||0)>=(meta.height||0),widthFloor=landscape?generatedPolicy.minimumLandscapeWidth:generatedPolicy.minimumPortraitWidth,heightFloor=landscape?generatedPolicy.minimumLandscapeHeight:generatedPolicy.minimumPortraitHeight;
            if((meta.width||0)<widthFloor||(meta.height||0)<heightFloor)errors.push(`generated image below production visibility floor: ${meta.width}x${meta.height}`);
            for(const field of generatedPolicy.requiredVisualReview||[])if(entry.visualQuality?.[field]!==true)errors.push(`generated image lacks visualQuality.${field} approval`);
          }
        }
      }
    }
}else errors.push("non-API rung must be an explicit generated/designed/owned terminal selection");
  if(item.tier===EVIDENCE_CARD_TIER&&evidenceCardManifest)manifests.set(EVIDENCE_CARDS,{file:EVIDENCE_CARDS,sha256:sha(EVIDENCE_CARDS),rows:evidenceCardManifest.assets||[]});
  const selectedCandidate=(record?.candidates||[]).find(candidate=>candidate.id===selected?.candidateId)||null;
  const selectedVerdict=(selectionDoc.candidateVerdicts?.[item.name]||[]).find(verdict=>verdict.id===selected?.candidateId)||null;
  if(errors.length)blocked++;checked.push({...item,queries,outcome:item.outcome,status:errors.length?"blocked":"ready",errors,selected:selected?{file:selected.file,fileSha256:selected.fileSha256,source:selected.source||selectedCandidate?.provider||selectedVerdict?.provider||item.tier,provider:selectedCandidate?.provider||selectedVerdict?.provider||selected.provider||null,providerId:selectedCandidate?.providerId||selectedVerdict?.providerId||selected.providerId||null,sourceVideoId:selectedCandidate?.sourceVideoId||selectedVerdict?.sourceVideoId||(selectedCandidate?.provider==="youtube"||selectedVerdict?.provider==="youtube"?String(selectedCandidate?.providerId||selectedVerdict?.providerId||selectedCandidate?.videoId||String(selectedCandidate?.id||selected?.candidateId||"").replace(/^youtube:/i,"")):null),usedSeconds:selectedCandidate?.usedSeconds||selectedVerdict?.usedSeconds||selected.usedSeconds||null,specSha256:selected.specSha256||null,mediaType:selected.actualMedia?.kind||selected.mediaType||selectedCandidate?.mediaType||selectedVerdict?.mediaType||item.mediaType,mustAvoidEvidence:structuredClone(Array.isArray(selected.mustAvoidEvidence)?selected.mustAvoidEvidence:[])}:null,missEvidence:miss?{status:miss.status,nextRung:miss.nextRung}:null});
}
const allocations=[];
for(const allocationId of [...new Set(checked.map(item=>item.allocationId))]){
  const chain=checked.filter(item=>item.allocationId===allocationId).sort((a,b)=>a.rung-b.rung),errors=[];
  if(chain.some((item,index)=>item.rung!==index+1))errors.push("rungs must be consecutive from 1");
  const terminals=chain.filter(item=>["selected","generated-selected","designed-selected","owned-selected"].includes(item.outcome));
  if(terminals.length!==1||terminals[0]!==chain.at(-1))errors.push("exactly one terminal selection must be the final rung");
  if(chain.slice(0,-1).some(item=>item.outcome!=="documented-miss"))errors.push("every pre-terminal rung must be a documented miss");
  for(const field of ["beatId","scriptBeatId","lane","productionClass","timelineStartSec","timelineEndSec","narrativeContext","visualIntent","fallbackLadder","excludedTierRationales","mustAvoid","evidenceBearing","evidenceClaimIds","evidenceSources"])
    if(new Set(chain.map(item=>JSON.stringify(item[field]))).size!==1)errors.push(`${field} drifted inside fallback chain`);
  const order=sourcingTierOrder(registry),ladder=chain[0]?.fallbackLadder||[],ladderIndices=ladder.map(tier=>order.indexOf(tier)),chainTiers=chain.map(item=>item.tier),designedOnly=/designed|takeover|motion-graphic/i.test(chain[0]?.productionClass||"");
  if(ladderIndices.some(index=>index<0)||ladderIndices.some((index,i)=>i&&index<=ladderIndices[i-1]))errors.push("fallbackLadder must strictly follow configured hierarchy order");
  if(JSON.stringify(chainTiers)!==JSON.stringify(ladder.slice(0,chain.length)))errors.push("rungs must be the exact unskipped prefix of fallbackLadder");
  if(designedOnly&&(ladder.length!==1||ladder[0]!=="designed-scene"))errors.push("planned designed takeovers must remain a single designed-scene allocation");
  const mediaType=chain[0]?.mediaType,supports=cap=>cap===mediaType||cap.endsWith(`-${mediaType}`)||cap.startsWith(`${mediaType}-`)||(mediaType==="image"&&/photo|image|map|diagram|document/.test(cap)),excluded=chain[0]?.excludedTierRationales||{};
  const alsoSearchedGroup=applicableTiersFor(mediaType,registry);
  if(!designedOnly)for(const tier of order.filter(tier=>API_TIERS.has(tier)&&!ladder.includes(tier)&&!alsoSearchedGroup.includes(tier))){const applicable=(registry.providers||[]).some(provider=>provider.enabled&&provider.tier===tier&&(provider.capabilities||[]).some(supports));if(applicable&&!substantive(excluded[tier],30))errors.push(`excluded applicable tier ${tier} needs a substantive context rationale`);}
  if(chain.some(item=>item.status!=="ready"))errors.push("one or more rungs blocked");
  if(errors.length)blocked++;
  const terminal=chain.at(-1),tier=terminal?.tier,sourceProvider=terminal?.selected?.provider||terminal?.selected?.source||null;
  const sourceMixClass=tier==="youtube-transformative"?"creditedRealSubjectFootage":tier==="historical-api"?"archivalActualSubjectAndEra":tier==="stock-api"?"genericStockContext":tier==="generated-last"?"aiImagery":["designed-scene",EVIDENCE_CARD_TIER].includes(tier)?"mapsDiagramsDocumentsAndMotionGraphics":null;
  const visibleSeconds=Number(terminal?.selected?.actionVisibleUntil)-Number(terminal?.selected?.actionVisibleFrom);
  allocations.push({allocationId,beatId:terminal?.beatId,scriptBeatId:terminal?.scriptBeatId,lane:terminal?.lane,productionClass:terminal?.productionClass,timelineStartSec:terminal?.timelineStartSec,timelineEndSec:terminal?.timelineEndSec,tier,sourceProvider,sourceVideoId:sourceProvider==="youtube"?terminal?.selected?.sourceVideoId||terminal?.selected?.providerId||terminal?.selected?.sourceId||String(terminal?.selected?.candidateId||"").replace(/^youtube:/i,"")||null:null,usedSeconds:sourceProvider==="youtube"?(Number(terminal?.selected?.usedSeconds)>0?Number(terminal.selected.usedSeconds):visibleSeconds>0?visibleSeconds:Number(terminal?.timelineEndSec)-Number(terminal?.timelineStartSec)):null,sourceMixClass,selectedMediaType:tier===EVIDENCE_CARD_TIER?EVIDENCE_CARD_TIER:terminal?.selected?.mediaType||terminal?.mediaType,selectedFile:terminal?.selected?.file||null,terminalItem:terminal?.name,assignmentResolution:terminal?.assignmentResolution||null,outcome:terminal?.outcome||null,treatmentId:terminal?.selected?.mediaType==="model3d"?"object-3d":terminal?.treatmentId||null,heavy:terminal?.heavy===true,evidenceCardSpec:tier===EVIDENCE_CARD_TIER?(terminal?.evidenceCardSpec||terminal?.selected?.spec||null):null,fallbackLadder:ladder,rungs:chain.map(item=>({name:item.name,rung:item.rung,tier:item.tier,outcome:item.outcome,status:item.status})),status:errors.length?"blocked":"ready",errors});
}
for (const allocation of allocations) {
  const terminal = checked.find(item => item.allocationId === allocation.allocationId && ["selected", "generated-selected", "designed-selected", "owned-selected"].includes(item.outcome));
  if (!terminal) continue;
  if (terminal.tier === "designed-scene") allocation.selectedMediaType = "designed";
  allocation.evidenceBearing = terminal.evidenceBearing === true;
  allocation.evidenceClaimIds = [...new Set((Array.isArray(terminal.evidenceClaimIds) ? terminal.evidenceClaimIds : []).map(String))];
  allocation.evidenceSources = structuredClone(Array.isArray(terminal.evidenceSources) ? terminal.evidenceSources : []);
  allocation.selectionVisualReview = {mustAvoid: structuredClone(Array.isArray(terminal.mustAvoid) ? terminal.mustAvoid : []), mustAvoidEvidence: structuredClone(Array.isArray(terminal.selected?.mustAvoidEvidence) ? terminal.selected.mustAvoidEvidence : [])};
  allocation.visualRole = terminal.visualRole || (terminal.evidenceBearing === true || terminal.productionClass === "source-document" || terminal.mediaType === "document" ? "evidence" : "narrative-broll");
  if (terminal.outcome === "generated-selected") {
    const manifest = manifests.get(path.resolve(ROOT, String(terminal.manifest || "")));
    const entry = manifest?.rows?.find(row => row?.name === terminal.manifestName || path.resolve(ROOT, String(row?.file || "")) === path.resolve(ROOT, String(terminal.file || "")));
    allocation.generatedIllustration = {sourceType: entry?.sourceType || "ai-reconstruction", generationRoute: entry?.generationRoute || null, visualRole: terminal.visualRole || null, illustrativeOnly: terminal.illustrativeOnly === true, disclosure: terminal.generationDisclosure || null, manifest: terminal.manifest, manifestName: terminal.manifestName};
    if (allocation.visualRole !== "narrative-broll" || terminal.illustrativeOnly !== true || terminal.evidenceBearing === true || terminal.actionRequirement?.mode === "required" || !entry?.generationRoute || !terminal.generationDisclosure) {
      allocation.errors.push("generated visual must be a registered illustrative narrative-B-roll residual with no evidence/action role and a disclosure");
      blocked++;
    }
  }
}
const primary=allocations.filter(row=>row.lane==="visual-primary").sort((a,b)=>a.timelineStartSec-b.timelineStartSec),tol=.05;if(!primary.length){blocked++;}else{if(Math.abs(primary[0].timelineStartSec)>tol){primary[0].errors.push("primary timeline does not start at 0");blocked++;}for(let i=1;i<primary.length;i++){const delta=primary[i].timelineStartSec-primary[i-1].timelineEndSec;if(Math.abs(delta)>tol){primary[i].errors.push(delta>0?`gap after ${primary[i-1].allocationId}`:`overlap with ${primary[i-1].allocationId}`);blocked++;}}if(Math.abs(primary.at(-1).timelineEndSec-Number(plan.durationSec))>tol){primary.at(-1).errors.push("primary timeline does not end at durationSec");blocked++;}}
for(const row of allocations)if(row.errors.length)row.status="blocked";
const alternativesByAllocation={};
const plannerHistory=[];
for(const allocation of allocations.slice().sort((a,b)=>a.timelineStartSec-b.timelineStartSec||String(a.allocationId).localeCompare(String(b.allocationId)))){
  const terminal=checked.find(item=>item.allocationId===allocation.allocationId&&["selected","generated-selected","designed-selected","owned-selected"].includes(item.outcome));
  const scriptBeat=scriptBeatById.get(terminal?.scriptBeatId)||{};
  const apiRows=checked.filter(item=>item.allocationId===allocation.allocationId&&API_TIERS.has(item.tier));
  const reviewedMedia=apiRows.flatMap(item=>{
    const record=candidates.items?.[item.name];
    const verdicts=selectionDoc.candidateVerdicts?.[item.name]||[];
    return verdicts.filter(verdict=>verdict?.passesFloor===true||verdict?.passesTolerance===true).flatMap(verdict=>{
      const candidate=(record?.candidates||[]).find(row=>row.id===verdict.id);
      return candidate?[{mediaType:candidate.mediaType,reviewed:true,eligible:true,candidateId:candidate.id}]:[];
    });
  });
  const fallbackBeat=treatmentFallbackContext({...scriptBeat,...terminal});
  const proposed=planTreatment({...fallbackBeat,reviewedMediaCandidates:reviewedMedia,mediaCandidates:reviewedMedia},{root:ROOT,registry:treatmentRegistry,catalogIndex,catalogBindings:terminal?.catalogBindings||{},engineWideFillPriority:true,fillFallbackOnly:true,noConsecutiveSameTreatment:true,noveltyRotation:true,history:plannerHistory});
  const plannedTreatment=proposed.eligibleLadder.find(row=>row.treatmentId===proposed.treatmentId&&!['evidence-card','still-motion','video','designed-scene'].includes(row.treatmentId));
  const plannedFill=plannedTreatment?chooseVisualFill([{...plannedTreatment,outcome:"designed-selected",mediaType:"designed"}],{history:plannerHistory,maxConsecutiveHeavy:mediaReviewPolicy.visualFillPriority?.maxConsecutiveHeavy}):null;
  alternativesByAllocation[allocation.allocationId]=[...reviewedMedia,...(plannedFill?[{treatmentId:plannedFill.treatmentId,outcome:"designed-selected",selectedMediaType:"designed",heavy:plannedFill.heavy===true,reviewed:true,eligible:true,contentMatchScore:plannedFill.contentMatchScore||1}]:[])];
  plannerHistory.push({treatmentId:terminal?.treatmentId||"",timelineStartSec:allocation.timelineStartSec,heavy:terminal?.heavy===true});
}
const sourceMixConfig=loadSourcingMixBands(ROOT);
const visualFillPriority=validateVisualFillPriority({allocations,policy:mediaReviewPolicy,profile:{channelId:plan.channelId||plan.flowIdentity?.channelId,formatId:plan.formatId||plan.format},alternativesByAllocation,sourcingMixBands:sourceMixConfig});
const sourceMix=validateSourcingMixBands(allocations,sourceMixConfig.bands,sourceMixConfig);
visualFillPriority.sourceMix=sourceMix;
visualFillPriority.warnings.push(...sourceMix.warnings);
if(sourceMix.warnings.length&&visualFillPriority.status==="within-targets")visualFillPriority.status="warning";
const domainYoutubePolicy=resolveDomainStrategy(ROOT).youtube?.sourceVariety;
const baseYoutubePolicy=read(path.join(ROOT,"build","config","youtube_transformative_policy.json"));
const youtubeVarietyPolicy=domainYoutubePolicy||baseYoutubePolicy.sourceVariety;
const youtubeVarietyRows=allocations.filter(row=>row.sourceProvider==="youtube"||row.tier==="youtube-transformative").map(row=>({...row,provider:"youtube"}));
const youtubeVarietyViolations=youtubeSourceVarietyErrors(youtubeVarietyRows,youtubeVarietyPolicy||{});
if(youtubeVarietyViolations.length){
  visualFillPriority.violations.push(...youtubeVarietyViolations);
  visualFillPriority.status="blocked";
  for(const violation of youtubeVarietyViolations){blocked++;const row=allocations.find(item=>String(violation).startsWith(`${item.sourceVideoId||item.allocationId}:`)||String(violation).startsWith(`${item.allocationId}:`));if(row){row.errors.push(violation);row.status="blocked";}}
}
for(const violation of visualFillPriority.violations){blocked++;const match=allocations.find(row=>String(violation).startsWith(`${row.allocationId}:`));if(match){match.errors.push(violation);match.status='blocked';}}
const bindings=[...manifests.values()].map(row=>({file:path.relative(ROOT,row.file),sha256:row.sha256}));if(hasApiSelected)bindings.push({file:path.relative(ROOT,HISTORY),sha256:sha(HISTORY)});if(apiItems.length)bindings.push({file:path.relative(ROOT,ATTESTATION),sha256:sha(ATTESTATION)});if(generatedItems.length)bindings.push({file:path.relative(ROOT,GENERATED_ATTESTATION),sha256:sha(GENERATED_ATTESTATION)});
const imageTreatmentPolicyFile=path.join(ROOT,"build","config","image_treatment_policy.json"),imageTreatmentPolicy=read(imageTreatmentPolicyFile);
const treatmentEvidence=await prepareImageTreatmentEvidence({root:ROOT,episode:plan.episode,allocations,planItems:plan.items,manifestEntries:[...manifests.values()].flatMap(row=>row.rows).concat(history.assets||[]),policy:imageTreatmentPolicy,policyFile:path.relative(ROOT,imageTreatmentPolicyFile)});
const doc={schemaVersion:3,episode:plan.episode,durationSec:Number(plan.durationSec),plan:path.relative(ROOT,PLAN),planSha256:sha(PLAN),planContentSha256:stampPlanBinding(PLAN).planContentSha256,providerPreflight:path.relative(ROOT,PREFLIGHT),providerPreflightSha256:sha(PREFLIGHT),registry:path.relative(ROOT,REGISTRY),registrySha256:sha(REGISTRY),contracts:path.relative(ROOT,CONTRACTS),contractsSha256:sha(CONTRACTS),providerDocsAudit:path.relative(ROOT,DOCS_AUDIT),providerDocsAuditSha256:sha(DOCS_AUDIT),candidateBatch:candidates.batchHash,candidateFileSha256:apiItems.length?sha(CANDIDATES):null,manifestBindings:bindings.sort(),imageTreatmentEvidence:{file:treatmentEvidence.file,sha256:treatmentEvidence.sha256,evidenceHash:treatmentEvidence.evidenceHash,itemCount:treatmentEvidence.itemCount,eligibleCount:treatmentEvidence.eligibleCount,verifiedCutoutCount:treatmentEvidence.verifiedCutoutCount,depthCount:treatmentEvidence.depthCount},visualFillPriority,items:checked,allocations,status:blocked?"blocked":"ready",generatedAt:new Date().toISOString()};doc.censusHash=hash({...doc,generatedAt:undefined,censusHash:undefined});
fs.mkdirSync(path.dirname(OUT),{recursive:true});const temp=`${OUT}.${process.pid}.${crypto.randomUUID()}.tmp`;fs.writeFileSync(temp,`${JSON.stringify(doc,null,2)}\n`,{flag:"wx"});renameWithRetry(temp,OUT,{removeSourceOnFailure:true});console.log(`MEDIA CENSUS ${doc.status.toUpperCase()}: ${allocations.filter(row=>row.status==="ready").length}/${allocations.length} allocations ready -> ${path.relative(ROOT,OUT)}`);if(blocked)process.exit(1);
