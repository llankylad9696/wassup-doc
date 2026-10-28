#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {FIXTURE_RANGE_LABEL, assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {trackOverlay} from "./tracking_worker.mjs";
import {resolveOverlays as resolveOverlaysWithRhythm, validateOverlayResolution, pendingShotRows, rebindOverlayResolution, bindMergedOverlayInputs, mergedOverlayResolutionId} from "./p07_overlay_resolution.mjs";
import {renderGraphHash} from "./lib/render_graph.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
import {loadEditRhythmPolicy} from "./lib/edit_rhythm.mjs";

const episodeId = assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-").at(-1), "build overlay test fixtures");
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const loadedRhythmPolicy = loadEditRhythmPolicy(process.cwd()).policy;
const fixtureRhythmPolicy = {...loadedRhythmPolicy, rest: {...loadedRhythmPolicy.rest, heavyIntensityThreshold: 2},
  treatments: {...loadedRhythmPolicy.treatments, graphicCategories: [], heavyCategories: [], textTreatmentPatterns: [], animatedTreatmentPatterns: []}};
const fixtureRhythmPlan = args => {
  const ids = [...new Set([...(args.baseAllocation?.beats || []).map(row => row.beatId), ...(args.pendingShots || []).map(row => row.beatId)].filter(Boolean))];
  const endMs = Math.max(1, ...(args.baseAllocation?.beats || []).map(row => row.wordEndMs), ...(args.pendingShots || []).map(row => row.wordEndMs));
  return {schemaVersion: "EditRhythmPlanV1", heroBeatIds: ids, sections: [{sectionId: "fixture", startMs: 0, endMs,
    heroBeatIds: ids, graphicsBudget: {overlaysPerMinute: 1000, signatureTreatmentsPerSection: 1000},
    intensityCurve: ids.map(beatId => ({beatId, intensity: 0})), restWindows: []}]};
};
const resolveOverlays = args => resolveOverlaysWithRhythm({rhythmPlan: args.rhythmPlan || fixtureRhythmPlan(args), rhythmPolicy: args.rhythmPolicy || fixtureRhythmPolicy, ...args});
const root = makeTestTempDir("p07-overlay-");
const mediaPath = path.join(root, "reviewed-source.bin");
fs.writeFileSync(mediaPath, "synthetic reviewed source for overlay tracking");

const receipt = {provider: "claude-local", model: "claude-opus-5-5", requestId: "base-request", budgetReservationId: "base-budget", decisionHash: sha("base-allocation")};
const baseAllocation = {
  schemaVersion: "StoryboardAllocationV1", episodeId, allocationId: "allocation-fixture",
  beats: [
    {beatId: "beat-1", wordStartMs: 0, wordEndMs: 1500, candidateId: "candidate-1", treatmentId: "base-treatment", opportunityIds: ["op-1"], rationale: "fixture", fallbackChain: [], parameterOptions: [], opusDecisionReceipt: receipt},
    {beatId: "beat-2", wordStartMs: 1500, wordEndMs: 2800, candidateId: "candidate-2", treatmentId: "base-treatment", opportunityIds: ["op-2"], rationale: "fixture", fallbackChain: [], parameterOptions: [], opusDecisionReceipt: receipt},
  ], opusDecisionReceipt: receipt,
};
const wordAlignment = {
  artifactType: "NarrationAlignmentV1", schemaVersion: "1.0.0",
  audio: {sha256: sha("fixture-audio"), durationMs: 4000, sampleRateHz: 48000},
  words: [
    {wordId: "w-000001", text: "Ada", startMs: 0, endMs: 700, confidence: 1},
    {wordId: "w-000002", text: "Lovelace", startMs: 700, endMs: 1500, confidence: 1},
    {wordId: "w-000003", text: "worked", startMs: 1500, endMs: 2100, confidence: 1},
    {wordId: "w-000004", text: "here", startMs: 2100, endMs: 2800, confidence: 1},
    {wordId: "w-000005", text: "after", startMs: 2800, endMs: 3500, confidence: 1},
  ],
  chapters: [{chapterId: "chapter-1", startMs: 0, endMs: 3500, startWordId: "w-000001", endWordId: "w-000005"}],
  provenance: {source: "S05", retained: true, sourceArtifactPath: `videos/${episodeId}/build/transcript/audio.json`, sourceArtifactHash: sha("fixture-source-audio"), adapter: "narration-alignment-v1", adapterVersion: "1.0.0", engineCommit: "a".repeat(40), inputFingerprint: sha("fixture-fingerprint")},
};
const transform = {sourceToRender: {cropX: .1, cropY: .1, cropW: .8, cropH: .8}, timeScale: 2, timeOffsetSec: 1};
const anchor = {bbox: {x: .2, y: .2, w: .2, h: .2}, startSec: 1, endSec: 3};
const trackingResult = trackOverlay({
  media: {file: mediaPath}, transform, anchor,
  tracker: () => ({algorithm: "fixture-track-v1", cacheKey: sha("fixture-cache"), lostFraction: 0,
    keyframes: [
      {t: 1, x: .2, y: .2, w: .2, h: .2, confidence: .9},
      {t: 2, x: .3, y: .3, w: .2, h: .2, confidence: .8},
      {t: 3, x: .4, y: .4, w: .2, h: .2, confidence: .9},
    ], provenance: {opencv: "fixture"}}),
});
assert.deepEqual(trackingResult.keyframes[0], {t: 0, x: .125, y: .125, w: .25, h: .25, confidence: .9}, "tracking coordinates are mapped into render space");

const trackedOption = {optionId: "option-tracked", beatId: "beat-1", selectedCandidateId: "candidate-1", treatmentId: "tracked-annotation", kind: "tracked-tag", requiresTracking: true, startWordId: "w-000001", endWordId: "w-000002", cooldownGroup: "focus", media: mediaPath, transform, anchor, trackingResult};
const lowerThirdOption = {optionId: "option-lower-third", requirementId: "op-lower-third", sourceRef: "source-v1-lower-third", sourceContentSha256: sha("lower-third-source"), pairViewSha256: sha("lower-third-preview"),
  rightsRef: "rights-lower-third", materializationRef: "materialization-lower-third", checkRef: "check-lower-third", beatId: "beat-2", selectedCandidateId: "candidate-2", treatmentId: "lower-third", kind: "lower-third", requiresTracking: false,
  startWordId: "w-000003", endWordId: "w-000004", cooldownGroup: "identity", entityId: "entity-ada"};
const clientFor = (decision, onRequest = () => {}) => async request => { onRequest(request); return {text: JSON.stringify(decision), authoredBy: {provider: "claude-local", model: "claude-opus-5-5", requestId: request.requestId}, routeProvenance: {routeId: "claude-local/claude-opus-5-5"}}; };
let overlayRoute;
const valid = await resolveOverlays({baseAllocation, options: [trackedOption, lowerThirdOption], wordAlignment, opusClient: clientFor({selectedOptionIds: ["option-lower-third", "option-tracked"]}, request => {overlayRoute=request;})});
assert.deepEqual([overlayRoute.task,overlayRoute.provider,overlayRoute.model,overlayRoute.reasoningEffort],["p07-overlay-resolution","claude-local","claude-opus-5-5","high"]);
assert.equal(valid.episodeId, episodeId);
assert.equal(valid.overlays.length, 2);
assert.equal(valid.overlays[0].optionId, "option-lower-third", "output order is deterministic by option ID");
assert.equal(valid.overlays[0].sourceRef, lowerThirdOption.sourceRef, "the selected overlay keeps its checked P06 source reference");
assert.equal(valid.overlays[0].sourceContentSha256, lowerThirdOption.sourceContentSha256, "the selected overlay keeps its checked media hash");
assert.ok(valid.overlays[0].evidenceRefs.includes("protected-region:caption-safe-area"), "P07 binds the profile caption area as a protected region for rendered clearance");
assert.equal(valid.overlays[1].sourceMediaHash, trackingResult.sourceMediaHash);
assert.equal(valid.overlays[1].trackerVersion, trackingResult.trackerVersion);
assert.ok(valid.overlays[1].evidenceRefs.includes(`protected-region:subject:${trackingResult.sourceMediaHash}`), "tracked overlays bind their checked subject region for rendered clearance");
assert.equal(valid.overlays[1].density, 1);
assert.equal(validateOverlayResolution(valid, {baseAllocation, options: [trackedOption, lowerThirdOption], wordAlignment}).valid, true);
const optionText=JSON.stringify({selectedOptionIds:["option-lower-third"]}),time0="2026-10-04T00:00:00.000Z",time1="2026-10-04T00:00:01.000Z",hashPref=value=>`sha256:${crypto.createHash("sha256").update(value).digest("hex")}`,optionEvidence={schemaVersion:"PEditorialRouteEvidenceV1",taskName:"p07-overlay-resolution",stageId:"P07",runId:`run-v1-${"a".repeat(64)}`,policyHash:hashPref("frozen-policy"),logicalUnitId:hashPref("overlay-unit"),executionHash:hashPref("overlay-execution"),configuredModels:["gpt-6-astra","gpt-6-sol"],selectedModel:"gpt-6-astra",provider:"codex-subscription",transport:"codex-exec",accountId:"codex-a",reasoningEffort:"high",returnedModel:"gpt-6-astra",modelEvidence:"provider-response",identitySource:"provider",sessionId:"codex-session",requestId:"overlay-request",responseId:"overlay-response",providerRequestId:null,providerResponseId:null,budgetReservationId:"overlay-budget",promptHash:hashPref("overlay-prompt"),responseHash:hashPref(optionText),usage:{available:false},startedAt:time0,completedAt:time1,attempts:[{attemptId:"overlay-attempt",provider:"codex-subscription",transport:"codex-exec",model:"gpt-6-astra",accountId:"codex-a",status:"completed",code:null,nextEligibleAt:null,requestId:"overlay-request",responseId:"overlay-response",usage:{available:false},startedAt:time0,completedAt:time1}]};
let productionRequest;const productionClient={managedEditorialBudget:true,editorialPolicyHash:optionEvidence.policyHash,complete:async request=>{productionRequest=request;return {text:optionText,provider:"codex-subscription",model:"gpt-6-astra",requestId:"overlay-request",budgetReservationId:"overlay-budget",routeEvidence:optionEvidence};}};
const optionOverlay=await resolveOverlays({baseAllocation,options:[trackedOption,lowerThirdOption],wordAlignment,opusClient:productionClient});assert.equal(Object.hasOwn(productionRequest,"provider"),false);assert.equal(Object.hasOwn(productionRequest,"model"),false);assert.equal(optionOverlay.opusDecisionReceipt.model,"gpt-6-astra");assert.equal(optionOverlay.opusDecisionReceipt.routeEvidence.executionHash,optionEvidence.executionHash);assert.equal(optionOverlay.overlays.length,1,"the Astra overlay decision preserves the fixed base allocation and selects only its enumerated overlay");
const arbitraryTrackingField = structuredClone(valid);
arbitraryTrackingField.overlays[1].trackingResult.unregisteredValue = "fabricated";
assert.equal(validateOverlayResolution(arbitraryTrackingField, {baseAllocation, options: [trackedOption, lowerThirdOption], wordAlignment}).valid, false, "tracking evidence rejects arbitrary fields");

const staleBase = structuredClone(baseAllocation);
staleBase.allocationId = "changed-allocation";
assert.equal(validateOverlayResolution(valid, {baseAllocation: staleBase, options: [trackedOption, lowerThirdOption], wordAlignment}).valid, false, "a changed base allocation invalidates the overlay resolution");
const staleWords = structuredClone(wordAlignment);
staleWords.words[0].text = "Grace";
assert.equal(validateOverlayResolution(valid, {baseAllocation, options: [trackedOption, lowerThirdOption], wordAlignment: staleWords}).valid, false, "changed narration invalidates the overlay resolution");

await assert.rejects(resolveOverlays({baseAllocation, options: [trackedOption], wordAlignment, opusClient: clientFor({selectedOptionIds: ["invented-option"]})}), /fabricated unknown option ID/);
await assert.rejects(resolveOverlays({baseAllocation, options: [{...trackedOption, transform: {...transform, timeScale: 1}}], wordAlignment, opusClient: clientFor({selectedOptionIds: ["option-tracked"]})}), /tracking cache key|transform mismatch/);
const lostTracking = {...trackingResult, keyframes: trackingResult.keyframes.map(row => ({...row, confidence: .2})), confidence: .2, coverage: 1};
await assert.rejects(resolveOverlays({baseAllocation, options: [{...trackedOption, trackingResult: lostTracking}], wordAlignment, opusClient: clientFor({selectedOptionIds: ["option-tracked"]})}), /tracking result rejected/);
const lowCoverage = {...trackingResult, keyframes: trackingResult.keyframes.map((row, index) => index === 0 ? {...row, confidence: .2, lost: true} : row), confidence: .85, coverage: .666667, lostFraction: .333333};
await assert.rejects(resolveOverlays({baseAllocation, options: [{...trackedOption, trackingResult: lowCoverage}], wordAlignment, opusClient: clientFor({selectedOptionIds: ["option-tracked"]})}), /tracking coverage .* below/);

const labelOption = (optionId, startWordId, endWordId, cooldownGroup = optionId, beatId = "beat-1", selectedCandidateId = "candidate-1") => ({optionId, beatId, selectedCandidateId, treatmentId: "label", kind: "label", requiresTracking: false, startWordId, endWordId, cooldownGroup});
const densityOptions = [labelOption("label-a", "w-000001", "w-000002"), labelOption("label-b", "w-000001", "w-000002"), labelOption("label-c", "w-000001", "w-000002")];
await assert.rejects(resolveOverlays({baseAllocation, options: densityOptions, wordAlignment, opusClient: clientFor({selectedOptionIds: densityOptions.map(row => row.optionId)})}), /density exceeds/);
const cooldownOptions = [labelOption("cool-a", "w-000003", "w-000004", "same-group", "beat-2", "candidate-2"), labelOption("cool-b", "w-000004", "w-000004", "same-group", "beat-2", "candidate-2")];
await assert.rejects(resolveOverlays({baseAllocation, options: cooldownOptions, wordAlignment, opusClient: clientFor({selectedOptionIds: cooldownOptions.map(row => row.optionId)})}), /cooldown group same-group violates/);
const unreadable = {...lowerThirdOption, startWordId: "w-000004", endWordId: "w-000004"};
await assert.rejects(resolveOverlays({baseAllocation, options: [unreadable], wordAlignment, opusClient: clientFor({selectedOptionIds: [unreadable.optionId]})}), /minimum readable word duration/);

// An overlay on a ladder-pending shot (P06 found no base footage yet) is decided in P07 on the pending shot's span, then P08 rebinds it to the filled row.
const lineage = {requirementId: "op-2-chart", sourceRef: "source-v1-fixture-chart", sourceContentSha256: sha("chart"), pairViewSha256: sha("chart-pair"), rightsRef: "rights-fixture", materializationRef: "materialization-fixture", checkRef: "check-fixture"};
const pendingBase = {...structuredClone(baseAllocation), beats: [structuredClone(baseAllocation.beats[0])]};
const chartOption = {...lowerThirdOption, ...lineage, optionId: "option-chart", selectedCandidateId: "chart-candidate", treatmentId: "animated-bar-chart", kind: "chart"};
const pendingShots = pendingShotRows({requirements: [{opportunityId: "op-2", beatId: "beat-2", sourceSpan: {wordIds: ["w-000003", "w-000004"]}}, {opportunityId: "op-2-chart", beatId: "beat-2", kind: "overlay", sourceSpan: {wordIds: ["w-000003", "w-000004"]}}], ladderPending: [{opportunityId: "op-2"}, {opportunityId: "op-2-chart"}], wordAlignment, isOverlayRequirement: row => row.kind === "overlay"});
assert.deepEqual(pendingShots, [{beatId: "beat-2", opportunityId: "op-2", wordStartMs: 1500, wordEndMs: 2800, pending: true}], "only the pending base shot becomes a pending row");
await assert.rejects(resolveOverlays({baseAllocation: pendingBase, options: [chartOption], wordAlignment, opusClient: clientFor({selectedOptionIds: ["option-chart"]})}), /outside the fixed base allocation/, "without the pending shot the option has no row");
let pendingRequest;
const onPending = await resolveOverlays({baseAllocation: pendingBase, options: [chartOption], wordAlignment, pendingShots, opusClient: clientFor({selectedOptionIds: ["option-chart"]}, request => {pendingRequest = request;})});
assert.deepEqual(JSON.parse(pendingRequest.userText).pendingShots, pendingShots, "the editor sees which shots are still pending");
assert.match(pendingRequest.systemText, /pendingShots/);
assert.equal(validateOverlayResolution(onPending, {baseAllocation: pendingBase, options: [chartOption], wordAlignment, pendingShots}).valid, true);
assert.equal(validateOverlayResolution(onPending, {baseAllocation: pendingBase, options: [chartOption], wordAlignment}).valid, false);
const noLineageOption = {...lowerThirdOption, optionId: "option-no-lineage", requirementId: undefined, sourceRef: undefined, sourceContentSha256: undefined, pairViewSha256: undefined,
  rightsRef: undefined, materializationRef: undefined, checkRef: undefined};
await assert.rejects(resolveOverlays({baseAllocation: pendingBase, options: [noLineageOption], wordAlignment, pendingShots, opusClient: clientFor({selectedOptionIds: []})}), /ladder-pending shot op-2 needs its own checked source/);
await assert.rejects(resolveOverlays({baseAllocation: pendingBase, options: [{...trackedOption, ...lineage, beatId: "beat-2", startWordId: "w-000003", endWordId: "w-000004"}], wordAlignment, pendingShots, opusClient: clientFor({selectedOptionIds: []})}), /ladder-pending shot op-2 needs its own checked source and no base tracking/);
await assert.rejects(resolveOverlays({baseAllocation, options: [chartOption], wordAlignment, pendingShots, opusClient: clientFor({selectedOptionIds: []})}), /overlaps an allocated base row/, "a pending row never shadows an allocated row");
const filled = {...pendingBase, allocationId: "allocation-filled", beats: [...pendingBase.beats, {...structuredClone(baseAllocation.beats[1]), candidateId: "ladder-candidate"}]};
const rebound = rebindOverlayResolution(onPending, {fromAllocation: pendingBase, toAllocation: filled});
assert.equal(rebound.baseAllocationHash, renderGraphHash(filled), "rebound hash matches the P10 render-graph allocation check");
assert.deepEqual(rebound.overlays, onPending.overlays);
assert.throws(() => rebindOverlayResolution(onPending, {fromAllocation: pendingBase, toAllocation: pendingBase}), /has no base row/, "an unfilled pending shot cannot carry its overlay forward");
assert.throws(() => rebindOverlayResolution(onPending, {fromAllocation: filled, toAllocation: filled}), /not bound to the allocation/);

// A merged multi-chapter resolution: each part's decision hash covers only its own selection.
const partA = await resolveOverlays({baseAllocation, options: [lowerThirdOption], wordAlignment, opusClient: clientFor({selectedOptionIds: ["option-lower-third"]})});
const labelX = labelOption("label-x", "w-000001", "w-000002");
const partB = await resolveOverlays({baseAllocation, options: [labelX], wordAlignment, opusClient: clientFor({selectedOptionIds: ["label-x"]})});
const mergedOptions = [labelX, lowerThirdOption];
const parts = [["chapter-a", partA], ["chapter-b", partB]].map(([chapterId, part]) => ({chapterId, resolutionId: part.resolutionId, opusDecisionReceipt: part.opusDecisionReceipt, selectedOptionIds: part.overlays.map(row => row.optionId).sort()}));
const merged = bindMergedOverlayInputs({...partA, resolutionId: mergedOverlayResolutionId(parts.map(row => row.resolutionId)), overlays: [...partA.overlays, ...partB.overlays].sort((a, b) => a.optionId.localeCompare(b.optionId)), partResolutions: parts}, {baseAllocation, wordAlignment});
assert.deepEqual(validateOverlayResolution(merged, {baseAllocation, options: mergedOptions, wordAlignment}), {valid: true, errors: []}, "a merged resolution with selections in several chapters validates");
const swapped = structuredClone(merged);
[swapped.partResolutions[0].selectedOptionIds, swapped.partResolutions[1].selectedOptionIds] = [swapped.partResolutions[1].selectedOptionIds, swapped.partResolutions[0].selectedOptionIds];
assert.equal(validateOverlayResolution(swapped, {baseAllocation, options: mergedOptions, wordAlignment}).valid, false, "part selections must match their own decision receipts");
const dropped = structuredClone(merged);
dropped.overlays = dropped.overlays.slice(1);
assert.equal(validateOverlayResolution(dropped, {baseAllocation, options: mergedOptions, wordAlignment}).valid, false, "parts must partition the merged overlays");

removeTempDirSafe(root);
console.log("test_p07_overlay: PASS (fixed base, exact word alignment, render-space tracking, fabricated choice refusal, density, cooldown, readability, pending shots + rebind, merged part receipts)");
