// S15 selected-winner evidence repair.
//
// A hash-bound verdict is not automatically a verifier-admissible winner.  This module keeps the
// distinction explicit and side-effect free so a recovery producer can classify a bounded repair
// set before opening a provider.  It deliberately accepts only explicitly durable raw/normalized
// observations and reducer inputs; prose, authoredBy metadata, and artifact identity alone are not
// evidence.
import crypto from "node:crypto";
import {assessS15StoredVerdict} from "./s15_exact_review_scope.mjs";

export const S15_EVIDENCE_FAILURE_TAXONOMY = Object.freeze([
  "NORMALIZER_DROPPED_REQUIRED_FIELD",
  "REDUCER_MISSING_DERIVATION",
  "RAW_OBSERVATION_INCOMPLETE",
  "VERIFIED_ABSENCE_MISSING",
  "TEMPORAL_ACTION_WINDOW_MISSING",
  "SCHEMA_FAILURE",
  "SEMANTIC_EVIDENCE_INSUFFICIENT",
  "PROVIDER_CONTRACT_FAILURE",
]);

const text = value => String(value ?? "").trim();
const objectLike = value => value !== null && typeof value === "object" && (Array.isArray(value) ? value.length > 0 : Object.keys(value).length > 0);
const explicit = value => objectLike(value) || (typeof value === "string" && value.trim().length > 0);
const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");

function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}

function firstExplicit(...values) {
  return values.find(explicit) ?? null;
}

function authoredIdentity(verdict, selection, candidate) {
  const authored = (selection?.authoritativeAuthoredBy && typeof selection.authoritativeAuthoredBy === "object") ? selection.authoritativeAuthoredBy
    : (selection?.temporalAuthoredBy && typeof selection.temporalAuthoredBy === "object") ? selection.temporalAuthoredBy
    : (selection?.authoredBy && typeof selection.authoredBy === "object") ? selection.authoredBy
    : (verdict?.authoredBy && typeof verdict.authoredBy === "object") ? verdict.authoredBy : {};
  return {
    provider: text(authored.actualResolvedProvider || authored.provider || authored.requestedProvider) || null,
    model: text(authored.actualResolvedModel || authored.model || authored.requestedModel) || null,
    providerProjectKeyBucket: text(authored.providerProjectKeyBucket || authored.projectKeyBucket) || null,
    adapterContractVersion: text(authored.adapterContractVersion || authored.contractVersion || authored.contract) || null,
    qualificationFingerprint: text(authored.qualificationFingerprint) || null,
    candidateId: text(candidate?.id) || null,
    artifactHash: text(candidate?.reviewEvidence?.artifactSha256).toLowerCase() || null,
  };
}

function numeric(value) { return Number.isFinite(Number(value)) ? Number(value) : null; }

function extractAbsenceClaims(value) {
  if (!value || typeof value !== "object") return [];
  if (Array.isArray(value)) return value.flatMap(extractAbsenceClaims);
  const direct = Array.isArray(value.mustAvoidEvidence) ? value.mustAvoidEvidence : [];
  const aliases = Array.isArray(value.verifiedAbsence) ? value.verifiedAbsence : Array.isArray(value.absenceClaims) ? value.absenceClaims : [];
  const nested = [...direct, ...aliases];
  return nested.filter(row => row && typeof row === "object").map(row => ({
    exclusion: text(row.exclusion || row.claim || row.forbidden),
    verifiedAbsent: row.verifiedAbsent === true || row.absent === true,
    evidence: text(row.evidence || row.observation || row.reason),
  })).filter(row => row.exclusion);
}

function extractWindow(value) {
  if (!value || typeof value !== "object") return null;
  const from = numeric(value.actionVisibleFrom ?? value.window?.from ?? value.actionWindow?.from);
  const until = numeric(value.actionVisibleUntil ?? value.window?.until ?? value.actionWindow?.until);
  return from != null && until != null && until > from ? {from, until, source: "explicit-action-window"} : null;
}

// A timestamped positive frame list is safe to reduce only when the timestamps are explicit.  An
// index list is safe when a numeric fps (or an explicit frameTimes map) is also persisted.  Never
// derive a window from a prose claim or from the candidate duration alone.
function deriveWindow(value) {
  if (!value || typeof value !== "object") return null;
  const direct = extractWindow(value);
  if (direct) return direct;
  const timestamps = [...(Array.isArray(value.positiveFrameTimestamps) ? value.positiveFrameTimestamps : []), ...(Array.isArray(value.positiveTimestamps) ? value.positiveTimestamps : [])]
    .map(Number).filter(Number.isFinite).sort((a, b) => a - b);
  if (timestamps.length >= 2 && timestamps.at(-1) > timestamps[0]) return {from: timestamps[0], until: timestamps.at(-1), source: "explicit-positive-frame-timestamps"};
  const indices = [...(Array.isArray(value.positiveFrameIndices) ? value.positiveFrameIndices : []), ...(Array.isArray(value.positiveFrames) ? value.positiveFrames : [])]
    .map(Number).filter(Number.isFinite).sort((a, b) => a - b);
  const fps = numeric(value.fps ?? value.frameRate);
  if (indices.length >= 2 && fps != null && fps > 0 && indices.at(-1) > indices[0]) return {from: indices[0] / fps, until: indices.at(-1) / fps, source: "reduced-positive-frame-indices"};
  return null;
}

function explicitRawFrom({verdict, rawInference, rawResponse, toolCallArguments} = {}) {
  return firstExplicit(rawInference, rawResponse, toolCallArguments, verdict?.rawInference, verdict?.rawResponse, verdict?.providerResponse, verdict?.toolCallArguments, verdict?.raw);
}

function explicitNormalizedFrom({verdict, normalizedObservation, observation} = {}) {
  return firstExplicit(normalizedObservation, observation, verdict?.normalizedObservation, verdict?.observation, verdict?.normalized);
}

function explicitReducerFrom({verdict, reducerInput, reducerInputs} = {}) {
  return firstExplicit(reducerInput, reducerInputs, verdict?.reducerInput, verdict?.reducerInputs, verdict?.temporalObservation);
}

function classifyErrors(errors, {raw, normalized, reducer, item} = {}) {
  const rows = Array.isArray(errors) ? errors.map(text).filter(Boolean) : [];
  if (rows.some(error => /mustAvoidEvidence|verified absence|verifiedAbsent/i.test(error))) {
    const claims = [...extractAbsenceClaims(raw), ...extractAbsenceClaims(normalized)];
    const required = Array.isArray(item?.mustAvoid) ? item.mustAvoid.map(text).filter(Boolean) : [];
    const complete = required.length > 0 && required.every(exclusion => claims.some(row => row.exclusion === exclusion && row.verifiedAbsent && row.evidence.length >= 12));
    return {classification: complete ? "NORMALIZER_DROPPED_REQUIRED_FIELD" : "VERIFIED_ABSENCE_MISSING", explicitRecovery: complete};
  }
  if (rows.some(error => /actionVisible|action window|visible action/i.test(error))) {
    const window = deriveWindow(reducer) || deriveWindow(normalized) || deriveWindow(raw);
    if (window) return {classification: "REDUCER_MISSING_DERIVATION", explicitRecovery: true, window};
    if (explicit(raw) && explicit(normalized)) return {classification: "NORMALIZER_DROPPED_REQUIRED_FIELD", explicitRecovery: false};
    return {classification: "TEMPORAL_ACTION_WINDOW_MISSING", explicitRecovery: false};
  }
  if (rows.some(error => /schema|shape|selection payload|missing .*evidence/i.test(error))) return {classification: "SCHEMA_FAILURE", explicitRecovery: false};
  if (rows.some(error => /provider|contract|model|route/i.test(error))) return {classification: "PROVIDER_CONTRACT_FAILURE", explicitRecovery: false};
  if (rows.length) return {classification: "SEMANTIC_EVIDENCE_INSUFFICIENT", explicitRecovery: false};
  return {classification: null, explicitRecovery: false};
}

/**
 * Classify one selected winner.  `canonicalEvidenceComplete` is intentionally independent from
 * `rawInferenceExists`; a raw response can exist while its required field was dropped or reduced.
 */
export function classifyS15SelectedWinner({allocationId, candidate, item, verdict, selectionOverride = null, artifactHash = null, reviewedCount = 0, rawInference, rawResponse, toolCallArguments, normalizedObservation, observation, reducerInput, reducerInputs, ledgerRecord, unit = null} = {}) {
  const selected = true;
  const selection = selectionOverride || verdict?.selection || null;
  const expectedHash = text(artifactHash || candidate?.reviewEvidence?.artifactSha256).toLowerCase();
  const assessment = assessS15StoredVerdict({verdict, candidate, item, artifactHash: expectedHash, selectionOverride: selection, selected, reviewedCount});
  const raw = explicitRawFrom({verdict, rawInference, rawResponse, toolCallArguments});
  const normalized = explicitNormalizedFrom({verdict, normalizedObservation, observation});
  const reducer = explicitReducerFrom({verdict, reducerInput, reducerInputs});
  const classification = classifyErrors(assessment.errors, {raw, normalized, reducer, item});
  const identity = authoredIdentity(verdict, selection, candidate);
  const rawResponseHash = raw ? (text(raw?.sha256 || raw?.rawResponseHash).match(/^[a-f0-9]{64}$/i)?.[0]?.toLowerCase() || sha256(stable(raw))) : null;
  const binding = {
    ...identity,
    artifactHash: expectedHash || identity.artifactHash,
    rawResponseHash,
    normalizerVersion: text(normalized?.normalizerVersion || normalized?.version) || null,
    reducerVersion: text(reducer?.reducerVersion || reducer?.version) || null,
    reviewContract: text(unit?.reviewContract || identity.adapterContractVersion) || null,
  };
  const repair = classification.explicitRecovery ? {
    source: raw ? "raw-provider-response" : normalized ? "normalized-observation" : "reducer-input",
    binding,
    window: classification.window || null,
  } : null;
  return {
    schemaVersion: 1,
    allocationId: text(allocationId),
    candidateId: text(candidate?.id),
    artifactHash: expectedHash || null,
    selected: true,
    canonicalEvidenceComplete: assessment.admissible === true,
    rawInferenceExists: Boolean(raw),
    normalizedObservationExists: Boolean(normalized),
    reducerInputsExist: Boolean(reducer),
    admittedLedgerRecordExists: Boolean(ledgerRecord && typeof ledgerRecord === "object"),
    evidenceErrors: assessment.errors,
    classification: classification.classification,
    requiresFreshInference: assessment.admissible !== true && !classification.explicitRecovery,
    providerFreeRecovery: assessment.admissible !== true && Boolean(classification.explicitRecovery),
    binding,
    repair,
  };
}

/** Apply only an explicitly recoverable absence/window derivation and re-check the result. */
export function recoverS15WinnerProviderFree({classification, candidate, item, verdict, selectionOverride = null, artifactHash = null, reviewedCount = 0, rawInference, rawResponse, toolCallArguments, normalizedObservation, observation, reducerInput, reducerInputs} = {}) {
  const classified = classification?.schemaVersion === 1 ? classification : classifyS15SelectedWinner({candidate, item, verdict, selectionOverride, artifactHash, reviewedCount, rawInference, rawResponse, toolCallArguments, normalizedObservation, observation, reducerInput, reducerInputs});
  if (!classified.providerFreeRecovery) return {ok: false, reason: classified.classification || "no explicit provider-free recovery"};
  const source = explicitRawFrom({verdict, rawInference, rawResponse, toolCallArguments}) || explicitNormalizedFrom({verdict, normalizedObservation, observation}) || explicitReducerFrom({verdict, reducerInput, reducerInputs});
  const selection = {...(selectionOverride || verdict?.selection || {})};
  const absenceClaims = [...extractAbsenceClaims(source)];
  if (/ABSENCE|NORMALIZER/.test(String(classified.classification))) {
    const byExclusion = new Map(absenceClaims.map(row => [row.exclusion, row]));
    selection.mustAvoidEvidence = (Array.isArray(item?.mustAvoid) ? item.mustAvoid : []).map(exclusion => {
      const row = byExclusion.get(text(exclusion));
      return row ? {exclusion: text(exclusion), verifiedAbsent: true, evidence: row.evidence} : null;
    });
  }
  if (/ACTION|REDUCER/.test(String(classified.classification))) {
    const window = classified.repair?.window || deriveWindow(source);
    if (!window) return {ok: false, reason: "explicit action-window derivation is absent"};
    selection.actionVisibleFrom = window.from;
    selection.actionVisibleUntil = window.until;
  }
  const rechecked = assessS15StoredVerdict({verdict, candidate, item, artifactHash: text(artifactHash || candidate?.reviewEvidence?.artifactSha256), selectionOverride: selection, selected: true, reviewedCount});
  if (!rechecked.admissible) return {ok: false, reason: "provider-free reconstruction remains verifier-inadmissible", errors: rechecked.errors};
  return {ok: true, selection, classification: classified};
}

/** Build a durable bounded work order; no candidate discovery or frontier expansion occurs here. */
export function buildS15VerifierRepairWorkOrder({episode, batchHash, recoveryId, frontierDigest, generatedAt = null, units = []} = {}) {
  const entries = units.filter(row => row && row.selected === true && row.canonicalEvidenceComplete !== true).map(row => ({
    allocationId: text(row.allocationId),
    candidateId: text(row.candidateId),
    artifactHash: text(row.artifactHash).toLowerCase(),
    reviewContract: text(row.unit?.reviewContract || row.binding?.reviewContract) || null,
    capability: text(row.unit?.capability) || null,
    modality: text(row.unit?.modality) || null,
    classification: row.classification || "RAW_OBSERVATION_INCOMPLETE",
    rawInferenceExists: row.rawInferenceExists === true,
    normalizedObservationExists: row.normalizedObservationExists === true,
    reducerInputsExist: row.reducerInputsExist === true,
    admittedLedgerRecordExists: row.admittedLedgerRecordExists === true,
    canonicalEvidenceComplete: false,
    providerFreeRecovery: row.providerFreeRecovery === true,
    requiresFreshInference: row.requiresFreshInference === true,
    evidenceErrors: Array.isArray(row.evidenceErrors) ? [...row.evidenceErrors] : [],
    binding: row.binding || null,
  }));
  return {
    schemaVersion: 1,
    kind: "s15-verifier-selected-winner-repair",
    scope: "selected-winners-only",
    adaptiveWidening: false,
    episode: text(episode),
    stage: "S15",
    batchHash: text(batchHash),
    recoveryId: text(recoveryId),
    frontierDigest: text(frontierDigest),
    generatedAt: generatedAt || null,
    count: entries.length,
    units: entries,
  };
}
