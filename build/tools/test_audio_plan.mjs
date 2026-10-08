import assert from "node:assert/strict";
import crypto from "node:crypto";
import {discoverAudioOptions, selectPAudioOptions, buildMusicPlan, buildSfxPlan, validateAudioCuePlan} from "./p09_audio_plan.mjs";
import {validateCandidateCheck} from "./lib/candidate_checks.mjs";
import {FIXTURE_PROVIDER_ID} from "./lib/fixture_episode.mjs";
import {canonicalJson, sha256} from "./lib/provider_contracts.mjs";

const hash = value => crypto.createHash("sha256").update(typeof value === "string" ? value : JSON.stringify(canonicalJson(value))).digest("hex");
const requirement = {requirementId: "beat-a", kind: "music"};
const candidate = (candidateId, mediaType, overrides = {}) => ({
  schemaVersion: "2.0.0", candidateId, providerId: FIXTURE_PROVIDER_ID, providerItemId: `${candidateId}-record`, mediaType,
  sourceUrl: "https://fixture.invalid/source", directUrl: "https://fixture.invalid/audio", thumbnailUrl: null,
  rights: {status: "KNOWN", license: "cc-by", statement: "Fixture attribution", evidenceUri: "https://fixture.invalid/rights"},
  technical: {mimeType: "audio/mpeg", codec: "mp3", bytes: 1024, width: null, height: null, durationMs: 5000, frameRate: null, colorSpace: null, audioChannels: 2},
  relevance: {queryTerms: ["fixture"], matchedTerms: ["fixture"], coverage: 1, score: 1, warning: false},
  contentHash: hash(`${candidateId}-bytes`), requestHash: hash(`${candidateId}-request`),
  fieldStates: {mediaType: "VALUE", sourceUrl: "VALUE", directUrl: "VALUE", thumbnailUrl: "ABSENT", rights: "VALUE", mimeType: "VALUE", codec: "VALUE", bytes: "VALUE", width: "NOT_APPLICABLE", height: "NOT_APPLICABLE", durationMs: "VALUE", frameRate: "NOT_APPLICABLE", colorSpace: "NOT_APPLICABLE", audioChannels: "VALUE", contentHash: "VALUE"},
  provenance: {contractHash: hash("contract"), requestHash: hash(`${candidateId}-request`), rawRecordHash: hash(`${candidateId}-raw`), queryVariantId: `${candidateId}-query`, retrievedAt: "2026-01-01T00:00:00.000Z"},
  transferRecipe: {providerId:overrides.providerId||FIXTURE_PROVIDER_ID,providerItemId:`${candidateId}-record`,recordUri:"https://fixture.invalid/source",adapterHash:hash("adapter"),contractHash:hash("contract"),sourceKind:"audio",renditionPolicy:"provider-default",providerMetadata:{}},
  ...overrides,
});
const checkFor = (item, {rights = "PASS", technical = "PASS", relevance = "PASS", decision = "ELIGIBLE_FOR_EDITORIAL_REVIEW"} = {}) => ({
  schemaVersion: "CandidateCheckV1", candidateId: item.candidateId, candidateHash: sha256(item), requirementId: requirement.requirementId, requirementHash: hash(requirement),
  checkContextHash: hash({requirement, rubric: requirement.relevanceRubric ?? null, adjudicationReceipt: null}),
  checks: ["rights", "technical", "relevance"].map(type => ({type, status: ({rights, technical, relevance})[type], reason: "fixture check", evidenceRef: {kind: type, sha256: type === "rights" ? hash(item.rights) : hash(`${type}-${item.candidateId}`), source: "fixture"}})),
  luna: {score: 1, coverage: 1, matchedTerms: ["fixture"]}, geminiObservationRef: null, geminiStatus: "UNKNOWN", opusAdjudicationReceipt: null, decision,
});

const fixtureRegistry={schemaVersion:"AudioSourceClassRegistryV1",policy:{rule:"fixture",maxIncrementalCostUsd:0},classes:[{id:"fixture-audio",displayName:"Fixture audio",kinds:["music","sfx"],providerIds:[FIXTURE_PROVIDER_ID],acquisition:"owned-library",licenses:null,cost:{costClass:"owned",incrementalCostUsd:0,budget:null},useStatus:"APPROVED_USE",blockedReason:null,useAuthority:null,evidence:"fixture"},{id:"suno-ai33-ambience",displayName:"Fixture Suno",kinds:["music"],providerIds:["ai33"],acquisition:"generated",licenses:null,cost:{costClass:"prepaid-credits",incrementalCostUsd:0,budget:{unit:"ai33-credits",maxPerEpisode:1}},useStatus:"BLOCKED",blockedReason:"fixture blocked",useAuthority:null,evidence:"fixture"}]};
const policyArgs={audioPolicy:{sourceClasses:["fixture-audio","suno-ai33-ambience"]},sourceClassRegistry:fixtureRegistry};

const music = candidate("music-option", "music"), sfx = candidate("sfx-option", "sfx");
const pending = candidate("pending-option", "music"), unknownRights = candidate("unknown-rights", "music", {rights: {status: "UNKNOWN", license: null, statement: null, evidenceUri: null}, fieldStates: { ...candidate("throwaway", "music").fieldStates, rights: "UNKNOWN"}});
const rejected = candidate("rejected-option", "sfx"), unqualified = candidate("unqualified-option", "music", {providerId: "ai33"});
const candidates = [music, sfx, pending, unknownRights, rejected, unqualified];
const checks = [checkFor(music), checkFor(sfx), checkFor(pending, {technical: "UNKNOWN"}), checkFor(unknownRights, {rights: "UNKNOWN"}), checkFor(rejected, {relevance: "REJECT", decision: "REJECT"}), checkFor(unqualified)];
for (const check of checks) assert.deepEqual(validateCandidateCheck(check), []);
const discovery = discoverAudioOptions({requirements: [requirement, {requirementId: "beat-b", kind: "sfx"}], candidates, checks, ...policyArgs});
assert.equal(discovery.options.length, 2);
assert(discovery.options.some(row => row.kind === "music" && row.sourceHash === music.contentHash && /^[a-f0-9]{64}$/.test(row.rightsReceipt)));
assert(discovery.options.some(row => row.kind === "sfx" && row.sourceHash === sfx.contentHash && /^[a-f0-9]{64}$/.test(row.rightsReceipt)));
assert.deepEqual(discovery.exclusions.map(row => row.reason), ["TECHNICAL_UNKNOWN", "RELEVANCE_REJECT", "RIGHTS_UNKNOWN", "AUDIO_ROUTE_UNQUALIFIED"]);
const rightsMismatch = checkFor(music); rightsMismatch.checks.find(row => row.type === "rights").evidenceRef.sha256 = hash("other rights");
assert.equal(discoverAudioOptions({requirements: [requirement], candidates: [music], checks: [rightsMismatch], ...policyArgs}).exclusions[0].reason, "RIGHTS_CANDIDATE_MISMATCH");
const candidateMismatch = checkFor(music); candidateMismatch.candidateHash = hash("different candidate");
assert.equal(discoverAudioOptions({requirements: [requirement], candidates: [music], checks: [candidateMismatch], ...policyArgs}).exclusions[0].reason, "CHECKS_STALE_CANDIDATE");
assert.equal(discovery.options.find(row => row.candidateId === music.candidateId).rightsReceipt, discoverAudioOptions({requirements: [requirement], candidates: [music], checks: [checkFor(music)], ...policyArgs}).options[0].rightsReceipt, "rights receipt is deterministic");

const allocation = {allocationId: "allocation-fixture", beats: [{beatId: "beat-a", wordStartMs: 100, wordEndMs: 400, opportunityIds: ["beat-a"]}, {beatId: "beat-b", wordStartMs: 500, wordEndMs: 800, opportunityIds: ["beat-b"]}]};
const audioOptions = discovery.options;
const wordAlignment = {words: [{wordId: "w-a", startMs: 100, endMs: 400}, {wordId: "w-b", startMs: 500, endMs: 800}]};
const auditions=audioOptions.map(option=>({schemaVersion:"PAudioAuditionV1",candidateId:option.candidateId,audioHash:option.sourceHash,windowHash:hash(`${option.candidateId}-window`),decision:"PASS",observation:{summary:"Fixture audition evidence confirms this candidate's texture and timing are usable."}}));
let selectionRequest;
const selection = await selectPAudioOptions({allocation,options:audioOptions,approvedSilenceReasons:[{kind:"music",requirementId:"beat-b",reason:"profile permits silence"},{kind:"sfx",requirementId:"beat-b",reason:"profile permits silence"}],
  auditions,opusClient:async request=>{selectionRequest=request;return {text:JSON.stringify({selections:[{kind:"music",requirementId:"beat-a",optionId:audioOptions.find(row=>row.kind==="music").optionId},{kind:"sfx",requirementId:"beat-a",optionId:audioOptions.find(row=>row.kind==="sfx").optionId},{kind:"music",requirementId:"beat-b",optionId:null},{kind:"sfx",requirementId:"beat-b",optionId:null}]}),authoredBy:{provider:"claude-local",model:"claude-opus-5-5",requestId:"opus-audio-fixture"},routeProvenance:{routeId:"claude-local/claude-opus-5-5"}};}});
assert.deepEqual([selectionRequest.task,selectionRequest.provider,selectionRequest.model,selectionRequest.reasoningEffort],["p09-audio-selection","claude-local","claude-opus-5-5","high"]);
assert.equal(selection.options.length,2);assert.equal(selection.selections.filter(row=>row.candidateId===null).length,2);
const selectionText=JSON.stringify({selections:[{kind:"music",requirementId:"beat-a",optionId:audioOptions.find(row=>row.kind==="music").optionId},{kind:"sfx",requirementId:"beat-a",optionId:audioOptions.find(row=>row.kind==="sfx").optionId},{kind:"music",requirementId:"beat-b",optionId:null},{kind:"sfx",requirementId:"beat-b",optionId:null}]});
const editorialSha=value=>`sha256:${crypto.createHash("sha256").update(value).digest("hex")}`, editorialTime0="2026-10-04T00:00:00.000Z",editorialTime1="2026-10-04T00:00:01.000Z";
const selectionEvidence={schemaVersion:"PEditorialRouteEvidenceV1",taskName:"p09-audio-selection",stageId:"P09",runId:`run-v1-${"8".repeat(64)}`,policyHash:editorialSha("policy"),logicalUnitId:editorialSha("unit"),executionHash:editorialSha("execution"),configuredModels:["gpt-6-astra","gpt-6-sol"],selectedModel:"gpt-6-astra",provider:"codex-subscription",transport:"codex-exec",accountId:"codex-a",reasoningEffort:"high",returnedModel:"gpt-6-astra",modelEvidence:"provider-response",identitySource:"provider",sessionId:"codex-session",requestId:"selection-request",responseId:"selection-response",providerRequestId:null,providerResponseId:null,budgetReservationId:"selection-budget",promptHash:editorialSha("prompt"),responseHash:editorialSha(selectionText),usage:{available:false},startedAt:editorialTime0,completedAt:editorialTime1,attempts:[{attemptId:"selection-attempt",provider:"codex-subscription",transport:"codex-exec",model:"gpt-6-astra",accountId:"codex-a",status:"completed",code:null,nextEligibleAt:null,requestId:"selection-request",responseId:"selection-response",usage:{available:false},startedAt:editorialTime0,completedAt:editorialTime1}]};
let managedSelectionRequest;const editorialClient={managedEditorialBudget:true,complete:async request=>{managedSelectionRequest=request;return {text:selectionText,provider:"codex-subscription",model:"gpt-6-astra",requestId:"selection-request",budgetReservationId:"selection-budget",routeEvidence:selectionEvidence};}};
 const editorialSelection=await selectPAudioOptions({allocation,options:audioOptions,auditions,approvedSilenceReasons:[{kind:"music",requirementId:"beat-b",reason:"profile permits silence"},{kind:"sfx",requirementId:"beat-b",reason:"profile permits silence"}],opusClient:editorialClient});
assert.equal(Object.hasOwn(managedSelectionRequest,"provider"),false);assert.equal(Object.hasOwn(managedSelectionRequest,"model"),false,"P09 production object clients resolve their route from the frozen option group");
assert.equal(editorialSelection.decisionReceipt.model,"gpt-6-astra");assert.equal(editorialSelection.decisionReceipt.routeEvidence.accountId,"codex-a");
assert.equal(editorialSelection.decisionReceipt.routeEvidence.responseHash,editorialSha(selectionText),"the selected route binds the exact accepted choice text");
await assert.rejects(selectPAudioOptions({allocation,options:audioOptions,auditions,approvedSilenceReasons:[{kind:"music",requirementId:"beat-b",reason:"profile permits silence"},{kind:"sfx",requirementId:"beat-b",reason:"profile permits silence"}],opusClient:async request=>({text:JSON.stringify({selections:[{kind:"music",requirementId:"beat-a",optionId:"invented"},{kind:"sfx",requirementId:"beat-a",optionId:null},{kind:"music",requirementId:"beat-b",optionId:null},{kind:"sfx",requirementId:"beat-b",optionId:null}]}),authoredBy:{provider:"claude-local",model:"claude-opus-5-5",requestId:request.requestId},routeProvenance:{routeId:"claude-local/claude-opus-5-5"}})}),/invented or misbound/);
const silencePolicies = [
  {kind: "sfx", requirementId: "beat-a", reason: "profile permits quiet narration beat"},
  {kind: "sfx", requirementId: "beat-b", reason: "profile permits quiet narration beat"},
  {kind: "music", requirementId: "beat-b", reason: "profile permits quiet narration beat"},
];
const musicPlan = buildMusicPlan({allocation, audioOptions, wordAlignment, silencePolicies});
const sfxPlan = buildSfxPlan({allocation, audioOptions, wordAlignment, silencePolicies});
assert.deepEqual(validateAudioCuePlan(musicPlan, {allocation, audioOptions, wordAlignment, silencePolicies}), {ok: true, errors: []});
assert.deepEqual(validateAudioCuePlan(sfxPlan, {allocation, audioOptions, wordAlignment, silencePolicies}), {ok: true, errors: []});
assert.throws(() => buildMusicPlan({allocation, audioOptions: [], wordAlignment}), /silence lacks an approved policy reason/);
const staleOptions = structuredClone(audioOptions); staleOptions[0].sourceHash = hash("changed");
assert.equal(validateAudioCuePlan(musicPlan, {allocation, audioOptions: staleOptions, wordAlignment, silencePolicies}).ok, false);
const misaligned = structuredClone(musicPlan); misaligned.cues[0].wordEndMs = 399;
assert.equal(validateAudioCuePlan(misaligned, {allocation, audioOptions, wordAlignment, silencePolicies}).ok, false);
const overlapPlan = structuredClone(musicPlan); overlapPlan.cues[1].startSec = 0.3;
assert.equal(validateAudioCuePlan(overlapPlan, {allocation, audioOptions, wordAlignment, silencePolicies}).errors.some(error => error.includes("overlaps")), true);
const highLevel = structuredClone(musicPlan); highLevel.cues[0].levelDb = 1;
assert.equal(validateAudioCuePlan(highLevel, {allocation, audioOptions, wordAlignment, silencePolicies}).ok, false);
const longFade = structuredClone(musicPlan); longFade.cues[0].fadeInMs = 200; longFade.cues[0].fadeOutMs = 200;
assert.equal(validateAudioCuePlan(longFade, {allocation, audioOptions, wordAlignment, silencePolicies}).errors.some(error => error.includes("fades exceed")), true);
const shortAllocation={allocationId:"short-allocation",beats:[{beatId:"beat-a",wordStartMs:100,wordEndMs:200,opportunityIds:["beat-a"]}]};
const shortPlan=buildMusicPlan({allocation:shortAllocation,audioOptions,wordAlignment:{words:[{wordId:"short",startMs:100,endMs:200}]}});
assert(shortPlan.cues[0].fadeInMs+shortPlan.cues[0].fadeOutMs<=100,"short cue fades are clamped to fit their word interval");
const absentEvent = structuredClone(allocation); absentEvent.beats[0].wordStartMs = 900; absentEvent.beats[0].wordEndMs = 1000;
assert.throws(() => buildMusicPlan({allocation: absentEvent, audioOptions, wordAlignment}), /does not match current word alignment/);

console.log("P09 audio discovery and final cue planning PASS: checked candidates, rights receipts, deterministic exclusion, allocation timing, silence, and stale-input rejection verified.");
