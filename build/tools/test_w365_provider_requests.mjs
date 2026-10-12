import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {buildQueryVariant, loadProviderContract, contractHash} from "./lib/provider_contracts.mjs";
import {providerAdapterFingerprint, searchProviderPage} from "./lib/provider_clients.mjs";
import {openProviderFrontier, runDiscoveryFrontier} from "./lib/provider_frontier.mjs";
import {resolvePProviderRequest, pProviderRequestKey, selectPProviderRoutes} from "./lib/p_provider_requests.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const hash = value => crypto.createHash("sha256").update(typeof value === "string" ? value : JSON.stringify(value)).digest("hex");
const contract = loadProviderContract(ROOT, "fixture-local");
const common = {mediaType: "image", visualRole: "narrative-broll", visualIntent: "bridge construction", narrativeContext: "bridge construction", queryContext: {subject: "bridge", places: ["river valley"], era: "nineteen thirties", actions: ["workers assembling"], exclusions: ["modern bridge"]}, dataRefs: [{kind: "source-claim", id: "claim-a", sourceRefIds: ["source-a"]}]};
const reqOne = {requirementId: "requirement-one", allocationIds: ["allocation-one", "allocation-two"], claimIds: ["claim-a"], sourceRefIds: ["source-a"], ...common};
const reqTwo = {requirementId: "requirement-two", allocationIds: ["allocation-three"], claimIds: ["claim-a"], sourceRefIds: ["source-a"], ...common};
const variantOne = buildQueryVariant({contract, query: "bridge construction", requirementId: reqOne.requirementId});
const variantTwo = buildQueryVariant({contract, query: "bridge construction", requirementId: reqTwo.requirementId});
const profile = {globalLimits: {perRequestResults: 8, requestDeadlineMs: 2500}};
const requestOne = resolvePProviderRequest({root: ROOT, requirement: reqOne, variant: variantOne, contract, profile, env: {FIXTURE_SECRET: "never persist me"}});
const requestTwo = resolvePProviderRequest({root: ROOT, requirement: reqTwo, variant: variantTwo, contract, profile});

// Fixture provenance: AUDIT build/media_plan.json subject/place/era/action and alias shape, from W365.inventory.md (SHA-256 d009880c1ae047b9447849deedfdeed7ff211f0e8d1a170456a2eb742360a9a3); historical request/fan-out implementation 420df0b5595d9a9608156ed3aeabf53a62f1a031:build/tools/lib/media_pool_adapter.mjs. Compact fields are sanitized and remapped to P requirements.
const AUDIT_REQUEST_SHAPE = Object.freeze({subject: "bridge construction", places: ["river valley"], eras: ["nineteen thirties"], actions: ["workers assembling"], allocationAliases: ["allocation-one", "allocation-two", "allocation-three"], claimIds: ["claim-a"], sourceRefIds: ["source-a"]});
// Shape-only LIVE provenance: assets/history/_review/candidates.json in W365.inventory.md, SHA-256 3a60f4eb743ce80cc3a9471a028382f89f2525592319feb6b6edba072bb4ee12; repeated nara:155929249 occurrence across two slots. Not an AUDIT batch or catalog cache.
const LIVE_NARA_OCCURRENCE_SHAPE = Object.freeze({candidateId: "nara:155929249", occurrenceAliases: ["slot-one", "slot-two"], providerId: "nara"});
assert.equal(AUDIT_REQUEST_SHAPE.allocationAliases.length, 3);
assert.equal(LIVE_NARA_OCCURRENCE_SHAPE.occurrenceAliases.length, 2);
assert.notEqual(variantOne.canonicalKey, variantTwo.canonicalKey, "QueryVariantV1 retains requirement identity");
assert.equal(requestOne.requestKey, requestTwo.requestKey, "equal provider bytes share a request key across requirement aliases");
assert.equal(Object.hasOwn(requestOne, "env"), false);
assert.equal(JSON.stringify(requestOne).includes("never persist me"), false);

const requestChangedCursor = pProviderRequestKey({...requestOne, cursor: "next-page"});
const requestChangedFilter = pProviderRequestKey({...requestOne, filters: {orientation: "portrait"}});
const requestChangedContract = pProviderRequestKey({...requestOne, contractHash: hash(contractHash(contract) + "changed")});
const requestChangedCorpus = pProviderRequestKey({...requestOne, corpusHash: hash("new corpus")});
for (const changed of [requestChangedCursor, requestChangedFilter, requestChangedContract, requestChangedCorpus]) assert.notEqual(changed, requestOne.requestKey);

const routeSelection = selectPProviderRoutes({root: ROOT, requirement: {...common, requiredness: "essential"}, qualifiedProviderIds: ["nasa", "commons-agency", "unsplash"]});
assert.ok(routeSelection.selected.length > 0 && routeSelection.selected.every(row => row.reason === "qualified-compatible"));
assert.ok(routeSelection.skipped.every(row => row.selected === false && row.reason));
assert.equal(routeSelection.coverageBlocker, null);
const blockedRoutes = selectPProviderRoutes({root: ROOT, requirement: {...common, requirementId: "no-route", requiredness: "essential", contentClass: "unsupported-class"}, qualifiedProviderIds: []});
assert.equal(blockedRoutes.coverageBlocker.reason, "no-compatible-qualified-provider");

function fixtureCandidate(id) {
  const h = hash(id); const adapterHash = providerAdapterFingerprint("fixture-local"); const cHash = contractHash(contract);
  return {candidateV2: {
    schemaVersion: "2.0.0", candidateId: `fixture-local:${id}`, providerId: "fixture-local", providerItemId: id,
    mediaType: "image", sourceUrl: `https://example.test/${id}`, directUrl: `https://example.test/${id}.jpg`, thumbnailUrl: null,
    rights: {status: "UNKNOWN", license: null, statement: null, evidenceUri: null},
    technical: {mimeType: "image/jpeg", codec: null, bytes: 1024, width: 640, height: 480, durationMs: null, frameRate: null, colorSpace: null, audioChannels: null},
    relevance: {queryTerms: ["bridge"], matchedTerms: ["bridge"], coverage: 1, score: 1, warning: false}, contentHash: null, requestHash: h,
    fieldStates: {mediaType: "VALUE", sourceUrl: "VALUE", directUrl: "VALUE", thumbnailUrl: "ABSENT", rights: "UNKNOWN", mimeType: "VALUE", codec: "NOT_APPLICABLE", bytes: "VALUE", width: "VALUE", height: "VALUE", durationMs: "NOT_APPLICABLE", frameRate: "NOT_APPLICABLE", colorSpace: "NOT_APPLICABLE", audioChannels: "NOT_APPLICABLE", contentHash: "ABSENT"},
    provenance: {contractHash: cHash, requestHash: h, rawRecordHash: h, queryVariantId: variantOne.variantId, retrievedAt: "2026-10-03T00:00:00.000Z"},
    transferRecipe: {providerId: "fixture-local", providerItemId: id, recordUri: `https://example.test/${id}`, adapterHash, contractHash: cHash, sourceKind: "image", renditionPolicy: "selected", providerMetadata: {}},
  }};
}

const testRoot = fs.mkdtempSync(path.join(ROOT, "build", ".tmp-w365a-request-"));
try {
  const runId = `run-v1-${"d".repeat(64)}`;
  let calls = 0;
  const provider = {adapterFingerprint: providerAdapterFingerprint("fixture-local"), corpusFingerprint: null, searchPage: async (_id, _q, options) => {
    calls++;
    assert.equal(options.mediaType, "image"); assert.equal(options.limit, 8); assert.ok(options.nativeQuery?.params);
    assert.equal(options.requestDeadlineMs, 2500);
    // Adapters read keys only from options.env; the frontier supplies the channel env (credentials never reached live
    // adapters before 8ecf5c1). The persisted resolved request still carries no env.
    assert.equal(typeof options.env, "object"); assert.equal(Object.hasOwn(requestOne, "env"), false);
    return {rawResponseHash: hash("one recorded provider response"), page: {cursor: null, nextCursor: null, rawResponseHash: hash("one recorded provider response")}, candidates: [fixtureCandidate("record-one")]};
  }};
  const result = await runDiscoveryFrontier({root: testRoot, runId, reuseIdentity: hash("reuse"), requirements: [reqOne, reqTwo], queries: [{queryVariant: variantOne, resolvedRequest: requestOne}, {queryVariant: variantTwo, resolvedRequest: requestTwo}], providers: {"fixture-local": provider}});
  assert.equal(calls, 1, "one transport request fans out to both P requirement occurrences");
  assert.equal(result.queryLedger.length, 2);
  assert.equal(result.candidateLedger.length, 2);
  assert.equal(result.candidateLedger[0].edgeKey === result.candidateLedger[1].edgeKey, false);
  assert.equal(result.candidateRecords.length, 1, "one immutable normalized record backs two occurrence edges");
  assert.equal(result.counts.planned, 2); assert.equal(result.counts.dispatched, 2); assert.equal(result.counts.completed, 2);
  assert.ok(result.queryLedger.every(row => row.requestKey === requestOne.requestKey && row.dispatchedAt && Number.isFinite(row.elapsedMs)));

  let replayCalls = 0;
  const replay = openProviderFrontier({root: testRoot, runId, reuseIdentity: hash("reuse"), requirements: [reqOne, reqTwo], queries: [{queryVariant: variantOne, resolvedRequest: requestOne}, {queryVariant: variantTwo, resolvedRequest: requestTwo}], providers: {"fixture-local": {...provider, searchPage: async () => { replayCalls++; throw new Error("saved response must replay without transport"); }}}});
  assert.equal(replayCalls, 0); assert.equal(replay.resumeFrontier(), null);

  // Recorded NASA adapter fixture provenance: build/tools/lib/provider_clients.mjs at 39268edfae3ac42bffad8092ec1a20502cb7f2b9 and W365.inventory.md (SHA-256 6352e8e29b52ae66bf29ee6cf7627bfdf99071ee106401f9a1a1de2a50e3d794), R18; URL-array and wrapped-manifest forms are compact fixed response shapes. No network is reached because the actual searchProviderPage boundaries receive injected requestJson.
  const nasaContract = loadProviderContract(ROOT, "nasa");
  const nasaReqOne = {...common, requirementId: "nasa-requirement-one"};
  const nasaReqTwo = {...common, requirementId: "nasa-requirement-two"};
  const nasaVariantOne = buildQueryVariant({contract: nasaContract, query: "bridge construction", queryKind: "keyword", requirementId: nasaReqOne.requirementId, filters: {mediaType: "image"}});
  const nasaVariantTwo = buildQueryVariant({contract: nasaContract, query: "bridge construction", queryKind: "keyword", requirementId: nasaReqTwo.requirementId, filters: {mediaType: "image"}});
  const nasaRequestOne = resolvePProviderRequest({root: ROOT, requirement: nasaReqOne, variant: nasaVariantOne, contract: nasaContract, profile});
  const nasaRequestTwo = resolvePProviderRequest({root: ROOT, requirement: nasaReqTwo, variant: nasaVariantTwo, contract: nasaContract, profile});
  assert.equal(nasaRequestOne.requestKey, nasaRequestTwo.requestKey);
  const nasaCalls = [];
  const nasaHttp = async (url, _options, timeoutMs) => {
    nasaCalls.push(String(url));
    assert.ok(timeoutMs > 0 && timeoutMs <= 30000, "the adapter call retains its bounded per-request timeout");
    if (String(url).includes("images-api.nasa.gov/search")) return {collection: {items: [{href: "https://images-assets.nasa.gov/image/ABC/manifest.json", data: [{nasa_id: "ABC", title: "Bridge construction", description: "Recorded fixture result", center: "NASA"}], links: [{render: "image", href: "https://images-assets.nasa.gov/image/ABC~thumb.jpg"}]}], metadata: {total_hits: 1}}};
    return ["https://images-assets.nasa.gov/image/ABC~thumb.jpg", "https://images-assets.nasa.gov/image/ABC~orig.jpg"];
  };
  const nasaRun = await runDiscoveryFrontier({root: testRoot, runId: `run-v1-${"e".repeat(64)}`, reuseIdentity: hash("nasa reuse"), requirements: [nasaReqOne, nasaReqTwo], queries: [{queryVariant: nasaVariantOne, resolvedRequest: nasaRequestOne}, {queryVariant: nasaVariantTwo, resolvedRequest: nasaRequestTwo}], providers: {nasa: {adapterFingerprint:providerAdapterFingerprint("nasa"),corpusFingerprint:null,searchPage:({query,options})=>searchProviderPage("nasa",query,{...options,root:ROOT,requestJson:nasaHttp})}}});
  assert.equal(nasaCalls.length, 2, "one NASA search plus one exact item-manifest lookup");
  assert.match(nasaCalls[0], /media_type=image/); assert.match(nasaCalls[0], /page_size=8/);
  assert.ok(nasaCalls.some(url => url === "https://images-assets.nasa.gov/image/ABC/manifest.json"), "the deduplicated NASA record performs its exact item-manifest lookup");
  assert.ok(nasaCalls.some(url => /~orig\.jpg/.test(url)) === false, "URL-array manifest is consumed without fetching the derivative URL");
  assert.equal(nasaRun.candidateLedger.length, 2, "NASA's one normalized record yields both requirement edges");
  assert.equal(nasaRun.candidateRecords[0].directUrl, "https://images-assets.nasa.gov/image/ABC~orig.jpg", "NASA original rendition preference is retained");
  assert.ok(!["public-domain","cc0","cc-by","cc-by-sa","free-to-use","no-known-restrictions","pd-usgov"].includes(nasaRun.candidateRecords[0].rights.license), "NASA rights do not become an open licence from search results alone (W502: fair-use fallback basis at most)");
  let wrappedCalls = 0;
  const wrappedNasa = await searchProviderPage("nasa", "bridge construction", {queryKind: "keyword", requirementId: "nasa-wrapped-fixture", mediaType: "image", limit: 3, requestDeadlineMs: 2500, requestJson: async url => {
    wrappedCalls++;
    if (String(url).includes("images-api.nasa.gov/search")) return {collection: {items: [{href: "https://images-assets.nasa.gov/image/XYZ/manifest.json", data: [{nasa_id: "XYZ", title: "Bridge works", description: "Wrapped fixture", center: "NASA"}], links: []}], metadata: {total_hits: 1}}};
    return {collection: {items: [{href: "https://images-assets.nasa.gov/image/XYZ~thumb.jpg"}, {href: "https://images-assets.nasa.gov/image/XYZ~orig.jpg"}]}};
  }});
  assert.equal(wrappedCalls, 2); assert.equal(wrappedNasa.candidates[0].candidateV2.directUrl, "https://images-assets.nasa.gov/image/XYZ~orig.jpg");

  // DPLA recorded-shape fixture: top-level rights are retained by the provider normalizer; the route remains INELIGIBLE on this engine snapshot, so this is a parser contract probe and never an egress attempt.
  const dplaContract = loadProviderContract(ROOT, "dpla");
  const {normalizeCandidateV2} = await import("./lib/candidate_normalizer.mjs");
  const dplaRecord = normalizeCandidateV2({providerId: "dpla", contract: dplaContract, raw: {providerItemId: "dpla-item-11", recordUrl: "https://dp.la/item/dpla-item-11", sourceUrl: "https://dp.la/item/dpla-item-11", directUrl: "https://collections.example.test/item.jpg", mediaType: "image", mimeType: "image/jpeg", width: 640, height: 480, rights: "http://rightsstatements.org/vocab/NoC-US/1.0/", license: "No Copyright - United States", title: "Bridge archive record", provider: "DPLA"}, requestContext: {query: "bridge archive", queryVariantId: "dpla-fixture-query"}});
  assert.match(dplaRecord.rights.statement || "", /No Copyright|NoC-US/i);
  assert.equal(nasaCalls.length, 2, "DPLA parser coverage adds no HTTP requests");

  let fakeNow = Date.UTC(2026, 9, 4, 10, 0, 0); let limitedCalls = 0; let otherProviderCalls = 0;
  const commonsContract = loadProviderContract(ROOT, "commons-agency");
  const commonsVariant = buildQueryVariant({contract: commonsContract, query: "bridge construction", queryKind: "keyword", requirementId: "other-provider", filters: {mediaType: "image"}});
  const limitedVariant = buildQueryVariant({contract, query: "fixture query", requirementId: "limited-provider"});
  const circuitRunId = `run-v1-${"f".repeat(64)}`;
  const circuitArgs = {root: testRoot, runId: circuitRunId, reuseIdentity: hash("rate reuse"), now: () => fakeNow,
    requirements: [{requirementId: "limited-provider"}, {requirementId: "other-provider"}],
    queries: [limitedVariant, commonsVariant],
    providers: {
      "fixture-local": {adapterFingerprint: providerAdapterFingerprint("fixture-local"), corpusFingerprint: null, searchPage: async () => { limitedCalls++; const error = new Error("429 throttled"); error.status = 429; throw error; }},
      "commons-agency": {adapterFingerprint: providerAdapterFingerprint("commons-agency"), corpusFingerprint: null, searchPage: async () => { otherProviderCalls++; return {rawResponseHash: hash("commons-empty"), page: {cursor: null, nextCursor: null, rawResponseHash: hash("commons-empty")}, candidates: []}; }},
    }};
  const deferred = await runDiscoveryFrontier(circuitArgs);
  assert.equal(limitedCalls, 1); assert.equal(otherProviderCalls, 1, "another qualified provider continues while one provider is cooling down");
  const limitedRow = deferred.queryLedger.find(row => row.providerId === "fixture-local");
  assert.equal(limitedRow.status, "deferred"); assert.ok(Date.parse(limitedRow.errors[0].nextEligibleAt) >= fakeNow + 5000, "no-header retry receives bounded fallback eligibility");
  assert.ok(limitedRow.errors[0].retryAfterMs >= 5000);
  const circuitFiles = fs.readdirSync(path.join(testRoot, "build", "runtime", "checkpoints", circuitRunId));
  const circuit = circuitFiles.map(file => JSON.parse(fs.readFileSync(path.join(testRoot, "build", "runtime", "checkpoints", circuitRunId, file), "utf8"))).find(row => row.schemaVersion === 1 && row.providerId === "fixture-local");
  assert.ok(circuit && Array.isArray(circuit.observations) && Array.isArray(circuit.reservations));
  assert.equal(circuit.identity.projectHash.length, 64); assert.equal(circuit.identity.modelHash.length, 64); assert.equal(circuit.identity.endpointHash.length, 64);
  let earlyCalls = 0;
  const beforeCooldown = await runDiscoveryFrontier({...circuitArgs, providers: {...circuitArgs.providers, "fixture-local": {...circuitArgs.providers["fixture-local"], searchPage: async () => { earlyCalls++; return {candidates: []}; }}}});
  assert.equal(earlyCalls, 0, "persisted provider circuit never dispatches before eligibleAt");
  assert.equal(beforeCooldown.queryLedger.find(row => row.providerId === "fixture-local").status, "deferred");
  fakeNow = Date.parse(limitedRow.errors[0].nextEligibleAt);
  await runDiscoveryFrontier({...circuitArgs, providers: {...circuitArgs.providers, "fixture-local": {...circuitArgs.providers["fixture-local"], searchPage: async () => { limitedCalls++; return {rawResponseHash: hash("after-cooldown"), page: {cursor: null, nextCursor: null, rawResponseHash: hash("after-cooldown")}, candidates: []}; }}}});
  assert.equal(limitedCalls, 2, "eligible provider circuit reopens without removing other provider checkpoints");

  const authRunId = `run-v1-${"9".repeat(64)}`; let authCalls = 0;
  const authResult = await runDiscoveryFrontier({root: testRoot, runId: authRunId, reuseIdentity: hash("auth reuse"), requirements: [{requirementId: "auth-hold"}], queries: [buildQueryVariant({contract, query: "fixture auth", requirementId: "auth-hold"})], providers: {"fixture-local": {adapterFingerprint: providerAdapterFingerprint("fixture-local"), corpusFingerprint: null, searchPage: async () => { authCalls++; const error = new Error("https://api.example.test/?access_token=do-not-save returned 401"); error.status = 401; throw error; }}}});
  const authRow = authResult.queryLedger[0];
  assert.equal(authRow.status, "deferred"); assert.equal(authRow.errors[0].nextEligibleAt, null); assert.equal(authRow.errors[0].message.includes("do-not-save"), false);
  const authCircuitFiles = fs.readdirSync(path.join(testRoot, "build", "runtime", "checkpoints", authRunId));
  const authCircuit = authCircuitFiles.map(file => JSON.parse(fs.readFileSync(path.join(testRoot, "build", "runtime", "checkpoints", authRunId, file), "utf8"))).find(row => row.schemaVersion === 1 && row.providerId === "fixture-local");
  assert.equal(authCircuit.externalHold, true); assert.equal(authCircuit.nextEligibleAt, null);
  assert.equal(authCalls, 1);
  console.log("W365 REQUESTS PASS: provider options, request identity, one-response fan-out, occurrence edges, saved response reuse, counts and timing are bound");
} finally { fs.rmSync(testRoot, {recursive: true, force: true}); }
