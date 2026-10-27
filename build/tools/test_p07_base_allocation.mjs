#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {FIXTURE_RANGE_LABEL, assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {allocateBaseAndSignature as allocateBaseAndSignatureWithRhythm, foldedRuleOutcomes, projectBaseAllocationInputs, validateStoryboardAllocation} from "./p07_base_allocation.mjs";
import {allocateWithSeparateCheckpoints as allocateWithSeparateCheckpointsWithRhythm,buildP07GapSlots,p07CatalogReuseIdentity} from "./p07_allocate.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
import {canonicalizeForHash,sha256Hex} from "./lib/stage_input_fingerprint.mjs";
import {validateEditorialReceipt} from "./lib/p_editorial_options.mjs";
import {createLunaTransportFixture,makeLunaReceipt} from "./fixtures/p_luna_transport_fixture.mjs";
import {resolveVisualMixTargets} from "./lib/media_role_policy.mjs";
import {canonicalJson} from "./lib/p00_context.mjs";
import {loadEditRhythmPolicy} from "./lib/edit_rhythm.mjs";

const episodeId = assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-").at(-1), "build allocation test fixtures");
const loadedRhythmPolicy=loadEditRhythmPolicy(process.cwd()).policy;
const fixtureRhythmPolicy={...loadedRhythmPolicy,rest:{...loadedRhythmPolicy.rest,heavyIntensityThreshold:2},treatments:{...loadedRhythmPolicy.treatments,graphicCategories:[],heavyCategories:[],textTreatmentPatterns:[],animatedTreatmentPatterns:[]}};
const fixtureRhythmPlan = args => {const requirements=Array.isArray(args?.opportunities)?args.opportunities:args?.opportunities?.requirements||[],ids=[...new Set([...requirements.map(row=>row.beatId),...(args?.baseAllocation?.beats||[]).map(row=>row.beatId)].filter(Boolean))];return {schemaVersion:"EditRhythmPlanV1",heroBeatIds:ids,sections:[{sectionId:"fixture",startMs:0,endMs:1_000_000_000,heroBeatIds:ids,graphicsBudget:{overlaysPerMinute:1_000_000,signatureTreatmentsPerSection:1_000_000},intensityCurve:ids.map(beatId=>({beatId,intensity:0})),restWindows:[]}]};};
const allocateBaseAndSignature = args => allocateBaseAndSignatureWithRhythm({rhythmPlan:args.rhythmPlan||fixtureRhythmPlan(args),rhythmPolicy:args.rhythmPolicy||fixtureRhythmPolicy,...args});
const allocateWithSeparateCheckpoints = args => allocateWithSeparateCheckpointsWithRhythm({rhythmPlan:args.rhythmPlan||fixtureRhythmPlan(args),rhythmPolicy:args.rhythmPolicy||fixtureRhythmPolicy,...args});
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const opportunities = {episodeId, requirements: [
  {opportunityId: "op-base", beatId: "beat-base", kind: "base", requiredness: "MANDATORY", candidateTreatmentIds: ["push"], wordIds: ["w-000001"]},
  {opportunityId: "op-signature", beatId: "beat-signature", kind: "signature", requiredness: "MANDATORY", candidateTreatmentIds: ["map"], wordIds: ["w-000002"]},
]};
const wordAlignment = {episodeId, words: [
  {wordId: "w-000001", text: "first", startMs: 0, endMs: 500, confidence: 1},
  {wordId: "w-000002", text: "second", startMs: 500, endMs: 1000, confidence: 1},
]};
const requiredGap={...opportunities.requirements[1],sourceSpan:{wordIds:["w-000002"]}};
const slot=buildP07GapSlots({requirements:[requiredGap],ladderPending:[{opportunityId:requiredGap.opportunityId,status:"LADDER_PENDING"}],alignment:wordAlignment,covered:()=>false})[0];
assert.equal(slot.eligibility,"REQUIRED_LADDER");
assert.deepEqual([slot.wordStartMs,slot.wordEndMs],[500,1000]);
assert.deepEqual(slot.requirement,requiredGap);
assert.throws(()=>buildP07GapSlots({requirements:[requiredGap],ladderPending:[{opportunityId:requiredGap.opportunityId}],alignment:{words:[]},covered:()=>false}),{code:"STALE_CHECKPOINT"});
const inventory = {
  schemaVersion: "InventorySummaryV1", candidateHash: sha("candidate-ledger"), capabilitySnapshotHash: sha("capabilities"),
  terminalGap: [],
  usable: [
    {candidateId: "candidate-base", opportunityId: "op-base", treatmentOptions: ["push"]},
    {candidateId: "candidate-signature", opportunityId: "op-signature", treatmentOptions: ["map"]},
  ],
  qualifiedTreatmentCoverage: {covered: 2, total: 2, opportunities: [
    {opportunityId: "op-base", status: "COVERED"}, {opportunityId: "op-signature", status: "COVERED"},
  ]},
};
const capabilities = {registryHash: inventory.capabilitySnapshotHash, treatments: [
  {id: "push", status: "qualified"}, {id: "map", status: "qualified"},
]};
const decision = rows => ({beats: rows.map(row => ({...row, rationale: "The selected treatment fits the sourced beat.", fallbackChain: [], parameterOptions: []}))});
const choices = [
  {beatId: "beat-base", candidateId: "candidate-base", treatmentId: "push", opportunityIds: ["op-base"]},
  {beatId: "beat-signature", candidateId: "candidate-signature", treatmentId: "map", opportunityIds: ["op-signature"]},
];
const budget = {remainingUsd: 1, estimatedUsd: 0.2, reservationId: "budget-fixture-01"};
const conflictingRequirements={episodeId,requirements:[{opportunityId:"conflict-a",beatId:"beat-base",kind:"signature",requiredness:"essential",candidateTreatmentIds:["push"],wordIds:["w-000001"]},{opportunityId:"conflict-b",beatId:"beat-base",kind:"signature",requiredness:"essential",candidateTreatmentIds:["map"],wordIds:["w-000001"]}]};
const conflictingInventory={...inventory,usable:[{candidateId:"candidate-base",opportunityId:"conflict-a",treatmentOptions:["push"]},{candidateId:"candidate-signature",opportunityId:"conflict-b",treatmentOptions:["map"]}]};
await assert.rejects(allocateBaseAndSignature({inventory:conflictingInventory,opportunities:conflictingRequirements,wordAlignment,opusClient:async()=>{throw new Error("an impossible choice must never be sent to editorial");},opusBudget:budget}),error=>error.code==="COVERAGE_BLOCK"&&error.opportunityIds.length===2&&/no common qualified/.test(error.message));
const clientFor = (value, onRequest = () => {}) => async request => { onRequest(request); return {text: JSON.stringify(value), authoredBy: {provider: "claude-local", model: "claude-opus-5-5", requestId: request.requestId}, routeProvenance: {routeId: "claude-local/claude-opus-5-5"}}; };
const context = {inventory, opportunities, wordAlignment, capabilitySnapshot: capabilities};

let allocationRoute;
const valid = await allocateBaseAndSignature({inventory, opportunities, wordAlignment, opusClient: clientFor(decision(choices), request => {allocationRoute=request;}), opusBudget: budget});
assert.deepEqual([allocationRoute.task,allocationRoute.provider,allocationRoute.model,allocationRoute.reasoningEffort],["p07-base-allocation","claude-local","claude-opus-5-5","high"]);
assert.equal(valid.episodeId, episodeId);
assert.equal(validateStoryboardAllocation(valid, context).ok, true);
{
  const foldedRequirements = [{...opportunities.requirements[0], foldedRules: [{ruleId: "before-after", requiredness: "essential", minCount: 1, treatmentIds: ["map"]}]}];
  const selected = [valid.beats[0]], offered = [{opportunityIds: ["op-base"], options: [{treatmentId: "map"}]}];
  const short = foldedRuleOutcomes({beats: selected, requirements: foldedRequirements, options: offered});
  assert.deepEqual(short, [{ruleId: "before-after", eligible: 1, needed: 1, used: 0, status: "short"}], "short: offered essential folded treatment records the miss");
  assert(validateStoryboardAllocation({...valid, foldedRuleOutcomes: short}, context).errors.includes("FOLDED_RULE_SHORT before-after needs 1 uses 0"));
  assert.deepEqual(foldedRuleOutcomes({beats: [{...selected[0], treatmentId: "map"}], requirements: foldedRequirements, options: offered}), [{ruleId: "before-after", eligible: 1, needed: 1, used: 1, status: "met"}], "met: selected folded treatment satisfies its minimum");
  assert.deepEqual(foldedRuleOutcomes({beats: selected, requirements: foldedRequirements, options: [{opportunityIds: ["op-base"], options: [{treatmentId: "push"}]}]}), [{ruleId: "before-after", eligible: 0, needed: 0, used: 0, status: "unavailable-no-verified-pair"}], "unavailable: no offered verified-pair treatment is recorded without an error");
  const unavailable = foldedRuleOutcomes({beats: selected, requirements: foldedRequirements, options: [{opportunityIds: ["op-base"], options: [{treatmentId: "push"}]}]});
  assert.equal(validateStoryboardAllocation({...valid, foldedRuleOutcomes: unavailable}, context).ok, true, "unavailable-no-verified-pair never blocks allocation");
}
// F22: a unit that will carry an essential designed overlay is marked, and the designed share left for the rest is stated.
{let mixRequest;const firstUnit=JSON.parse(allocationRoute.userText).options[0],span={opportunityId:"opp-overlay",wordStartMs:firstUnit.wordStartMs,wordEndMs:firstUnit.wordEndMs};
await allocateBaseAndSignature({inventory, opportunities, wordAlignment, opusClient: clientFor(decision(choices), request => {mixRequest=request;}), opusBudget: budget, visualMixTargets:{maximumDesignedShare:0.4}, designedOverlay:{spans:[span],episodeUnits:10,carryingUnits:2}});
const mixPayload=JSON.parse(mixRequest.userText);assert.equal(mixPayload.options[0].carriesDesignedOverlay,true,"F22 the overlay-carrying unit is marked for the base editor");
assert.deepEqual(mixPayload.designedBudget,{episodeUnits:10,unitsCarryingDesignedOverlay:2,designedOverlayShare:0.2,designedShareLeftForOtherUnits:0.2});assert.match(mixRequest.systemText,/carriesDesignedOverlay/);}
const designedId="designed:"+"a".repeat(24);
const designedOp={episodeId,requirements:[{opportunityId:"op-designed",beatId:"beat-designed",kind:"data",requiredness:"MANDATORY",candidateTreatmentIds:["map-locator"],wordIds:["w-000001"],dataRefs:[{kind:"coordinates",refIds:["place"]}]}]};
const designedInventory={...inventory,usable:[{candidateId:designedId,opportunityId:"op-designed",kind:"designed",provenance:"project-designed",treatmentOptions:["map-locator"]}],qualifiedTreatmentCoverage:{covered:1,total:1,opportunities:[{opportunityId:"op-designed",status:"COVERED"}]},capabilitySnapshot:{...capabilities,treatments:[{id:"map-locator",status:"qualified"}]}};
const designedDecision=decision([{beatId:"beat-designed",candidateId:designedId,treatmentId:"map-locator",opportunityIds:["op-designed"]}]);
const designedAllocation=await allocateBaseAndSignature({inventory:designedInventory,opportunities:designedOp,wordAlignment,opusClient:clientFor(designedDecision),opusBudget:budget});
assert.equal(designedAllocation.beats[0].candidateId,designedId,"P07 allocates a designed map without a media candidate");
assert.deepEqual(valid.beats.map(row => [row.wordStartMs, row.wordEndMs]), [[0, 500], [500, 1000]], "timing comes from word alignment");
assert.equal(valid.beats[1].opusDecisionReceipt.model, "claude-opus-5-5");
const barePayload = JSON.parse(allocationRoute.userText);
assert.deepEqual(barePayload.options[0].options[0].candidateSummary,
  {caption:null,visualScore:null,visualVerdict:null,shotScale:null,mediaType:null,durationMs:null,providerId:null});
assert.equal(barePayload.opportunities[0].visualRole,null);
assert.equal(barePayload.opportunities[0].idealShot,null);

const visualOpportunities = structuredClone(opportunities);
visualOpportunities.requirements[0].visualPlan = {visualRole:"process",idealShot:"Workers assembling a dam spillway"};
visualOpportunities.requirements[1].candidateTreatmentIds.push("still-motion");
const visualInventory = {...inventory, usable: inventory.usable.map(row => row.opportunityId === "op-signature"
  ? {...row, kind: "image", treatmentOptions: [...row.treatmentOptions, "still-motion"]} : row)};
const visualCandidates = [
  {candidateId:"candidate-base",mediaType:"video",technical:{durationMs:4200},providerId:"archive-one"},
  {candidateId:"candidate-signature",mediaType:"image",technical:{durationMs:null},providerId:"archive-two"},
];
const visualChoices = choices.map(row => row.opportunityIds.includes("op-signature") ? {...row, treatmentId:"still-motion"} : row);
const visualChecks = [{candidateId:"candidate-base",requirementId:"op-base",visualAssessment:{caption:"Workers assembling concrete spillway forms",score:91,verdict:"MATCH",shotScale:"wide"}}];
let visualRequest;
await allocateBaseAndSignature({inventory:visualInventory,opportunities:visualOpportunities,wordAlignment,candidates:visualCandidates,checks:visualChecks,
  opusClient:clientFor(decision(visualChoices),request=>{visualRequest=request;}),opusBudget:budget});
const visualPayload=JSON.parse(visualRequest.userText);
assert.deepEqual(visualPayload.options[0].options[0].candidateSummary,
  {caption:"Workers assembling concrete spillway forms",visualScore:91,visualVerdict:"MATCH",shotScale:"wide",mediaType:"video",durationMs:4200,providerId:"archive-one"});
assert.deepEqual(visualPayload.options[1].options[0].candidateSummary,
  {caption:null,visualScore:null,visualVerdict:null,shotScale:null,mediaType:"image",durationMs:null,providerId:"archive-two"});
assert.equal(visualPayload.opportunities[0].visualRole,"process");
assert.equal(visualPayload.opportunities[0].idealShot,"Workers assembling a dam spillway");
assert.equal(visualPayload.opportunities[1].visualRole,null);
assert.equal(visualPayload.opportunities[1].idealShot,null);
assert.match(visualRequest.systemText,/caption best shows the shot's idealShot/);
let changedCaptionRequest;
await allocateBaseAndSignature({inventory:visualInventory,opportunities:visualOpportunities,wordAlignment,candidates:visualCandidates,
  checks:[{...visualChecks[0],visualAssessment:{...visualChecks[0].visualAssessment,caption:"An empty modern office"}}],
  opusClient:clientFor(decision(visualChoices),request=>{changedCaptionRequest=request;}),opusBudget:budget});
assert.notEqual(changedCaptionRequest.requestId,visualRequest.requestId,"caption changes must invalidate allocation request identity");
const projectedVisual=projectBaseAllocationInputs({inventory:visualInventory,opportunities:[visualOpportunities.requirements[0]],wordAlignment,candidates:visualCandidates,checks:visualChecks});
const projectedChanged=projectBaseAllocationInputs({inventory:visualInventory,opportunities:[visualOpportunities.requirements[0]],wordAlignment,candidates:visualCandidates,
  checks:[{...visualChecks[0],visualAssessment:{...visualChecks[0].visualAssessment,caption:"An empty modern office"}}]});
const catalogSearchEvidence=[{opportunityId:"op-base",query:"visual intent",type:"block",tier:"words",dropped:0,unindexed:0,shown:1,total:1,report_gap:null}];
const projectedCatalog=projectBaseAllocationInputs({inventory:visualInventory,opportunities:[visualOpportunities.requirements[0]],wordAlignment,catalogSearchEvidence});
assert.deepEqual(projectedCatalog.catalogSearchEvidence,catalogSearchEvidence,"per-unit official search evidence survives P07 projection");
assert.notEqual(p07CatalogReuseIdentity({base:{fixture:"same"},officialSkillSectionsHash:"a".repeat(64)}),p07CatalogReuseIdentity({base:{fixture:"same"},officialSkillSectionsHash:"b".repeat(64)}),"official skill section changes invalidate P07 reuse");
assert.deepEqual(projectedVisual.candidates.map(row=>row.candidateId),["candidate-base"]);
assert.deepEqual(projectedVisual.checks.map(row=>row.requirementId),["op-base"]);
assert.notEqual(projectedVisual.inventory.candidateHash,projectedChanged.inventory.candidateHash,"caption changes must invalidate the chapter checkpoint input");

const editorialText=JSON.stringify(decision(choices)),editorialHash=value=>`sha256:${crypto.createHash("sha256").update(typeof value==="string"?value:canonicalizeForHash(value)).digest("hex")}`,editorialPolicy={policyHash:`sha256:${"b".repeat(64)}`,group:{models:["gpt-6-astra"]}};
const editorialRouteEvidence={schemaVersion:"PEditorialRouteEvidenceV1",taskName:"p07-base-allocation",stageId:"P07",runId:`run-v1-${"a".repeat(64)}`,policyHash:editorialPolicy.policyHash,logicalUnitId:editorialHash("unit"),executionHash:"",configuredModels:["gpt-6-astra"],selectedModel:"gpt-6-astra",provider:"codex-subscription",transport:"codex-exec",accountId:"codex-a",reasoningEffort:"high",returnedModel:"gpt-6-astra",modelEvidence:"provider-response",identitySource:"provider",sessionId:"codex-session",requestId:"codex-request",responseId:"codex-response",providerRequestId:null,providerResponseId:null,budgetReservationId:"codex-budget",promptHash:editorialHash("prompt"),responseHash:editorialHash(editorialText),usage:{available:false},startedAt:new Date(0).toISOString(),completedAt:new Date(1).toISOString(),attempts:[{attemptId:"attempt-codex",provider:"codex-subscription",transport:"codex-exec",model:"gpt-6-astra",accountId:"codex-a",status:"completed",code:null,nextEligibleAt:null,requestId:"codex-request",responseId:"codex-response",usage:{available:false},startedAt:new Date(0).toISOString(),completedAt:new Date(1).toISOString()}]};
const {executionHash:_unusedEditorialHash,...editorialHashBody}=editorialRouteEvidence;editorialRouteEvidence.executionHash=editorialHash(editorialHashBody);
let productionRequest;const editorialClient={managedEditorialBudget:true,editorialPolicyHash:editorialPolicy.policyHash,complete:async request=>{productionRequest=request;return {text:editorialText,provider:"codex-subscription",model:"gpt-6-astra",requestId:"codex-request",budgetReservationId:"codex-budget",routeEvidence:editorialRouteEvidence};}};
const optionAllocation=await allocateBaseAndSignature({inventory,opportunities,wordAlignment,opusClient:editorialClient,opusBudget:{remainingUsd:0}});
assert.equal(Object.hasOwn(productionRequest,"provider"),false);assert.equal(Object.hasOwn(productionRequest,"model"),false,"the object client resolves its route from frozen options instead of a producer-pinned model");
assert.equal(optionAllocation.opusDecisionReceipt.model,"gpt-6-astra");assert.equal(optionAllocation.beats[0].opusDecisionReceipt.routeEvidence.executionHash,editorialRouteEvidence.executionHash);
assert.equal(validateEditorialReceipt(optionAllocation.opusDecisionReceipt,{taskName:"p07-base-allocation",policy:editorialPolicy}).ok,true,"configured Astra result keeps complete route provenance");

const fabricated = await assert.rejects(allocateBaseAndSignature({inventory, opportunities, wordAlignment,
  opusClient: clientFor(decision([{...choices[0], candidateId: "invented"}, choices[1]])), opusBudget: budget}), /allocation rejected.*stale or unqualified/i);
assert.equal(fabricated, undefined);

await assert.rejects(allocateBaseAndSignature({inventory, opportunities, wordAlignment,
  opusClient: clientFor(decision([choices[0]])), opusBudget: budget}), /mandatory signature opportunity op-signature is uncovered/);

const stale = validateStoryboardAllocation(valid, {...context, capabilitySnapshot: {...capabilities, registryHash: sha("stale")}});
assert.equal(stale.ok, false);
assert(stale.errors.some(error => error.includes("capability snapshot is stale")));

const wrongTiming = structuredClone(valid);
wrongTiming.beats[0].wordEndMs = 499;
assert.equal(validateStoryboardAllocation(wrongTiming, context).ok, false, "word timing is checked against the current aligned range");

let called = false;
await assert.rejects(allocateBaseAndSignature({inventory, opportunities, wordAlignment, opusClient: async () => {called = true;}, opusBudget: {remainingUsd: 0, estimatedUsd: 0.2}}), error => error.code === "QUOTA_EXHAUSTED");
assert.equal(called, false, "budget exhaustion prevents provider dispatch");

await assert.rejects(allocateBaseAndSignature({inventory, opportunities, wordAlignment, opusClient: async () => {throw new Error("offline");}, opusBudget: budget}), error => error.code === "AUTH_UNAVAILABLE" && error.action === "PAUSE_CHECKPOINT");

const noGapInventory = {...inventory, terminalGap: [{code: "CAPABILITY_SNAPSHOT_INVALID"}]};
await assert.rejects(allocateBaseAndSignature({inventory: noGapInventory, opportunities, wordAlignment, opusClient: clientFor(decision(choices)), opusBudget: budget}), /terminal gaps/);

const checkpointRoot=makeTestTempDir("p07-allocation-checkpoint-");
fs.mkdirSync(path.join(checkpointRoot,"build/config"),{recursive:true});
fs.copyFileSync(path.join(process.cwd(),"build/config/skill_routing.json"),path.join(checkpointRoot,"build/config/skill_routing.json"));
const lunaFixture=createLunaTransportFixture({taskName:"p07-independent-review",base:process.cwd()}),lunaContext={...lunaFixture.context,root:checkpointRoot,episode:episodeId,runId:"run-v1-"+"f".repeat(64),stageId:"P07"};
try {
  const inventoryWithCapability={...inventory,capabilitySnapshot:capabilities};
  const alignedForOverlay={artifactType:"NarrationAlignmentV1",schemaVersion:"1.0.0",audio:{sha256:sha("fixture-audio"),durationMs:1000,sampleRateHz:48000},words:wordAlignment.words,chapters:[{chapterId:"chapter-fixture",startMs:0,endMs:1000,startWordId:"w-000001",endWordId:"w-000002"}],provenance:{source:"S05",retained:true,sourceArtifactPath:`videos/${episodeId}/build/transcript/audio.json`,sourceArtifactHash:sha("source-audio"),adapter:"narration-alignment-v1",adapterVersion:"1.0.0",engineCommit:"a".repeat(40),inputFingerprint:sha("alignment")}};
  let baseCalls=0,overlayCalls=0;
  const independentReview=async ({allocation:reviewAllocation,overlays,scope,inputHash})=>{
    const producerRequest=overlays?overlays.opusDecisionReceipt.requestId:reviewAllocation.opusDecisionReceipt.requestId;
    const text=JSON.stringify({verdict:"PASS",findings:[]}),routeEvidence=makeLunaReceipt({context:lunaContext,taskName:"p07-independent-review",accountId:"codex-b",transport:"codex-session",sessionId:`reviewer-${scope}`,requestId:`independent-${scope}`,responseId:`review-response-${scope}`,text,requestedOutputTokens:8000});
    return {episodeId,runId:"run-v1-"+"f".repeat(64),reviewId:`review-${scope}`,scope,
      producerIdentity:{provider:"claude-local",model:"claude-opus-5-5",sessionId:producerRequest,requestId:producerRequest},
      reviewerIdentity:{provider:"codex-subscription",model:"gpt-6-luna",sessionId:`reviewer-${scope}`,requestId:`independent-${scope}`,accountId:"codex-b",transport:"codex-session"},
      route:{provider:"codex-subscription",model:"gpt-6-luna",reasoningEffort:"high",accountId:"codex-b",transport:"codex-session"},routeEvidence,inputHashes:{allocation:`sha256:${inputHash}`},observedMediaHashes:[],findings:[],verdict:"PASS",requestId:`independent-${scope}`,responseId:`response-${scope}`,usage:{available:false},reviewedAt:"2026-10-03T00:00:00.000Z"};
  };
  const baseClient=clientFor(decision(choices),()=>{baseCalls++;});
  const overlayFailure=async request=>{overlayCalls++;assert.equal(request.reasoningEffort,"high");throw Object.assign(new Error("overlay transport deferred"),{code:"AUTH_UNAVAILABLE"});};
  await assert.rejects(allocateWithSeparateCheckpoints({root:checkpointRoot,episodeId,runId:"run-v1-"+"f".repeat(64),stageRunId:"stage-attempt-1",inventory:inventoryWithCapability,opportunities:opportunities.requirements,wordAlignment:alignedForOverlay,baseClient,overlayClient:overlayFailure,opusBudget:budget,context:lunaContext,reviewAllocation:args=>independentReview(args),reviewOverlays:args=>independentReview(args)}),/overlay selection is unavailable/);
  assert.equal(baseCalls,1);assert.equal(fs.existsSync(path.join(checkpointRoot,"build/runtime/pipeline",episodeId,"runs","run-v1-"+"f".repeat(64),"allocation/base.checkpoint.json")),true);
  const completed=await allocateWithSeparateCheckpoints({root:checkpointRoot,episodeId,runId:"run-v1-"+"f".repeat(64),stageRunId:"stage-attempt-2",inventory:inventoryWithCapability,opportunities:opportunities.requirements,wordAlignment:alignedForOverlay,baseClient:async()=>{throw new Error("unchanged base allocation must be reused");},overlayClient:request=>{overlayCalls++;return clientFor({selectedOptionIds:[]})(request);},opusBudget:budget,context:lunaContext,reviewAllocation:args=>independentReview(args),reviewOverlays:args=>independentReview(args)});
  assert.equal(baseCalls,1,"overlay recovery reuses the exact base checkpoint");assert.equal(completed.overlays.overlays.length,0);assert.equal(overlayCalls,2);
} finally {const tempBase=path.resolve(os.tmpdir())+path.sep;assert.ok(path.resolve(checkpointRoot).startsWith(tempBase));removeTempDirSafe(checkpointRoot);lunaFixture.cleanup();}

// P07 mix-repair round (rule p07-mix-repair-round): a merged allocation over the locked designed ceiling gets one declared round:
// the planner's swap is handed to the editor, the part is re-reviewed, the round is recorded, and a rerun reuses it.
{
  const mixRoot=makeTestTempDir("p07-mix-repair-");
  const mixLuna=createLunaTransportFixture({taskName:"p07-independent-review",base:process.cwd()}),runId="run-v1-"+"e".repeat(64),mixContext0={...mixLuna.context,root:mixRoot,episode:episodeId,runId,stageId:"P07"};
  try{
    fs.mkdirSync(path.join(mixRoot,"build/config"),{recursive:true});
    for(const name of ["treatment_registry.json","treatment_categories.json","skill_routing.json"])fs.copyFileSync(path.join(process.cwd(),"build/config",name),path.join(mixRoot,"build/config",name));
    const policy={visualMixTargets:{defaults:{minimumRealVisualShare:0,minimumMovingFootageShare:0,maximumDesignedShare:0.4,maximumGeneratedShare:1},byFormat:{},byChannel:{"fixture-channel":{maximumDesignedShare:0.4}}},visualFillPriority:{maxConsecutiveHeavy:2,noConsecutiveSameTreatment:true,preferVideoAtSameRung:true,schemaVersion:1,order:["real-footage","reviewed-still","catalog-treatment","generated-illustration"]}};
    fs.writeFileSync(path.join(mixRoot,"build/config/media_review_policy.json"),JSON.stringify(policy));
    const targets=resolveVisualMixTargets(policy,{channelId:"fixture-channel"});
    fs.writeFileSync(path.join(mixRoot,"build/config/channel_target_locks.json"),JSON.stringify({schemaVersion:1,locks:{"fixture-channel":{targetHash:`sha256:${sha(canonicalJson(targets))}`,provenance:"fixture"}}}));
    const mixContext={...mixContext0,profile:{channelId:"fixture-channel"},runConfig:{inputHashes:{"build/config/channel_target_locks.json":"fixture"}}};
    const mixOps=[{opportunityId:"op-base",beatId:"beat-base",kind:"base",requiredness:"MANDATORY",candidateTreatmentIds:["push-in"],wordIds:["w-000001"]},{opportunityId:"op-signature",beatId:"beat-signature",kind:"signature",requiredness:"MANDATORY",candidateTreatmentIds:["map-choropleth","push-in"],wordIds:["w-000002"]}];
    const mixInventory={...inventory,usable:[{candidateId:"candidate-base",opportunityId:"op-base",kind:"image",treatmentOptions:["push-in"]},{candidateId:"candidate-signature",opportunityId:"op-signature",kind:"designed",treatmentOptions:["map-choropleth","push-in"]}],capabilitySnapshot:{registryHash:inventory.capabilitySnapshotHash,treatments:[{id:"push-in",status:"qualified"},{id:"map-choropleth",status:"qualified"}]}};
    const mixAlignment={artifactType:"NarrationAlignmentV1",schemaVersion:"1.0.0",audio:{sha256:sha("fixture-audio"),durationMs:1000,sampleRateHz:48000},words:wordAlignment.words,chapters:[{chapterId:"chapter-fixture",startMs:0,endMs:1000,startWordId:"w-000001",endWordId:"w-000002"}],provenance:{source:"S05",retained:true,sourceArtifactPath:`videos/${episodeId}/build/transcript/audio.json`,sourceArtifactHash:sha("source-audio"),adapter:"narration-alignment-v1",adapterVersion:"1.0.0",engineCommit:"a".repeat(40),inputFingerprint:sha("alignment")}};
    const review=async({allocation:reviewed,overlays,scope,inputHash})=>{const producerRequest=overlays?overlays.opusDecisionReceipt.requestId:reviewed.opusDecisionReceipt.requestId;const text=JSON.stringify({verdict:"PASS",findings:[]}),routeEvidence=makeLunaReceipt({context:mixContext,taskName:"p07-independent-review",accountId:"codex-b",transport:"codex-session",sessionId:`reviewer-${scope}`,requestId:`independent-${scope}`,responseId:`review-response-${scope}`,text,requestedOutputTokens:8000});
      return {episodeId,runId,reviewId:`review-${scope}`,scope,producerIdentity:{provider:"claude-local",model:"claude-opus-5-5",sessionId:producerRequest,requestId:producerRequest},reviewerIdentity:{provider:"codex-subscription",model:"gpt-6-luna",sessionId:`reviewer-${scope}`,requestId:`independent-${scope}`,accountId:"codex-b",transport:"codex-session"},route:{provider:"codex-subscription",model:"gpt-6-luna",reasoningEffort:"high",accountId:"codex-b",transport:"codex-session"},routeEvidence,inputHashes:{allocation:`sha256:${inputHash}`},observedMediaHashes:[],findings:[],verdict:"PASS",requestId:`independent-${scope}`,responseId:`response-${scope}`,usage:{available:false},reviewedAt:"2026-10-03T00:00:00.000Z"};};
    const repairs=[];
    const mixBase=async request=>{const input=JSON.parse(request.userText);if(input.repair?.proposedSwaps){repairs.push(input.repair);const swaps=new Map(input.repair.proposedSwaps.map(row=>[row.beatId,row.to]));return clientFor({beats:input.repair.previousBeats.map(row=>({...row,...(swaps.get(row.beatId)?{candidateId:swaps.get(row.beatId).candidateId,treatmentId:swaps.get(row.beatId).treatmentId}:{}),fallbackChain:[],parameterOptions:[]}))})(request);}
      return clientFor(decision([{beatId:"beat-base",candidateId:"candidate-base",treatmentId:"push-in",opportunityIds:["op-base"]},{beatId:"beat-signature",candidateId:"candidate-signature",treatmentId:"map-choropleth",opportunityIds:["op-signature"]}]))(request);};
    const args={root:mixRoot,episodeId,runId,stageRunId:"stage-attempt-1",inventory:mixInventory,opportunities:mixOps,wordAlignment:mixAlignment,candidates:[{candidateId:"candidate-base",mediaType:"video"},{candidateId:"candidate-signature",mediaType:"image"}],overlayClient:clientFor({selectedOptionIds:[]}),opusBudget:budget,context:mixContext,reviewAllocation:review,reviewOverlays:review,rhythmPlan:fixtureRhythmPlan({opportunities:mixOps})};
    const repaired=await allocateWithSeparateCheckpoints({...args,baseClient:mixBase});
    assert.equal(repairs.length,1,"p07-mix-repair-round: one declared repair request reaches the editor");
    assert.deepEqual(repairs[0].proposedSwaps.map(row=>[row.beatId,row.from.treatmentId,row.to.treatmentId]),[["beat-signature","map-choropleth","push-in"]],"the planner proposes the single swap that meets the designed ceiling");
    assert.equal(repaired.allocation.beats.find(row=>row.beatId==="beat-signature").treatmentId,"push-in");
    assert.deepEqual(repaired.allocationCheckpoint.mixRepair.after,[],"the round is recorded with the post-repair assessment");
    const again=await allocateWithSeparateCheckpoints({...args,stageRunId:"stage-attempt-2",baseClient:async()=>{throw new Error("a recorded mix repair must be reused");},overlayClient:async()=>{throw new Error("rebound overlays must be reused");}});
    assert.equal(again.allocation.allocationId,repaired.allocation.allocationId,"a rerun reuses the repaired base and rebound overlays");
  }finally{removeTempDirSafe(mixRoot);mixLuna.cleanup();}
}

console.log("P07a base allocation PASS: enumerated IDs, mandatory signature coverage, current capability, word timing, budget exhaustion, and Opus outage pause verified.");
