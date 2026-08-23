import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  dispatchUnitMatchesSummary,
  sealS15MissingReviewScope,
  s15ReviewUnitKey,
} from "./lib/s15_exact_review_scope.mjs";

const hash = (char) => char.repeat(64);
const episode = "fixture-episode";
const batchHash = hash("b");
const recoveryId = "S15R-fixture";
const frontierDigest = hash("f");
const seal = {episode, stage: "S15", batchHash, recoveryId, frontierDigest};
const unit = ({allocationId, candidateId, capability = "image-semantic", evidenceSources = []}) => ({
  candidateId,
  reviewContract: capability === "temporal-video-review" ? "s15-temporal-fallback-v1" : "s15-image-semantic-v1:fixture-intent",
  artifactHash: hash(candidateId.includes("temporal") ? "c" : candidateId.includes("missing") ? "a" : "e"),
  mediaType: capability === "temporal-video-review" ? "video" : "image",
  modality: capability === "temporal-video-review" ? "video" : "image",
  capability,
  allocationIds: [allocationId],
  evidenceSources,
});

// 192 allocation rows collapse to the exact missing units. Repeated frontier rows and
// evidence-bearing units never become provider calls merely because they are allocation rows.
const units = [];
const pairs = [];
for (let i = 0; i < 192; i += 1) {
  const allocationId = `allocation-${String(i).padStart(3, "0")}`;
  const missing = i < 110;
  const temporal = i >= 102 && i < 110;
  const candidateId = missing
    ? (temporal ? `candidate-temporal-${i - 102}` : `candidate-missing-${i}`)
    : `candidate-evidence-${i % 4}`;
  const row = unit({allocationId, candidateId, capability: temporal ? "temporal-video-review" : "image-semantic", evidenceSources: missing ? [] : ["selection-candidate-verdict"]});
  units.push(row);
  pairs.push({name: allocationId, allocationId, candidateId});
  // A replayed durable pair is harmless and must not duplicate the unit/call.
  pairs.push({name: allocationId, allocationId, candidateId});
}
const summary = {schemaVersion: 1, status: "read-only-plan", episode, stage: "S15", batchHash, recoveryId, frontierDigest, units};
const scope = sealS15MissingReviewScope({...seal, summary, pairs});
assert.equal(scope.ok, true);
assert.deepEqual(scope.counts, {
  sealedPairs: 192,
  activeMissingUnits: 110,
  evidenceBearingUnits: 82,
  imageMissingUnits: 102,
  temporalMissingUnits: 8,
});
assert.equal(scope.idsByName.size, 110);
assert.equal(scope.idsByName.get("allocation-000").length, 1);
assert.equal(scope.idsByName.has("allocation-110"), false, "all-evidence allocation is skipped, not widened");
assert.equal(scope.pairs.length, 110, "192 allocations do not become 192 provider units");
assert.equal(new Set(scope.pairs.map(row => row.unitKey)).size, 110, "duplicate frontier rows collapse deterministically");
assert.equal(scope.counts.imageMissingUnits + scope.counts.temporalMissingUnits, 110, "image/temporal pools remain independent");

// Empty active work is a valid sealed result and remains empty. A caller cannot reinterpret it as
// a broad candidate reservoir because idsByName has no entry for the evidence-bearing allocation.
const evidenceOnly = sealS15MissingReviewScope({
  ...seal,
  summary: {...summary, units: [units[110]]},
  pairs: [{name: "allocation-110", allocationId: "allocation-110", candidateId: "candidate-evidence-2"}],
});
assert.equal(evidenceOnly.ok, true);
assert.equal(evidenceOnly.pairs.length, 0);
assert.equal(evidenceOnly.idsByName.size, 0);

// Foreign/stale continuation identity fails closed before any provider boundary.
for (const field of ["episode", "batchHash", "recoveryId", "frontierDigest"]) {
  const stale = sealS15MissingReviewScope({
    ...seal,
    [field]: field === "episode" ? "foreign-episode" : field === "recoveryId" ? "S15R-foreign" : hash("d"),
    summary,
    pairs: [pairs[0]],
  });
  assert.equal(stale.ok, false, `stale ${field} must fail closed`);
}

// The provider-dispatch boundary re-reads the sealed summary and rejects a unit once evidence is
// present, even if an old caller still holds the prior active route object.
const active = scope.pairs.find(row => row.capability === "image-semantic");
assert.equal(dispatchUnitMatchesSummary({summary, seal, unit: active}).ok, true);
const evidenceSummary = {...summary, units: summary.units.map(row => row.allocationIds[0] === active.allocationId ? {...row, evidenceSources: ["shared-ledger"]} : row)};
assert.equal(dispatchUnitMatchesSummary({summary: evidenceSummary, seal, unit: active}).ok, false, "dispatch recheck subtracts newly admissible evidence");
assert.equal(s15ReviewUnitKey(active), active.unitKey);

// Exact restart produces the same sealed keys and order.
const replay = sealS15MissingReviewScope({...seal, summary, pairs});
assert.deepEqual(replay.pairs.map(row => row.unitKey), scope.pairs.map(row => row.unitKey));

// Exact continuations are sealed recovery work, not a semantic-frontier seed.  Keep a source-level
// regression at the consumer boundary so a future refactor cannot accidentally send FRONTIER_ONLY
// back through resolveByExpansion() and rediscover the full candidate reservoir.
const reviewerSource = fs.readFileSync(path.join(process.cwd(), "build", "tools", "llm_review_media.mjs"), "utf8");
assert.match(reviewerSource, /FRONTIER_ONLY\s*\|\|\s*TARGETED_SOURCE_REPLENISHMENT_ONLY/, "exact recovery must take the bounded no-expansion branch");
assert.match(reviewerSource, /FRONTIER_ONLY\s*\?\s*"exact S15 continuation: adaptive widening is disabled"/, "exact recovery must record adaptive widening as disabled");
assert.match(reviewerSource, /const exactActionRequired\s*=\s*exactReviewScope[\s\S]*temporal-video-review/, "sealed capability must own temporal eligibility");
assert.match(reviewerSource, /temporalReviewRequired\(\{isVideo, actionRequired: exactReviewScope \? exactActionRequired/, "image-semantic video units must not enter the temporal lane");
assert.match(reviewerSource, /buildReview\(record, candidate, \{actionRequiredOverride: exactReviewScope/, "image-semantic video units must use strip semantics at the artifact boundary");

console.log("test_s15_exact_review_scope: PASS");
