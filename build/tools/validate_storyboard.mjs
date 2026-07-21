#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import sharp from "sharp";
import {readJson} from "./lib/files.mjs";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {verifyCensusFresh} from "./lib/census_integrity.mjs";

const ROOT = process.cwd();
verifyGateIntegrity(ROOT);
const file = path.resolve(ROOT, process.argv[2] || "production/SCENES.json");
if (!fs.existsSync(file)) throw new Error(`Storyboard scene graph missing: ${file}`);
const doc = readJson(file);
const routing = readJson(path.join(ROOT, "build", "config", "skill_routing.json"));
const treatmentPolicy = readJson(path.join(ROOT, "build", "config", "image_treatment_policy.json"));
const storyboardPolicy = readJson(path.join(ROOT,"build","config","storyboard_intelligence.json"));
const documentaryProfile = readJson(path.join(ROOT,"build","config","documentary_profile.json"));
const generatedImageProfile = readJson(path.join(ROOT,"build","config","generated_image_profile.json"));
const generatedManifestFile = path.join(ROOT, "assets", "generated", "generated_image_manifest.json");
const generatedManifest = fs.existsSync(generatedManifestFile) ? readJson(generatedManifestFile) : {assets: []};
const historyManifestFile = path.join(ROOT,"assets","history","history_manifest.json");
const historyManifest = fs.existsSync(historyManifestFile) ? readJson(historyManifestFile) : {assets:[]};
const libraryManifestFile = path.join(ROOT,"assets","library","library_manifest.json");
const libraryManifest = fs.existsSync(libraryManifestFile) ? readJson(libraryManifestFile) : {assets:[]};
const censusFile = path.join(ROOT,"build","storyboard","media_census.json");
const census = fs.existsSync(censusFile) ? readJson(censusFile) : null;
const lockFile = path.join(ROOT,"production","storyboard","lock.json");
const required = routing.stages.storyboard;
const errors = [];
const normalize = value => path.normalize(String(value || "")).toLowerCase();
const exists = value => Boolean(value) && fs.existsSync(path.resolve(ROOT, value));
const stillExtensions = new Set([".png", ".jpg", ".jpeg", ".webp", ".avif", ".gif", ".tif", ".tiff", ".svg"]);
const hashFile = value => crypto.createHash("sha256").update(fs.readFileSync(path.resolve(ROOT, value))).digest("hex");
const hashObject = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const substantive = (value,min=20) => typeof value === "string" && value.trim().length >= min;
const revisionPayload = value => ({schemaVersion:value.schemaVersion,episode:value.episode,censusHash:value.censusHash,parentRevisionHash:value.parentRevisionHash,sceneGraphHash:value.sceneGraphHash,authorAgent:value.authorAgent,authorRunId:value.authorRunId,revisionSummary:value.revisionSummary,resolvesFindingIds:value.resolvesFindingIds,skillsInvoked:value.skillsInvoked,scenes:value.scenes});
const reviewPayload = value => ({schemaVersion:value.schemaVersion,episode:value.episode,censusHash:value.censusHash,revisionHash:value.revisionHash,reviewerAgent:value.reviewerAgent,reviewerRunId:value.reviewerRunId,reviewerRole:value.reviewerRole,verdict:value.verdict,sceneVerdicts:value.sceneVerdicts,sequenceVerdict:value.sequenceVerdict,coverageVerdict:value.coverageVerdict,findings:value.findings});

function validateLock() {
  if (!census) { errors.push("media census missing"); return; }
  for (const issue of verifyCensusFresh(ROOT,census)) errors.push(`media census: ${issue}`);
  if (!fs.existsSync(lockFile)) { errors.push("immutable storyboard lock missing; use npm run storyboard:cycle -- --lock"); return; }
  const lock = readJson(lockFile);
  if (lock.episode !== doc.episode || lock.censusHash !== census.censusHash) errors.push("storyboard lock episode/census does not match current production state");
  if (!exists(lock.storyboardFile) || hashFile(lock.storyboardFile) !== lock.storyboardFileSha256 || normalize(lock.storyboardFile) !== normalize(path.relative(ROOT,file))) errors.push("storyboard file is missing, changed, or not the file bound by the lock");
  if (!exists(lock.policyFile) || hashFile(lock.policyFile) !== lock.policyFileSha256 || normalize(lock.policyFile) !== normalize(path.relative(ROOT,path.join(ROOT,"build","config","storyboard_intelligence.json")))) errors.push("storyboard policy changed after lock");
  if (!exists(lock.censusFile) || hashFile(lock.censusFile) !== lock.censusFileSha256) errors.push("media census file changed after lock");
  const revisions = [];
  for (const entry of lock.revisions || []) {
    if (!exists(entry.file) || hashFile(entry.file) !== entry.fileSha256) { errors.push(`locked revision changed or is missing: ${entry.file}`); continue; }
    const revision = readJson(path.resolve(ROOT,entry.file));
    if (revision.sceneGraphHash !== hashObject({skillsInvoked:revision.skillsInvoked,scenes:revision.scenes}) || revision.revisionHash !== entry.revisionHash || revision.revisionHash !== hashObject(revisionPayload(revision))) errors.push(`locked revision or scene-graph hash invalid: ${entry.file}`);
    revisions.push(revision);
  }
  const reviews = [];
  for (const entry of lock.reviews || []) {
    if (!exists(entry.file) || hashFile(entry.file) !== entry.fileSha256) { errors.push(`locked review changed or is missing: ${entry.file}`); continue; }
    const review = readJson(path.resolve(ROOT,entry.file));
    if (review.reviewHash !== entry.reviewHash || review.reviewHash !== hashObject(reviewPayload(review))) errors.push(`locked review hash invalid: ${entry.file}`);
    reviews.push(review);
  }
  const minRevisions = Number(storyboardPolicy.workflow?.minimumDistinctRevisions || 3);
  const minReviews = Number(storyboardPolicy.workflow?.minimumIndependentReviews || 3);
  if (revisions.length < minRevisions || new Set(revisions.map(value => value.revisionHash)).size !== revisions.length) errors.push(`lock requires ${minRevisions} distinct revision hashes`);
  if (new Set(revisions.map(value => value.sceneGraphHash)).size !== revisions.length) errors.push("lock requires distinct scene-graph content for every revision; metadata-only passes are refused");
  if (reviews.length < minReviews) errors.push(`lock requires ${minReviews} independent review artifacts`);
  revisions.forEach((revision,index) => {
    if (index && revision.parentRevisionHash !== revisions[index-1].revisionHash) errors.push(`revision ${index+1} breaks the parent-hash chain`);
    const review = reviews.find(value => value.revisionHash === revision.revisionHash);
    if (!review || review.reviewerRunId === revision.authorRunId || review.reviewerRole !== "independent-storyboard-critic") errors.push(`revision ${index+1} lacks an independent bound review`);
  });
  const finalRevision = revisions.at(-1), finalReview = finalRevision && reviews.find(value => value.revisionHash === finalRevision.revisionHash);
  if (!finalRevision || finalRevision.revisionHash !== lock.finalRevisionHash || JSON.stringify(finalRevision.scenes) !== JSON.stringify(doc.scenes) || JSON.stringify(finalRevision.skillsInvoked) !== JSON.stringify(doc.skillsInvoked)) errors.push("final revision content does not exactly match the compiled storyboard");
  if (!finalReview || finalReview.reviewHash !== lock.finalReviewHash || finalReview.verdict !== "pass" || (finalReview.findings || []).length || (finalReview.sceneVerdicts || []).some(value => value.status !== "pass")) errors.push("final review is not a clean independent pass");
}

validateLock();

function validateTreatment(label, media) {
  const looksLikeStill = media.mediaType === "image" || media.sourceType === "ai-reconstruction" || stillExtensions.has(path.extname(String(media.file || "")).toLowerCase());
  if (!looksLikeStill) return;
  const treatment = treatmentPolicy.treatments?.[media.treatment];
  if (!treatment) {
    errors.push(`${label}: still ${media.file || "entry"} has no approved treatment`);
    return;
  }
  if (String(media.treatmentRationale || "").length < 24) errors.push(`${label}: still treatment requires a substantive rationale`);
  const inputs = media.treatmentInputs || {};
  if (media.treatment === "parallax-2.5d") {
    if (!exists(inputs.foregroundFile) || !exists(inputs.backgroundFile)) errors.push(`${label}: parallax-2.5d requires real foregroundFile and backgroundFile assets`);
  }
  if (media.treatment === "contextual-evidence" && String(inputs.sourceLabel || "").length < 8) errors.push(`${label}: contextual-evidence requires a readable sourceLabel`);
  if (media.treatment === "collage-build") {
    const files = Array.isArray(inputs.files) ? [...new Set(inputs.files.map(normalize))] : [];
    if (files.length < 3 || files.length > 5 || !inputs.files.every(exists)) errors.push(`${label}: collage-build requires 3-5 distinct materialized image files`);
  }
  if (media.treatment === "document-push" && !inputs.targetRegion) errors.push(`${label}: document-push requires targetRegion`);
  if (media.treatment === "map-route" && (!exists(inputs.mapFile || media.file) || !inputs.routeData)) errors.push(`${label}: map-route requires a materialized map and routeData`);
}

for (const skill of required) if (!(doc.skillsInvoked || []).includes(skill)) errors.push(`document skillsInvoked missing ${skill}`);
const primaryShots = [];
const assetUses = new Map();
const allowedFunctions = new Set(Object.keys(storyboardPolicy.shotRangesSec || {}));
for (const [index, scene] of (doc.scenes || []).entries()) {
  const label = scene.id || `scene ${index}`;
  for (const field of storyboardPolicy.requiredSceneFields || []) if (scene[field] === undefined || scene[field] === null) errors.push(`${label}: required field ${field} missing`);
  if (!Number.isFinite(scene.start) || !Number.isFinite(scene.end) || scene.end <= scene.start) errors.push(`${label}: start/end must be a positive timeline interval`);
  if (!allowedFunctions.has(scene.narrativeFunction)) errors.push(`${label}: narrativeFunction must be one of ${[...allowedFunctions].join(", ")}`);
  if (!["low","medium","high"].includes(scene.informationDensity)) errors.push(`${label}: informationDensity must be low, medium, or high`);
  if (!["low","medium","high"].includes(scene.audienceCognitiveLoad)) errors.push(`${label}: audienceCognitiveLoad must be low, medium, or high`);
  if (String(scene.narrativeRole || "").length < 12) errors.push(`${label}: narrativeRole too thin`);
  if (String(scene.concept || "").length < 40) errors.push(`${label}: concept must describe the viewer experience, not a layout`);
  if (String(scene.motionRationale || "").length < 24) errors.push(`${label}: missing substantive motion rationale`);
  if (!Array.isArray(scene.depthLayers) || scene.depthLayers.length < 2) errors.push(`${label}: at least two depth layers required`);
  if (!Array.isArray(scene.media) || !scene.media.length) errors.push(`${label}: no real media/designed-scene asset`);
  for (const media of scene.media || []) {
    if (!['primary','overlay'].includes(media.role)) errors.push(`${label}: every media entry must declare role primary or overlay`);
    if (!Number.isFinite(media.timelineStart) || !Number.isFinite(media.timelineEnd) || media.timelineEnd <= media.timelineStart) errors.push(`${label}: media timelineStart/timelineEnd must form a positive interval`);
    else if (Number.isFinite(scene.start) && (media.timelineStart < scene.start - 0.05 || media.timelineEnd > scene.end + 0.05)) errors.push(`${label}: media interval falls outside its scene`);
    if (media.loop === true) errors.push(`${label}: looping media is forbidden`);
    if (!substantive(media.visualFunction,12)) errors.push(`${label}: media visualFunction must describe its editorial job`);
    if (!media.file && media.sourceType !== "designed-scene") errors.push(`${label}: media entry has no materialized file`);
    if (media.file && !exists(media.file)) errors.push(`${label}: media file missing ${media.file}`);
    if (!media.sourceType) errors.push(`${label}: media sourceType missing`);
    if (media.sourceType === "designed-scene") {
      if (!exists(media.designSpec) || !substantive(media.designRationale,30)) errors.push(`${label}: designed-scene requires a materialized designSpec and substantive designRationale`);
    } else if (media.sourceType !== "ai-reconstruction") {
      const registered = [...(historyManifest.assets||[]),...(libraryManifest.assets||[])].find(asset => asset.name === media.assetName);
      if (!registered) errors.push(`${label}: sourced media ${media.assetName || media.file || "entry"} is absent from the applied history manifest`);
      else {
        if (normalize(registered.file) !== normalize(media.file) || !registered.fileSha256 || !exists(media.file) || registered.fileSha256 !== hashFile(media.file)) errors.push(`${label}: sourced media file/hash drifts from the applied history manifest`);
        if (registered.source === "owned-library") {
          if (!census?.manifestBindings?.some(binding=>normalize(binding.file)===normalize(path.relative(ROOT,libraryManifestFile))&&binding.sha256===hashFile(path.relative(ROOT,libraryManifestFile)))) errors.push(`${label}: owned-library manifest is not bound by the current media census`);
        } else if (registered.candidateBatchHash !== census?.candidateBatch) errors.push(`${label}: sourced media comes from a stale candidate batch`);
        const extension=path.extname(String(registered.file||"")).toLowerCase();
        const actualKind = registered.actualMedia?.kind || (/\.(mp4|mov|webm|m4v)$/i.test(extension)?"video":/\.(mp3|wav|ogg|m4a|flac)$/i.test(extension)?"audio":/\.(png|jpe?g|webp|gif|svg|tiff?)$/i.test(extension)?"image":null);
        if (["video","audio"].includes(actualKind)) {
          const decodedDuration=Number(registered.actualMedia?.duration||registered.creditedExcerpt?.durationSec||0);
          if (!Number.isFinite(media.sourceIn) || !Number.isFinite(media.sourceOut) || media.sourceOut <= media.sourceIn || media.sourceIn < 0 || media.sourceOut > decodedDuration + 0.05) errors.push(`${label}: ${actualKind} requires valid sourceIn/sourceOut inside the decoded duration`);
          if (actualKind === "video" && (!Number.isFinite(registered.actionVisibleFrom) || !Number.isFinite(registered.actionVisibleUntil) || media.sourceIn < registered.actionVisibleFrom - 0.05 || media.sourceOut > registered.actionVisibleUntil + 0.05)) errors.push(`${label}: video edit extends outside the independently verified action interval`);
          if (actualKind === "audio" && (!Number.isFinite(registered.audibleFrom) || !Number.isFinite(registered.audibleUntil) || media.sourceIn < registered.audibleFrom - 0.05 || media.sourceOut > registered.audibleUntil + 0.05 || registered.auditioned !== true)) errors.push(`${label}: audio edit extends outside the auditioned usable interval`);
          if (Number.isFinite(media.timelineStart) && Number.isFinite(media.timelineEnd) && media.sourceOut - media.sourceIn + 0.05 < media.timelineEnd - media.timelineStart) errors.push(`${label}: source interval is too short for the timeline allocation; looping or hidden repetition would be required`);
        }
        if (registered.creditedExcerpt) {
          if (media.treatmentClass!=="credited-commentary-excerpt"||media.sourceCredit?.text!==registered.creditText||media.sourceCredit?.position!==registered.creditPosition||media.sourceCredit?.entireExcerpt!==true) errors.push(`${label}: credited excerpt requires its registered source label for the entire excerpt`);
          if(media.sourceAudio!== (registered.creditedExcerpt.sourceAudioRetained===true?"retained":"muted"))errors.push(`${label}: credited excerpt source-audio mode drifts from registration`);
        } else if(media.treatmentClass==="credited-commentary-excerpt")errors.push(`${label}: credited-commentary treatment has no registered excerpt provenance`);
      }
    }
    validateTreatment(label, media);
    if (media.sourceType === "ai-reconstruction") {
      if (generatedImageProfile.disclosure?.required && scene.aiDisclosure !== "Recreated with AI") errors.push(`${label}: generated reconstruction must declare exact Recreated with AI disclosure`);
      if (media.modelFamily !== "gpt-image-2") errors.push(`${label}: generated reconstruction must declare modelFamily gpt-image-2`);
      const approvedProviders = Object.values(generatedImageProfile.routes || {}).map(route => route.provider);
      if (!approvedProviders.includes(media.provider)) errors.push(`${label}: generated reconstruction provider is not an approved GPT Image 2 route`);
      if (!generatedImageProfile.routes?.[media.generationRoute]) errors.push(`${label}: generated reconstruction generationRoute is invalid`);
      if (!exists(media.promptPacket)) errors.push(`${label}: generated reconstruction promptPacket is missing`);
      const registered = generatedManifest.assets.find(asset =>
        asset.episode === doc.episode &&
        asset.beatId === scene.beatId &&
        normalize(asset.file) === normalize(media.file)
      );
      if (!registered) errors.push(`${label}: generated reconstruction is not registered for this episode/beat/file`);
      else {
        if (registered.modelFamily !== media.modelFamily || registered.provider !== media.provider || registered.generationRoute !== media.generationRoute) errors.push(`${label}: storyboard generated-image route drifts from its manifest`);
        if (normalize(registered.promptPacket) !== normalize(media.promptPacket)) errors.push(`${label}: storyboard promptPacket drifts from its manifest`);
        if (!registered.fileSha256 || registered.fileSha256 !== hashFile(media.file)) errors.push(`${label}: generated reconstruction file hash is missing or changed after registration`);
        if (!registered.promptPacketSha256 || registered.promptPacketSha256 !== hashFile(media.promptPacket)) errors.push(`${label}: prompt packet hash is missing or changed after registration`);
        try {
          const metadata = await sharp(path.resolve(ROOT, media.file)).metadata();
          const minimumLongEdge = Number(generatedImageProfile.target?.minimumLongEdge || 1600);
          if (!["png", "jpeg", "webp"].includes(metadata.format) || Math.max(metadata.width || 0, metadata.height || 0) < minimumLongEdge || Math.abs((metadata.width || 0) / (metadata.height || 1) - 16 / 9) > 0.03) errors.push(`${label}: generated reconstruction is not a valid high-quality 16:9 raster at the configured visibility floor`);
        } catch (error) { errors.push(`${label}: generated reconstruction cannot be decoded (${error.message})`); }
        if (generatedImageProfile.disclosure?.required && (registered.disclosure !== "Recreated with AI" || registered.disclosureDuration !== "entire beat")) errors.push(`${label}: generated-image manifest lacks exact full-beat disclosure`);
        if (registered.status !== "approved" || !registered.producerRunId || !registered.reviewerRunId || registered.producerRunId === registered.reviewerRunId) errors.push(`${label}: generated reconstruction lacks the separate registration/review stage attestation`);
        const generatedScores=registered.relevance?.scorecard;
        for (const [dimension,floor] of [["semantic",8],["audienceFit",7],["editability",7],["quality",7]]) { const score=Number(generatedScores?.[dimension]); if (!Number.isFinite(score) || score < floor || score > 10) errors.push(`${label}: generated reconstruction ${dimension} must be ${floor}-10`); }
        if (!substantive(registered.verifiedContent,20) || !substantive(registered.relevance?.reason,30)) errors.push(`${label}: generated reconstruction lacks substantive verified content/relevance evidence`);
      }
    }
    if (media.role === "primary" && Number.isFinite(media.timelineStart) && Number.isFinite(media.timelineEnd)) {
      const duration = media.timelineEnd - media.timelineStart;
      const range = storyboardPolicy.shotRangesSec?.[scene.narrativeFunction];
      const factor = Number(storyboardPolicy.densityAdjustment?.[scene.informationDensity] || 1);
      if (range && (duration < Math.max(Number(storyboardPolicy.timeline?.minimumShotSec || 1.5),range[0] * factor) - 0.05 || duration > range[1] * factor + 0.05)) errors.push(`${label}: primary shot ${duration.toFixed(2)}s violates the ${scene.narrativeFunction}/${scene.informationDensity} pacing range`);
      primaryShots.push({sceneId:label,start:media.timelineStart,end:media.timelineEnd,visualType:media.visualType || media.sourceType,file:media.file || `designed:${media.designSpec}`,media});
      if (media.file) {
        const key = normalize(media.file);
        if (!assetUses.has(key)) assetUses.set(key,[]);
        assetUses.get(key).push({sceneId:label,start:media.timelineStart,end:media.timelineEnd,media});
      }
    }
  }
  const primary = (scene.media || []).filter(media => media.role === "primary" && Number.isFinite(media.timelineStart) && Number.isFinite(media.timelineEnd)).sort((a,b)=>a.timelineStart-b.timelineStart);
  let cursor = scene.start;
  for (const media of primary) {
    if (media.timelineStart > cursor + Number(storyboardPolicy.timeline?.continuityToleranceSec || 0.05)) errors.push(`${label}: uncovered primary-visual gap from ${cursor.toFixed(2)}s to ${media.timelineStart.toFixed(2)}s`);
    cursor = Math.max(cursor,media.timelineEnd);
  }
  if (!primary.length || cursor < scene.end - Number(storyboardPolicy.timeline?.continuityToleranceSec || 0.05)) errors.push(`${label}: primary visuals do not cover the full scene timeline`);
  const allocationMode = scene.allocationMode;
  if (!["sourced","generated-fallback","designed-fallback","designed-first"].includes(allocationMode)) errors.push(`${label}: allocationMode is invalid`);
  const allocation = census?.allocations?.find(value => value.allocationId === scene.censusAllocationId && value.beatId === scene.beatId),terminalOutcome=allocation?.rungs?.at(-1)?.outcome;
  if (!allocation || allocation.status !== "ready") errors.push(`${label}: no ready media-census allocation matches censusAllocationId/beatId`);
  else if (allocationMode === "designed-first") {
    if (terminalOutcome !== "designed-selected" || !primary.length || primary.some(media => media.sourceType !== "designed-scene") || !substantive(scene.designedRationale,40)) errors.push(`${label}: designed-first requires a census-bound designed terminal, only designed primary media, and a substantive planned-takeover rationale`);
  } else if (allocationMode === "sourced") {
    if (!["selected","owned-selected"].includes(terminalOutcome) || !primary.some(media => media.assetName === allocation.terminalItem)) errors.push(`${label}: sourced allocation does not use the census-selected API or owned-library asset`);
  } else if (allocationMode === "generated-fallback") {
    if (terminalOutcome !== "generated-selected" || primary.some(media => media.sourceType !== "ai-reconstruction")) errors.push(`${label}: generated fallback is not backed by a completed generated terminal census chain`);
  } else if (allocationMode === "designed-fallback") {
    if (terminalOutcome !== "designed-selected" || primary.some(media => media.sourceType !== "designed-scene")) errors.push(`${label}: designed fallback is not backed by a completed designed terminal census chain`);
  }
  if (!scene.transition || !substantive(scene.transition.rationale,20) || !scene.transition.type) errors.push(`${label}: transition requires type and substantive narrative rationale`);
}
const orderedScenes = [...(doc.scenes || [])].sort((a,b)=>(a.start || 0)-(b.start || 0));
const tolerance = Number(storyboardPolicy.timeline?.continuityToleranceSec || 0.05);
if (orderedScenes.length && Math.abs(Number(orderedScenes[0].start || 0)) > tolerance) errors.push("storyboard timeline must start at 0 seconds");
for (let index=1; index<orderedScenes.length; index++) {
  const previous = orderedScenes[index-1], current = orderedScenes[index];
  if (Number.isFinite(previous.end) && Number.isFinite(current.start) && Math.abs(current.start - previous.end) > tolerance) errors.push(`scene timeline discontinuity between ${previous.id} and ${current.id}`);
}
const runtime = Number(orderedScenes.at(-1)?.end || 0);

for (const [asset,uses] of assetUses) {
  uses.sort((a,b)=>a.start-b.start);
  if (uses.length > Number(storyboardPolicy.timeline?.callbackReuseMax || 2)) errors.push(`asset ${asset} exceeds callback reuse maximum`);
  if (uses.length > Number(storyboardPolicy.timeline?.sameAssetReuseMax || 1)) {
    for (let index=1; index<uses.length; index++) {
      const prior = uses[index-1], current = uses[index];
      if (current.media.reusePurpose !== "callback" || !substantive(current.media.callbackRationale,30)) errors.push(`${current.sceneId}: repeated asset requires reusePurpose callback and substantive callbackRationale`);
      if (current.start - prior.end < Number(storyboardPolicy.timeline?.callbackMinimumSeparationSec || 60)) errors.push(`${current.sceneId}: callback reuse is too close to the prior use`);
    }
  }
}

const orderedShots = [...primaryShots].sort((a,b)=>a.start-b.start);
let runType = null, runLength = 0;
for (const shot of orderedShots) {
  if (!substantive(shot.visualType,3)) errors.push(`${shot.sceneId}: primary media requires visualType`);
  runLength = shot.visualType === runType ? runLength + 1 : 1;
  runType = shot.visualType;
  if (runLength > Number(storyboardPolicy.timeline?.sameVisualTypeConsecutiveMax || 3)) errors.push(`${shot.sceneId}: more than ${storyboardPolicy.timeline.sameVisualTypeConsecutiveMax} consecutive ${shot.visualType} shots`);
}
const runtimeByType = new Map();
for (const shot of orderedShots) runtimeByType.set(shot.visualType,(runtimeByType.get(shot.visualType) || 0) + shot.end - shot.start);
for (const [visualType,duration] of runtimeByType) if (runtime > 0 && duration / runtime > Number(storyboardPolicy.timeline?.sameVisualTypeRuntimeShareMax || 0.45) + 0.001) errors.push(`visual type ${visualType} occupies ${(duration/runtime*100).toFixed(1)}% of runtime, above the mix ceiling`);

if (orderedScenes.length) {
  const coldOpenScenes = orderedScenes.filter((scene,index) => index === 0 || orderedScenes.slice(0,index).every(value => value.narrativeFunction === "cold-open")).filter(scene => scene.narrativeFunction === "cold-open");
  const coldOpenEnd = coldOpenScenes.at(-1)?.end || 0;
  if (orderedScenes[0].narrativeFunction !== "cold-open" || coldOpenEnd > Number(documentaryProfile.structure?.coldOpenMaxSec || 20) + tolerance) errors.push("cold open must lead the episode and finish within the configured maximum");
  const payoff = orderedScenes.find(scene => scene.payoff === true);
  if (!payoff || payoff.start > Number(documentaryProfile.structure?.firstRankedItemMaxSec || 90) + tolerance) errors.push("the first concrete ranked-item payoff must be marked within the configured opening window");
  const reHookFractions = documentaryProfile.structure?.reHookFractions || [0.4,0.75];
  for (const [index,fraction] of reHookFractions.entries()) {
    const scene = orderedScenes.find(value => Number(value.reHook) === index + 1);
    const allowance = runtime * 0.06;
    if (!scene || Math.abs(scene.start - runtime * Number(fraction)) > allowance) errors.push(`re-hook ${index + 1} must be marked within 6% of runtime around ${(Number(fraction)*100).toFixed(0)}%`);
  }
  const safePickStart = orderedScenes.find(scene => scene.safePickStart === true);
  if (!safePickStart || safePickStart.start < runtime * 0.7 || safePickStart.start > runtime * 0.85) errors.push("the safer-pick section must start between 70% and 85% of runtime");
  if (orderedScenes.at(-1)?.outroResolution !== true || !substantive(orderedScenes.at(-1)?.resolutionRationale,40)) errors.push("final scene must deliver the memorable shelf rule and resolve the opening promise with a substantive rationale");
}

const fiveMinuteUnits = runtime / 300;
const heroCount = (doc.scenes || []).filter(scene => scene.heroMoment === true).length;
const heroMin = Math.max(1,Math.floor(fiveMinuteUnits * Number(storyboardPolicy.timeline?.heroMomentsPerFiveMinutes?.min || 1)));
const heroMax = Math.max(heroMin,Math.ceil(fiveMinuteUnits * Number(storyboardPolicy.timeline?.heroMomentsPerFiveMinutes?.max || 4)));
if (heroCount < heroMin || heroCount > heroMax) errors.push(`hero moments ${heroCount} outside runtime-adjusted ${heroMin}-${heroMax}`);
const categoryMap = {
  brandedFullScreenTakeovers:"branded-takeover",
  rankedItemCards:"rank-card",
  labelOrEvidenceDetails:"label-evidence",
  comparisonCards:"comparison-card",
  motionGraphicExplainers:"motion-graphic-explainer",
  collageBuilds:"collage-build"
};
for (const [profileKey,category] of Object.entries(categoryMap)) {
  const range = documentaryProfile.perFiveMinutes?.[profileKey];
  if (!range) continue;
  const count = (doc.scenes || []).filter(scene => scene.designedCategory === category).length;
  const min = Math.floor(fiveMinuteUnits * range.min), max = Math.max(min,Math.ceil(fiveMinuteUnits * range.max));
  if (count < min || count > max) errors.push(`${category} count ${count} outside runtime-adjusted ${min}-${max}`);
}
const interruptCount = (doc.scenes || []).filter(scene => scene.patternInterrupt === true).length;
const interruptRange = documentaryProfile.perFiveMinutes?.patternInterrupts;
if (interruptRange) {
  const min = Math.floor(fiveMinuteUnits * interruptRange.min), max = Math.max(min,Math.ceil(fiveMinuteUnits * interruptRange.max));
  if (interruptCount < min || interruptCount > max) errors.push(`pattern interrupt count ${interruptCount} outside runtime-adjusted ${min}-${max}`);
}
if (!(doc.scenes || []).length) errors.push("scenes[] empty");
if (errors.length) throw new Error(`STORYBOARD FAIL:\n- ${errors.join("\n- ")}`);
console.log(`STORYBOARD PASS: ${doc.scenes.length} scenes, mandatory skill, treatment, media, and generated-image review contracts verified.`);
