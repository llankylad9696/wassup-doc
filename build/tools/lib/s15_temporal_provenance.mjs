// Shared S15 temporal route/evidence identity checks.
//
// This module is deliberately dependency-free so the provider client, direct Live adapter and
// dispatch-summary verifier all apply the same capability contract without an import cycle.

export const TEMPORAL_ROUTE_IDENTITIES = Object.freeze([
  Object.freeze({provider: "gemini", model: "gemini-3.1-flash-live-preview", contract: "gemini-live-temporal-review-v1"}),
  Object.freeze({provider: "gemini", model: "gemini-3.5-flash-lite", contract: "s15-temporal-fallback-v1"}),
]);
export const TEMPORAL_SCORECARD_COMPANION_ROLE = "temporal-scorecard-companion";

const normalizedIdentity = (value) => String(value ?? "").trim().toLowerCase();
const sameIdentity = (left, right) => left != null && right != null && normalizedIdentity(left) === normalizedIdentity(right);

/** Validate one temporal adjudicator's requested/actual identity and sealed artifact binding. */
export function temporalAuthoritativeProvenanceValid(provenance = {}, {
  candidateId = null,
  artifactHash = null,
  requireActual = false,
  requireEvidenceIdentity = false,
} = {}) {
  const requestedProvider = normalizedIdentity(provenance?.requestedProvider || provenance?.provider);
  const requestedModel = String(provenance?.requestedModel || provenance?.model || "").trim();
  const contract = String(provenance?.adapterContractVersion || provenance?.contractVersion || provenance?.contract || "").trim();
  const expected = TEMPORAL_ROUTE_IDENTITIES.find(identity =>
    sameIdentity(identity.provider, requestedProvider)
      && sameIdentity(identity.model, requestedModel)
      && sameIdentity(identity.contract, contract));
  if (!expected) return {ok: false, reason: `temporal authoritative identity is not a qualified native Live/Flash binding (${requestedProvider || "missing"}/${requestedModel || "missing"}/${contract || "missing"})`};
  if (requireActual && (!String(provenance?.actualResolvedProvider || "").trim() || !String(provenance?.actualResolvedModel || "").trim())) {
    return {ok: false, reason: "temporal authoritative provenance is missing actual resolved provider/model"};
  }
  const actualProvider = normalizedIdentity(provenance?.actualResolvedProvider || provenance?.provider);
  const actualModel = String(provenance?.actualResolvedModel || provenance?.model || "").trim();
  if (requireActual || provenance?.actualResolvedProvider != null || provenance?.actualResolvedModel != null) {
    if (!sameIdentity(actualProvider, expected.provider) || !sameIdentity(actualModel, expected.model)) {
      return {ok: false, reason: `temporal authoritative result resolved to ${actualProvider || "missing"}/${actualModel || "missing"}, expected ${expected.provider}/${expected.model}`};
    }
  }
  if (candidateId != null && String(provenance?.candidateId || "") !== String(candidateId)) {
    return {ok: false, reason: "temporal authoritative provenance candidate identity does not match the sealed unit"};
  }
  if (artifactHash != null && normalizedIdentity(provenance?.artifactHash) !== normalizedIdentity(artifactHash)) {
    return {ok: false, reason: "temporal authoritative provenance artifact hash does not match the sealed unit"};
  }
  if (requireEvidenceIdentity && (!String(provenance?.providerProjectKeyBucket || "").trim() || !String(provenance?.qualificationFingerprint || "").trim())) {
    return {ok: false, reason: !String(provenance?.providerProjectKeyBucket || "").trim() ? "temporal authoritative provenance is missing provider project/key bucket" : "temporal authoritative provenance is missing qualification fingerprint"};
  }
  return {ok: true, identity: expected};
}

/** Validate a sealed S15 route, including the explicit non-authoritative scorecard companion. */
export function validateSealedReviewCapability({route = {}} = {}) {
  const units = Array.isArray(route?.reviewUnits) ? route.reviewUnits : [];
  const temporalUnits = units.filter(unit => normalizedIdentity(unit?.capability) === "temporal-video-review");
  if (!temporalUnits.length) return {ok: true, role: route?.inferenceRole || "authoritative"};
  const requestedCapability = normalizedIdentity(route?.requestedCapability || route?.capability);
  if (requestedCapability === "temporal-video-review") {
    if (!String(route?.qualificationFingerprint || "").trim()) return {ok: false, reason: "sealed temporal route is missing its qualification fingerprint"};
    const temporal = temporalAuthoritativeProvenanceValid(route);
    if (!temporal.ok) return {ok: false, reason: temporal.reason};
    for (const unit of temporalUnits) {
      if (unit?.candidateId != null && route?.candidateId != null && String(unit.candidateId) !== String(route.candidateId)) return {ok: false, reason: "temporal route candidate identity does not match the sealed review unit"};
      if (unit?.artifactHash && route?.artifactHash && normalizedIdentity(unit.artifactHash) !== normalizedIdentity(route.artifactHash)) return {ok: false, reason: "temporal route artifact hash does not match the sealed review unit"};
    }
    return {ok: true, role: "authoritative"};
  }
  if (requestedCapability === "image-semantic" && route?.inferenceRole === TEMPORAL_SCORECARD_COMPANION_ROLE) {
    const parent = route?.parentTemporalProvenance;
    if (!parent || typeof parent !== "object" || Array.isArray(parent)) return {ok: false, reason: "temporal scorecard companion is missing its parent temporal provenance"};
    const parentCheck = temporalAuthoritativeProvenanceValid(parent, {
      candidateId: route?.candidateId,
      artifactHash: route?.artifactHash,
      requireActual: true,
      requireEvidenceIdentity: true,
    });
    if (!parentCheck.ok) return {ok: false, reason: parentCheck.reason};
    for (const unit of temporalUnits) {
      if (String(unit?.candidateId || "") !== String(parent?.candidateId || route?.candidateId || "")) return {ok: false, reason: "temporal scorecard companion parent does not bind every sealed candidate"};
      if (normalizedIdentity(unit?.artifactHash) !== normalizedIdentity(parent?.artifactHash || route?.artifactHash)) return {ok: false, reason: "temporal scorecard companion parent does not bind every sealed artifact"};
    }
    return {ok: true, role: TEMPORAL_SCORECARD_COMPANION_ROLE};
  }
  return {ok: false, reason: `sealed temporal review unit cannot use requested capability ${requestedCapability || "missing"} without a typed temporal route`};
}

/** Summary-side admission check: temporal stored evidence must carry complete authoritative identity. */
export function temporalStoredEvidenceAdmissible({verdict, candidateId, artifactHash} = {}) {
  const selection = verdict?.selection && typeof verdict.selection === "object" ? verdict.selection : {};
  const authored = selection.authoritativeAuthoredBy || selection.temporalAuthoredBy || verdict?.authoredBy || null;
  return temporalAuthoritativeProvenanceValid(authored, {
    candidateId,
    artifactHash,
    requireActual: true,
    requireEvidenceIdentity: true,
  });
}
