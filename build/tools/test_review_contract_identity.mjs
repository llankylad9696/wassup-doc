#!/usr/bin/env node

import assert from "node:assert/strict";
import { validate as validateJsonSchema } from "./lib/schema_check.mjs";

import {
  buildReviewAdmissibilityManifest,
  buildReviewResponseJsonSchema,
  buildReviewExecutionManifest,
  buildSelectionProjectionManifest,
  canonicalReviewIdentity,
  executionContractSha256,
  KNOWN_UNPROVEN_LEGACY_REVIEW_CONTRACT_SHA256,
  reviewAdmissibilityContractSha256,
  resolveReviewContractIdentity,
  reviewUnitIdentity,
  reviewUnitIdentityValid,
  selectionProjectionSha256,
  sha256ReviewIdentity,
  verifyLegacyReviewContractProof,
} from "./lib/review_contract_identity.mjs";

const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);
const LEGACY_FA44 = KNOWN_UNPROVEN_LEGACY_REVIEW_CONTRACT_SHA256;

const baseRequirements = {
  visualIntent: "a labeled loaf in a retail setting",
  intendedUse: "supporting the product identification claim",
  narrativeContext: "the narration identifies the loaf before the comparison",
  semanticRequirement: "show the requested product truthfully",
  mustShow: ["the loaf", "legible label"],
  mustAvoid: ["unrelated product", "unreadable crop"],
  mediaType: "image",
  tier: "stock",
  minWidth: 1200,
  timelineStartSec: null,
  timelineEndSec: null,
  actionRequirement: {
    mode: "contextual",
    ownerLayer: "beat",
    derivation: "cue-verb",
    derivationVersion: 2,
    reason: "the beat requires truthful subject coverage, not a discrete action",
  },
};

const baseCandidate = {
  id: "pixabay:1729445",
  mediaType: "image",
  contentHash: HASH_A,
  sourceProvider: "pixabay",
  sourceId: "1729445",
};

const baseInput = {
  requirements: baseRequirements,
  candidate: baseCandidate,
  mediaType: "image",
  capability: "image-semantic",
  reviewerCapability: "image-semantic",
  schema: {
    name: "s15-image-verdict-v1",
    required: ["verifiedContent", "scorecard", "reason", "rightsVerdict"],
  },
  rights: {
    rightsVerdictRequired: true,
    rightsEvidenceRequired: true,
    allowedLicenseBasis: ["pixabay-content-license"],
    exactSourceRecordRequired: true,
  },
  // These fields are intentionally ignored by the admissibility projection.
  runId: "run-001",
  recoveryId: "recovery-001",
  projectionHash: HASH_A,
  plannerState: {attempt: 1, residual: 35},
};

const makeInput = (patch = {}) => ({
  ...baseInput,
  ...patch,
  requirements: {...baseRequirements, ...(patch.requirements || {})},
  candidate: {...baseCandidate, ...(patch.candidate || {})},
});

const manifest = buildReviewAdmissibilityManifest(baseInput);
const contractHash = reviewAdmissibilityContractSha256(manifest);

const checks = [];
function check(name, fn) {
  try {
    fn();
    checks.push({name, ok: true});
    console.log(`  ok   ${name}`);
  } catch (error) {
    checks.push({name, ok: false});
    console.log(`  FAIL ${name}\n       ${String(error.message || error).split("\n")[0]}`);
  }
}

console.log("S15 REVIEW CONTRACT IDENTITY");

check("semantic manifest hash is deterministic across object key order and restart", () => {
  const reordered = JSON.parse(JSON.stringify({
    reviewerCapability: baseInput.reviewerCapability,
    rights: baseInput.rights,
    schema: baseInput.schema,
    capability: baseInput.capability,
    mediaType: baseInput.mediaType,
    candidate: {
      sourceId: baseCandidate.sourceId,
      contentHash: baseCandidate.contentHash,
      mediaType: baseCandidate.mediaType,
      sourceProvider: baseCandidate.sourceProvider,
      id: baseCandidate.id,
    },
    requirements: {
      actionRequirement: baseRequirements.actionRequirement,
      tier: baseRequirements.tier,
      mediaType: baseRequirements.mediaType,
      mustAvoid: baseRequirements.mustAvoid,
      mustShow: baseRequirements.mustShow,
      semanticRequirement: baseRequirements.semanticRequirement,
      narrativeContext: baseRequirements.narrativeContext,
      intendedUse: baseRequirements.intendedUse,
      visualIntent: baseRequirements.visualIntent,
      minWidth: baseRequirements.minWidth,
      timelineStartSec: baseRequirements.timelineStartSec,
      timelineEndSec: baseRequirements.timelineEndSec,
    },
  }));
  const restarted = JSON.parse(JSON.stringify(reordered));
  assert.equal(reviewAdmissibilityContractSha256(reordered), contractHash);
  assert.equal(reviewAdmissibilityContractSha256(restarted), contractHash);
  assert.equal(JSON.stringify(canonicalReviewIdentity(reordered)), JSON.stringify(canonicalReviewIdentity(restarted)));
});

check("run/recovery/projection metadata cannot change admissibility hash", () => {
  const noisy = makeInput({
    runId: "run-999",
    recoveryId: "recovery-999",
    projectionHash: HASH_B,
    plannerState: {attempt: 91, residual: 0},
    execution: {attempt: 2, timestamp: "2099-01-01T00:00:00Z"},
    projection: {selectionHash: HASH_B},
  });
  assert.equal(reviewAdmissibilityContractSha256(noisy), contractHash);
  assert.equal(reviewAdmissibilityContractSha256(makeInput({requirements: {...baseRequirements, runId: "foreign"}})), contractHash);
});

check("each admissibility semantic input changes the contract hash", () => {
  const cases = [
    ["mustShow", {requirements: {mustShow: ["a different loaf"]}}],
    ["mustAvoid", {requirements: {mustAvoid: ["a visible competitor package"]}}],
    ["action", {requirements: {actionRequirement: {...baseRequirements.actionRequirement, mode: "required"}}}],
    ["modality", {mediaType: "video", candidate: {mediaType: "video"}}],
    ["scoring", {scoring: {weights: {semantic: 0.35}}}],
    ["floors", {scoring: {floors: {strict: {semantic: 9, weighted: 80}}}}],
    ["rights", {rights: {...baseInput.rights, allowedLicenseBasis: ["cc-by"]}}],
    ["schema", {schema: {...baseInput.schema, name: "s15-image-verdict-v2"}}],
    ["capability", {capability: "gemma-image-semantic", reviewerCapability: "gemma-image-semantic"}],
  ];
  for (const [name, patch] of cases) {
    assert.notEqual(reviewAdmissibilityContractSha256(makeInput(patch)), contractHash, `${name} did not move the hash`);
  }
});

check("shared response schema is deterministic and binds mustShow/mustAvoid cardinality", () => {
  const schemaA = buildReviewResponseJsonSchema({requirements: baseRequirements, candidate: baseCandidate});
  const schemaB = buildReviewResponseJsonSchema({
    requirements: {...baseRequirements, mustAvoid: [...baseRequirements.mustAvoid], mustShow: [...baseRequirements.mustShow]},
    candidate: {...baseCandidate},
  });
  assert.deepEqual(schemaA, schemaB);
  assert.equal(schemaA.properties.mustShowEvidence.minItems, baseRequirements.mustShow.length);
  assert.equal(schemaA.properties.mustShowEvidence.maxItems, baseRequirements.mustShow.length);
  assert.equal(schemaA.properties.mustAvoidEvidence.minItems, baseRequirements.mustAvoid.length);
  assert.equal(schemaA.properties.mustAvoidEvidence.maxItems, baseRequirements.mustAvoid.length);
  const changedCardinality = buildReviewResponseJsonSchema({requirements: {...baseRequirements, mustShow: [...baseRequirements.mustShow, "visible package"]}, candidate: baseCandidate});
  assert.equal(changedCardinality.properties.mustShowEvidence.minItems, baseRequirements.mustShow.length + 1);
  assert.notDeepEqual(changedCardinality, schemaA);
});

check("default manifest uses the shared canonical response schema", () => {
  const {schema: ignoredSchema, ...withoutSchema} = baseInput;
  const canonicalSchema = buildReviewResponseJsonSchema({requirements: baseRequirements, candidate: baseCandidate});
  const defaultManifest = buildReviewAdmissibilityManifest(withoutSchema);
  const explicitManifest = buildReviewAdmissibilityManifest({...withoutSchema, schema: canonicalSchema});
  assert.deepEqual(defaultManifest, explicitManifest);
  assert.equal(reviewAdmissibilityContractSha256(defaultManifest), reviewAdmissibilityContractSha256(explicitManifest));
});

check("video schema carries action fields and candidate duration bound", () => {
  const videoCandidate = {...baseCandidate, mediaType: "video", duration: 12.5};
  const videoRequirements = {...baseRequirements, mediaType: "image", actionRequirement: {...baseRequirements.actionRequirement, mode: "required"}};
  const schema = buildReviewResponseJsonSchema({requirements: videoRequirements, candidate: videoCandidate});
  assert.ok(schema.required.includes("actionVisibleFrom"));
  assert.ok(schema.required.includes("actionVisibleUntil"));
  assert.ok(schema.required.includes("hasCameraMotion"));
  assert.ok(schema.properties.scorecard.required.includes("action"));
  assert.equal(schema.properties.actionVisibleFrom.maximum, 12.75);
  assert.equal(schema.properties.actionVisibleUntil.maximum, 12.75);
  assert.equal(schema.properties.actionVisibleFrom.minimum, 0);
});

check("contextual video schema permits explicit null windows but required action does not", () => {
  const videoCandidate = {...baseCandidate, mediaType: "video", duration: 12.5};
  const contextual = buildReviewResponseJsonSchema({
    requirements: {...baseRequirements, mediaType: "video", actionRequirement: {...baseRequirements.actionRequirement, mode: "contextual"}},
    candidate: videoCandidate,
  });
  assert.deepEqual(contextual.properties.actionVisibleFrom.type, ["number", "null"]);
  assert.deepEqual(contextual.properties.actionVisibleUntil.type, ["number", "null"]);
  const required = buildReviewResponseJsonSchema({
    requirements: {...baseRequirements, mediaType: "video", actionRequirement: {...baseRequirements.actionRequirement, mode: "required"}},
    candidate: videoCandidate,
  });
  assert.equal(required.properties.actionVisibleFrom.type, "number");
  assert.equal(required.properties.actionVisibleUntil.type, "number");
  assert.equal(validateJsonSchema(null, contextual.properties.actionVisibleFrom).length, 0);
  assert.ok(validateJsonSchema(null, required.properties.actionVisibleFrom).length > 0);
  const unknown = buildReviewResponseJsonSchema({
    requirements: {...baseRequirements, mediaType: "video", actionRequirement: {...baseRequirements.actionRequirement, mode: "bogus"}},
    candidate: videoCandidate,
  });
  assert.equal(unknown.properties.actionVisibleFrom.type, "number", "unknown action modes must fail closed as action-required");
  assert.ok(validateJsonSchema(null, unknown.properties.actionVisibleFrom).length > 0);
});

check("audio schema carries audition and audible-window fields", () => {
  const audioCandidate = {...baseCandidate, mediaType: "audio"};
  const schema = buildReviewResponseJsonSchema({requirements: {...baseRequirements, mediaType: "video"}, candidate: audioCandidate});
  assert.ok(schema.required.includes("auditioned"));
  assert.ok(schema.required.includes("audibleFrom"));
  assert.ok(schema.required.includes("audibleUntil"));
  assert.equal(schema.properties.auditioned.type, "boolean");
  assert.equal(schema.properties.audibleFrom.minimum, 0);
  assert.equal(schema.properties.audibleUntil.minimum, 0);
  assert.equal(schema.required.includes("action"), false);
});

check("YouTube and relevance-warning schema variants remain explicit", () => {
  const youtube = buildReviewResponseJsonSchema({requirements: baseRequirements, candidate: {...baseCandidate, provider: "youtube"}});
  const nonYoutube = buildReviewResponseJsonSchema({requirements: baseRequirements, candidate: {...baseCandidate, provider: "pixabay"}});
  assert.equal(youtube.properties.transformativeUseNote.minLength, 40);
  assert.equal(nonYoutube.properties.transformativeUseNote, undefined);
  const warned = buildReviewResponseJsonSchema({requirements: baseRequirements, candidate: {...baseCandidate, relevanceWarning: "weak title match"}});
  const clean = buildReviewResponseJsonSchema({requirements: baseRequirements, candidate: {...baseCandidate, relevanceWarning: false}});
  assert.equal(warned.properties.relevanceOverride.minLength, 40);
  assert.equal(clean.properties.relevanceOverride, undefined);
  assert.notDeepEqual(warned, clean);
});

check("projection and execution identities are separate from semantic identity", () => {
  const executionA = buildReviewExecutionManifest({
    execution: {runId: "run-a", recoveryId: "recovery-a", timestamp: "2026-08-25T00:00:00Z"},
    route: {provider: "gemini", model: "gemini-3.5-flash-lite"},
    recovery: {frontierDigest: HASH_A},
  });
  const executionB = buildReviewExecutionManifest({
    execution: {runId: "run-b", recoveryId: "recovery-b", timestamp: "2026-08-26T00:00:00Z"},
    route: {provider: "gemini", model: "gemini-3.5-flash-lite"},
    recovery: {frontierDigest: HASH_B},
  });
  assert.notEqual(executionContractSha256(executionA), executionContractSha256(executionB));
  const projectionA = buildSelectionProjectionManifest({selection: {snapshot: HASH_A}, assignment: {residual: 35}, planner: {attempt: 1}});
  const projectionB = buildSelectionProjectionManifest({selection: {snapshot: HASH_B}, assignment: {residual: 34}, planner: {attempt: 2}});
  assert.notEqual(selectionProjectionSha256(projectionA), selectionProjectionSha256(projectionB));
  assert.equal(reviewAdmissibilityContractSha256(makeInput({execution: executionA, recovery: {frontierDigest: HASH_A}})), contractHash);
  assert.equal(reviewAdmissibilityContractSha256(makeInput({projection: projectionB, recoveryId: "recovery-b"})), contractHash);
});

check("allocation, candidate, source and artifact are independently exact-bound", () => {
  const identity = reviewUnitIdentity({
    allocationId: "best_intro_shot004_stock",
    candidateId: baseCandidate.id,
    sourceWorkId: "source-work-001",
    artifactHash: HASH_A,
    reviewAdmissibilityContractSha256: contractHash,
  });
  assert.equal(reviewUnitIdentityValid(identity), true);
  for (const [field, value] of [
    ["allocationId", "other_allocation"],
    ["candidateId", "pixabay:other"],
    ["sourceWorkId", "source-work-002"],
    ["artifactHash", HASH_B],
  ]) {
    const changed = reviewUnitIdentity({...identity, [field]: value});
    assert.notEqual(sha256ReviewIdentity(changed), sha256ReviewIdentity(identity), `${field} did not move identity`);
  }
  assert.equal(reviewUnitIdentity({...identity, artifactHash: HASH_A.toUpperCase()}).artifactHash, HASH_A);
  assert.equal(reviewUnitIdentityValid({...identity, artifactHash: "not-a-hash"}), false);
  assert.equal(reviewUnitIdentityValid({...identity, reviewAdmissibilityContractSha256: ""}), false);
});

check("legacy proof absence and malformed proof fail closed with typed proof-unavailable", () => {
  const absent = verifyLegacyReviewContractProof({legacyContractSha256: LEGACY_FA44, currentManifest: manifest, currentAdmissibilityContractSha256: contractHash});
  assert.equal(absent.ok, false);
  assert.equal(absent.errorClass, "equivalence-proof-unavailable");
  assert.equal(absent.stale, true);
  const malformed = verifyLegacyReviewContractProof({legacyContractSha256: "not-a-hash", proof: {}, currentManifest: manifest, currentAdmissibilityContractSha256: contractHash});
  assert.equal(malformed.ok, false);
  assert.equal(malformed.errorClass, "proof-unavailable");
  // The production fa44... contract is deliberately represented only as an unproven legacy value;
  // this fixture never manufactures a positive bridge for it.
  assert.equal(absent.legacyContractSha256, LEGACY_FA44);
  assert.equal(absent.reviewAdmissibilityContractSha256, undefined);
});

check("known fa44 never rebinds from a complete fake proof", () => {
  const semanticHash = sha256ReviewIdentity(manifest);
  const completeFakeProof = {
    schemaVersion: 1,
    kind: "s15-review-legacy-equivalence-proof-v1",
    legacyProducer: {
      commit: "deadbee",
      files: [{path: "nonexistent.mjs", sha256: HASH_A}],
      contractSha256: LEGACY_FA44,
    },
    legacySemanticManifest: manifest,
    currentSemanticManifest: manifest,
    legacySemanticManifestSha256: semanticHash,
    currentSemanticManifestSha256: semanticHash,
    resultingAdmissibilityContractSha256: contractHash,
    equalityResult: true,
  };
  const rejected = verifyLegacyReviewContractProof({
    legacyContractSha256: LEGACY_FA44,
    proof: completeFakeProof,
    currentManifest: manifest,
    currentAdmissibilityContractSha256: contractHash,
  });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.errorClass, "equivalence-proof-unavailable");
  assert.equal(rejected.stale, true);
  assert.equal(rejected.reviewAdmissibilityContractSha256, undefined);

  const resolved = resolveReviewContractIdentity({
    storedContract: LEGACY_FA44,
    currentManifest: manifest,
    currentAdmissibilityContractSha256: contractHash,
    legacyProof: completeFakeProof,
  });
  assert.equal(resolved.ok, false);
  assert.equal(resolved.errorClass, "equivalence-proof-unavailable");
  assert.equal(resolved.stale, true);
});

if (checks.some(row => !row.ok)) {
  console.error(`\nS15 REVIEW CONTRACT IDENTITY FAIL: ${checks.filter(row => !row.ok).length} check(s) failed.`);
  process.exit(1);
}
console.log(`\nS15 REVIEW CONTRACT IDENTITY PASS: ${checks.length} checks.`);
