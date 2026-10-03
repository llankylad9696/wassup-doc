import assert from "node:assert/strict";
import {assertFixtureEpisode, FIXTURE_RANGE_LABEL} from "./lib/fixture_episode.mjs";
import {resolveGaps, validateGapResolution, buildTerminalGapLedger} from "./p08_gap_resolution.mjs";
import {buildQueryVariants} from "./lib/query_builder.mjs";
import {loadProviderContract} from "./lib/provider_contracts.mjs";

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
console.log("P08 bounded gap resolution tests passed");
