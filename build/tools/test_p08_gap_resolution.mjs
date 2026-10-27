import assert from "node:assert/strict";
import fs from "node:fs";
import crypto from "node:crypto";
import {openStageRetryStore} from "./lib/stage_retry_store.mjs";
import {assertFixtureEpisode, FIXTURE_RANGE_LABEL} from "./lib/fixture_episode.mjs";
import {resolveGaps, validateGapResolution, buildTerminalGapLedger, checkpointGap} from "./p08_gap_resolution.mjs";
import {buildQueryVariants} from "./lib/query_builder.mjs";
import {loadProviderContract} from "./lib/provider_contracts.mjs";
import {reviewP08WidenedPicks,applyReviewedWidenedPicks} from "./p08_gap_resolution.mjs";
import {createLunaTransportFixture,makeLunaReceipt} from "./fixtures/p_luna_transport_fixture.mjs";
import {validate as validateSchema} from "./lib/schema_check.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";

const sharedCatalogRankingSource=fs.readFileSync(new URL("./p08_gap_resolution.mjs",import.meta.url),"utf8");
assert.match(sharedCatalogRankingSource,/import\s*\{rankCatalogTreatmentsForBeat,catalogHistoryFromRows\}\s*from\s*"\.\/p07_base_allocation\.mjs"/,"P08 uses P07's shared official catalog ranking path");
assert.equal([...sharedCatalogRankingSource.matchAll(/rankCatalogTreatmentsForBeat\(/g)].length,2,"both P08 catalog selection points use the shared ranker");

const fixtureEpisode = assertFixtureEpisode(`${FIXTURE_RANGE_LABEL.split("-")[0].slice(0, -2)}37`, "scope P08 contract tests");
assert.match(fixtureEpisode, /^EP\d{3}$/);
const requirement = {requirementId: "visual-gap-a", query: "Apollo mission lunar surface", protectedContext: {mode: "structured", exactQuery: null, entities: ["Apollo"], places: ["lunar surface"], eras: [], exclusions: ["illustration"]}};
const protectedContext = requirement.protectedContext;
const contract = loadProviderContract(process.cwd(), "fixture-local");
const variant = buildQueryVariants({requirement, providerId: "fixture-local", contract, protectedContext})[0];
const makeGap = (overrides = {}) => ({gapId: "gap-a", originalRequirement: structuredClone(requirement), completedVariants: [structuredClone(variant)], providersTried: ["fixture-local"], rejectionReasons: [], protectedContext: structuredClone(protectedContext), allowableWidening: [], ...overrides});
const makeFrontier = (overrides = {}) => ({root: process.cwd(),runId:`run-v1-${"9".repeat(64)}`, requirements: new Map([[requirement.requirementId, structuredClone(requirement)]]), queries: [structuredClone(variant)], providers: new Map(), recordPage() {}, nextPageWork() { return null; }, ...overrides});
const opus = decision => async () => ({...decision, authoredBy: {provider: "claude-local", model: "claude-opus-5-5", requestId: "opus-request"}, provider: "claude-local", model: "claude-opus-5-5", routeProvenance: {routeId: "claude-local/claude-opus-5-5"}});
const policy = {wideningSteps: [], estimatedUsd: 0.1, maxOutputTokens: 1200, opusBudget: {reservationId: "reservation-a", remainingUsd: 1}};

// Completed query identities are retained and never re-issued when no approved widening remains.
let calls = 0;
let providerCalls = 0;
const repeatFrontier = makeFrontier({providers: new Map([["fixture-local", {searchPage: async () => { providerCalls++; return {candidates: []}; }}]])});
const noRepeat = await resolveGaps({gaps: [makeGap()], frontier: repeatFrontier, opusClient: async request => { calls++; assert.deepEqual(request.options, []); return opus({terminalCode: "NO_COVERAGE"})(); }, policy});
assert.equal(calls, 1);
assert.equal(providerCalls, 0);
assert.equal(noRepeat.resolutions[0].completedVariants[0].canonicalKey, variant.canonicalKey);
assert.equal(noRepeat.resolutions[0].terminalCode, "NO_COVERAGE");

// A changed protected context cannot be used to widen or certify the old query.
const tampered = makeGap({protectedContext: {...protectedContext, entities: ["Apollo 11"]}});
assert.equal(validateGapResolution(noRepeat.resolutions[0], {gap: tampered}).ok, false);

// Quota exhaustion is explicit and does not invoke Opus.
let quotaCalls = 0;
const quota = await resolveGaps({gaps: [makeGap()], frontier: makeFrontier(), opusClient: async () => { quotaCalls++; }, policy: {...policy, opusBudget: {reservationId: "empty", remainingUsd: 0}}});
assert.equal(quotaCalls, 0);
assert.equal(quota.resolutions[0].terminalCode, "QUOTA_EXHAUSTED");
assert.equal(quota.terminalLedger.rows[0].opusDecisionReceipt,null,"quota exhaustion records no fabricated editorial decision receipt");

// An Opus outage pauses at a durable explicit terminal receipt; it never selects a substitute.
const paused = await resolveGaps({gaps: [makeGap()], frontier: makeFrontier(), opusClient: async () => { throw Object.assign(new Error("unavailable"), {code: "AUTH_UNAVAILABLE"}); }, policy});
assert.equal(paused.resolutions[0].terminalCode, "PAUSED_OPUS_UNAVAILABLE");
assert.equal(paused.terminalLedger.rows[0].opusDecisionReceipt,null,"Opus outage is an explicit non-decision and carries no synthetic receipt");

// Evidence or action gaps cannot be filled with generated residual IDs, even if a policy lists one.
const evidenceGap = makeGap({originalRequirement: {...requirement, evidenceRequired: true}});
const evidenceFrontier = makeFrontier({requirements: new Map([[requirement.requirementId, structuredClone(evidenceGap.originalRequirement)]])});
await assert.rejects(resolveGaps({gaps: [evidenceGap], frontier: evidenceFrontier, opusClient: opus({generatedResidualId: "residual-1", terminalCode: "RESOLVED"}), policy: {...policy, generatedResidualIds: ["residual-1"]}}), /not eligible for policy-qualified generation/);

// A changed current requirement is stale lineage and fails before provider or Opus work.
const staleFrontier = makeFrontier({requirements: new Map([[requirement.requirementId, {...requirement, query: "changed source"}]])});
await assert.rejects(resolveGaps({gaps: [makeGap()], frontier: staleFrontier, opusClient: opus({terminalCode: "NO_COVERAGE"}), policy}), error => error.code === "STALE_CHECKPOINT");

// The terminal ledger accepts only terminal rows, with all shared index receipt fields present.
const ledger = buildTerminalGapLedger([paused.resolutions[0]]);
assert.equal(ledger.rows[0].opusDecisionReceipt,null,"terminal pauses preserve absence of a real decision");
assert.equal(validateGapResolution(noRepeat.resolutions[0], {gap: makeGap(), frontier: makeFrontier()}).ok, true);

// The configured editorial object client may resolve P08 with Astra/Sol. Its
// model and transport evidence comes from the client envelope, never the JSON choice.
const p08Text = JSON.stringify({terminalCode: "NO_COVERAGE"});
const p08Time0 = "2026-10-04T00:00:00.000Z", p08Time1 = "2026-10-04T00:00:01.000Z";
const p08Sha = value => `sha256:${crypto.createHash("sha256").update(value).digest("hex")}`;
const p08Evidence = {
  schemaVersion: "PEditorialRouteEvidenceV1", taskName: "p08-gap-resolution", stageId: "P08", runId: `run-v1-${"9".repeat(64)}`,
  policyHash: p08Sha("policy"), logicalUnitId: p08Sha("unit"), executionHash: p08Sha("execution"),
  configuredModels: ["gpt-6-astra", "gpt-6-sol"], selectedModel: "gpt-6-sol", provider: "codex-subscription", transport: "codex-exec", accountId: "codex-b",
  reasoningEffort: "high", returnedModel: "gpt-6-sol", modelEvidence: "provider-response", identitySource: "provider", sessionId: "codex-session",
  requestId: "p08-request", responseId: "p08-response", providerRequestId: null, providerResponseId: null, budgetReservationId: "p08-budget",
  promptHash: p08Sha("prompt"), responseHash: p08Sha(p08Text), usage: {available: false}, startedAt: p08Time0, completedAt: p08Time1,
  attempts: [{attemptId: "p08-attempt", provider: "codex-subscription", transport: "codex-exec", model: "gpt-6-sol", accountId: "codex-b", status: "completed", code: null, nextEligibleAt: null, requestId: "p08-request", responseId: "p08-response", usage: {available: false}, startedAt: p08Time0, completedAt: p08Time1}],
};
let managedRequest;
const managedClient = {managedEditorialBudget: true, complete: async request => {
  managedRequest = request;
  return {text: p08Text, provider: "codex-subscription", model: "gpt-6-sol", requestId: "p08-request", budgetReservationId: "p08-budget", routeEvidence: p08Evidence};
}};
const managed = await resolveGaps({gaps: [makeGap()], frontier: makeFrontier(), opusClient: managedClient, policy});
assert.equal(Object.hasOwn(managedRequest, "provider"), false, "P08 object clients resolve the model from frozen options");
assert.equal(Object.hasOwn(managedRequest, "model"), false);
assert.equal(managed.resolutions[0].opusDecisionReceipt.model, "gpt-6-sol");
assert.equal(managed.resolutions[0].opusDecisionReceipt.routeEvidence.executionHash, p08Evidence.executionHash);

const managedExhausted = await resolveGaps({gaps: [makeGap()], frontier: makeFrontier(), opusClient: {managedEditorialBudget: true, complete: async () => { throw Object.assign(new Error("all configured models exhausted"), {code: "QUOTA_EXHAUSTED"}); }}, policy});
assert.equal(managedExhausted.resolutions[0].terminalCode, "QUOTA_EXHAUSTED");
assert.equal(managedExhausted.resolutions[0].opusDecisionReceipt, null, "exhaustion never creates a model decision receipt");
const partial=await resolveGaps({gaps: [makeGap(),makeGap({gapId:"gap-b"})], frontier: makeFrontier(), opusClient: {managedEditorialBudget: true, complete: async request => { if(JSON.parse(request.userText).gapId==="gap-a")throw Object.assign(new Error("not authorized"), {code: "AUTH_UNAVAILABLE"});return managedClient.complete(request); }}, policy});
assert.equal(partial.deferred.length,1,"typed editorial failure is retained as a deferred gap");
assert.equal(partial.deferred[0].code,"AUTH_UNAVAILABLE");
assert.equal(partial.resolutions[0].gapId,"gap-b","later independent gap still resolves");

// A deferred gap does not poison a later completed gap checkpoint.
const gapRoot=makeTestTempDir("p08-gap-units"),gapContext={root:gapRoot,episode:fixtureEpisode,runId:`run-v1-${"8".repeat(64)}`,policy:{editorialModelOptions:{policyHash:"fixture"}},runConfig:{inputHashes:{}}};
try{
 let calls=0;const unitResolver=async({gaps})=>{calls++;return gaps[0].gapId==="gap-a"?{resolutions:[],deferred:[{gapId:"gap-a",code:"AUTH_UNAVAILABLE"}]}:{resolutions:[{gapId:"gap-b",terminalCode:"NO_COVERAGE"}],deferred:[]};};
 const args={context:gapContext,frontier:makeFrontier(),opusClient:managedClient,policy,queryLedger:[],resolver:unitResolver};
 assert.equal((await checkpointGap({...args,gap:makeGap()})).deferred.length,1);
 assert.equal((await checkpointGap({...args,gap:makeGap({gapId:"gap-b"})})).resolutions[0].gapId,"gap-b");
 await checkpointGap({...args,gap:makeGap({gapId:"gap-b"})});assert.equal(calls,2,"completed gap is reused after a peer defers");
 const stored={workUnits:openStageRetryStore({root:gapRoot}).listWorkUnits()};assert(Object.keys(stored.workUnits).some(key=>key.includes("P08:deferred:")));
}finally{removeTempDirSafe(gapRoot);}

const p08Fixture=createLunaTransportFixture({taskName:"p08-independent-review",base:process.cwd()}),p08Context=p08Fixture.context;
try {
 const reviewText=JSON.stringify({verdict:"PASS",findings:[],gapIds:["gap-reviewed"]}),lunaReceipt=makeLunaReceipt({context:p08Context,taskName:"p08-independent-review",text:reviewText,sessionId:"reviewer-session",requestId:"reviewer-request"}),producer={provider:"claude-local",model:"claude-opus-5-5",requestId:"producer-request",budgetReservationId:"producer-budget",decisionHash:"a".repeat(64),routeEvidence:{sessionId:"producer-session",selectedModel:"claude-opus-5-5",provider:"claude-local",requestId:"producer-request"}},resolved={gapId:"gap-reviewed",terminalCode:"RESOLVED",selectedCandidateId:"candidate-widened",originalRequirement:{opportunityId:"op-widened",beatId:"beat-widened",sourceSpan:{wordIds:["word-a","word-b"]},candidateTreatmentIds:["still-motion"]},opusDecisionReceipt:producer};
 const reviewed=await reviewP08WidenedPicks({context:p08Context,allocation:{allocationId:"allocation-current",beats:[]},resolutions:[resolved],sourceMaterializations:{assets:[{candidateId:"candidate-widened",sourceHash:"a".repeat(64)}]},lunaClient:{complete:async()=>({text:reviewText,routeEvidence:lunaReceipt})}});
 assert.equal(reviewed.scope,"P08_WIDENED_PICK");assert.equal(reviewed.reviewerIdentity.model,"gpt-6-luna");assert.equal(reviewed.verdict,"PASS");
 const reviewSchema=JSON.parse(fs.readFileSync("build/schemas/PIndependentReviewV1.schema.json","utf8"));assert.deepEqual(validateSchema(reviewed,reviewSchema),[]);
 const sameSessionReceipt=makeLunaReceipt({context:p08Context,taskName:"p08-independent-review",text:reviewText,sessionId:"producer-session",requestId:"same-session-request"});
 await assert.rejects(reviewP08WidenedPicks({context:p08Context,allocation:{allocationId:"allocation-current",beats:[]},resolutions:[resolved],sourceMaterializations:{assets:[{candidateId:"candidate-widened"}]},lunaClient:{complete:async()=>({text:reviewText,routeEvidence:sameSessionReceipt})}}),error=>error.code==="QA_BLOCK");
} finally {p08Fixture.cleanup();}

const allocationReceipt={provider:"claude-local",model:"claude-opus-5-5",requestId:"allocation-request",budgetReservationId:"allocation-budget",decisionHash:"b".repeat(64)},widenedResolution={gapId:"gap-new",terminalCode:"RESOLVED",selectedCandidateId:"candidate-new",originalRequirement:{opportunityId:"op-new",beatId:"beat-new",sourceSpan:{wordIds:["word-start","word-end"]},candidateTreatmentIds:["still-motion"]},opusDecisionReceipt:allocationReceipt},baseAllocation={schemaVersion:"StoryboardAllocationV1",episodeId:fixtureEpisode,allocationId:"allocation-base",beats:[{beatId:"beat-existing",wordStartMs:0,wordEndMs:300,candidateId:"candidate-old",treatmentId:"still-motion",opportunityIds:["op-old"],rationale:"Existing allocation",fallbackChain:[],parameterOptions:[],opusDecisionReceipt:allocationReceipt}],opusDecisionReceipt:allocationReceipt},applyArgs={allocation:baseAllocation,resolutions:[widenedResolution],opportunities:[widenedResolution.originalRequirement],alignment:{words:[{wordId:"word-start",startMs:500,endMs:600},{wordId:"word-end",startMs:700,endMs:800}]},inventorySummary:{usable:[{opportunityId:"op-new",candidateId:"candidate-new",kind:"image",treatmentOptions:["still-motion"]}]}};
assert.throws(()=>applyReviewedWidenedPicks({...applyArgs,sourceMaterializations:{assets:[]}}),{code:"COVERAGE_BLOCK"});
assert.throws(()=>applyReviewedWidenedPicks({...applyArgs,sourceMaterializations:{assets:[{candidateId:"candidate-new",sourceHash:"c".repeat(64)}]}}),error=>error.code==="COVERAGE_BLOCK"&&/no P06 qualified catalog image treatment/.test(error.message),"P08 refuses a reviewed real still without a qualified catalog image treatment");
const p08Source=fs.readFileSync("build/tools/p08_gap_resolution.mjs","utf8");assert.doesNotMatch(p08Source,/requires a separately reviewed allocation revision/);assert.match(p08Source,/reviewP08WidenedPicks\(/);assert.match(p08Source,/p08ResolveGaps/);
console.log("P08 bounded gap resolution tests passed");
