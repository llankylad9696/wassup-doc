import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {validate as validateSchema} from "./lib/schema_check.mjs";
import {renameWithRetry} from "./lib/files.mjs";
import {buildAssetClosure, compileRenderGraph, renderGraphHash, validateRenderGraph} from "./lib/render_graph.mjs";
import {rebindOverlayResolution} from "./p07_overlay_resolution.mjs";
import {buildPChapterInputIndex,chapterRenderDependencyHash} from "./lib/p_chapter_inputs.mjs";
import {auditPVisualSequence,bindPVisualIntegrity,fingerprintSelectedAssets,requirePVisualSequence} from "./lib/p_visual_integrity.mjs";
import {loadFramingPolicy} from "./lib/media_geometry.mjs";
import {allocationNeedsDataValues,bindAllocationDataValues} from "./lib/p_data_values.mjs";
import {enforceFairUseCaps,excerptCreditsForGraph,excerptWindowsForGraph} from "./lib/fair_use_fallback.mjs";
import {loadPlatformCompliance,segmentsFromGraph,narrationSpans,assessOriginality} from "./lib/platform_compliance.mjs";
import {syntheticLabelsForGraph} from "./lib/synthetic_labels.mjs";
import {enhancePSelectedMedia} from "./lib/p_media_enhance.mjs";
import {approvedSourceSpans,momentOffsetsForGraph} from "./lib/p05_moment_index.mjs";
import {buildEditorialShots,buildHoldContext,continueHeldShots,heldUnits} from "./lib/editorial_shots.mjs";
import {validateOnScreenNumbers} from "./lib/onscreen_numbers.mjs";
import {catalogIsolationCsp, materializeGenericCatalogEmission, verifyGenericCatalogChapter} from "./lib/generic_catalog_emission.mjs";
import {computeTimelineDensity,assertTimelineDensity,verifyEditRhythmPlanSources,loadEditRhythmPolicy} from "./lib/edit_rhythm.mjs";
import {buildP10RenderedReviewIntent} from "./lib/rendered_beat_timing.mjs";

// UPSTREAM-DOCS: C:/Users/munya/.agents/skills/hyperframes/references/motion.md and overlays.md — bind intended beat windows and protected picture regions before render.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const LOCK_SCHEMA = JSON.parse(fs.readFileSync(path.join(ROOT, "build/schemas/StoryboardLockV2.schema.json"), "utf8"));
const HASH = /^[a-f0-9]{64}$/;
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);

/** Compile and verify one catalog-generic treatment against the same chapter contract P10 locks. */
export function compileP10CatalogGenericTreatment(input = {}) {
  const emission = materializeGenericCatalogEmission(input);
  const beatId = input.beatId, chapterHtml = input.chapterHtml || `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${catalogIsolationCsp()}"></head><body><main data-composition-id="p10-catalog-fixture">${emission.markup}</main></body></html>`;
  const beat = input.storyboardBeat || {id: beatId, timelineStartSec: Number(input.absoluteStartSec ?? input.startSec), timelineEndSec: Number(input.absoluteEndSec ?? Number(input.startSec) + Number(input.durationSec)), media: input.media};
  const verification = verifyGenericCatalogChapter({root: input.root || ROOT, chapterDir: input.chapterDir, episodeRoot: input.episodeRoot, storyboard: {beats: [beat]}, html: chapterHtml});
  if (verification.status !== "verified" || verification.verified !== 1) throw new Error(`P10 catalog-generic chapter verification did not cover beat ${beatId}`);
  return {...emission, chapterHtml, verification, p10Compile: {status: "compiled", itemId: emission.itemId, type: emission.type || "legacy", beatId}};
}

/** Lock a current qualified Remotion catalog choice as a deterministic MP4 video layer. */
export function compileP10RemotionSidecarLayer({item, parameters = {}, width, height, fps, durationInFrames} = {}) {
  if (!item || item.kind !== "remotion-sidecar" || item.licenseVerified !== true || !/^[a-f0-9]{64}$/i.test(String(item.itemHash || ""))) throw Object.assign(new Error("P10 requires a current, licence-verified Remotion catalog item"), {code: "POLICY_RIGHTS_BLOCK"});
  const schema = item.propsSchema, properties = schema?.properties;
  if (!isObject(schema) || !isObject(properties) || !isObject(parameters)) throw new TypeError("P10 Remotion props schema and selected parameters are malformed");
  const props = {...structuredClone(item.defaultProps || {})};
  for (const [key, value] of Object.entries(parameters)) if (Object.hasOwn(properties, key)) props[key] = structuredClone(value);
  for (const key of schema.required || []) if (!Object.hasOwn(props, key)) throw Object.assign(new Error(`P10 Remotion layer is missing bound prop ${key}`), {code: "COVERAGE_BLOCK"});
  for (const [key, value] of Object.entries(props)) {
    const rule = properties[key]; if (!rule) throw new TypeError(`P10 Remotion layer prop ${key} is not declared`);
    const type = Array.isArray(rule.type) ? rule.type.find(value => value !== "null") : rule.type;
    const valid = type === "string" ? typeof value === "string" : type === "number" ? Number.isFinite(value) : type === "integer" ? Number.isInteger(value) : type === "boolean" ? typeof value === "boolean" : type === "array" ? Array.isArray(value) : type === "object" ? isObject(value) : false;
    if (!valid) throw Object.assign(new Error(`P10 Remotion prop ${key} does not match its schema`), {code: "COVERAGE_BLOCK"});
  }
  if (![width, height, fps, durationInFrames].every(Number.isFinite) || width < 1 || height < 1 || fps <= 0 || durationInFrames < 1) throw new TypeError("P10 Remotion video-layer dimensions are invalid");
  const propsHash = renderGraphHash(props);
  const provenance = {sourceRepo: item.repoUrl, ref: item.pinnedRef, licence: item.license, propsHash, itemHash: item.itemHash, licenseEvidencePath: item.licenseEvidencePath};
  return {kind: "video", renderer: "remotion-sidecar", item: structuredClone(item), props, width, height, fps, durationInFrames: Math.round(durationInFrames), propsHash, provenance};
}
const narrationWordCount=value=>(String(value||"").match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu)||[]).length;
function quotedWordShareFromNarration({scriptPackage,alignment}={}){
  const texts=[(scriptPackage?.beats||[]).map(row=>row?.narration).filter(value=>typeof value==="string").join(" "),(alignment?.words||[]).map(row=>row?.text).filter(value=>typeof value==="string").join(" ")].filter(Boolean);
  for(const text of texts){const total=narrationWordCount(text),spans=[...text.matchAll(/"([^"]+)"|“([^”]+)”|‘([^’]+)’/gu)];if(total&&spans.length){const quoted=spans.reduce((sum,row)=>sum+narrationWordCount(row[1]||row[2]||row[3]),0);return {value:quoted/total,available:true};}}
  return {value:0,available:false};
}
// The bound delivery profile is {profile:{video:{width,height,frameRate}}}; enhancement takes {fps,width,height}. A missing profile
// fails closed inside enhancePSelectedMedia only when archival conform needs it.
function enhancementDeliveryProfile(bound){const video=bound?.profile?.video;if(!video)return null;return {fps:Number(video.frameRate),width:Number(video.width),height:Number(video.height)};}

export function assertP10Originality({renderGraph,assetManifest,alignment,registry,policy,quotedWordShare=0,runtimeMs=alignment?.audio?.durationMs}={}){
  const assessment=assessOriginality({segments:segmentsFromGraph({graph:renderGraph,manifest:assetManifest,registry}),narration:narrationSpans(alignment),runtimeMs,quotedWordShare,policy});
  if(assessment.violations.length)throw Object.assign(new Error(`PLATFORM_COMPLIANCE_VIOLATION ${JSON.stringify(assessment.violations)}`),{code:"PLATFORM_COMPLIANCE_VIOLATION",violations:assessment.violations});
  return assessment;
}
async function mapBounded(rows,limit,work){let cursor=0;const results=new Array(rows.length);await Promise.all(Array.from({length:Math.min(limit,rows.length)},async()=>{while(cursor<rows.length){const index=cursor++;results[index]=await work(rows[index],index);}}));return results;}

function censusRows(census) {
  if (!isObject(census) || census.schemaVersion !== 3 || census.status !== "ready" || !Array.isArray(census.allocations) ||
      !census.allocations.length || census.allocations.some(row => row?.status !== "ready") || !HASH.test(census.censusHash || "")) {
    throw new TypeError("census must be schema-v3 ready and every allocation must be ready");
  }
  const payload = {...census}; delete payload.censusHash; delete payload.generatedAt;
  if (crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex") !== census.censusHash) throw new TypeError("census content hash is stale");
  for (const field of ["plan", "registry", "contracts", "providerPreflight", "providerDocsAudit"]) {
    if (typeof census[field] !== "string" || !HASH.test(census[field + "Sha256"] || "")) throw new TypeError("census " + field + " binding is missing");
  }
  return census.allocations;
}

function assetsFromCensus(census) {
  const byId=new Map();for(const row of censusRows(census)){
    const assetId = row.candidateId || row.allocationId;
    const sourceHash = row.selectedFileSha256 || row.fileSha256 || row.contentHash || row.sourceHash;
    const rightsReceipt = row.rightsReceipt || row.rightsHash || row.rightsEvidenceHash;
    if (typeof assetId !== "string" || !assetId || !HASH.test(sourceHash || "") || !HASH.test(rightsReceipt || "")) {
      throw new TypeError("census allocation " + (row.allocationId || "(unknown)") + " lacks asset ID, source hash, or rights receipt");
    }
    const asset={assetId, sourceHash, rightsReceipt, geometry: row.geometry || row.mediaGeometry || null, allocationId: row.allocationId};
    const prior=byId.get(assetId);if(prior&&(prior.sourceHash!==asset.sourceHash||prior.rightsReceipt!==asset.rightsReceipt))throw new TypeError(`census repeats asset ${assetId} with conflicting source or rights hashes`);if(!prior)byId.set(assetId,asset);
  }return [...byId.values()];
}

export function lockAndCompileStoryboard({allocation, overlays, audio, census, capabilitySnapshot, assetManifest = null, root = ROOT} = {}) {
  const rows = censusRows(census);
  if (!isObject(allocation) || !Array.isArray(allocation.beats) || allocation.episodeId !== census.episode) throw new TypeError("allocation episode identity does not match census");
  if (!isObject(capabilitySnapshot) || capabilitySnapshot.schemaVersion !== "CapabilitySnapshotV1" || !Array.isArray(capabilitySnapshot.treatments) || !HASH.test(capabilitySnapshot.registryHash || "")) throw new TypeError("capabilitySnapshot is malformed or absent");
  const assets = assetManifest ? (() => {
    if (assetManifest.schemaVersion !== "AssetMaterializationManifestV1" || assetManifest.episodeId !== allocation.episodeId || !Array.isArray(assetManifest.assets)) throw new TypeError("canonical selected materialization manifest is malformed or stale");
    const candidates = new Map();
    const materialized = assetManifest.assets.map(row => {
      if (!row?.assetId || !row.candidateId || candidates.has(row.candidateId) || !HASH.test(row.sourceHash || "") || !HASH.test(row.rightsReceiptHash || "")) throw new TypeError("canonical materialization requires unique candidateId-to-assetId mapping and source/rights hashes");
      candidates.set(row.candidateId, row);
      return {assetId:row.assetId,candidateId:row.candidateId,sourceHash:row.sourceHash,rightsReceipt:row.rightsReceiptHash,geometry:row.geometry||row.mediaGeometry||null,allocationId:row.allocationId||null};
    });
    for (const row of rows) {
      const selected = candidates.get(row.candidateId);
      if (!selected) throw new TypeError(`census candidate ${row.candidateId} is absent from canonical materializations`);
      const content = row.selectedFileSha256 || row.fileSha256 || row.contentHash || row.sourceHash;
      const rights = row.rightsReceipt || row.rightsHash || row.rightsEvidenceHash;
      if (content && content !== selected.sourceHash || rights && rights !== selected.rightsReceiptHash) throw new TypeError(`census content or rights differ from canonical materialization ${row.candidateId}`);
    }
    return materialized;
  })() : assetsFromCensus(census);
  const censusBeatIds = new Set(rows.map(row => row.beatId).filter(Boolean));
  const censusAllocationIds = new Set(rows.map(row => row.allocationId).filter(Boolean));
  for (const beat of allocation.beats) {
    if (!censusBeatIds.has(beat.beatId) && !censusAllocationIds.has(beat.beatId)) throw new TypeError("allocation beat " + beat.beatId + " is absent from census");
  }
  const sourceHashes = {allocation: renderGraphHash(allocation), overlays: renderGraphHash(overlays), audio: renderGraphHash(audio),
    census: renderGraphHash(census), assets: renderGraphHash(assets), capabilitySnapshot: renderGraphHash(capabilitySnapshot)};
  const parameterRows = allocation.beats.map(row => {
    const parameters = Object.fromEntries((row.parameterOptions || []).map(option => [option.name, option.value]));
    return {beatId: row.beatId, treatmentId: row.treatmentId, parameters, parametersHash: renderGraphHash(parameters)};
  }).sort((a, b) => a.beatId.localeCompare(b.beatId));
  const lock = {
    schemaVersion: "StoryboardLockV2", episodeId: allocation.episodeId,
    lockId: "lock-v2-" + renderGraphHash(sourceHashes).slice(0, 24), sourceHashes,
    capabilitySnapshotHash: capabilitySnapshot.registryHash,
    foreignKeys: [...allocation.beats.map(row => ({kind: "beat", id: row.beatId, ref: row.candidateId})), ...assets.filter(row=>row.candidateId).map(row=>({kind:"candidate-asset",id:row.candidateId,ref:row.assetId}))].sort((a, b) => a.kind.localeCompare(b.kind)||a.id.localeCompare(b.id)),
    wordTiming: allocation.beats.map(row => ({eventId: row.beatId, wordStartMs: row.wordStartMs, wordEndMs: row.wordEndMs,
      startSec: row.wordStartMs / 1000, endSec: row.wordEndMs / 1000})).sort((a, b) => a.wordStartMs - b.wordStartMs || a.eventId.localeCompare(b.eventId)),
    treatmentParameters: parameterRows,
    rightsReceipts: assets.map(row => ({assetId: row.assetId, receiptHash: row.rightsReceipt})).sort((a, b) => a.assetId.localeCompare(b.assetId)),
    rendererDependencies: [...new Map(capabilitySnapshot.treatments.flatMap(row => row.rendererDependencies || []).map(row => [row.rendererId, row])).values()].sort((a, b) => a.rendererId.localeCompare(b.rendererId)),
    assetRefs: assets.map(({assetId, sourceHash, rightsReceipt}) => ({assetId, sourceHash, rightsReceipt})).sort((a, b) => a.assetId.localeCompare(b.assetId)),
    closed: true,
  };
  lock.lockHash = renderGraphHash(lock);
  const errors = validateSchema(lock, LOCK_SCHEMA);
  if (errors.length) throw new TypeError("storyboard lock schema validation failed: " + errors.join("; "));
  const renderGraph = compileRenderGraph({lock, allocation, overlays, audio, assets, capabilitySnapshot, root});
  return {lock, renderGraph, assetClosure: buildAssetClosure(renderGraph)};
}

export function writeRenderInputAtomic({root = ROOT, renderGraph, assetClosure} = {}) {
  if (!isObject(renderGraph) || renderGraph.schemaVersion !== "RenderGraphV2" || renderGraph.closed !== true ||
      !isObject(assetClosure) || assetClosure.graphHash !== renderGraph.graphHash) throw new TypeError("a closed render graph and matching closure are required");
  const verifiedClosure = buildAssetClosure(renderGraph);
  if (renderGraphHash(verifiedClosure) !== renderGraphHash(assetClosure)) throw new TypeError("asset closure is stale or hand-edited");
  const absoluteRoot = path.resolve(root), target = path.join(absoluteRoot, "build", "render_graph.json"), closureTarget = path.join(absoluteRoot, "build", "asset_closure.json");
  if (!target.startsWith(absoluteRoot + path.sep) || !closureTarget.startsWith(absoluteRoot + path.sep)) throw new TypeError("render graph output must remain inside root");
  fs.mkdirSync(path.dirname(target), {recursive: true});
  const temp = target + "." + process.pid + "." + crypto.randomUUID() + ".tmp", closureTemp = closureTarget + "." + process.pid + "." + crypto.randomUUID() + ".tmp";
  try {
    const graphResult = validateRenderGraph(renderGraph,{root:absoluteRoot});
    const closureErrors = validateSchema(assetClosure, JSON.parse(fs.readFileSync(path.join(ROOT, "build/schemas/AssetClosureV1.schema.json"), "utf8")));
    if (!graphResult.ok || closureErrors.length) throw new TypeError(`render graph publication rejected: ${[...graphResult.errors, ...closureErrors].join("; ")}`);
    fs.writeFileSync(temp, JSON.stringify(renderGraph, null, 2) + "\n", {flag: "wx"});
    fs.writeFileSync(closureTemp, JSON.stringify(assetClosure, null, 2) + "\n", {flag: "wx"});
    renameWithRetry(closureTemp, closureTarget, {removeSourceOnFailure: true});
    renameWithRetry(temp, target, {removeSourceOnFailure: true});
  } catch (error) {
    fs.rmSync(temp, {force: true});
    fs.rmSync(closureTemp, {force: true});
    throw error;
  }
  return target;
}

import {pathToFileURL} from "node:url";
import {runPStage,readPArtifact} from "./lib/p_stage_runtime.mjs";
import {applyLookLayerToBeats,applyLookLayerToRenderGraph} from "./lib/p10_look_layer.mjs";
import {sha256File} from "./lib/render_fingerprint.mjs";
import {adaptS22RenderGraphInputs} from "./lib/p_render_adapters.mjs";
import {resolveTreatmentFallbacks} from "./lib/treatment_fallback.mjs";
import {buildTreatmentUsageRecord,treatmentFitCatalogFor} from "./lib/treatment_ranking.mjs";
import {loadTreatmentRegistry} from "./lib/treatment_registry.mjs";
import {materializeDesignedBeat} from "./lib/p_designed_assets.mjs";
import {isDesignedCandidateId} from "./lib/designed_candidate.mjs";
import {bindEngineParams,rebindToFinalMedia} from "./lib/p10_param_binders.mjs";
import {deriveStillLayers,groundStillTarget,stillDerivationReady,groundingReady,transformLayersForDerivative,episodeDerivationCapFailure} from "./lib/p_still_derivations.mjs";
// W626: P10 binds P04 data values, materializes each selected designed (source-free) beat into a hash-bound asset row, and walks the ranked
// treatment fallbacks. Shared by produceP10 and the contained rehearsal so the two cannot drift. `geodataOptions` are test/rehearsal fixtures only.
export async function bindAndMaterializeAllocation({context,allocation,opportunities,inventory,registry,dataValuesFor,assets=[],candidates=[],geodataOptions={}}={}){
  for(const beat of allocation?.beats||[])if(["evidence-card","text-card"].includes(String(beat.treatmentId||"").toLowerCase()))throw Object.assign(new Error(`P10 retired card fill ${beat.treatmentId} is not selectable`),{code:"COVERAGE_BLOCK"});
  const designedById=new Map();
  // Engine-owned params (media source, script-context titles, consts) are bound before validation; see lib/p10_param_binders.mjs.
  const assetByCandidate=new Map((assets||[]).map(row=>[row.candidateId,row])),candidateById=new Map((candidates||[]).map(row=>[row.candidateId,row])),opportunityById=new Map((opportunities||[]).map(row=>[row.opportunityId,row])),treatmentById=new Map((registry?.treatments||[]).map(row=>[row.id,row]));
  // Engine-owned policy and tooling: read from the engine tree (ROOT), never a caller or fixture root.
  const derivationPolicy=JSON.parse(fs.readFileSync(path.join(ROOT,"build/config/image_treatment_policy.json"),"utf8")),ready=stillDerivationReady().ready,groundReady=groundingReady();
  const unique=new Map();for(const beat of [...(allocation.beats||[])].sort((a,b)=>Number(a.wordStartMs)-Number(b.wordStartMs)||String(a.beatId).localeCompare(String(b.beatId)))){
    const ids=[beat.treatmentId,...(beat.fallbackChain||[]).map(row=>row.treatmentId)].filter(Boolean);
    const needsDepth=ids.some(id=>(treatmentById.get(id)?.paramsSchema?.required||[]).some(name=>["depthMap","foregroundFile","foregroundSha256"].includes(name)));
    const needsTarget=ids.some(id=>(treatmentById.get(id)?.paramsSchema?.required||[]).includes("target"));
    if((needsDepth||needsTarget)&&assetByCandidate.has(beat.candidateId)){const prior=unique.get(beat.candidateId);unique.set(beat.candidateId,prior?{...prior,needsDepth:prior.needsDepth||needsDepth,needsTarget:prior.needsTarget||needsTarget}:{beat,needsDepth,needsTarget});}
  }
  const maxStills=Number(derivationPolicy.eligibility?.maxStillsPerEpisode??8),maxGroundings=Number(derivationPolicy.eligibility?.maxGroundingsPerEpisode??40),derivationByCandidate=new Map(),targetByCandidate=new Map();
  let depthCount=0,groundCount=0;
  const derivationWork=[];
  for(const [candidateId,row] of unique){
    row.depthCapped=row.needsDepth&&depthCount>=maxStills;if(row.needsDepth&&!row.depthCapped)depthCount++;
    const opportunity=(row.beat.opportunityIds||[]).map(id=>opportunityById.get(id)).find(Boolean);row.subject=opportunity?.visualPlan?.subject||opportunity?.context?.places?.[0]?.label||opportunity?.context?.entities?.find(item=>item?.type!=="object")?.name||null;
    row.groundCapped=row.needsTarget&&Boolean(row.subject)&&groundCount>=maxGroundings;if(row.needsTarget&&row.subject&&!row.groundCapped)groundCount++;
    derivationWork.push([candidateId,row]);
  }
  await mapBounded(derivationWork,4,async([candidateId,row])=>{
    const material=assetByCandidate.get(candidateId),candidate=candidateById.get(candidateId),asset={...material,kind:material.kind||candidate?.mediaType,path:material.path,sourceHash:material.sourceHash,rights: candidate?.rights,license:candidate?.rights?.license,item:candidate};
    if(row.needsDepth){if(row.depthCapped)derivationByCandidate.set(candidateId,episodeDerivationCapFailure());else derivationByCandidate.set(candidateId,await deriveStillLayers({root:context.root,episodeId:context.episode,runId:context.runId,asset,policy:derivationPolicy}));}
    if(row.needsTarget&&groundReady){if(row.groundCapped)targetByCandidate.set(candidateId,null);else if(row.subject)targetByCandidate.set(candidateId,await groundStillTarget({root:context.root,episodeId:context.episode,asset,subjectName:row.subject,services:context.services?.p10||context.services||{}}));}
  });
  const treatmentFallbacks=await resolveTreatmentFallbacks({allocation,opportunities,inventory,registry,capabilitySnapshot:context.capabilitySnapshot,episodeId:context.episode,runId:context.runId,prepareBeat:async trial=>{
    const beat=isDesignedCandidateId(trial.candidateId)?trial:{...trial,parameterOptions:bindEngineParams({treatment:treatmentById.get(trial.treatmentId),beat:trial,opportunities:(trial.opportunityIds||[]).map(id=>opportunityById.get(id)).filter(Boolean),asset:assetByCandidate.get(trial.candidateId)||null,candidate:candidateById.get(trial.candidateId)||null,derivation:derivationByCandidate.get(trial.candidateId)||null,target:targetByCandidate.get(trial.candidateId)||null}).parameterOptions};
    const bound=allocationNeedsDataValues({allocation:{beats:[beat]},capabilitySnapshot:context.capabilitySnapshot})?bindAllocationDataValues({allocation:{...allocation,beats:[beat]},opportunities,dataValues:dataValuesFor(),capabilitySnapshot:context.capabilitySnapshot,episodeId:context.episode,runId:context.runId}).beats[0]:beat;
    if(!isDesignedCandidateId(bound.candidateId))return bound;
    const materialized=await materializeDesignedBeat({root:context.root,episodeId:context.episode,runId:context.runId,beat:bound,inventory,dataValues:(bound.parameterOptions||[]).some(row=>row.name==="dataValueBinding")?dataValuesFor():null,registry,geodataOptions});
    designedById.set(materialized.asset.candidateId,materialized.asset);
    return materialized.beat;
  }});
  const selected=new Set(treatmentFallbacks.allocation.beats.map(row=>row.candidateId).filter(isDesignedCandidateId));
  return {treatmentFallbacks,designedAssets:[...designedById.values()].filter(row=>selected.has(row.candidateId)),derivationByCandidate,targetByCandidate};
}
// W515: `generation` (>=1) redirects the stage outputs to compile/g<N>/ so the P12 targeted repair can republish a recompiled P10 beside the original
// without ever rewriting a committed artifact; the default (null) is the unchanged first-pass layout.
export async function produceP10(context,{generation=null}={}){
  if(generation!==null&&(!Number.isInteger(generation)||generation<1))throw new TypeError("P10 generation must be a positive integer");
  const rhythmPlan=readPArtifact({context,stageId:"P07",role:"rhythm-plan",schema:"EditRhythmPlanV1"});
  verifyEditRhythmPlanSources({rhythmPlan,root:context.root,runConfig:context.runConfig,adoptedEngineTreeHash:context.adoptedEngineTreeHash});
  const allocation=readPArtifact({context,stageId:"P08",role:"allocation",schema:"StoryboardAllocationV1"});
  const p08Overlays=readPArtifact({context,stageId:"P08",role:"overlays",schema:"OverlayResolutionV1"});
  const census=readPArtifact({context,stageId:"P08",role:"census",schema:"SelectedMediaCensusV3"});
  const assets=readPArtifact({context,stageId:"P08",role:"assets",schema:"AssetMaterializationManifestV1"});
  const p08Review=readPArtifact({context,stageId:"P08",role:"review",schema:"PIndependentReviewV1"});
  const p08Closure=readPArtifact({context,stageId:"P08",role:"closure",schema:"PSelectionClosureV1"});
  const music=readPArtifact({context,stageId:"P09",role:"music",schema:"MusicPlanV2"});
  const sfx=readPArtifact({context,stageId:"P09",role:"sfx",schema:"SfxPlanV2"});
  const audioAssets=readPArtifact({context,stageId:"P09",role:"assets",schema:"AssetMaterializationManifestV1"});
  const alignment=readPArtifact({context,stageId:"P02",role:"narration-alignment",schema:"NarrationAlignmentV1"});
  const alignmentBinding=readPArtifact({context,stageId:"P02",role:"alignment-binding",schema:"P02NarrationAlignmentV1"});
  if(!alignmentBinding?.audioInput||!Array.isArray(alignmentBinding.chapterWordSpans)||!alignmentBinding.chapterWordSpans.length)throw Object.assign(new Error("P10 requires the unchanged P02 retained-audio envelope and chapter spans"),{code:"MISSING_FIELD"});
  const p03Opportunities=readPArtifact({context,stageId:"P03",role:"opportunities",schema:"PipelineArtifactSetV1"}).items;let p04DataValues=null;const dataValuesFor=()=>p04DataValues??=readPArtifact({context,stageId:"P04",role:"data-values",schema:"DataValueSetV1"});
  const inventory=readPArtifact({context,stageId:"P06",role:"inventory-summary",schema:"InventorySummaryV1"});
  const p06Candidates=readPArtifact({context,stageId:"P06",role:"candidates",schema:"PipelineArtifactSetV1"}).items;
  const selectionRegistry=loadTreatmentRegistry(context.root);
  const {treatmentFallbacks,designedAssets,derivationByCandidate,targetByCandidate}=await bindAndMaterializeAllocation({context,allocation,opportunities:p03Opportunities,inventory,registry:selectionRegistry,dataValuesFor,assets:assets.assets,candidates:p06Candidates});
  const boundAllocation=treatmentFallbacks.allocation;
  // Data values and treatment fallbacks change the allocation identity; the overlays move with it (same rows, same spans).
  const overlays=rebindOverlayResolution(p08Overlays,{fromAllocation:allocation,toAllocation:boundAllocation});
  const assetById=new Map([...assets.assets,...audioAssets.assets,...designedAssets].map(row=>[row.assetId,row]));
  const combinedAssets={schemaVersion:"AssetMaterializationManifestV1",episodeId:context.episode,runId:context.runId,assets:[...assetById.values()]};
  const audio={music,sfx,p08ReviewHash:crypto.createHash("sha256").update(JSON.stringify(p08Review)).digest("hex"),p08ClosureHash:crypto.createHash("sha256").update(JSON.stringify(p08Closure)).digest("hex"),audioCueIds:[...music.cues,...sfx.cues].map(row=>row.cueId).sort()};const renderCensus=adaptS22RenderGraphInputs({context,allocation:boundAllocation,overlays,audio,assets:combinedAssets,census,capabilitySnapshot:context.capabilitySnapshot});
  const compiled=lockAndCompileStoryboard({allocation:boundAllocation,overlays,audio,census:renderCensus,capabilitySnapshot:context.capabilitySnapshot,assetManifest:combinedAssets,root:context.root});
  let remotionLayers=0;
  for(const node of compiled.renderGraph.nodes||[]){
    const treatment=selectionRegistry.treatments.find(row=>row.id===node.treatmentId);
    if(node.kind!=="visual"||treatment?.catalogKind!=="remotion-sidecar")continue;
    const asset=combinedAssets.assets.find(row=>row.assetId===node.assetId),assetKind=asset?.assetKind||asset?.kind;
    if(assetKind!=="designed")throw Object.assign(new Error(`Remotion sidecar ${treatment.catalogItemId} requires a source-free designed visual slot`),{code:"COVERAGE_BLOCK"});
    const video=context.deliveryProfile?.profile?.video||{},width=Number(video.width),height=Number(video.height),fps=Number(video.fps||video.frameRate);
    const durationInFrames=Math.max(1,Math.round((node.wordEndMs-node.wordStartMs)*fps/1000));
    const layer=compileP10RemotionSidecarLayer({item:treatment.remotionItem,parameters:node.treatmentParameters||{},width,height,fps,durationInFrames});
    node.treatmentParameters={...(node.treatmentParameters||{}),remotionSidecarLayer:layer};
    node.treatmentParametersHash=renderGraphHash(node.treatmentParameters);remotionLayers++;
  }
  if(remotionLayers){delete compiled.renderGraph.graphHash;compiled.renderGraph.graphHash=renderGraphHash(compiled.renderGraph);compiled.assetClosure=buildAssetClosure(compiled.renderGraph);}
  const candidates=p06Candidates;
  const checks=readPArtifact({context,stageId:"P06",role:"checks",schema:"PipelineArtifactSetV1"}).items;
  const fingerprints=await fingerprintSelectedAssets({root:context.root,assetManifest:combinedAssets});
  const sequencePolicy=JSON.parse(fs.readFileSync(path.join(context.root,"build/config/storyboard_intelligence.json"),"utf8")).timeline||{};
  // W710 D: units continuing a held shot (same footage across a beat boundary in one section) play on from the shot's source window.
  const holdContext=buildHoldContext({candidates,requirements:p03Opportunities}),holdShots=buildEditorialShots(boundAllocation.beats,holdContext),heldUnitMap=heldUnits(holdShots);
  requirePVisualSequence(auditPVisualSequence({heldUnitKeys:new Set(heldUnitMap.keys()),renderGraph:compiled.renderGraph,allocation:boundAllocation,assetManifest:combinedAssets,candidates,opportunities:p03Opportunities,fingerprints,policy:sequencePolicy,locationKeywords:sequencePolicy.locationKeywords}));
  const visual=await bindPVisualIntegrity({renderGraph:compiled.renderGraph,assetManifest:combinedAssets,allocation:boundAllocation,opportunities:p03Opportunities,profile:context.profile,fingerprints,framingPolicy:loadFramingPolicy(context.root),root:context.root});
  compiled.renderGraph=visual.renderGraph;compiled.assetClosure=visual.assetClosure;
  if(!/^[a-z0-9][a-z0-9-]*$/.test(context.profile?.channelId||""))throw Object.assign(new Error("P10 requires the approved profile channelId"),{code:"MISSING_FIELD"});
  const fairUseLedger=enforceFairUseCaps({root:context.root,renderGraph:compiled.renderGraph,assetManifest:combinedAssets,candidates,alignment});
  const platformPolicyPath="build/config/platform_compliance_policy.json";
  if(!Object.hasOwn(context.runConfig?.inputHashes||{},platformPolicyPath))throw Object.assign(new Error("P10 requires the P00-frozen platform compliance policy"),{code:"PLATFORM_COMPLIANCE_MISSING"});
  const platformCompliance=loadPlatformCompliance({root:context.root,profile:context.profile}),scriptPackage=readPArtifact({context,stageId:"P01",role:"script-package",schema:"ScriptPackageV2"}),quoteShare=quotedWordShareFromNarration({scriptPackage,alignment});
  const registry=selectionRegistry;
  assertP10Originality({renderGraph:compiled.renderGraph,assetManifest:combinedAssets,alignment,registry,policy:platformCompliance.policy,quotedWordShare:quoteShare.value,runtimeMs:fairUseLedger.runtimeMs});
  // Quote spans are not a required P01/P02 field; the absence is retained in stage output for receipt diagnostics.
  if(!quoteShare.available)console.info("P10 platform compliance: quotedWordShare unavailable (assessed as zero)");
  const syntheticLabels=syntheticLabelsForGraph({renderGraph:compiled.renderGraph,assetManifest:combinedAssets,policy:platformCompliance.policy});
  const excerptCredits=excerptCreditsForGraph({renderGraph:compiled.renderGraph,assetManifest:combinedAssets,candidates});
  // W510: long source videos start at their best-judged moment; fair-use excerpt windows (bound to the original bytes) win.
  const unitRows=new Map(boundAllocation.beats.map(row=>[`${row.beatId}@${row.wordStartMs}`,row])),assetOf=new Map(combinedAssets.assets.map(row=>[row.candidateId,row]));
  const approvedSpansFor=unitKey=>{const row=unitRows.get(unitKey);return approvedSourceSpans({checks,candidateId:row.candidateId,requirementIds:row.opportunityIds,sourceHash:assetOf.get(row.candidateId)?.sourceHash});};
  const held=continueHeldShots({renderGraph:compiled.renderGraph,assetManifest:combinedAssets,heldUnitMap,media:holdContext.media,approvedSpans:approvedSpansFor,windows:momentOffsetsForGraph({renderGraph:compiled.renderGraph,assetManifest:combinedAssets,checks,allocation:boundAllocation,overlays,excerptWindows:excerptWindowsForGraph({renderGraph:compiled.renderGraph,assetManifest:combinedAssets,candidates,checks,allocation:boundAllocation,overlays,policy:context.policy})})}),excerptWindows=held.windows;
  for(const row of held.notExtended)process.stderr.write(`P10_HOLD_NOT_EXTENDED unit=${row.unitKey} shot=${row.shotId} reason=${row.reason}
`);
  // W513: derivatives (letterbox crop, overlay treatment, archival restore, still upscale). Fair-use windows above are bound to the
  // ORIGINAL source bytes; everything from here on (usage record, chapter inputs, P11) sees the derivative path + sha.
  const framingPolicy=loadFramingPolicy(context.root);
  const enhanced=await enhancePSelectedMedia({root:context.root,episodeId:context.episode,runId:context.runId,renderGraph:compiled.renderGraph,assetManifest:combinedAssets,candidates,framingPolicy,deliveryProfile:enhancementDeliveryProfile(context.deliveryProfile)});
  let finalAssets=combinedAssets;
  const layersByAsset={};
  if(enhanced.changed){
    for(const asset of enhanced.assetManifest.assets){const baseLayers=derivationByCandidate.get(asset.candidateId);if(baseLayers?.status!=="DERIVED"||asset.sourceHash===(combinedAssets.assets.find(row=>row.assetId===asset.assetId)?.sourceHash))continue;
      const provenance=enhanced.provenance.rows.find(row=>row.assetId===asset.assetId),geometry=asset.geometry||asset.mediaGeometry||{};
      layersByAsset[asset.assetId]=await transformLayersForDerivative({root:context.root,layers:baseLayers,recipe:{...(provenance?.recipe||{}),derivativeFile:asset.path},after:{width:Number(geometry.width),height:Number(geometry.height)}});
    }
    const finalGraph=rebindToFinalMedia({renderGraph:enhanced.renderGraph,assetManifest:enhanced.assetManifest,layersByAsset});
    const rebound=await bindPVisualIntegrity({renderGraph:finalGraph,assetManifest:enhanced.assetManifest,allocation:boundAllocation,opportunities:p03Opportunities,profile:context.profile,fingerprints,framingPolicy,root:context.root});
    compiled.renderGraph=rebound.renderGraph;compiled.assetClosure=rebound.assetClosure;finalAssets=enhanced.assetManifest;
  }
  const lookLayer=applyLookLayerToBeats({context,allocation:boundAllocation,chapters:alignment.chapters,channelIdentity:context.profile});
  const lookBound=applyLookLayerToRenderGraph({renderGraph:compiled.renderGraph,lookLayer,assetManifest:finalAssets});
  compiled.renderGraph=lookBound.renderGraph;compiled.assetClosure=lookBound.assetClosure;
  let correctionManifest=null;
  if(generation!==null){
    const previousRelative=`build/runtime/pipeline/${context.episode}/runs/${context.runId}/compile${generation===1?"":`/g${generation-1}`}/graph.json`,
      previousFile=path.resolve(context.root,previousRelative),rootAbs=path.resolve(context.root),relative=path.relative(rootAbs,previousFile);
    if(relative.startsWith("..")||path.isAbsolute(relative)||!fs.existsSync(previousFile)||!fs.lstatSync(previousFile).isFile()||fs.lstatSync(previousFile).isSymbolicLink())throw Object.assign(new Error("P10 repair cannot load the immediately previous graph for a bounded change manifest"),{code:"STALE_CHECKPOINT"});
    const previousGraph=JSON.parse(fs.readFileSync(previousFile,"utf8")),checkedPrevious=validateRenderGraph(previousGraph);
    if(previousGraph.episodeId!==context.episode||!checkedPrevious.ok)throw Object.assign(new Error(`P10 repair previous graph is stale or invalid: ${checkedPrevious.errors.join("; ")}`),{code:"STALE_CHECKPOINT"});
    const normalizeNode=node=>{const copy=structuredClone(node);delete copy.treatmentParametersHash;delete copy.treatmentParameters?.complianceEvidence;delete copy.treatmentParameters?.catalogSlotBindingSources;return copy;};
    const before=new Map(previousGraph.nodes.map(node=>[node.nodeId,node])),after=new Map(compiled.renderGraph.nodes.map(node=>[node.nodeId,node])),changed=[];
    for(const nodeId of new Set([...before.keys(),...after.keys()])){
      const old=before.get(nodeId),next=after.get(nodeId);
      if(old&&next&&renderGraphHash(normalizeNode(old))===renderGraphHash(normalizeNode(next)))continue;
      const startMs=Math.min(...[old?.wordStartMs,next?.wordStartMs].filter(Number.isInteger)),endMs=Math.max(...[old?.wordEndMs,next?.wordEndMs].filter(Number.isInteger));
      if(Number.isFinite(startMs)&&Number.isFinite(endMs)&&endMs>startMs)changed.push({nodeId,startMs,endMs});
    }
    const merged=[];
    for(const row of changed.sort((a,b)=>a.startMs-b.startMs||a.endMs-b.endMs||a.nodeId.localeCompare(b.nodeId))){
      const prior=merged.at(-1);if(prior&&row.startMs<=prior.endMs){prior.endMs=Math.max(prior.endMs,row.endMs);prior.nodeIds.push(row.nodeId);}else merged.push({startMs:row.startMs,endMs:row.endMs,nodeIds:[row.nodeId]});
    }
    correctionManifest={schemaVersion:"RenderedCorrectionManifestV1",generation,previousGraphHash:previousGraph.graphHash,
      changedNodeIds:changed.map(row=>row.nodeId).sort(),touchedWindows:merged.map(row=>({...row,nodeIds:[...new Set(row.nodeIds)].sort()}))};
  }
  const rhythmPolicy=loadEditRhythmPolicy(context.root).policy;
  // Preserve P07 content provenance and the P10 rendered-review intent in the closed graph. Keep both under
  // treatmentParameters.complianceEvidence so the graph hash binds them without exposing them to renderers.
  for (const node of compiled.renderGraph.nodes || []) {
    if (node.kind !== "visual") continue;
    const beat = boundAllocation.beats.find(row => row.beatId === node.beatId && row.treatmentId === node.treatmentId &&
      row.wordStartMs === node.wordStartMs && row.wordEndMs === node.wordEndMs);
    const overlay = (overlays?.overlays || []).find(row => row.beatId === node.beatId && row.treatmentId === node.treatmentId &&
      row.wordStartMs === node.wordStartMs && row.wordEndMs === node.wordEndMs);
    const beatParameters = Object.fromEntries((beat?.parameterOptions || []).map(option => [option.name, option.value]));
    const catalogSlotBindingSources = beatParameters.catalogSlotBindingSources;
    const catalogSlotBindings = catalogSlotBindingSources && Object.fromEntries(Object.keys(catalogSlotBindingSources).map(name => [name, beatParameters[name]]));
    const nodeCorrection=correctionManifest?.touchedWindows?.some(row=>node.wordStartMs<row.endMs&&node.wordEndMs>row.startMs)?correctionManifest:null;
    const evidence = {
      ...(catalogSlotBindings && Object.keys(catalogSlotBindings).length ? {catalogSlotBindings} : {}),
      ...(catalogSlotBindingSources ? {catalogSlotBindingSources} : {}),
      ...(overlay?.sourceRef ? {sourceRef: overlay.sourceRef} : {}),
      ...(overlay?.claimRef ? {claimRef: overlay.claimRef} : {}),
      ...(overlay?.dataValueBinding ? {dataValueBinding: overlay.dataValueBinding} : {}),
      ...(overlay?.evidenceRefs ? {evidenceRefs: overlay.evidenceRefs} : {}),
      ...(overlay?.claimRefs ? {claimRefs: overlay.claimRefs} : {}),
      renderedReviewIntent: buildP10RenderedReviewIntent({node,alignment,rhythmPolicy,deliveryProfile:context.deliveryProfile?.profile,overlay,checks,
        treatment:(selectionRegistry.treatments||[]).find(row=>row.id===node.treatmentId)||null,correctionManifest:nodeCorrection}),
    };
    if (!Object.keys(evidence).length) continue;
    // The source map is compile-time evidence, not a renderer parameter. Keep it in the graph's
    // compliance envelope and remove it from the renderer-facing parameter set.
    const treatmentParameters = {...(node.treatmentParameters || {})};
    delete treatmentParameters.catalogSlotBindingSources;
    node.treatmentParameters = {...treatmentParameters, complianceEvidence: evidence};
    node.treatmentParametersHash = renderGraphHash(node.treatmentParameters);
  }
  compiled.renderGraph.graphHash = renderGraphHash(compiled.renderGraph);
  compiled.assetClosure = buildAssetClosure(compiled.renderGraph);
  const numberAudit=validateOnScreenNumbers({renderGraph:compiled.renderGraph,claims:scriptPackage});
  if(!numberAudit.ok){const findings=numberAudit.findings.slice(0,20);throw Object.assign(new Error(`P10 on-screen numbers lack claim support: ${JSON.stringify(findings)}`),{code:"QA_BLOCK",findings});}
  const stillRows=[...new Set([...derivationByCandidate.keys(),...targetByCandidate.keys()])].map(candidateId=>{
    const source=assets.assets.find(row=>row.candidateId===candidateId),layer=layersByAsset[source?.assetId]||derivationByCandidate.get(candidateId)||null,target=targetByCandidate.get(candidateId)||null;
    return {assetId:source?.assetId||candidateId,candidateId,sourceHash:source?.sourceHash||"0".repeat(64),status:layer?.status==="DERIVED"||target?"DERIVED":layer?.status||"FAILED",reasons:layer?.reasons||(targetByCandidate.has(candidateId)&&!target?["subject-not-grounded"]:[]),...(layer?.foregroundFile?{foregroundFile:layer.foregroundFile,foregroundSha256:layer.foregroundSha256,depthFile:layer.depthMap.file,depthSha256:layer.depthMap.sha256,maskConfidence:layer.depthMap.maskConfidence}:{}),...(target?{target}:{}),...(finalAssets.assets.find(row=>row.candidateId===candidateId)?.sourceHash!==source?.sourceHash?{derivativeOf:source?.sourceHash}:{})};
  });
  const stillDerivations={schemaVersion:"StillDerivationSetV1",episodeId:context.episode,runId:context.runId,rows:stillRows};stillDerivations.setHash=renderGraphHash(stillDerivations);
  const treatmentUsage=buildTreatmentUsageRecord({channelId:context.profile.channelId,episodeId:context.episode,runId:context.runId,renderGraph:compiled.renderGraph,catalog:treatmentFitCatalogFor(context)});
  const profile=context.deliveryProfile;if(!profile?.sha256)throw Object.assign(new Error("P10 requires the frozen delivery profile"),{code:"MISSING_FIELD"});
  const audioInput=alignmentBinding.audioInput,narrationPath=audioInput.audioPath;
  if(sha256File(path.resolve(context.root,narrationPath))!==audioInput.audioSha256)throw Object.assign(new Error("P10 retained narration bytes differ from the P02 audio envelope"),{code:"STALE_CHECKPOINT"});
  const base=`build/runtime/pipeline/${context.episode}/runs/${context.runId}/compile${generation?`/g${generation}`:""}`;
  const chapterSet=buildPChapterInputIndex({context,renderGraph:compiled.renderGraph,assetClosure:compiled.assetClosure,alignment,alignmentBinding,deliveryProfile:profile,assetManifest:finalAssets,allocation:boundAllocation,overlays,audio,excerptCredits,syntheticLabels,excerptWindows,chapterDir:`${base}/chapters`});
  const treatmentCategories=Object.fromEntries(registry.treatments.map(row=>[row.id,row.category||row.family||row.kind||""]));
  const densityReport=computeTimelineDensity({episodeId:context.episode,rhythmPlan,allocation:boundAllocation,overlays,renderGraph:compiled.renderGraph,requirements:p03Opportunities,treatmentCategories,policy:rhythmPolicy});
  try{assertTimelineDensity(densityReport);}catch(error){error.densityReport=densityReport;throw error;}
  return {outputs:[{role:"treatment-fallbacks",relativePath:`${base}/treatment_fallbacks.json`,payload:treatmentFallbacks.receipt,schema:"TreatmentFallbackReceiptV1"},{role:"treatment-usage",relativePath:`build/retention/treatment_usage/${context.profile.channelId}/${context.episode}/${context.runId}.json`,payload:treatmentUsage,schema:"TreatmentUsageRecordV1"},{role:"lock",relativePath:`${base}/lock.json`,payload:compiled.lock,schema:"StoryboardLockV2"},{role:"graph",relativePath:`${base}/graph.json`,payload:compiled.renderGraph,schema:"RenderGraphV2"},{role:"density-report",relativePath:`${base}/timeline_density_report.json`,payload:densityReport,schema:"TimelineDensityReportV1"},{role:"closure",relativePath:`${base}/closure.json`,payload:compiled.assetClosure,schema:"AssetClosureV1"},{role:"census",relativePath:`${base}/census.json`,payload:renderCensus,schema:"SelectedMediaCensusV3"},{role:"chapter-input",relativePath:`${base}/chapter_input_index.json`,payload:chapterSet.index,schema:"PChapterInputIndexV1"},...chapterSet.children.map(row=>({role:`chapter-input:${row.payload.chapterId}`,relativePath:`${base}/chapters/${row.payload.chapterId}.json`,payload:row.payload,schema:row.schema})),{role:"retained-audio-binding",relativePath:`${base}/alignment_binding.json`,payload:alignmentBinding,schema:"P02NarrationAlignmentV1"},{role:"media-enhancement",relativePath:`${base}/media_enhancement.json`,payload:enhanced.provenance,schema:"MediaEnhancementV1"},{role:"enhanced-assets",relativePath:`${base}/enhanced_assets.json`,payload:finalAssets,schema:"AssetMaterializationManifestV1"},{role:"still-derivations",relativePath:`${base}/still_derivations.json`,payload:stillDerivations,schema:"StillDerivationSetV1"}],workUnits:[]};
}
/**
 * W515 chapter-scoped entry for the P12 targeted repair. The whole graph is recompiled with exactly the production P10 code (W513 enhancement and
 * W510 moment offsets included) into compile/g<generation>/, then the per-chapter render-dependency hashes are compared with the children the
 * previous P10 receipt published: only chapters whose render inputs really changed may differ, and they must all be among the requested chapters
 * (a repair that reaches an unrelated chapter fails closed instead of silently re-rendering or, worse, not re-rendering it). Every child JSON
 * embeds the new graph hash, so all children are republished; the unchanged ones keep their render bytes and are carried by P11.
 */
export async function recompileP10ForChapters(context,{generation,chapterIds,previousChildren}={}){
  if(!Array.isArray(chapterIds)||!chapterIds.length||!Array.isArray(previousChildren)||!previousChildren.length)throw new TypeError("chapter-scoped P10 recompile needs the affected chapter ids and the previous chapter inputs");
  const produced=await produceP10(context,{generation});
  const next=new Map(produced.outputs.filter(row=>String(row.role).startsWith("chapter-input:")).map(row=>[row.payload.chapterId,row.payload]));
  const before=new Map(previousChildren.map(row=>[row.chapterId,row]));
  if(next.size!==before.size||[...next.keys()].some(id=>!before.has(id)))throw Object.assign(new Error("chapter-scoped P10 recompile changed the chapter set"),{code:"QA_BLOCK"});
  const requested=[...new Set(chapterIds)].sort(),changed=[...next.keys()].filter(id=>chapterRenderDependencyHash(next.get(id))!==chapterRenderDependencyHash(before.get(id))).sort();
  if(!changed.length)throw Object.assign(new Error("chapter-scoped P10 recompile did not change any chapter render input"),{code:"QA_BLOCK"});
  const stray=changed.filter(id=>!requested.includes(id));
  if(stray.length)throw Object.assign(new Error(`chapter-scoped P10 recompile changed render inputs outside the affected chapters: ${stray.join(", ")}`),{code:"QA_BLOCK"});
  return {...produced,changedChapterIds:changed,requestedChapterIds:requested,unchangedChapterIds:[...next.keys()].filter(id=>!changed.includes(id)).sort()};
}
export async function main(argv=process.argv.slice(2)){const result=await runPStage({stageId:"P10",argv,produce:produceP10});return result.status==="COMPLETE"?0:["DEFERRED","BACKOFF"].includes(result.status)?75:1;}
// No top-level await: libraries import helpers from stage entry files (p_stage_gates <- p03/p08/p09/p11, p_delivery_adapters <- p12/p13);
// a pending entry-module evaluation deadlocked any later dynamic import of those libraries (P03 exit 13, 2026-10-11).
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)main().then(code=>{process.exitCode=code;},error=>{console.error(error);process.exitCode=1;});
