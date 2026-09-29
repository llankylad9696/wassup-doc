// Shared S15 temporal route/evidence identity checks.
//
// This module is deliberately dependency-free so the provider client, direct Live adapter and
// dispatch-summary verifier all apply the same capability contract without an import cycle.
import fs from "node:fs";
import path from "node:path";

export const TEMPORAL_ROUTE_IDENTITIES = Object.freeze([
  Object.freeze({provider: "gemini", model: "gemini-3.1-flash-live-preview", contract: "gemini-live-temporal-review-v1"}),
  Object.freeze({provider: "gemini", model: "gemini-3.5-flash-lite", contract: "s15-temporal-fallback-v1"}),
]);
export const TEMPORAL_SCORECARD_COMPANION_ROLE = "temporal-scorecard-companion";

const normalizedIdentity = (value) => String(value ?? "").trim().toLowerCase();
const sameIdentity = (left, right) => left != null && right != null && normalizedIdentity(left) === normalizedIdentity(right);
const candidateIdentity = (value) => typeof value === "string" && value.trim().length > 0;
const artifactIdentity = (value) => typeof value === "string" && /^[a-f0-9]{64}$/i.test(value.trim());

function configuredTemporalIdentities() {
  try {
    const routing = JSON.parse(fs.readFileSync(path.join(process.cwd(), "build", "config", "llm_routing.json"), "utf8"));
    const models = [...new Set([routing?.geminiLive?.preferredModel, ...(routing?.geminiLive?.fallbackModels || [])].map(value => String(value || "").trim()).filter(Boolean))];
    return models.map(model => ({provider: "gemini", model, contract: "gemini-live-temporal-review-v1"}));
  } catch { return []; }
}

function sealedTemporalEdgeIdentity(route, label = "sealed temporal route") {
  if (!candidateIdentity(route?.candidateId)) {
    return {ok: false, reason: `${label} is missing its top-level candidate identity`};
  }
  if (!artifactIdentity(route?.artifactHash)) {
    return {ok: false, reason: `${label} is missing a valid top-level sealed artifact hash`};
  }
  return {
    ok: true,
    candidateId: route.candidateId.trim(),
    artifactHash: route.artifactHash.trim().toLowerCase(),
  };
}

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
  const identities = [
    ...TEMPORAL_ROUTE_IDENTITIES.filter(identity => identity.contract !== "gemini-live-temporal-review-v1"),
    ...configuredTemporalIdentities(),
  ];
  const expected = identities.find(identity =>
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
  const requestedCapability = normalizedIdentity(route?.requestedCapability || route?.capability);
  // First-time qualification probes intentionally carry the temporal capability but no sealed
  // exact edge. Keep that unsealed path available to the fixture adapter; identity requirements
  // begin only once a dispatch seal or temporal review unit makes the work authoritative.
  const sealedTemporalWork = Boolean(route?.dispatchSeal) || temporalUnits.length > 0;
  if (!sealedTemporalWork && (requestedCapability === "temporal-video-review" || (requestedCapability === "image-semantic" && route?.inferenceRole === TEMPORAL_SCORECARD_COMPANION_ROLE))) {
    return {ok: true, role: route?.inferenceRole || "authoritative"};
  }
  if (requestedCapability === "temporal-video-review") {
    const routeIdentity = sealedTemporalEdgeIdentity(route);
    if (!routeIdentity.ok) return routeIdentity;
    if (!String(route?.qualificationFingerprint || "").trim()) return {ok: false, reason: "sealed temporal route is missing its qualification fingerprint"};
    const temporal = temporalAuthoritativeProvenanceValid(route);
    if (!temporal.ok) return {ok: false, reason: temporal.reason};
    for (const unit of temporalUnits) {
      if (!candidateIdentity(unit?.candidateId) || String(unit.candidateId).trim() !== routeIdentity.candidateId) return {ok: false, reason: "temporal route candidate identity does not match the sealed review unit"};
      if (!artifactIdentity(unit?.artifactHash) || normalizedIdentity(unit.artifactHash) !== routeIdentity.artifactHash) return {ok: false, reason: "temporal route artifact hash does not match the sealed review unit"};
    }
    return {ok: true, role: "authoritative"};
  }
  if (requestedCapability === "image-semantic" && route?.inferenceRole === TEMPORAL_SCORECARD_COMPANION_ROLE) {
    const routeIdentity = sealedTemporalEdgeIdentity(route, "temporal scorecard companion");
    if (!routeIdentity.ok) return routeIdentity;
    const parent = route?.parentTemporalProvenance;
    if (!parent || typeof parent !== "object" || Array.isArray(parent)) return {ok: false, reason: "temporal scorecard companion is missing its parent temporal provenance"};
    const parentIdentity = sealedTemporalEdgeIdentity(parent, "temporal scorecard companion parent");
    if (!parentIdentity.ok) return parentIdentity;
    if (parentIdentity.candidateId !== routeIdentity.candidateId) return {ok: false, reason: "temporal scorecard companion parent candidate identity does not match the sealed route"};
    if (parentIdentity.artifactHash !== routeIdentity.artifactHash) return {ok: false, reason: "temporal scorecard companion parent artifact hash does not match the sealed route"};
    const parentCheck = temporalAuthoritativeProvenanceValid(parent, {
      candidateId: routeIdentity.candidateId,
      artifactHash: routeIdentity.artifactHash,
      requireActual: true,
      requireEvidenceIdentity: true,
    });
    if (!parentCheck.ok) return {ok: false, reason: parentCheck.reason};
    for (const unit of temporalUnits) {
      if (!candidateIdentity(unit?.candidateId) || String(unit.candidateId).trim() !== routeIdentity.candidateId || String(unit.candidateId).trim() !== parentIdentity.candidateId) return {ok: false, reason: "temporal scorecard companion parent does not bind every sealed candidate"};
      if (!artifactIdentity(unit?.artifactHash) || normalizedIdentity(unit.artifactHash) !== routeIdentity.artifactHash || normalizedIdentity(unit.artifactHash) !== parentIdentity.artifactHash) return {ok: false, reason: "temporal scorecard companion parent does not bind every sealed artifact"};
    }
    return {ok: true, role: TEMPORAL_SCORECARD_COMPANION_ROLE};
  }
  if (!temporalUnits.length) return {ok: true, role: route?.inferenceRole || "authoritative"};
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
