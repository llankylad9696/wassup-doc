import crypto from "node:crypto";

import {
  DEFAULT_IMAGE_MIN_WIDTH,
  LOGO_IMAGE_MIN_WIDTH,
  MAX_ASSET_REUSE,
  MIN_REUSE_GAP,
  REVIEW_FLOORS,
} from "./review.mjs";

export const REVIEW_ADMISSIBILITY_CONTRACT_SCHEMA_VERSION = 1;
export const REVIEW_ADMISSIBILITY_CONTRACT_KIND = "s15-review-admissibility-v1";
export const LEGACY_REVIEW_CONTRACT_PROOF_SCHEMA_VERSION = 1;
// This legacy full-contract hash is the known restored S15 verdict. It has no durable producer
// equivalence proof, so it must stay stale even if a caller supplies a proof-shaped object.
export const KNOWN_UNPROVEN_LEGACY_REVIEW_CONTRACT_SHA256 = "fa44df57014e21e1f69aa6126da921180b3cadcb8be375236a1d30d62bbdf2e4";

const text = value => String(value ?? "").trim();
const lower = value => text(value).toLowerCase();
const clone = value => value == null ? value : JSON.parse(JSON.stringify(value));
const numberOrNull = value => value == null || value === "" ? null : Number.isFinite(Number(value)) ? Number(value) : null;
const SHA256 = /^[a-f0-9]{64}$/i;
const COMMIT = /^[0-9a-f]{7,64}$/i;

// Stable JSON is intentionally independent of process paths, run ids and object insertion order.
// Arrays retain authored order because mustShow/mustAvoid order is part of the review contract.
export function canonicalReviewIdentity(value) {
  if (Array.isArray(value)) return value.map(canonicalReviewIdentity);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonicalReviewIdentity(value[key])]));
  }
  return value;
}

export function sha256ReviewIdentity(value) {
  return crypto.createHash("sha256").update(JSON.stringify(canonicalReviewIdentity(value))).digest("hex");
}

const DIMENSIONS = ["semantic", "action", "tone", "audienceFit", "editability", "quality"];
const WEIGHTS = {semantic: 0.30, action: 0.20, tone: 0.10, audienceFit: 0.10, editability: 0.15, quality: 0.15};

function actionSemantics(requirements = {}) {
  const action = requirements?.actionRequirement;
  // The typed action decision is part of the admissibility question. Keep the complete authored
  // decision (including derivation/version/reason fields), rather than silently projecting a few
  // fields and allowing a future semantic action-contract change to reuse old evidence.
  if (action && typeof action === "object") return clone(action);
  return {
    mode: text(requirements?.actionMode) || null,
    ownerLayer: null,
    description: null,
    requiredSeconds: null,
  };
}

function requirementsSemantics(requirements = {}, candidate = {}) {
  return {
    visualIntent: text(requirements.visualIntent) || null,
    intendedUse: text(requirements.intendedUse) || null,
    narrativeContext: text(requirements.narrativeContext) || null,
    semanticRequirement: text(requirements.semanticRequirement) || null,
    mustShow: Array.isArray(requirements.mustShow) ? clone(requirements.mustShow) : [],
    mustAvoid: Array.isArray(requirements.mustAvoid) ? clone(requirements.mustAvoid) : [],
    mediaType: lower(candidate.mediaType || requirements.mediaType || "image"),
    tier: text(requirements.tier) || null,
    minWidth: numberOrNull(requirements.minWidth),
    timelineStartSec: numberOrNull(requirements.timelineStartSec),
    timelineEndSec: numberOrNull(requirements.timelineEndSec),
    semanticallyReviewedCount: numberOrNull(requirements.semanticallyReviewedCount),
    action: actionSemantics(requirements),
  };
}

/**
 * Build only the fields that can change whether a verdict is admissible. Runtime lineage and
 * orchestration metadata are deliberately excluded and are bound separately by identityForUnit.
 */
export function buildReviewAdmissibilityManifest({requirements = {}, candidate = {}, mediaType = null, capability = null, reviewerCapability = null, schema = null, rights = null, scoring = null} = {}) {
  const resolvedMediaType = lower(mediaType || candidate.mediaType || requirements.mediaType || "image");
  const authoredScoring = scoring && typeof scoring === "object" ? scoring : {};
  const score = {
    dimensions: Array.isArray(authoredScoring.dimensions) ? clone(authoredScoring.dimensions) : DIMENSIONS,
    weights: authoredScoring.weights && typeof authoredScoring.weights === "object"
      ? {...WEIGHTS, ...clone(authoredScoring.weights)}
      : WEIGHTS,
    floors: authoredScoring.floors && typeof authoredScoring.floors === "object"
      ? {...clone(REVIEW_FLOORS), ...clone(authoredScoring.floors)}
      : clone(REVIEW_FLOORS),
    maxAssetReuse: authoredScoring.maxAssetReuse ?? MAX_ASSET_REUSE,
    minReuseGap: authoredScoring.minReuseGap ?? MIN_REUSE_GAP,
  };
  return canonicalReviewIdentity({
    schemaVersion: REVIEW_ADMISSIBILITY_CONTRACT_SCHEMA_VERSION,
    kind: REVIEW_ADMISSIBILITY_CONTRACT_KIND,
    responseSchema: schema || {
      verdictObject: true,
      scorecardDimensions: DIMENSIONS,
      scorecardRange: [0, 10],
      requiredSelectionEvidence: ["reason", "verifiedContent", "rightsVerdict", "rightsEvidence", "rejected"],
    },
    score,
    requirements: {...requirementsSemantics({...requirements, mediaType: resolvedMediaType}, candidate)},
    rightsAndProvenance: rights || {
      rightsVerdictRequired: true,
      rightsEvidenceRequired: true,
      allowedLicenseBasis: ["public-domain", "cc0", "cc-by", "cc-by-sa", "pixabay-content-license", "pexels-license", "unsplash-license", "user-owned"],
      exactSourceRecordRequired: true,
    },
    modalityAndAction: {
      mediaType: resolvedMediaType,
      capability: text(capability || reviewerCapability || (resolvedMediaType === "video" ? "temporal-video-review" : "image-semantic")),
      action: actionSemantics(requirements),
      temporalWindowRequiredForAction: resolvedMediaType === "video",
    },
    artifactBinding: {
      required: true,
      algorithm: "sha256",
      fields: ["contentHash", "artifactHash"],
      currentBytesMustMatch: true,
    },
    reviewerCapability: {
      required: true,
      capability: text(reviewerCapability || capability || (resolvedMediaType === "video" ? "temporal-video-review" : "image-semantic")),
      independentReviewerRequired: true,
      structuredVerdictRequired: true,
    },
  });
}

export function reviewAdmissibilityContractSha256(input = {}) {
  const manifest = input?.kind === REVIEW_ADMISSIBILITY_CONTRACT_KIND && input?.schemaVersion === REVIEW_ADMISSIBILITY_CONTRACT_SCHEMA_VERSION
    ? canonicalReviewIdentity(input)
    : buildReviewAdmissibilityManifest(input);
  return sha256ReviewIdentity(manifest);
}

export function buildReviewExecutionManifest({execution = {}, route = {}, recovery = {}} = {}) {
  return canonicalReviewIdentity({schemaVersion: 1, kind: "s15-review-execution-v1", execution: clone(execution), route: clone(route), recovery: clone(recovery)});
}

export function executionContractSha256(input = {}) {
  return sha256ReviewIdentity(input?.kind === "s15-review-execution-v1" ? input : buildReviewExecutionManifest(input));
}

export function buildSelectionProjectionManifest({selection = {}, assignment = {}, planner = {}} = {}) {
  return canonicalReviewIdentity({schemaVersion: 1, kind: "s15-selection-projection-v1", selection: clone(selection), assignment: clone(assignment), planner: clone(planner)});
}

export function selectionProjectionSha256(input = {}) {
  return sha256ReviewIdentity(input?.kind === "s15-selection-projection-v1" ? input : buildSelectionProjectionManifest(input));
}

export function reviewUnitIdentity({allocationId, candidateId, artifactHash, sourceWorkId = "", reviewAdmissibilityContractSha256: contract = ""} = {}) {
  return {
    allocationId: text(allocationId),
    candidateId: text(candidateId),
    artifactHash: lower(artifactHash),
    sourceWorkId: text(sourceWorkId),
    reviewAdmissibilityContractSha256: lower(contract),
  };
}

export function reviewUnitIdentityValid(identity = {}) {
  return Boolean(text(identity.allocationId) && text(identity.candidateId) && SHA256.test(lower(identity.artifactHash)) && SHA256.test(lower(identity.reviewAdmissibilityContractSha256)));
}

/**
 * Legacy full-contract evidence is admitted only when a durable, deterministic proof names the
 * committed producer bytes and proves exact semantic-manifest equality. Missing/foreign proof is
 * a typed fail-closed result; no verdict is rewritten.
 */
export function verifyLegacyReviewContractProof({legacyContractSha256, proof, currentManifest, currentAdmissibilityContractSha256 = ""} = {}) {
  const unavailable = reason => ({ok: false, errorClass: "proof-unavailable", reason});
  const legacyHash = lower(legacyContractSha256);
  if (!SHA256.test(legacyHash)) return unavailable("legacy full-contract hash is missing or malformed");
  if (legacyHash === KNOWN_UNPROVEN_LEGACY_REVIEW_CONTRACT_SHA256) {
    return {
      ok: false,
      errorClass: "equivalence-proof-unavailable",
      stale: true,
      legacyContractSha256: legacyHash,
      reason: "known legacy review contract has no durable semantic-equivalence proof",
    };
  }
  if (!proof || typeof proof !== "object") return unavailable("legacy semantic-equivalence proof is absent");
  if (Number(proof.schemaVersion) !== LEGACY_REVIEW_CONTRACT_PROOF_SCHEMA_VERSION || proof.kind !== "s15-review-legacy-equivalence-proof-v1") return unavailable("legacy semantic-equivalence proof schema/version is unsupported");
  const producer = proof.legacyProducer;
  if (!producer || !COMMIT.test(text(producer.commit)) || !Array.isArray(producer.files) || !producer.files.length || !producer.files.every(row => text(row?.path) && SHA256.test(lower(row?.sha256)))) return unavailable("legacy producer committed bytes are not identified deterministically");
  if (lower(producer.contractSha256) !== lower(legacyContractSha256)) return unavailable("legacy producer bytes do not bind the supplied legacy contract hash");
  const legacyManifest = proof.legacySemanticManifest;
  const current = currentManifest || proof.currentSemanticManifest;
  if (!legacyManifest || !current || typeof legacyManifest !== "object" || typeof current !== "object") return unavailable("legacy/current semantic manifest is absent");
  const legacyManifestHash = sha256ReviewIdentity(legacyManifest);
  const currentManifestHash = sha256ReviewIdentity(current);
  if (proof.legacySemanticManifestSha256 && lower(proof.legacySemanticManifestSha256) !== legacyManifestHash) return unavailable("legacy semantic manifest hash is inconsistent");
  if (proof.currentSemanticManifestSha256 && lower(proof.currentSemanticManifestSha256) !== currentManifestHash) return unavailable("current semantic manifest hash is inconsistent");
  const resulting = lower(proof.resultingAdmissibilityContractSha256 || currentAdmissibilityContractSha256);
  if (!SHA256.test(resulting) || resulting !== currentManifestHash) return unavailable("resulting admissibility hash does not match current semantic manifest");
  if (proof.equalityResult !== true || JSON.stringify(canonicalReviewIdentity(legacyManifest)) !== JSON.stringify(canonicalReviewIdentity(current))) return unavailable("legacy and current admissibility semantics are not proven equal");
  return {ok: true, errorClass: null, legacyContractSha256: lower(legacyContractSha256), reviewAdmissibilityContractSha256: resulting, legacyProducer: clone(producer), proof: clone(proof)};
}

export function resolveReviewContractIdentity({storedContract = "", storedAdmissibilityContractSha256 = "", currentAdmissibilityContractSha256 = "", legacyProof = null, currentManifest = null} = {}) {
  const current = lower(currentAdmissibilityContractSha256);
  if (!SHA256.test(current)) return {ok: false, errorClass: "proof-unavailable", reason: "current admissibility contract hash is missing"};
  if (SHA256.test(lower(storedAdmissibilityContractSha256)) && lower(storedAdmissibilityContractSha256) === current) return {ok: true, reviewAdmissibilityContractSha256: current, legacy: false};
  if (lower(storedContract) === current) return {ok: true, reviewAdmissibilityContractSha256: current, legacy: false};
  const legacy = verifyLegacyReviewContractProof({legacyContractSha256: storedContract, proof: legacyProof, currentManifest, currentAdmissibilityContractSha256: current});
  return legacy.ok ? {ok: true, reviewAdmissibilityContractSha256: current, legacy: true, proof: legacy.proof} : legacy;
}
