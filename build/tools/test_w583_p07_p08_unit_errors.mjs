#!/usr/bin/env node
// W583: one bad P07/P08 unit closes only that unit; it never reaches classifyPFailure as an untyped SCHEMA_MISMATCH.
// Injected clients and fixtures only (no network, no Claude bridge). Run from the repo root: node build/tools/test_w583_p07_p08_unit_errors.mjs
import assert from "node:assert/strict";
import crypto from "node:crypto";
import os from "node:os";
import path from "node:path";
import {FIXTURE_RANGE_LABEL, assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {allocateBaseAndSignature as allocateBaseAndSignatureWithRhythm, VALIDATION_REPAIR_TEXT, REVIEW_REPAIR_TEXT} from "./p07_base_allocation.mjs";
import {resolveOverlays as resolveOverlaysWithRhythm} from "./p07_overlay_resolution.mjs";
import {allocateWithSeparateCheckpoints as allocateWithSeparateCheckpointsWithRhythm} from "./p07_allocate.mjs";
import {resolveGaps, ladderPickEvidence, closeDroppedPicks, reviewP08WidenedPicks, reviewWidenedPicksDroppingFailures} from "./p08_gap_resolution.mjs";
import {loadFallbackLadderPolicy, checkOneCandidate} from "./lib/fallback_ladder.mjs";
import {finalizeVisualPlan} from "./lib/p03_visual_plan.mjs";
import {classifyPFailure} from "./lib/p_stage_runtime.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
import {createLunaTransportFixture, makeLunaReceipt} from "./fixtures/p_luna_transport_fixture.mjs";
import {loadEditRhythmPolicy} from "./lib/edit_rhythm.mjs";

const episodeId = assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-").at(-1), "W583 unit error fixtures");
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const loadedRhythmPolicy=loadEditRhythmPolicy(process.cwd()).policy,fixtureRhythmPolicy={...loadedRhythmPolicy,rest:{...loadedRhythmPolicy.rest,heavyIntensityThreshold:2},treatments:{...loadedRhythmPolicy.treatments,graphicCategories:[],heavyCategories:[],textTreatmentPatterns:[],animatedTreatmentPatterns:[]}};
const fixtureRhythmPlan=args=>{const requirements=Array.isArray(args?.opportunities)?args.opportunities:args?.opportunities?.requirements||[],ids=[...new Set([...requirements.map(row=>row.beatId),...(args?.baseAllocation?.beats||[]).map(row=>row.beatId)].filter(Boolean))];return {schemaVersion:"EditRhythmPlanV1",heroBeatIds:ids,sections:[{sectionId:"fixture",startMs:0,endMs:1_000_000_000,heroBeatIds:ids,graphicsBudget:{overlaysPerMinute:1_000_000,signatureTreatmentsPerSection:1_000_000},intensityCurve:ids.map(beatId=>({beatId,intensity:0})),restWindows:[]}]};};
const withRhythm=args=>({rhythmPlan:args.rhythmPlan||fixtureRhythmPlan(args),rhythmPolicy:args.rhythmPolicy||fixtureRhythmPolicy,...args});
const allocateBaseAndSignature=args=>allocateBaseAndSignatureWithRhythm(withRhythm(args));
const allocateWithSeparateCheckpoints=args=>allocateWithSeparateCheckpointsWithRhythm(withRhythm(args));
const resolveOverlays=args=>resolveOverlaysWithRhythm(withRhythm(args));
const answer = (text, request, extra = {}) => ({text: typeof text === "string" ? text : JSON.stringify(text), authoredBy: {provider: "claude-local", model: "claude-opus-5-5", requestId: request.requestId}, ...extra});

// ---- P07 base allocation fixture --------------------------------------------------------------------------------------
const opportunities = {episodeId, requirements: [
  {opportunityId: "op-base", beatId: "beat-base", kind: "base", requiredness: "MANDATORY", candidateTreatmentIds: ["push"], wordIds: ["w-000001"]},
  {opportunityId: "op-signature", beatId: "beat-signature", kind: "signature", requiredness: "MANDATORY", candidateTreatmentIds: ["map"], wordIds: ["w-000002"]},
]};
const wordAlignment = {episodeId, words: [{wordId: "w-000001", text: "first", startMs: 0, endMs: 500, confidence: 1}, {wordId: "w-000002", text: "second", startMs: 500, endMs: 1000, confidence: 1}]};
const inventory = {schemaVersion: "InventorySummaryV1", candidateHash: sha("candidate-ledger"), capabilitySnapshotHash: sha("capabilities"), terminalGap: [],
  usable: [{candidateId: "candidate-base", opportunityId: "op-base", treatmentOptions: ["push"]}, {candidateId: "candidate-signature", opportunityId: "op-signature", treatmentOptions: ["map"]}],
  qualifiedTreatmentCoverage: {covered: 2, total: 2, opportunities: [{opportunityId: "op-base", status: "COVERED"}, {opportunityId: "op-signature", status: "COVERED"}]}};
const capabilities = {registryHash: inventory.capabilitySnapshotHash, treatments: [{id: "push", status: "qualified"}, {id: "map", status: "qualified"}]};
const decision = rows => ({beats: rows.map(row => ({...row, rationale: "The selected treatment fits the sourced beat.", fallbackChain: [], parameterOptions: []}))});
const choices = [
  {beatId: "beat-base", candidateId: "candidate-base", treatmentId: "push", opportunityIds: ["op-base"]},
  {beatId: "beat-signature", candidateId: "candidate-signature", treatmentId: "map", opportunityIds: ["op-signature"]},
];
const budget = {remainingUsd: 1, estimatedUsd: 0.2, reservationId: "budget-w583"};
const scripted = replies => { const calls = []; const client = async request => { calls.push(request); const reply = replies[Math.min(calls.length, replies.length) - 1]; return typeof reply === "function" ? reply(request) : answer(reply, request); }; return {calls, client}; };
const allocate = (client, extra = {}) => allocateBaseAndSignature({inventory, opportunities, wordAlignment, opusClient: client, opusBudget: budget, partId: "chapter-a", ...extra});

// 1. Invalid JSON gets one repair re-ask that carries the validator errors, then the part proceeds.
{
  const {calls, client} = scripted(["not json {", decision(choices)]);
  const allocation = await allocate(client);
  assert.equal(allocation.beats.length, 2);
  assert.equal(calls.length, 2, "exactly one repair re-ask");
  assert.equal(calls[1].requestId, `${calls[0].requestId}-r1`);
  const repair = JSON.parse(calls[1].userText).repair;
  assert.equal(repair.instruction, VALIDATION_REPAIR_TEXT);
  assert.match(repair.errors[0], /not valid JSON/);
}
// 2. Unknown beat ID / fabricated option twice: QA_BLOCK naming the part and its errors after exactly one repair.
for (const [label, bad, pattern] of [["unknown beat", decision([{...choices[0], beatId: "beat-invented"}, choices[1]]), /unknown beat ID beat-invented/], ["fabricated option", decision([{...choices[0], candidateId: "invented"}, choices[1]]), /stale or unqualified/]]) {
  const {calls, client} = scripted([bad]);
  const error = await allocate(client).then(() => null, value => value);
  assert.ok(error, `${label} must not pass`);
  assert.equal(error.code, "QA_BLOCK", label);
  assert.equal(error.partId, "chapter-a");
  assert.match(error.message, /\(part chapter-a\)/);
  assert.ok(error.errors.some(row => pattern.test(row)), label);
  assert.equal(calls.length, 2, `${label}: the repair re-ask happens at most once`);
  assert.equal(classifyPFailure({error}).error.code, "QA_BLOCK", "never SCHEMA_MISMATCH");
}
// 3. A part that already used its repair (caller's reviewer repair) is not re-asked again.
{
  const {calls, client} = scripted([decision([choices[0]])]);
  await assert.rejects(allocate(client, {repair: {instruction: REVIEW_REPAIR_TEXT, findings: ["x"]}, repairBudget: {left: 0}}), error => error.code === "QA_BLOCK" && /mandatory signature/.test(error.message));
  assert.equal(calls.length, 1);
}
// 4. Transport-class bridge failures surface as TRANSPORT_FAILURE without PAUSE, so the classifier backs off and retries.
for (const thrown of [{code: "claude-timeout"}, {code: "ECONNRESET"}, {code: "ETIMEDOUT"}, {errorClass: "RATE_LIMIT"}, {code: "TRANSPORT_FAILURE", action: "PAUSE_CHECKPOINT"}]) {
  const error = await allocate(async () => { throw Object.assign(new Error("bridge"), thrown); }).then(() => null, value => value);
  assert.equal(error.code, "TRANSPORT_FAILURE", JSON.stringify(thrown));
  assert.equal(error.action, undefined);
  assert.equal(classifyPFailure({error}).status, "BACKOFF", JSON.stringify(thrown));
}
{
  const error = await allocate(async request => ({transportStatus: "failed", errorClass: "claude-timeout", requestId: request.requestId})).then(() => null, value => value);
  assert.equal(error.code, "TRANSPORT_FAILURE"); assert.equal(classifyPFailure({error}).status, "BACKOFF");
  const offline = await allocate(async () => { throw new Error("offline"); }).then(() => null, value => value);
  assert.equal(offline.code, "AUTH_UNAVAILABLE"); assert.equal(offline.action, "PAUSE_CHECKPOINT", "non-transport outages still pause");
}
// 5. An engine/route defect still throws its TypeError and is never re-asked.
{
  const {calls, client} = scripted([request => ({text: JSON.stringify(decision(choices)), authoredBy: {provider: "someone-else", model: "x", requestId: request.requestId}})]);
  await assert.rejects(allocate(client), error => error instanceof TypeError && /configured production Opus route/.test(error.message));
  assert.equal(calls.length, 1);
}

// ---- P07 overlay resolution -----------------------------------------------------------------------------------------
{
  const receipt = {provider: "claude-local", model: "claude-opus-5-5", requestId: "base-request", budgetReservationId: "base-budget", decisionHash: sha("base-allocation")};
  const baseAllocation = {schemaVersion: "StoryboardAllocationV1", episodeId, allocationId: "allocation-fixture", opusDecisionReceipt: receipt,
    beats: [{beatId: "beat-2", wordStartMs: 1500, wordEndMs: 2800, candidateId: "candidate-2", treatmentId: "base-treatment", opportunityIds: ["op-2"], rationale: "fixture", fallbackChain: [], parameterOptions: [], opusDecisionReceipt: receipt}]};
  const alignment = {artifactType: "NarrationAlignmentV1", schemaVersion: "1.0.0", audio: {sha256: sha("fixture-audio"), durationMs: 4000, sampleRateHz: 48000},
    words: [{wordId: "w-000003", text: "worked", startMs: 1500, endMs: 2100, confidence: 1}, {wordId: "w-000004", text: "here", startMs: 2100, endMs: 2800, confidence: 1}],
    chapters: [{chapterId: "chapter-1", startMs: 1500, endMs: 2800, startWordId: "w-000003", endWordId: "w-000004"}],
    provenance: {source: "S05", retained: true, sourceArtifactPath: `videos/${episodeId}/build/transcript/audio.json`, sourceArtifactHash: sha("fixture-source-audio"), adapter: "narration-alignment-v1", adapterVersion: "1.0.0", engineCommit: "a".repeat(40), inputFingerprint: sha("fixture-fingerprint")}};
  const option = {optionId: "option-lower-third", beatId: "beat-2", selectedCandidateId: "candidate-2", treatmentId: "lower-third", kind: "lower-third", requiresTracking: false, startWordId: "w-000003", endWordId: "w-000004", cooldownGroup: "identity", entityId: "entity-ada"};
  const repaired = scripted([{selectedOptionIds: ["invented-option"]}, {selectedOptionIds: ["option-lower-third"]}]);
  const resolution = await resolveOverlays({baseAllocation, options: [option], wordAlignment: alignment, opusClient: repaired.client, partId: "chapter-1"});
  assert.deepEqual(resolution.overlays.map(row => row.optionId), ["option-lower-third"]);
  assert.equal(repaired.calls.length, 2); assert.match(JSON.parse(repaired.calls[1].userText).repair.errors[0], /fabricated unknown option ID invented-option/);
  const twice = scripted([{selectedOptionIds: ["invented-option"]}]);
  await assert.rejects(resolveOverlays({baseAllocation, options: [option], wordAlignment: alignment, opusClient: twice.client, partId: "chapter-1"}), error => error.code === "QA_BLOCK" && error.partId === "chapter-1" && /fabricated unknown option ID/.test(error.message));
  assert.equal(twice.calls.length, 2, "overlay repair happens at most once");
  const timeout = await resolveOverlays({baseAllocation, options: [option], wordAlignment: alignment, opusClient: async () => { throw Object.assign(new Error("slow"), {code: "claude-timeout"}); }}).then(() => null, value => value);
  assert.equal(timeout.code, "TRANSPORT_FAILURE"); assert.equal(classifyPFailure({error: timeout}).status, "BACKOFF");
}

// ---- P07 chapter parts: reviewer FAIL re-asks that part once; the sibling part proceeds untouched ------------------------
{
  const lunaFixture = createLunaTransportFixture({taskName: "p07-independent-review", base: process.cwd()});
  const runId = `run-v1-${"e".repeat(64)}`;
  const alignment = {artifactType: "NarrationAlignmentV1", schemaVersion: "1.0.0", audio: {sha256: sha("fixture-audio"), durationMs: 1000, sampleRateHz: 48000}, words: wordAlignment.words,
    chapters: [{chapterId: "chapter-a", startMs: 0, endMs: 500, startWordId: "w-000001", endWordId: "w-000001"}, {chapterId: "chapter-b", startMs: 500, endMs: 1000, startWordId: "w-000002", endWordId: "w-000002"}],
    provenance: {source: "S05", retained: true, sourceArtifactPath: `videos/${episodeId}/build/transcript/audio.json`, sourceArtifactHash: sha("source-audio"), adapter: "narration-alignment-v1", adapterVersion: "1.0.0", engineCommit: "a".repeat(40), inputFingerprint: sha("alignment")}};
  const reviewer = verdictFor => async ({allocation, overlays, scope, inputHash, chapterId}) => {
    const producerRequest = overlays ? overlays.opusDecisionReceipt.requestId : allocation.opusDecisionReceipt.requestId, verdict = verdictFor({scope, chapterId}), sessionId = `reviewer-${scope}-${crypto.randomUUID()}`;
    const routeEvidence = makeLunaReceipt({context: {...lunaFixture.context, root: lunaFixture.root, episode: episodeId, runId, stageId: "P07"}, taskName: "p07-independent-review", accountId: "codex-b", transport: "codex-session", sessionId, requestId: `independent-${sessionId}`, text: JSON.stringify({verdict, findings: []}), requestedOutputTokens: 8000});
    return {episodeId, runId, reviewId: `review-${scope}`, scope, producerIdentity: {provider: "claude-local", model: "claude-opus-5-5", sessionId: producerRequest, requestId: producerRequest},
      reviewerIdentity: {provider: "codex-subscription", model: "gpt-6-luna", sessionId, requestId: `independent-${sessionId}`, accountId: "codex-b", transport: "codex-session"},
      route: {provider: "codex-subscription", model: "gpt-6-luna", reasoningEffort: "high", accountId: "codex-b", transport: "codex-session"}, routeEvidence, inputHashes: {allocation: `sha256:${inputHash}`}, observedMediaHashes: [],
      findings: verdict === "FAIL" ? ["shot contradicts the narration"] : [], verdict, requestId: `independent-${sessionId}`, responseId: `response-${sessionId}`, usage: {available: false}, reviewedAt: "2026-10-15T00:00:00.000Z"};
  };
  const baseCalls = {}, baseClient = async request => {
    const payload = JSON.parse(request.userText), beatId = payload.options[0].beatId;
    (baseCalls[beatId] ||= []).push(payload);
    return answer(decision(choices.filter(row => row.beatId === beatId)), request);
  };
  const overlayClient = async request => answer({selectedOptionIds: []}, request);
  const run = async (verdictFor, label) => {
    const root = makeTestTempDir(`w583-p07-${label}-`), reviews = [];
    for (const key of Object.keys(baseCalls)) delete baseCalls[key];
    try {
      const review = reviewer(verdictFor), track = args => { reviews.push(`${args.scope}:${args.chapterId}`); return review(args); };
      const result = await allocateWithSeparateCheckpoints({root, episodeId, runId, stageRunId: "stage-w583", inventory: {...inventory, capabilitySnapshot: capabilities}, opportunities: opportunities.requirements, wordAlignment: alignment,
        baseClient, overlayClient, opusBudget: budget, context: {...lunaFixture.context, root: lunaFixture.root, episode: episodeId, runId, stageId: "P07"}, reviewAllocation: track, reviewOverlays: track}).then(value => ({value}), error => ({error}));
      return {...result, reviews, calls: structuredClone(baseCalls)};
    } finally { assert.ok(path.resolve(root).startsWith(path.resolve(os.tmpdir()) + path.sep)); removeTempDirSafe(root); }
  };
  try {
    let failed = 0;
    const once = await run(({scope, chapterId}) => scope === "P07_BASE" && chapterId === "chapter-a" && failed++ === 0 ? "FAIL" : "PASS", "once");
    assert.equal(once.error, undefined, once.error?.message);
    assert.equal(once.calls["beat-base"].length, 2, "the failed part is re-asked exactly once");
    assert.deepEqual(once.calls["beat-base"][1].repair.findings, ["shot contradicts the narration"]);
    assert.equal(once.calls["beat-base"][1].repair.instruction, REVIEW_REPAIR_TEXT);
    assert.equal(once.calls["beat-base"][1].repair.previousBeats[0].beatId, "beat-base");
    assert.equal(once.calls["beat-signature"].length, 1, "the sibling part proceeds with its single call");
    assert.equal(once.value.allocation.beats.length, 2);
    const always = await run(({scope, chapterId}) => scope === "P07_BASE" && chapterId === "chapter-a" ? "FAIL" : "PASS", "always");
    assert.equal(always.error.code, "QA_BLOCK"); assert.equal(always.error.partId, "chapter-a"); assert.match(always.error.message, /part chapter-a: shot contradicts the narration/);
    assert.equal(always.calls["beat-base"].length, 2, "a second reviewer FAIL is a QA_BLOCK, never a third Opus call");
    assert.equal(classifyPFailure({error: always.error}).error.code, "QA_BLOCK");
  } finally { lunaFixture.cleanup(); }
}

// ---- P08: fabricated editorial choice closes only that optional gap ----------------------------------------------------
const protectedContext = {mode: "structured", exactQuery: null, entities: ["Hoover Dam"], places: ["Black Canyon"], eras: [], exclusions: ["modern office"]};
const reqFor = (id, extra = {}) => ({opportunityId: id, beatId: `beat-${id}`, requiredness: "optional", ...extra});
const gapFor = requirement => ({gapId: `gap-${requirement.opportunityId}`, originalRequirement: structuredClone(requirement), completedVariants: [], providersTried: [], rejectionReasons: [], protectedContext: structuredClone(protectedContext), allowableWidening: []});
const plainFrontier = requirements => ({root: process.cwd(), runId: `run-v1-${"9".repeat(64)}`, requirements: new Map(requirements.map(row => [row.opportunityId, structuredClone(row)])), queries: [], providers: new Map(), recordPage() {}, nextPageWork() { return null; }});
const opusByGap = table => async request => { const gapId = JSON.parse(request.userText).gapId; return {...table[gapId], authoredBy: {provider: "claude-local", model: "claude-opus-5-5", requestId: `opus-${gapId}`}, provider: "claude-local", model: "claude-opus-5-5"}; };
const gapPolicy = {wideningSteps: [], estimatedUsd: 0.1, maxOutputTokens: 1200, opusBudget: {reservationId: "reservation-w583", remainingUsd: 1}, qualifiedFallbackIds: ["fallback-1"]};
const resolvedRows = async ids => (await resolveGaps({gaps: ids.map(id => gapFor(reqFor(id))), frontier: plainFrontier(ids.map(id => reqFor(id))), policy: gapPolicy, opusClient: opusByGap(Object.fromEntries(ids.map(id => [`gap-${id}`, {fallbackId: "fallback-1", terminalCode: "RESOLVED"}])))})).resolutions;
{
  const requirements = [reqFor("op-a"), reqFor("op-b")];
  const result = await resolveGaps({gaps: requirements.map(gapFor), frontier: plainFrontier(requirements), policy: gapPolicy, opusClient: opusByGap({"gap-op-a": {candidateId: "invented", terminalCode: "RESOLVED"}, "gap-op-b": {fallbackId: "fallback-1", terminalCode: "RESOLVED"}})});
  assert.deepEqual(result.resolutions.map(row => `${row.gapId}:${row.terminalCode}`), ["gap-op-a:NO_COVERAGE", "gap-op-b:RESOLVED"], "the sibling gap proceeds");
  assert.equal(result.resolutions[0].rejectionReasons.at(-1).code, "EDITORIAL_CHOICE_INVALID");
  assert.equal(result.resolutions[0].opusDecisionReceipt.requestId, "opus-gap-op-a", "the editorial receipt stays as evidence");
  assert.equal(result.resolutions[0].selectedCandidateId, undefined);
  const required = reqFor("op-c", {requiredness: "MANDATORY"});
  await assert.rejects(resolveGaps({gaps: [gapFor(required)], frontier: plainFrontier([required]), policy: gapPolicy, opusClient: opusByGap({"gap-op-c": {candidateId: "invented", terminalCode: "RESOLVED"}})}), error => error instanceof TypeError && /outside the completed provider variants/.test(error.message), "a required gap keeps current behaviour");
}

// ---- P08 ladder: one checker throw closes only that candidate; the rest of the page is still checked --------------------
{
  const ladderPolicy = loadFallbackLadderPolicy(process.cwd());
  const plan = finalizeVisualPlan({visualRole: "process", idealShot: "ideal process", subject: "dam", place: "Black Canyon", era: {label: "1930s", fromYear: 1931, toYear: 1936}, mustShow: [], mustAvoid: [], queries: {literal: "Hoover Dam", location: "Black Canyon aerial", action: "concrete pouring", era: "Hoover Dam construction", generic: "concrete pouring construction"}});
  const requirement = reqFor("op-ladder", {visualPlan: plan});
  const ladderFrontier = () => {
    const frontier = {root: process.cwd(), runId: `run-v1-${"9".repeat(64)}`, requirements: new Map([[requirement.opportunityId, structuredClone(requirement)]]), queries: [], providers: new Map(["wikimedia", "internet-archive", "pixabay", "usgs-3dep", "brandfetch"].map(id => [id, {}])),
      nextPageWork({queryVariantId}) { const query = frontier.queries.find(row => row.variantId === queryVariantId); return {query, workUnitId: `wu-${queryVariantId}`, adapter: {fn: async (text, options) => ({providerId: query.providerId, query: text, options})}}; },
      recordPage(work, response) { const ids = response.providerId === "internet-archive" && response.query === "Hoover Dam" ? ["bad-content", "good-1", "good-2"] : []; const candidates = ids.map(candidateId => ({candidateId, providerId: response.providerId})); return {pageResponse: {candidateIds: ids, candidates}}; },
      recordCandidate() {}, deferFrontier() {}};
    return frontier;
  };
  const eligible = {decision: "ELIGIBLE_FOR_EDITORIAL_REVIEW", checks: [{status: "PASS"}]};
  const checked = [];
  const checker = async ({candidate}) => { checked.push(candidate.candidateId); if (candidate.candidateId === "bad-content") throw Object.assign(new Error("100 MB panorama"), {code: "PROVIDER_CONTENT_TOO_LARGE"}); return eligible; };
  const ladderRun = check => resolveGaps({gaps: [gapFor(requirement)], frontier: ladderFrontier(), policy: {...gapPolicy, fallbackLadder: ladderPolicy, checkCandidate: check, generatedAllowance: 0}, opusClient: async request => ({candidateId: JSON.parse(request.userText).options[0].candidateId, terminalCode: "RESOLVED", authoredBy: {provider: "claude-local", model: "claude-opus-5-5", requestId: "opus-ladder"}, provider: "claude-local", model: "claude-opus-5-5"})});
  const result = await ladderRun(checker);
  assert.deepEqual(checked, ["bad-content", "good-1", "good-2"], "the rest of the page is still checked");
  assert.deepEqual(result.ladder[0].rungs[0].acceptedCandidateIds, ["good-1", "good-2"]);
  assert.equal(result.resolutions[0].terminalCode, "RESOLVED");
  assert.ok(result.resolutions[0].rejectionReasons.some(row => row.code === "PROVIDER_CONTENT_TOO_LARGE" && row.reason.includes("bad-content")));
  await assert.rejects(ladderRun(async () => { throw new TypeError("checker bug"); }), error => error instanceof TypeError && error.message === "checker bug", "an engine defect in the checker still throws");
  const deferred = await ladderRun(async () => { throw Object.assign(new Error("pair deferred"), {code: "TRANSPORT_FAILURE"}); });
  assert.equal(deferred.deferred[0].code, "TRANSPORT_FAILURE", "a checker deferral still defers the gap");
  const reasons = [];
  assert.equal(await checkOneCandidate({checker: async () => { throw Object.assign(new Error("empty"), {code: "PROVIDER_CONTENT_EMPTY"}); }, candidate: {candidateId: "c1"}, requirement, variant: {}, rejectionReasons: reasons}), null);
  assert.equal(reasons[0].code, "PROVIDER_CONTENT_EMPTY");
  await assert.rejects(checkOneCandidate({checker: async () => { throw new ReferenceError("undefinedName"); }, candidate: {candidateId: "c2"}, requirement, variant: {}, rejectionReasons: reasons}), ReferenceError);
}

// ---- P08 ladder picks: unusable content drops only that optional pick; transport retries; required keeps behaviour --------
{
  const requirements = [reqFor("op-a"), reqFor("op-b"), reqFor("op-c", {requiredness: "MANDATORY"})];
  const pick = id => ({gapId: `gap-${id}`, selectedCandidateId: `cand-${id}`, originalRequirement: {opportunityId: id}});
  const units = {"cand-op-a": {status: "DEFERRED", cause: {code: "PROVIDER_CONTENT_TOO_LARGE"}}, "cand-op-b": {status: "DEFERRED", cause: {code: "claude-timeout", nextEligibleAt: "2026-10-15T01:00:00.000Z"}}, "cand-op-c": {status: "DEFERRED", cause: {code: "PROVIDER_CONTENT_TOO_LARGE"}}};
  const ladderCandidates = Object.fromEntries(Object.keys(units).map(id => [id, {candidateId: id}]));
  const args = picks => ({context: {}, picks, ladderCandidates, checkPair: async ({candidate}) => units[candidate.candidateId], opportunities: requirements, sourceMaterializations: {assets: []}, inventorySummary: {usable: []}});
  const evidence = await ladderPickEvidence(args([pick("op-a")]));
  assert.deepEqual(evidence.dropped.map(row => `${row.gapId}:${row.code}`), ["gap-op-a:PROVIDER_CONTENT_TOO_LARGE"]);
  const transport = await ladderPickEvidence(args([pick("op-a"), pick("op-b")])).then(() => null, value => value);
  assert.equal(transport.code, "TRANSPORT_FAILURE", "a bridge timeout on a pick backs off instead of SCHEMA_MISMATCH"); assert.equal(transport.nextEligibleAt, "2026-10-15T01:00:00.000Z");
  await assert.rejects(ladderPickEvidence(args([pick("op-c")])), {code: "PROVIDER_CONTENT_TOO_LARGE"}, "a required gap keeps current behaviour");
  // The dropped optional pick closes as NO_COVERAGE; its RESOLVED siblings are untouched.
  const rows = await resolvedRows(["op-a", "op-b"]);
  const closed = closeDroppedPicks(rows, evidence.dropped);
  assert.deepEqual(closed.map(row => `${row.gapId}:${row.terminalCode}`), ["gap-op-a:NO_COVERAGE", "gap-op-b:RESOLVED"]);
  assert.equal(closed[0].selectedFallbackId, undefined); assert.equal(closed[1].selectedFallbackId, "fallback-1");
  assert.equal(closed[0].rejectionReasons.at(-1).code, "PROVIDER_CONTENT_TOO_LARGE");
}

// ---- P08 widened-pick review: a FAIL drops only the picks it names; the rest are reviewed once more and applied ----------
{
  const rows = await resolvedRows(["op-a", "op-b", "op-c"]);
  const seen = [], scripted = verdicts => async ({resolutions}) => { const resolved = resolutions.filter(row => row.terminalCode === "RESOLVED").map(row => row.gapId); seen.push(resolved); const next = verdicts[seen.length - 1]; return {verdict: next.verdict, findings: ["off-topic"], failedGapIds: next.failed || []}; };
  const once = await reviewWidenedPicksDroppingFailures({review: scripted([{verdict: "FAIL", failed: ["gap-op-a"]}, {verdict: "PASS"}]), resolutions: rows});
  assert.deepEqual(once.resolutions.map(row => `${row.gapId}:${row.terminalCode}`), ["gap-op-a:NO_COVERAGE", "gap-op-b:RESOLVED", "gap-op-c:RESOLVED"]);
  assert.deepEqual(seen, [["gap-op-a", "gap-op-b", "gap-op-c"], ["gap-op-b", "gap-op-c"]]);
  assert.equal(once.review.verdict, "PASS");
  seen.length = 0;
  const twice = await reviewWidenedPicksDroppingFailures({review: scripted([{verdict: "FAIL", failed: ["gap-op-a"]}, {verdict: "FAIL"}]), resolutions: rows});
  assert.equal(seen.length, 2, "at most one re-review");
  assert.equal(twice.review, null); assert.ok(twice.resolutions.every(row => row.terminalCode === "NO_COVERAGE"));
  const requiredRow = {...rows[0], originalRequirement: {...rows[0].originalRequirement, requiredness: "MANDATORY"}};
  seen.length = 0;
  await assert.rejects(reviewWidenedPicksDroppingFailures({review: scripted([{verdict: "FAIL", failed: ["gap-op-a"]}]), resolutions: [requiredRow, rows[1]]}), {code: "QA_BLOCK"});
  // The reviewer's attribution travels off the artifact: PIndependentReviewV1 keeps its exact shape.
  const lunaFixture = createLunaTransportFixture({taskName: "p08-independent-review", base: process.cwd()});
  try {
    const text = JSON.stringify({verdict: "FAIL", findings: ["gap-op-a is off-topic"], gapIds: ["gap-op-a", "gap-op-b"], failedGapIds: ["gap-op-a", "gap-invented"]});
    const producerRows = rows.slice(0, 2).map(row => ({...row, opusDecisionReceipt: {...row.opusDecisionReceipt, routeEvidence: {sessionId: "producer-session", selectedModel: "claude-opus-5-5", provider: "claude-local", requestId: row.opusDecisionReceipt.requestId}}}));
    let request;
    const review = await reviewP08WidenedPicks({context: lunaFixture.context, allocation: {allocationId: "allocation-current", beats: []}, resolutions: producerRows, sourceMaterializations: {assets: []}, lunaClient: {complete: async value => { request = value; return {text, routeEvidence: makeLunaReceipt({context: lunaFixture.context, taskName: "p08-independent-review", text, sessionId: "reviewer-session", requestId: "reviewer-request"})}; }}});
    assert.ok(request.responseJsonSchema.required.includes("failedGapIds"));
    assert.equal(review.verdict, "FAIL"); assert.deepEqual(review.failedGapIds, ["gap-op-a"], "only expected gap IDs are attributed");
    assert.equal(Object.keys(review).includes("failedGapIds"), false); assert.equal(JSON.stringify(review).includes("failedGapIds"), false);
  } finally { lunaFixture.cleanup(); }
}

console.log("W583 PASS: P07 parts get one repair re-ask then a typed QA_BLOCK naming the part; bridge timeouts back off as TRANSPORT_FAILURE; P08 fabricated choices, unusable ladder picks, checker throws and reviewer FAILs close only their unit while siblings proceed; engine defects still throw.");
