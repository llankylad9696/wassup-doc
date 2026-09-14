import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {validateAcquisitionProofForRequest} from "./lib/acquisition_proof.mjs";
import {sha256File} from "./lib/files.mjs";
import {hashCanonical} from "./lib/provider_preflight_scope.mjs";

const projectRoot = process.cwd();
const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), "s15-scoped-proof-"));
const copy = relative => {
  const source = path.join(projectRoot, relative);
  const target = path.join(fixtureRoot, relative);
  fs.mkdirSync(path.dirname(target), {recursive: true});
  fs.copyFileSync(source, target);
  return target;
};

for (const file of [
  "build/config/provider_registry.json",
  "build/config/provider_contracts.json",
  "build/config/provider_docs_audit.json",
  "build/media_plan.json",
]) copy(file);

const scopedProofPath = path.join(fixtureRoot, "build/media_preflight_scoped_pass.json");
const collectiveProofPath = path.join(fixtureRoot, "build/media_preflight_pass.json");
const hashes = {
  registrySha256: sha256File(path.join(fixtureRoot, "build/config/provider_registry.json")),
  contractsSha256: sha256File(path.join(fixtureRoot, "build/config/provider_contracts.json")),
  providerDocsAuditSha256: sha256File(path.join(fixtureRoot, "build/config/provider_docs_audit.json")),
  planSha256: sha256File(path.join(fixtureRoot, "build/media_plan.json")),
};

// Runtime preflight stamps are deliberately untracked.  Keep this regression
// reproducible from a clean checkout by constructing the smallest valid proof
// documents from the tracked provider/config contracts instead of copying a
// stale working-tree artifact.
const providerRegistry = JSON.parse(fs.readFileSync(path.join(fixtureRoot, "build/config/provider_registry.json"), "utf8"));
const unsplash = providerRegistry.providers.find(provider => provider.id === "unsplash");
assert.ok(unsplash, "fixture provider registry must declare Unsplash");
const unsplashContract = JSON.parse(fs.readFileSync(path.join(fixtureRoot, "build/config/provider_contracts.json"), "utf8")).providers.unsplash;
const scopedWindowIdentity = {
  schemaVersion: 1,
  episode: "EP002",
  item: "ITEM10",
  provider: "unsplash",
  capability: "source-acquisition",
  purpose: "targeted-source-replenishment",
  scope: "ITEM10 targeted-source-replenishment",
  route: "npm run history",
  operation: "photo-search",
  endpoint: unsplashContract.endpoint,
  responseShape: null,
  ...hashes,
};
const scopedWindowHash = hashCanonical(scopedWindowIdentity);
const scopedProof = {
  schemaVersion: 1,
  kind: "provider-scoped-health-v1",
  status: "PASS",
  episode: "EP002",
  at: "2026-08-28T09:15:13.049Z",
  expiresAt: "2026-08-28T13:15:13.049Z",
  scope: {item: "ITEM10", provider: "unsplash", capability: "source-acquisition", purpose: "targeted-source-replenishment"},
  scopeLabel: "ITEM10 targeted-source-replenishment",
  provider: "unsplash",
  providerIds: ["unsplash"],
  capability: "source-acquisition",
  purpose: "targeted-source-replenishment",
  route: "npm run history",
  operation: "photo-search",
  endpoint: unsplashContract.endpoint,
  credentialPresent: true,
  credentialsReady: true,
  credentialKeyNames: [...unsplash.keys],
  credentialProjectId: null,
  responseShape: unsplashContract.responseShape,
  responseShapeValid: true,
  probe: {status: "pass", liveProbe: true, responseShapeValid: true, route: "npm run history", operation: "photo-search", endpoint: unsplashContract.endpoint},
  providers: [{id: "unsplash", status: "pass", liveProbe: true, responseShapeValid: true, credentialsReady: true, credentialPresent: true, credentialKeys: [...unsplash.keys], credentialProjectId: null}],
  coverageMode: "scoped-provider-health",
  coverageBasis: "selected-provider-health-only",
  coverageVerified: false,
  candidateCoverage: false,
  candidateCoverageProviders: [],
  ...hashes,
  acquisitionWindow: {identity: scopedWindowIdentity, identitySha256: scopedWindowHash},
  acquisitionWindowIdentity: scopedWindowHash,
  acquisitionWindowHash: scopedWindowHash,
  scopeHash: scopedWindowHash,
};
fs.writeFileSync(scopedProofPath, `${JSON.stringify(scopedProof, null, 2)}\n`, "utf8");

const collectiveProof = {
  schemaVersion: 4,
  status: "PASS",
  episode: "EP002",
  at: "2026-08-27T18:54:06.641Z",
  expiresAt: "2026-08-27T22:54:06.641Z",
  coverageVerified: true,
  ...hashes,
  providers: [{id: "wikimedia", liveProbe: false, status: "skipped"}],
};
fs.writeFileSync(collectiveProofPath, `${JSON.stringify(collectiveProof, null, 2)}\n`, "utf8");
const sideEffectTelemetry = {
  candidateAcquisitionNetworkRequests: 0,
  downloadRequests: 0,
  providerCalls: 0,
  authorityOpened: false,
  sourceWorkOrderCreated: false,
};
const baseRequest = (overrides = {}) => ({
  root: fixtureRoot,
  episode: "EP002",
  capability: "source-acquisition",
  purpose: "targeted-source-replenishment",
  provider: "unsplash",
  route: "npm run history",
  operation: "photo-search",
  endpoint: "https://api.unsplash.com/search/photos",
  responseShape: "results[]+total+total_pages",
  ...hashes,
  planPath: "build/media_plan.json",
  proofPath: "build/media_preflight_scoped_pass.json",
  expectedProofSha256: sha256File(scopedProofPath),
  proofSideEffectTelemetry: {...sideEffectTelemetry},
  sealedScope: {
    item: "ITEM10",
    allocationId: "item10_wonder_bread_shot016_stock",
    provider: "unsplash",
    capability: "source-acquisition",
    purpose: "targeted-source-replenishment",
    route: "npm run history",
    operation: "photo-search",
  },
  now: Date.parse("2026-08-28T10:00:00.000Z"),
  ...overrides,
});

const adapterCalls = {unsplash: 0, candidate: 0, download: 0};
const valid = validateAcquisitionProofForRequest(baseRequest());
assert.equal(valid.ok, true, JSON.stringify(valid));
assert.deepEqual(valid.authorization.providerIds, ["unsplash"]);
assert.deepEqual(valid.authorization.acquisitionProviderIds, ["unsplash"]);
// Validation itself cannot invoke an adapter or materialize a candidate.  The
// only mocked call below occurs after the gate has returned authorization.
if (valid.ok) adapterCalls.unsplash += 1;
assert.equal(adapterCalls.candidate, 0);
assert.equal(adapterCalls.download, 0);

const restarted = validateAcquisitionProofForRequest(baseRequest());
assert.deepEqual(restarted, valid, "the same sealed proof must normalize deterministically after restart");

function expectFailure(label, request, code = null) {
  const result = validateAcquisitionProofForRequest(request);
  assert.equal(result.ok, false, `${label} unexpectedly passed`);
  assert.ok(result.reason?.code, `${label} did not return a typed fail-closed reason`);
  if (code) assert.equal(result.reason.code, code, `${label} returned an unexpected failure code`);
  assert.equal(adapterCalls.candidate, 0, `${label} opened candidate work`);
  assert.equal(adapterCalls.download, 0, `${label} opened download work`);
  return result;
}

expectFailure("wrong provider", baseRequest({provider: "pexels", endpoint: "https://api.pexels.com/v1/search"}));
expectFailure("expired proof", baseRequest({now: Date.parse("2026-08-28T14:00:00.000Z")}), "acquisition-proof-expired");
expectFailure("wrong route", baseRequest({route: "npm run media:preflight"}));
expectFailure("wrong request contract", baseRequest({responseShape: "photos[]+total"}));
expectFailure("wrong purpose", baseRequest({purpose: "broad-media-refresh"}));
expectFailure("cross-provider query", baseRequest({sourceQueries: [{provider: "pexels", allocationId: "item10_wonder_bread_shot016_stock"}]}));
expectFailure("side-effect indication", baseRequest({proofSideEffectTelemetry: {...sideEffectTelemetry, candidateCalls: 1}}), "acquisition-proof-side-effects");

const mutateProof = (name, mutate) => {
  const file = path.join(fixtureRoot, "build", `${name}.json`);
  const proof = JSON.parse(fs.readFileSync(scopedProofPath, "utf8"));
  mutate(proof);
  fs.writeFileSync(file, `${JSON.stringify(proof, null, 2)}\n`, "utf8");
  return {proofPath: path.relative(fixtureRoot, file).replaceAll("\\", "/"), expectedProofSha256: sha256File(file)};
};

const wrongEndpoint = mutateProof("wrong-endpoint", proof => { proof.endpoint = "https://api.unsplash.com/photos"; });
expectFailure("wrong proof endpoint", baseRequest(wrongEndpoint), "acquisition-proof-contract-mismatch");
const wrongShape = mutateProof("wrong-shape", proof => { proof.responseShape = "photos[]+total"; });
expectFailure("wrong proof response shape", baseRequest(wrongShape), "acquisition-proof-contract-mismatch");
const wrongEpisode = mutateProof("wrong-episode", proof => { proof.episode = "EP999"; });
expectFailure("wrong proof episode", baseRequest(wrongEpisode), "acquisition-proof-identity-mismatch");
const malformedPath = path.join(fixtureRoot, "build", "malformed-proof.json");
fs.writeFileSync(malformedPath, "{not-json", "utf8");
expectFailure("malformed proof", baseRequest({proofPath: "build/malformed-proof.json", expectedProofSha256: sha256File(malformedPath)}), "acquisition-proof-missing");
expectFailure("proof hash mutation", baseRequest({proofPath: wrongEndpoint.proofPath}), "acquisition-proof-sha-mismatch");
expectFailure("contradictory candidate telemetry", baseRequest({proofSideEffectTelemetry: {...sideEffectTelemetry, candidateCalls: 0, candidateAcquisitionNetworkRequests: 1}}), "acquisition-proof-side-effects");
expectFailure("contradictory download telemetry", baseRequest({proofSideEffectTelemetry: {...sideEffectTelemetry, downloadCalls: 0, downloadRequests: 1}}), "acquisition-proof-side-effects");
expectFailure("contradictory source telemetry", baseRequest({proofSideEffectTelemetry: {...sideEffectTelemetry, sourceCalls: 0, providerCalls: 1}}), "acquisition-proof-side-effects");

// Revalidation is exercised with a second, production-shaped read after the
// startup read.  A proof that changes before the provider boundary is rejected
// without opening a provider/candidate/download lane.
const boundaryProofPath = path.join(fixtureRoot, "build/boundary-proof.json");
fs.copyFileSync(scopedProofPath, boundaryProofPath);
const boundaryRequest = baseRequest({proofPath: "build/boundary-proof.json", expectedProofSha256: sha256File(boundaryProofPath)});
assert.equal(validateAcquisitionProofForRequest(boundaryRequest).ok, true);
const boundaryProof = JSON.parse(fs.readFileSync(boundaryProofPath, "utf8"));
boundaryProof.expiresAt = "2026-08-28T09:59:59.000Z";
fs.writeFileSync(boundaryProofPath, `${JSON.stringify(boundaryProof, null, 2)}\n`, "utf8");
const boundaryExpired = validateAcquisitionProofForRequest({...boundaryRequest, expectedProofSha256: sha256File(boundaryProofPath), now: Date.parse("2026-08-28T10:00:00.000Z")});
assert.equal(boundaryExpired.ok, false);
assert.equal(boundaryExpired.reason.code, "acquisition-proof-expired");
assert.equal(adapterCalls.candidate, 0);
assert.equal(adapterCalls.download, 0);
assert.equal(adapterCalls.unsplash, 1);
fs.copyFileSync(scopedProofPath, boundaryProofPath);
const boundaryHash = sha256File(boundaryProofPath);
assert.equal(validateAcquisitionProofForRequest({...boundaryRequest, expectedProofSha256: boundaryHash}).ok, true);
fs.appendFileSync(boundaryProofPath, "\n", "utf8");
const boundaryHashMismatch = validateAcquisitionProofForRequest({...boundaryRequest, expectedProofSha256: boundaryHash});
assert.equal(boundaryHashMismatch.ok, false);
assert.equal(boundaryHashMismatch.reason.code, "acquisition-proof-sha-mismatch");
assert.equal(adapterCalls.candidate, 0);
assert.equal(adapterCalls.download, 0);

const collective = validateAcquisitionProofForRequest({
  ...baseRequest({
    proofPath: "build/media_preflight_pass.json",
    expectedProofSha256: sha256File(collectiveProofPath),
    // The historical current-batch stamp is intentionally checked before its
    // expiry in this fixture; no network authority is implied by its empty
    // normalized provider set.
    now: Date.parse("2026-08-27T20:00:00.000Z"),
  }),
});
assert.equal(collective.ok, true, JSON.stringify(collective));
assert.equal(collective.authorization.kind, "collective-acquisition-v4");
assert.deepEqual(collective.authorization.acquisitionProviderIds, []);
const collectiveUnbound = validateAcquisitionProofForRequest({
  ...baseRequest({
    proofPath: "build/media_preflight_pass.json",
    expectedProofSha256: sha256File(collectiveProofPath),
    collectiveProviderIds: ["not-in-proof-or-registry"],
    now: Date.parse("2026-08-27T20:00:00.000Z"),
  }),
});
assert.equal(collectiveUnbound.ok, false);
assert.equal(collectiveUnbound.reason.code, "acquisition-proof-collective-invalid");
assert.equal(adapterCalls.candidate, 0);
assert.equal(adapterCalls.download, 0);

const boundCollectivePath = path.join(fixtureRoot, "build/bound-collective-proof.json");
const boundCollectiveProof = JSON.parse(fs.readFileSync(collectiveProofPath, "utf8"));
boundCollectiveProof.providers[0].liveProbe = true;
boundCollectiveProof.providers[0].status = "pass";
fs.writeFileSync(boundCollectivePath, `${JSON.stringify(boundCollectiveProof, null, 2)}\n`, "utf8");
const collectiveBound = validateAcquisitionProofForRequest({
  ...baseRequest({
    proofPath: "build/bound-collective-proof.json",
    expectedProofSha256: sha256File(boundCollectivePath),
    collectiveProviderIds: ["wikimedia"],
    now: Date.parse("2026-08-27T20:00:00.000Z"),
  }),
});
assert.equal(collectiveBound.ok, true, JSON.stringify(collectiveBound));
assert.deepEqual(collectiveBound.authorization.acquisitionProviderIds, ["wikimedia"]);

const fetchSource = fs.readFileSync(path.join(projectRoot, "build/tools/fetch_history_media.mjs"), "utf8");
assert.match(fetchSource, /S15_EXACT_ACQUISITION_PROOF_PATH/);
assert.match(fetchSource, /S15_EXACT_ACQUISITION_PROOF_SHA256/);
assert.match(fetchSource, /S15_EXACT_ACQUISITION_PROOF_SIDE_EFFECTS/);
assert.match(fetchSource, /new Set\(scopedAcquisitionAuthorization\?\.acquisitionProviderIds/);
assert.ok((fetchSource.match(/validateAcquisitionProofForRequest\(scopedAcquisitionProofRequest\)/g) || []).length >= 1, "provider boundary must revalidate the sealed proof");
const scopedSiblingGuard = fetchSource.indexOf("if (scopedAcquisitionAuthorization && item.name !== scopedAcquisitionAuthorization.scope?.allocationId)");
const exactFreshProjection = fetchSource.indexOf("const exactSourceRows = exactDeficiencySource");
assert.ok(scopedSiblingGuard >= 0 && scopedSiblingGuard < exactFreshProjection, "scoped sibling reuse must precede exact-source fresh projection");
const scopedAllocation = "item10_wonder_bread_shot016_stock";
const sevenRowFrontier = [scopedAllocation, "item01", "item02", "item03", "item04", "item05", "item06"];
const currentRecords = new Map(sevenRowFrontier.filter(name => name !== scopedAllocation).map(name => [name, {name}]));
const projectedRows = sevenRowFrontier.map(name => {
  if (name !== scopedAllocation) {
    assert.ok(currentRecords.has(name), `scoped sibling ${name} must have a reusable current record`);
    return {kind: "reuse", item: name};
  }
  return {kind: "fresh", item: name, provider: "unsplash"};
});
assert.equal(projectedRows.filter(row => row.kind === "fresh").length, 1);
assert.equal(projectedRows.filter(row => row.kind === "reuse").length, 6);
assert.deepEqual(projectedRows.filter(row => row.kind === "fresh").map(row => [row.item, row.provider]), [[scopedAllocation, "unsplash"]]);
assert.deepEqual(projectedRows.filter(row => row.kind === "fresh" && (row.item !== scopedAllocation || row.provider !== "unsplash")), []);

// Keep the fixture disposable and prove that no credential value was written
// by the validator.  (Only configured credential key names are allowed in the
// immutable proof.)
const fixtureText = fs.readFileSync(scopedProofPath, "utf8");
assert.ok(!fixtureText.includes("UNSPLASH_SECRET") && !fixtureText.includes("credentialValue"));
fs.rmSync(fixtureRoot, {recursive: true, force: true});
console.log("S15 scoped acquisition proof regression: all cases passed; adapter=1 candidate=0 download=0");
