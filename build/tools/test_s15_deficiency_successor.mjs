import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  S15_DEFICIENCY_CONFLICT_HASH,
  S15_DEFICIENCY_PREPARATION_NAMES,
  S15_DEFICIENCY_ZERO_ELIGIBLE_NAMES,
  activateS15DeficiencySuccessor,
  activateS15DeficiencySourceQueries,
  prepareS15DeficiencySuccessor,
  proveS15DeficiencySourceQueries,
  proveS15DeficiencyZeroTransmissionPlan,
  sealS15DeficiencySourceQueries,
  sealS15DeficiencyDispatchSummary,
  validateS15DeficiencySourceRequest,
  writeS15DeficiencySuccessorPreparation,
  s15DeficiencyDigest,
} from "./lib/s15_deficiency_successor.mjs";

const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const h = char => char.repeat(64);
const root = fs.mkdtempSync(path.join(os.tmpdir(), "s15-deficiency-successor-"));
const write = (relative, bytes) => { const file = path.join(root, relative); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, bytes); return file; };
const parent = {manifestPath: "assets/history/_review/typed_review_gap_recovery.successor.json", manifestSha256: h("a"), recoveryId: "S15R-EP002-bb48198d-8539db52-6ddc62bc", recoveryToken: "s15-recovery-parent-token", frontierDigest: h("b"), dispatchSummaryPath: "assets/history/_review/s15_dispatch_summary.json", dispatchSummarySha256: h("9")};
const current = {episode: "EP002", stage: "S15", batchHash: h("c"), candidatesSha256: h("d"), selectionsSha256: h("e"), residualFingerprint: h("f"), solverGraphSha256: h("8"), outOfScopeNames: Array.from({length: 21}, (_, index) => `out-of-scope-${String(index + 1).padStart(2, "0")}`)};
const proof = {
  solverStatus: "SEMANTIC_PASS_GRAPH_INFEASIBLE", ...current,
  zeroEligibleNames: [...S15_DEFICIENCY_ZERO_ELIGIBLE_NAMES], outOfScopeNames: [...current.outOfScopeNames], solverGraphSha256: current.solverGraphSha256,
  conflictCore: {left: {allocationId: "ownership_structure_shot001_open-media", order: 84}, right: {allocationId: "ownership_structure_shot003_stock", order: 86}, contestedContentHash: S15_DEFICIENCY_CONFLICT_HASH, minReuseGap: 4, digest: "7c6458997571f9e068735c5f9c4816684620fb420b5f3d5477a0e18d8c86e193", alternatives: ["ownership_structure_shot001_open-media", "ownership_structure_shot003_stock"]},
  requiredNovelEdges: 1, adaptiveWidening: false,
};
const names = [...S15_DEFICIENCY_PREPARATION_NAMES];
const candidates = {episode: "EP002", batchHash: current.batchHash, items: Object.fromEntries(names.map((name, index) => ({
  0: [name, {mediaType: "image", mustShow: [name], candidates: [{id: `fresh:${index}`, mediaType: "image", relevanceScore: 1, contentHash: hash(`fresh-${index}`)}]}],
})).flatMap(value => Object.values(value)))};
// The object construction above intentionally keeps the fixture current-batch exact and free
// of historical allocations. Rebuild it plainly so the test remains readable in failures.
candidates.items = Object.fromEntries(names.map((name, index) => [name, {mediaType: "image", mustShow: [name], candidates: [{id: `fresh:${index}`, mediaType: "image", relevanceScore: 1, contentHash: hash(`fresh-${index}`)}]}]));
const preparation = prepareS15DeficiencySuccessor({parent, current, proof, candidates, tokenFactory: () => "unused"});
assert.equal(preparation.preparationPairs.length, 7);
assert.deepEqual(preparation.preparationPairs.map(pair => pair.allocationId), names, "exact seven-pair frontier is stable");
assert.equal(preparation.dag.materializations.length, 7);
assert.equal(preparation.dag.reconcile.completionContract.networkForbidden, true);
assert.equal(preparation.dag.seal.completionContract.transmissionOpened, false);
assert.equal(preparation.dag.prove.completionContract.providerCalls, 0);
assert.equal(preparation.requirements.length, 7);
assert.equal(preparation.requirements.filter(row => row.kind === "singleton").length, 6);
assert.equal(preparation.requirements.find(row => row.kind === "conflict-any-of").allocationIds.length, 2);
assert.equal(preparation.allowedAllocationIds.length, 8, "conflict source scope exposes eight permitted allocation IDs");
assert.equal(preparation.requirements.find(row => row.kind === "conflict-any-of").satisfactionMode, "one-new-admissible-independent-edge-for-any");
assert.ok(preparation.requirements.every(row => row.mustAvoid && row.actionRequirement !== undefined && row.zeroEdgeReason));
assert.equal(preparation.dag.sourceQueries.length, 7);
assert.equal(preparation.dag.sourceSeal.type, "SEAL_S15_DEFICIENCY_SOURCE_QUERIES");
const query = preparation.sourceQueries[0];
assert.throws(() => validateS15DeficiencySourceRequest({preparation, request: {...query, queryHash: query.queryHash, maxResults: query.maxResults}}), /activated/);
assert.throws(() => validateS15DeficiencySourceRequest({preparation, request: {...query, queryHash: query.queryHash, allocationId: "historical-allocation"}}), /activated/);
assert.ok(!preparation.preparationPairs.some(pair => pair.allocationId === "ownership_structure_shot001_open-media"));

const materialized = {...candidates, items: Object.fromEntries(Object.entries(candidates.items).map(([name, record]) => {
  const candidate = record.candidates[0];
  const rel = `assets/history/_review/previews/${candidate.id.replace(/[^a-z0-9]/gi, "_")}.jpg`;
  write(rel, Buffer.from(`artifact-${name}`));
  return [name, {...record, candidates: [{...candidate, localPreview: rel}]}];
}))};
const summary = sealS15DeficiencyDispatchSummary({root, preparation, candidates: materialized});
assert.equal(summary.transmissionOpened, false);
assert.equal(summary.providerCalls, 0);
assert.equal(summary.units.length, 7);
const zeroProof = proveS15DeficiencyZeroTransmissionPlan({preparation, summary});
assert.equal(zeroProof.missingUnits, 7);
assert.equal(zeroProof.adaptiveWideningDisabled, true);
const activated = activateS15DeficiencySuccessor({preparation, summary, zeroTransmissionProof: zeroProof, tokenFactory: () => "s15-recovery-child-token", now: () => "2026-08-24T00:00:00.000Z"});
assert.equal(activated.status, "activated");
assert.notEqual(activated.recoveryToken, parent.recoveryToken);
assert.equal(activated.nextExactContinuation.transmission.opened, false);
assert.equal(validateS15DeficiencySourceRequest({preparation: activated, manifestSha256: hash(JSON.stringify(activated)), request: {...query, queryHash: query.queryHash, maxResults: query.maxResults}}).ok, true);
assert.throws(() => validateS15DeficiencySourceRequest({preparation: activated, manifestSha256: "stale", request: {...query, queryHash: query.queryHash, maxResults: query.maxResults}}), /manifest hash is malformed/);
assert.throws(() => validateS15DeficiencySourceRequest({preparation: activated, request: {...query, queryHash: query.queryHash, allocationId: "historical-allocation"}}), /outside the sealed/);

// Source-query seal/proof/activation is an independent boundary from the later
// artifact/review seal. Both sides of the ownership conflict are allowed; the
// provider request must still carry the exact row budget/media contract.
const sourceSeal = sealS15DeficiencySourceQueries({preparation});
const sourceProof = proveS15DeficiencySourceQueries({preparation, sourceSeal});
const sourceActivated = activateS15DeficiencySourceQueries({preparation, sourceSeal, sourceProof, tokenFactory: () => "s15-source-child-token"});
assert.equal(sourceActivated.status, "source-activated");
const conflictQuery = sourceActivated.sourceQueries.find(row => row.requirementId === "conflict:any-of");
assert.deepEqual([...conflictQuery.allocationIds].sort(), ["ownership_structure_shot001_open-media", "ownership_structure_shot003_stock"].sort());
for (const allocationId of conflictQuery.allocationIds) {
  assert.equal(validateS15DeficiencySourceRequest({preparation: sourceActivated, request: {...conflictQuery, allocationId, candidateId: "", networkAllowed: false}}).allocationId, allocationId);
}
assert.throws(() => validateS15DeficiencySourceRequest({preparation: sourceActivated, request: {...conflictQuery, maxResults: Number(conflictQuery.maxResults) + 1}}), /budget drifted/);
assert.throws(() => validateS15DeficiencySourceRequest({preparation: sourceActivated, request: {...conflictQuery, mediaType: "video"}}), /budget drifted/);
const writtenSource = writeS15DeficiencySuccessorPreparation({root, preparation: sourceActivated, manifestPath: "assets/history/_review/s15_deficiency_successor.source-activated.json"});
assert.equal(validateS15DeficiencySourceRequest({preparation: sourceActivated, manifestSha256: writtenSource.manifestSha256, expectedManifestSha256: writtenSource.manifestSha256, request: {...conflictQuery, allocationId: conflictQuery.allocationIds[0], candidateId: "", networkAllowed: false}}).ok, true);
assert.throws(() => validateS15DeficiencySourceRequest({preparation: sourceActivated, manifestSha256: "stale", expectedManifestSha256: writtenSource.manifestSha256, request: {...conflictQuery, allocationId: conflictQuery.allocationIds[0], networkAllowed: false}}), /manifest/);

// Parent and proof drift fail closed before any pair selection or network-capable step.
assert.throws(() => prepareS15DeficiencySuccessor({parent: {...parent, recoveryToken: "foreign"}, current, proof, candidates}), /parent recovery token/);
assert.throws(() => prepareS15DeficiencySuccessor({parent, current: {...current, batchHash: h("9")}, proof, candidates}), /parent batch|not bound/);
assert.throws(() => prepareS15DeficiencySuccessor({parent, current, proof: {...proof, adaptiveWidening: true}, candidates}), /adaptive widening/);
assert.throws(() => prepareS15DeficiencySuccessor({parent, current, proof, candidates, priorVerdictIds: ["fresh:0", "fresh:1", "fresh:2", "fresh:3", "fresh:4", "fresh:5", "fresh:6"]}), /no novel candidate/);
assert.throws(() => prepareS15DeficiencySuccessor({parent, current, proof, candidates: {...candidates, items: {...candidates.items, ownership_structure_shot003_stock: {mediaType: "image", candidates: [{id: "replacement", mediaType: "image", contentHash: S15_DEFICIENCY_CONFLICT_HASH}]}}}}), /no novel candidate|collide/);
assert.throws(() => sealS15DeficiencyDispatchSummary({root, preparation, candidates: materialized, activeExclusions: [{allocationId: names[0], candidateId: "fresh:0", reviewContract: "media-review-v4", artifactHash: hash(`artifact-${names[0]}`)}]}), /canonically excluded/);
const evidenceSummary = sealS15DeficiencyDispatchSummary({root, preparation, candidates: materialized, admissibleEvidence: summary.units.map(unit => unit)});
assert.equal(evidenceSummary.units.length, 0, "hash-bound admissible evidence removes units provider-free");
assert.equal(evidenceSummary.alreadyEvidenced.length, 7);
const restarted = prepareS15DeficiencySuccessor({parent, current, proof, candidates, now: () => "different"});
assert.equal(restarted.pairDigest, preparation.pairDigest, "restart keeps the exact pair frontier deterministic");
fs.rmSync(root, {recursive: true, force: true});
console.log("test_s15_deficiency_successor: PASS (exact seven-pair source successor, parent binding, zero transmission, exclusions, collision and restart determinism)");
