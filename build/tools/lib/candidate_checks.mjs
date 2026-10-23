import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {sha256} from "./provider_contracts.mjs";
import {validate as validateJsonSchema} from "./schema_check.mjs";
import {validateCandidateV2} from "./candidate_normalizer.mjs";
import {validatePCheckedPair} from "./p_candidate_evidence.mjs";
import {isSupportedLicense, isFallbackRightsBasis, validateFairUseAdmission} from "./rights_licenses.mjs";
import {validateFairUseExcerptWindow} from "./fair_use_fallback.mjs";
import {treatmentDataSatisfied} from "./treatment_data.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
// Smallest still (long edge, measured from the file) accepted as an archive access copy when the provider offers no larger file.
export const ACCESS_COPY_MIN_LONG_EDGE = 600;
const STILL_MEDIA_TYPES = new Set(["image", "open-photo", "still", "map", "document", "diagram"]);
const SCHEMAS = path.resolve(HERE, "../../schemas");
const CHECK_SCHEMA = JSON.parse(fs.readFileSync(path.join(SCHEMAS, "CandidateCheckV1.schema.json"), "utf8"));
const REJECTION_SCHEMA = JSON.parse(fs.readFileSync(path.join(SCHEMAS, "RejectionLedgerV2.schema.json"), "utf8"));
const UNCERTAINTY_SCHEMA = JSON.parse(fs.readFileSync(path.join(SCHEMAS, "UncertaintyLedgerV1.schema.json"), "utf8"));
const HASH = /^[a-f0-9]{64}$/;

function evidence(kind, value, source = "candidate") {
  return {kind, sha256: sha256(value), source};
}

function check(type, status, reason, value, source) {
  return {type, status, reason, evidenceRef: evidence(type, value, source)};
}

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}

/** Freeze rubric and adjudication inputs separately from the immutable P03 opportunity. */
export function buildCandidateCheckContext({requirement, rubric, adjudicationReceipt = null} = {}) {
  if (!requirement || typeof requirement !== "object" || Array.isArray(requirement)) throw new TypeError("base P03 requirement is required");
  const value = {requirement: structuredClone(requirement), rubric: structuredClone(rubric ?? requirement.relevanceRubric ?? null), adjudicationReceipt: structuredClone(adjudicationReceipt)};
  return {...value, contextHash: sha256(value)};
}

function validateGeminiObservation(observation, contentHash) {
  if (observation == null) return {ok: false, reason: "no Gemini observation supplied"};
  const schemaPath = path.join(SCHEMAS, "GeminiObservationV1.schema.json");
  const schema = JSON.parse(fs.readFileSync(schemaPath, "utf8"));
  const errors = validateJsonSchema(observation, schema);
  if (errors.length || observation.mayAccept !== false || !Array.isArray(observation.mediaHashes) || (contentHash && !observation.mediaHashes.includes(contentHash)))
    return {ok: false, reason: "Gemini observation is malformed, acceptance-capable, or not bound to candidate media"};
  return {ok: true, ref: evidence("gemini-observation", observation, "gemini")};
}

export function capabilityStatus(snapshot, treatmentIds, requiredDataKinds) {
  if (!snapshot || snapshot.schemaVersion !== "CapabilitySnapshotV1" || !HASH.test(String(snapshot.registryHash || "")) || !Array.isArray(snapshot.treatments))
    return {status: "UNKNOWN", reason: "capability snapshot is missing or malformed"};
  if (!Array.isArray(treatmentIds) || treatmentIds.length === 0) return {status: "UNKNOWN", reason: "requirement has no enumerated compatible treatments"};
  const rows = snapshot.treatments.filter(row => treatmentIds.includes(row.id));
  if (rows.length !== treatmentIds.length) return {status: "REJECT", reason: "requirement references a treatment absent from the current capability snapshot"};
  const qualified = rows.filter(row => ["enabled", "qualified"].includes(row.status)
    && treatmentDataSatisfied(row, requiredDataKinds));
  return qualified.length ? {status: "PASS", reason: "at least one enumerated treatment is available with required data"}
    : {status: "REJECT", reason: "no enumerated treatment is enabled or qualified with the required data"};
}

/** Independent deterministic candidate checks; this never makes an editorial selection. */
export function runCandidateChecks({candidate, requirement, checkContext, capabilitySnapshot, mediaProbe, observation, visualAssessment = null, fairUseAdmission = null, fairUseWindow = null, fairUseWindowReason = null} = {}) {
  const candidateHash = sha256(candidate ?? null);
  const requirementHash = sha256(requirement ?? null);
  const frozenContext = checkContext || buildCandidateCheckContext({requirement, rubric: requirement?.relevanceRubric, adjudicationReceipt: requirement?.opusAdjudicationReceipt || null});
  const contextValue = {requirement: frozenContext.requirement, rubric: frozenContext.rubric, adjudicationReceipt: frozenContext.adjudicationReceipt ?? null};
  const contextHash = sha256(contextValue);
  if (frozenContext.contextHash !== contextHash || sha256(frozenContext.requirement) !== requirementHash) throw Object.assign(new Error("candidate check context is stale or does not bind the original P03 requirement"), {code: "STALE_CHECKPOINT"});
  const checkedRequirement = {...requirement, relevanceRubric: frozenContext.rubric, opusAdjudicationReceipt: frozenContext.adjudicationReceipt};
  const candidateErrors = validateCandidateV2(candidate);
  const requirementId = requirement?.opportunityId || requirement?.requirementId || requirement?.id || null;
  const checks = [];
  if (candidateErrors.length) {
    checks.push(check("rights", "INVALID", "candidate is missing or fails CandidateV2 validation", {candidateHash, candidateErrors}));
    checks.push(check("technical", "INVALID", "candidate technical fields cannot be trusted until CandidateV2 validates", {candidateHash, candidateErrors}));
  } else {
    const rights = candidate.rights;
    const expiry = rights.expiresAt || rights.expiryDate || rights.validUntil;
    const expired = expiry && (!Number.isFinite(Date.parse(expiry)) || Date.parse(expiry) <= Date.now());
    const fallback = isFallbackRightsBasis(rights.license);
    const admissionValid = !fallback || validateFairUseAdmission(fairUseAdmission, {candidateId: candidate.candidateId, requirementId, candidateRights: rights}).ok;
    const windowResult = fallback && admissionValid ? validateFairUseExcerptWindow(fairUseWindow, {candidateId: candidate.candidateId, requirementId, admissionHash: fairUseAdmission.admissionHash, sourceContentSha256: candidate.contentHash || null, spanMs: fairUseAdmission.requirementSpanMs, minimumScore: frozenContext.rubric?.minimumScore, maximumPreviewMs: 60000}) : {ok: !fallback, errors: []};
    const rightsStatus = candidate.fieldStates.rights === "VALUE" && rights.status === "KNOWN" && isSupportedLicense(rights.license, {providerId: candidate.providerId, fairUseAdmission, candidateId: candidate.candidateId}) && Boolean(rights.statement || rights.evidenceUri) && !expired && admissionValid && windowResult.ok ? "PASS"
      : rights.status === "INVALID" || candidate.fieldStates.rights === "INVALID" || expired ? "INVALID" : "REJECT";
    const rightsValue = rightsStatus === "PASS" && fallback ? {...rights, fairUseAdmissionHash: fairUseAdmission.admissionHash, fairUseWindowHash: fairUseWindow.windowHash} : rights;
    const rightsReason = rightsStatus === "PASS" ? "known, supported rights basis and evidence are current" : fallback && !admissionValid ? "fair-use fallback is not admitted for this requirement" : fallback && !windowResult.ok ? `fair-use excerpt window is missing or invalid: ${fairUseWindowReason || windowResult.errors[0]}` : expired ? "rights evidence is expired or has an invalid expiry" : "rights are unknown, synthetic, unsupported, or lack evidence";
    checks.push(check("rights", rightsStatus, rightsReason, rightsValue));

    const measured = mediaProbe?.measured;
    const technicalState = mediaProbe?.status === "PASS" && measured && (measured.fileSha256 || mediaProbe.evidenceRef?.sha256) ? "PASS"
      : mediaProbe?.status === "REJECT" ? "REJECT"
        : mediaProbe?.status === "INVALID" ? "INVALID" : "UNKNOWN";
    // A still whose direct URL is also its thumbnail is the archive's access copy, not a proxy, once its own bytes decode at a
    // usable size (EP001 P05 2026-10-23: the NARA Hoover Dam series exists online only as 600 px GIFs; 25 visual accepts were
    // rejected as proxy-only). media_framing_policy.json presents such a source as an inset card at near-native size.
    const accessCopy = STILL_MEDIA_TYPES.has(candidate.mediaType) && technicalState === "PASS"
      && Math.max(Number(measured?.width) || 0, Number(measured?.height) || 0) >= ACCESS_COPY_MIN_LONG_EDGE;
    const proxyOnly = candidate.fieldStates.directUrl !== "VALUE" || !candidate.directUrl
      || (candidate.fieldStates.thumbnailUrl === "VALUE" && candidate.directUrl === candidate.thumbnailUrl && !accessCopy);
    const technicalStatus = proxyOnly ? "REJECT" : technicalState;
    checks.push(check("technical", technicalStatus, proxyOnly ? "candidate is thumbnail/proxy-only and has no independently decodable direct media" : technicalStatus === "PASS" ? "local media probe confirms decodable technical properties" : mediaProbe?.reason || "fresh technical probe evidence is missing", mediaProbe || candidate.technical, mediaProbe?.evidenceRef?.source || "candidate"));
  }

  const relevance = candidate?.relevance;
  const rubric = frozenContext.rubric;
  const minimumScore = Number(rubric?.minimumScore);
  const minCoverage = Number(rubric?.minimumCoverage);
  const scoreValid = Number.isFinite(relevance?.score) && Number.isFinite(minimumScore);
  const coverageValid = Number.isFinite(relevance?.coverage) && Number.isFinite(minCoverage);
  const irrelevant = relevance?.warning === true || (scoreValid && relevance.score < minimumScore) || (coverageValid && relevance.coverage < minCoverage);
  const relevanceStatus = candidateErrors.length || !rubric || (!scoreValid && !coverageValid) ? "UNKNOWN" : irrelevant ? "REJECT" : "PASS";
  checks.push(check("relevance", relevanceStatus, relevanceStatus === "PASS" ? "Luna score/extraction meets the supplied relevance rubric" : relevanceStatus === "REJECT" ? "candidate fails the supplied relevance rubric" : "supplied relevance rubric or bounded Luna score/extraction is missing", {relevance, rubric}));
  const visualMismatch = visualAssessment?.verdict === "MISMATCH" && Array.isArray(visualAssessment.violated) && visualAssessment.violated.length > 0;
  if (visualMismatch) {
    const row = checks.find(item => item.type === "relevance");
    row.status = "REJECT";
    row.reason = "visual-context-mismatch";
    row.evidenceRef = evidence("visual-assessment", visualAssessment, "gemini");
  }

  const treatmentIds = checkedRequirement?.candidateTreatmentIds || checkedRequirement?.treatmentIds;
  const requiredDataKinds = checkedRequirement?.dataRefs?.map(row => row.kind).filter(Boolean) || checkedRequirement?.requiredDataKinds || [];
  // The media candidate under check is itself the "media-candidate" data a media treatment needs.
  const capability = capabilityStatus(capabilitySnapshot, treatmentIds, [...new Set([...requiredDataKinds, "media-candidate"])]);
  checks.push(check("capability", capability.status, capability.reason, {capabilitySnapshotHash: capabilitySnapshot?.registryHash || null, treatmentIds: treatmentIds || null, requiredDataKinds}));

  const observationResult = validateGeminiObservation(observation, candidate?.contentHash || null);
  const observationRequired = frozenContext.rubric?.observationRequired === true;
  const observationStatus = observationResult.ok ? "PASS" : observationRequired ? "UNKNOWN" : "NOT_APPLICABLE";
  checks.push(check("gemini", observationStatus, observationResult.ok ? "Gemini supplied a schema-valid observation with mayAccept false" : observationRequired ? observationResult.reason : "no mandatory observation route applies", observation || {missing: true, required: observationRequired}, "gemini"));
  const ambiguous = relevance?.warning === true || checks.some(row => row.type !== "gemini" && row.status === "UNKNOWN") || observationRequired && !observationResult.ok;
  const receipt = frozenContext.adjudicationReceipt || null;
  const receiptValid = receipt && typeof receipt === "object" && typeof receipt.receiptId === "string" && receipt.receiptId.length > 0 && HASH.test(String(receipt.sha256 || ""));
  const adjudicationStatus = ambiguous ? (receiptValid ? "PASS" : "UNKNOWN") : "NOT_APPLICABLE";
  checks.push(check("adjudication", adjudicationStatus, ambiguous ? receiptValid ? "ambiguity has a hash-bound adjudication receipt" : "ambiguous candidate has an unresolved check and needs the P05 review ladder" : "no ambiguity requires editorial adjudication", receipt || {required: ambiguous}));

  const failures = checks.some(row => ["REJECT", "UNKNOWN", "INVALID"].includes(row.status));
  return {
    schemaVersion: "CandidateCheckV1",
    candidateId: candidate?.candidateId || null,
    candidateHash,
    requirementId,
    requirementHash,
    checkContextHash: contextHash,
    checks,
    luna: {score: Number.isFinite(relevance?.score) ? relevance.score : null, coverage: Number.isFinite(relevance?.coverage) ? relevance.coverage : null, matchedTerms: Array.isArray(relevance?.matchedTerms) ? relevance.matchedTerms : []},
    ...(visualAssessment ? {visualAssessment} : {}),
    geminiObservationRef: observationResult.ref || null,
    geminiStatus: observationResult.ok ? "OBSERVED" : "UNKNOWN",
    opusAdjudicationReceipt: receiptValid ? receipt : null,
    decision: failures ? "REJECT" : "ELIGIBLE_FOR_EDITORIAL_REVIEW",
  };
}

function ledgerBase({checks = [], candidateHash, requirementHash, generatedAt = new Date().toISOString()} = {}) {
  if (!HASH.test(String(candidateHash || "")) || !HASH.test(String(requirementHash || ""))) throw new TypeError("candidateHash and requirementHash must be SHA-256 hashes");
  if (!Array.isArray(checks)) throw new TypeError("checks must be an array");
  return {candidateHash, requirementHash, generatedAt, checks};
}

export function buildRejectionLedger(input = {}) {
  const base = ledgerBase(input);
  const rejectedChecks = base.checks.flatMap(result => (result.checks || []).filter(row => ["REJECT", "UNKNOWN", "INVALID"].includes(row.status)).map(row => ({candidateId: result.candidateId, requirementId: result.requirementId, check: row})));
  const ledger = {schemaVersion: "2.0.0", candidateHash: base.candidateHash, requirementHash: base.requirementHash, generatedAt: base.generatedAt, rejections: rejectedChecks};
  const errors = validateJsonSchema(ledger, REJECTION_SCHEMA);
  if (errors.length) throw new TypeError(`invalid rejection ledger: ${errors.join("; ")}`);
  return ledger;
}

export function buildUncertaintyLedger(input = {}) {
  const base = ledgerBase(input);
  const uncertain = base.checks.flatMap(result => (result.checks || []).filter(row => row.status === "UNKNOWN").map(row => ({candidateId: result.candidateId, requirementId: result.requirementId, check: row})));
  const ledger = {schemaVersion: "1.0.0", candidateHash: base.candidateHash, requirementHash: base.requirementHash, generatedAt: base.generatedAt, uncertainties: uncertain};
  const errors = validateJsonSchema(ledger, UNCERTAINTY_SCHEMA);
  if (errors.length) throw new TypeError(`invalid uncertainty ledger: ${errors.join("; ")}`);
  return ledger;
}

export function validateCandidateCheck(value) { const errors=validateJsonSchema(value,CHECK_SCHEMA);if(value?.checkedPair){const pair=validatePCheckedPair(value.checkedPair);if(!pair.ok)errors.push(...pair.errors.map(error=>`checkedPair: ${error}`));if(value.checkedPair.candidateId!==value.candidateId||value.checkedPair.requirementId!==value.requirementId)errors.push("checkedPair identity differs from CandidateCheckV1");}return errors; }
