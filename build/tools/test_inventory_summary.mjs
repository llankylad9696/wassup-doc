#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {FIXTURE_RANGE_LABEL, assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {buildCoverageMatrix, buildInventorySummary, validateInventoryGate} from "./lib/inventory_summary.mjs";
import {validateCandidateCheck,buildCandidateCheckContext} from "./lib/candidate_checks.mjs";
import {validateCandidateV2} from "./lib/candidate_normalizer.mjs";
import {sealDataValueRow, sealDataValueSet, valueIdFor} from "./lib/p_data_values.mjs";
import {loadFallbackLadderPolicy} from "./lib/fallback_ladder.mjs";
import {fileURLToPath} from "node:url";

const fixtureEpisode = assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-").at(-1), "build inventory test fixtures");
const sha = value => crypto.createHash("sha256").update(canonical(value)).digest("hex");
function canonical(value) {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object") return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}";
  return JSON.stringify(value);
}
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const fieldNames = ["mediaType", "sourceUrl", "directUrl", "thumbnailUrl", "rights", "mimeType", "codec", "bytes", "width", "height", "durationMs", "frameRate", "colorSpace", "audioChannels", "contentHash"];
function candidate(candidateId, changes = {}) {
  const requestHash = hash("request:" + candidateId);
  const row = {
    schemaVersion: "2.0.0", candidateId, providerId: "fixture-provider", providerItemId: candidateId,
    mediaType: "video", sourceUrl: "https://media.example.test/source", directUrl: "https://media.example.test/video.mp4",
    thumbnailUrl: "https://media.example.test/thumb.jpg",
    rights: {status: "KNOWN", license: "cc-by", statement: "Fixture rights evidence", evidenceUri: "https://media.example.test/rights"},
    technical: {mimeType: "video/mp4", codec: "h264", bytes: 1000, width: 1920, height: 1080, durationMs: 5000, frameRate: 30, colorSpace: "bt709", audioChannels: 2},
    relevance: {queryTerms: ["test"], matchedTerms: ["test"], coverage: 1, score: 90, warning: false},
    contentHash: hash("content:" + candidateId), requestHash,
    fieldStates: Object.fromEntries(fieldNames.map(name => [name, "VALUE"])),
    provenance: {contractHash: hash("contract"), requestHash, rawRecordHash: hash("raw:" + candidateId), queryVariantId: "fixture-query", retrievedAt: "2026-10-03T10:00:00.000Z"},
    ...changes,
  };
  row.transferRecipe = {providerId: row.providerId, providerItemId: row.providerItemId, recordUri: row.sourceUrl, adapterHash: hash("fixture-transfer-adapter-v1"), contractHash: row.provenance.contractHash, sourceKind: row.mediaType, renditionPolicy: "provider-default", providerMetadata: {}};
  assert.deepEqual(validateCandidateV2(row), []);
  return row;
}
const opportunities = [
  {opportunityId: "base-" + fixtureEpisode, kind: "base", requiredness: "MANDATORY", candidateTreatmentIds: [], dataRefs: []},
  {opportunityId: "signature-" + fixtureEpisode, kind: "signature", ruleId: "channel-map", requiredness: "MANDATORY", candidateTreatmentIds: ["map-locator"], dataRefs: []},
];
const capabilitySnapshot = {
  schemaVersion: "CapabilitySnapshotV1", registryHash: hash("registry"), engineCommit: "a".repeat(40), profileId: "fixture-profile",
  treatments: [{id: "map-locator", status: "qualified", qualificationRefs: [hash("qualification")], requiredDataKinds: [], rendererDependencies: [], fallbackTreatmentIds: []}],
};
function checkFor(item, candidateValue, overrides = {}) {
  const types = ["rights", "technical", "relevance", "capability", "gemini", "adjudication"];
  const checks = types.map(type => ({type, status: "PASS", reason: "fixture validated", evidenceRef: {kind: type, sha256: hash(type + candidateValue.candidateId), source: "fixture"}}));
  const checkContext=buildCandidateCheckContext({requirement:item,rubric:{minimumScore:50,minimumCoverage:0.5,observationRequired:false}});
  return {
    schemaVersion: "CandidateCheckV1", candidateId: candidateValue.candidateId, candidateHash: sha(candidateValue),
    requirementId: item.opportunityId, requirementHash: sha(item), checkContextHash:checkContext.contextHash, checks,
    luna: {score: 90, coverage: 1, matchedTerms: ["test"]}, geminiObservationRef: {kind: "fixture-observation", sha256: hash("observation"), source: "fixture"},
    geminiStatus: "OBSERVED", opusAdjudicationReceipt: null, decision: "ELIGIBLE_FOR_EDITORIAL_REVIEW", ...overrides,
  };
}
const baseCandidate = candidate("base-candidate");
const signatureCandidate = candidate("signature-candidate");
const validChecks = opportunities.flatMap(item => {
  const current = item.kind === "signature" ? signatureCandidate : baseCandidate;
  return [checkFor(item, current)];
});
assert(validChecks.every(value => validateCandidateCheck(value).length === 0));
const checkContexts=opportunities.map(item=>buildCandidateCheckContext({requirement:item,rubric:{minimumScore:50,minimumCoverage:0.5,observationRequired:false}}));
const complete = buildInventorySummary({candidates: [baseCandidate, signatureCandidate], checks: validChecks, opportunities, capabilitySnapshot,checkContexts});
assert.equal(complete.usable.length, 2);
assert.equal(complete.baseCoverage.covered, 1);
assert.equal(complete.signatureCoverage.covered, 1, "signature is covered only by its own treatment opportunity");
assert.equal(complete.terminalGap.length, 0);
assert.equal(validateInventoryGate({summary: complete, coverageMatrix: buildCoverageMatrix(complete)}).status, "PASS");

const nonAmbiguousNA=checkFor(opportunities[0],baseCandidate);
nonAmbiguousNA.checks.find(row=>row.type==="adjudication").status="NOT_APPLICABLE";
nonAmbiguousNA.checks.find(row=>row.type==="adjudication").reason="no ambiguity requires editorial adjudication";
nonAmbiguousNA.checks.find(row=>row.type==="gemini").status="NOT_APPLICABLE";
nonAmbiguousNA.checks.find(row=>row.type==="gemini").reason="no mandatory observation route applies";
const naSummary=buildInventorySummary({candidates:[baseCandidate],checks:[nonAmbiguousNA],opportunities:[opportunities[0]],capabilitySnapshot,checkContexts:[checkContexts[0]]});
assert.equal(naSummary.usable.length,1,"documented non-ambiguous NOT_APPLICABLE checks are usable");
const staleContexts=structuredClone(checkContexts);staleContexts[0].rubric.minimumScore++;
assert.throws(()=>buildInventorySummary({candidates:[baseCandidate],checks:[nonAmbiguousNA],opportunities:[opportunities[0]],capabilitySnapshot,checkContexts:staleContexts}),/stale rubric\/check context/);
const optionalOnly={...opportunities[0],opportunityId:"optional-omission",requiredness:"optional",kind:"signature",ruleId:"optional-signature"};
const omission=buildInventorySummary({candidates:[],checks:[],opportunities:[optionalOnly],capabilitySnapshot,checkContexts:[buildCandidateCheckContext({requirement:optionalOnly,rubric:{minimumScore:50,minimumCoverage:0.5}})]});
assert.equal(omission.signatureCoverage.opportunities[0].status,"OMITTED");
assert.equal(omission.signatureCoverage.opportunities[0].omissionEligible,true,"optional absence stays explicit downstream");

const proxy = candidate("proxy-candidate", {directUrl: null, fieldStates: {...candidate("proxy-candidate").fieldStates, directUrl: "UNKNOWN"}});
const rejected = checkFor(opportunities[0], candidate("rejected-candidate"), {decision: "REJECT"});
const staleValue = candidate("stale-candidate");
const staleCheck = checkFor(opportunities[0], staleValue);
const staleCandidate = {...staleValue, relevance: {...staleValue.relevance, score: 92}};
const filtered = buildInventorySummary({
  candidates: [proxy, candidate("pending-candidate"), candidate("rejected-candidate"), staleCandidate],
  checks: [
    checkFor(opportunities[0], proxy), rejected, staleCheck,
    checkFor(opportunities[1], proxy),
  ],
  opportunities,
  capabilitySnapshot,
  checkContexts,
});
assert.equal(filtered.usable.length, 0, "proxy-only, pending, rejected, and stale candidate checks are excluded");
assert(filtered.terminalGap.length > 0, "mandatory gaps remain visible instead of being skipped");
assert.equal(validateInventoryGate({summary: filtered, coverageMatrix: buildCoverageMatrix(filtered)}).status, "BLOCKED");
const ladderPolicy=loadFallbackLadderPolicy(fileURLToPath(new URL("../..",import.meta.url)));
const planned={...opportunities[0],opportunityId:"required-ladder",visualPlan:{schemaVersion:"VisualPlanV1",visualRole:"establishing",queries:{literal:"named dam location",location:"dam area aerial"}}};
const pending=buildInventorySummary({candidates:[],checks:[],opportunities:[planned],capabilitySnapshot,checkContexts:[buildCandidateCheckContext({requirement:planned,rubric:{minimumScore:50,minimumCoverage:0.5}})],fallbackLadderPolicy:ladderPolicy});
assert.equal(pending.ladderPending[0].status,"LADDER_PENDING");
assert.deepEqual(pending.ladderPending[0].rungs,["literal","location","map-data"]);
assert.equal(pending.terminalGap.length,0);
assert.equal(validateInventoryGate({summary:pending,coverageMatrix:buildCoverageMatrix(pending)}).status,"PASS");
assert.equal(validateInventoryGate({summary:pending,coverageMatrix:{...buildCoverageMatrix(pending),ladderPending:[]}}).status,"BLOCKED");
const noLadder=buildInventorySummary({candidates:[],checks:[],opportunities:[opportunities[0]],capabilitySnapshot,checkContexts:[checkContexts[0]],fallbackLadderPolicy:ladderPolicy});
assert.equal(noLadder.terminalGap.length,1);
assert.equal(validateInventoryGate({summary:noLadder,coverageMatrix:buildCoverageMatrix(noLadder)}).status,"BLOCKED");

const unqualifiedSnapshot = {...capabilitySnapshot, treatments: [{...capabilitySnapshot.treatments[0], status: "blocked"}]};
const unqualified = buildInventorySummary({candidates: [baseCandidate, signatureCandidate], checks: validChecks, opportunities, capabilitySnapshot: unqualifiedSnapshot,checkContexts});
assert.equal(unqualified.signatureCoverage.covered, 0, "base footage cannot satisfy a mandatory signature treatment");
assert(unqualified.terminalGap.some(gap => gap.code === "NO_QUALIFIED_TREATMENT"));

const tamperedMatrix = {...buildCoverageMatrix(complete), planHash: hash("different-plan")};
assert.equal(validateInventoryGate({summary: complete, coverageMatrix: tamperedMatrix}).status, "BLOCKED", "coverage is bound to the plan and candidate hashes");
assert.throws(() => buildInventorySummary({candidates: [null], checks: validChecks, opportunities, capabilitySnapshot,checkContexts}), /valid CandidateV2/);
assert.throws(() => buildInventorySummary({candidates: [], checks: [], opportunities: [], capabilitySnapshot,checkContexts:[]}), /opportunities/);

const mapSnapshot = {...capabilitySnapshot, treatments: [
  {id: "map-locator", status: "qualified", qualificationRefs: [hash("map-qualification")], requiredDataKinds: ["coordinates"], rendererDependencies: [], fallbackTreatmentIds: []},
  {id: "map-route", status: "qualified", qualificationRefs: [hash("route-qualification")], requiredDataKinds: ["coordinates"], rendererDependencies: [], fallbackTreatmentIds: []},
]};
const mapOp = {opportunityId: "data-map-" + fixtureEpisode, kind: "data", requiredness: "MANDATORY", candidateTreatmentIds: ["map-locator"], dataRefs: [{kind: "coordinates", refIds: ["place-a"]}, {kind: "source-claim", refIds: ["claim-a"]}]};
const mapRunId = "run-v1-" + hash("w434-run");
const mapRow = sealDataValueRow({opportunityId: mapOp.opportunityId, dataKind: "coordinates", refId: "place-a", query: {label: "Place A", contextTerms: []}, status: "RESOLVED", sourceId: "wikidata", value: {type: "coordinate-point", crs: "OGC:CRS84", lon: 12, lat: 34, label: "Place A", externalId: "Q123"}, provenance: {sourceUrl: "https://www.wikidata.org/entity/Q123", adapter: "wikidata-p625-v1", contractRef: {file: "build/config/provider_contracts.json", path: "geodataProviders.wikidata"}, transport: "synthetic", exchanges: [{url: "https://www.wikidata.org/w/api.php", sha256: hash("exchange")}], disambiguation: {method: "exact-unique-label", matchedTerms: []}, retrievedAt: "2026-10-08T00:00:00.000Z"}, rights: {license: "CC0", attribution: "Wikidata", commercialUse: true, evidenceRef: "https://www.wikidata.org/wiki/Wikidata:Licensing"}, attempts: [{sourceId: "wikidata", rank: 1, status: "resolved", code: null, message: null, cached: false, nextEligibleAt: null, exchanges: [{url: "https://www.wikidata.org/w/api.php", sha256: hash("exchange")}]}], code: null});
const mapValues = sealDataValueSet({episodeId: fixtureEpisode, runId: mapRunId, registryHash: hash("w434-registry"), values: [mapRow]});
const mapContexts = [buildCandidateCheckContext({requirement: mapOp, rubric: {minimumScore: 50, minimumCoverage: 0.5}})];
const noMapValues = buildInventorySummary({candidates: [], checks: [], opportunities: [mapOp], capabilitySnapshot: mapSnapshot, checkContexts: mapContexts});
assert.equal(noMapValues.dataCoverage.opportunities[0].status, "GAP");
assert(noMapValues.terminalGap.some(row => row.opportunityId === mapOp.opportunityId));
const withMapValues = buildInventorySummary({candidates: [], checks: [], opportunities: [mapOp], capabilitySnapshot: mapSnapshot, checkContexts: mapContexts, dataValues: mapValues});
assert.equal(withMapValues.dataCoverage.opportunities[0].status, "COVERED");
assert.equal(withMapValues.usable.filter(row => row.kind === "designed").length, 1, "resolved data-fed map emits one designed row");
assert.match(withMapValues.usable.find(row => row.kind === "designed").candidateId, /^designed:[a-f0-9]{24}$/);
assert.equal(noMapValues.usable.some(row => row.kind === "designed"), false, "unresolved data does not create a designed option");
assert.equal(withMapValues.qualifiedTreatmentCoverage.opportunities[0].status, "COVERED", "a literal data opportunity with a qualified, data-fed map does not require source footage");
assert.equal(validateInventoryGate({summary: withMapValues, coverageMatrix: buildCoverageMatrix(withMapValues)}).status, "PASS");
assert.equal(withMapValues.terminalGap.some(row => row.opportunityId === mapOp.opportunityId), false);
const unresolvedMapRow = sealDataValueRow({...mapRow, status: "UNRESOLVED", sourceId: null, value: null, provenance: null, rights: null, attempts: [], code: "NOT_RESOLVED"});
const unresolvedMap = sealDataValueSet({episodeId: fixtureEpisode, runId: mapRunId, registryHash: hash("w434-registry"), values: [unresolvedMapRow]});
assert.equal(buildInventorySummary({candidates: [], checks: [], opportunities: [mapOp], capabilitySnapshot: mapSnapshot, checkContexts: mapContexts, dataValues: unresolvedMap}).dataCoverage.opportunities[0].status, "GAP");
// W620: an abstract BASE shot (W619 claim level) with a resolved data-fed map is covered without any footage; the same shot as a literal
// claim (or with no claim level, fail closed) still needs real inventory.
const abstractBase = level => {
  const op = {...mapOp, kind: "base", ...(level ? {claimLevel: level} : {})};
  const row = sealDataValueRow({...mapRow, opportunityId: op.opportunityId});
  const values = sealDataValueSet({episodeId: fixtureEpisode, runId: mapRunId, registryHash: hash("w434-registry"), values: [row]});
  return buildInventorySummary({candidates: [], checks: [], opportunities: [op], capabilitySnapshot: mapSnapshot, checkContexts: [buildCandidateCheckContext({requirement: op, rubric: {minimumScore: 50, minimumCoverage: 0.5}})], dataValues: values});
};
const abstractCovered = abstractBase("abstract");
assert.equal(abstractCovered.terminalGap.length, 0, "an abstract shot is covered by its data-fed map treatment");
assert.equal(abstractCovered.baseCoverage.opportunities[0].status, "COVERED");
assert.equal(abstractCovered.qualifiedTreatmentCoverage.opportunities[0].status, "COVERED");
for (const level of ["literal", "representative", null]) assert.equal(abstractBase(level).terminalGap.length, 0, `a ${level || "unstated"} shot with bound data may use its qualified designed map`);
const routeOp = {...mapOp, candidateTreatmentIds: ["map-route"]};
assert.equal(buildInventorySummary({candidates: [], checks: [], opportunities: [routeOp], capabilitySnapshot: mapSnapshot, checkContexts: [buildCandidateCheckContext({requirement: routeOp, rubric: {minimumScore: 50, minimumCoverage: 0.5}})], dataValues: mapValues}).dataCoverage.opportunities[0].status, "GAP");
assert.notEqual(withMapValues.candidateHash, noMapValues.candidateHash);
assert.deepEqual(buildInventorySummary({candidates: [baseCandidate, signatureCandidate], checks: validChecks, opportunities, capabilitySnapshot, checkContexts}), complete);
const tamperedValues = structuredClone(mapValues); tamperedValues.values[0].value.lat += 1;
assert.throws(() => buildInventorySummary({candidates: [], checks: [], opportunities: [mapOp], capabilitySnapshot: mapSnapshot, checkContexts: mapContexts, dataValues: tamperedValues}), /invalid data value set/);
console.log("INVENTORY SUMMARY PASS: current validated inventory, independent coverage, stale/pending/proxy exclusion, and terminal gaps verified.");
