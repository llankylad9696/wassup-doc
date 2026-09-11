import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {isS15VerifierEdgeExcluded} from "./s15_verifier_exclusions.mjs";
import {assertInside} from "./files.mjs";

const SHA256 = /^[a-f0-9]{64}$/i;
const text = value => String(value ?? "").trim();
const lower = value => text(value).toLowerCase();

function bucketSet(values = []) {
  return [...new Set((Array.isArray(values) ? values : [values]).map(value => text(value)).filter(Boolean))].sort();
}

function bucketDigest(values = []) {
  return crypto.createHash("sha256").update(JSON.stringify(bucketSet(values))).digest("hex");
}

function routeBucketPolicy({expected = {}, selected = {}, summaryRoute = {}} = {}) {
  const allowed = bucketSet(expected.allowedProviderProjectKeyBuckets?.length
    ? expected.allowedProviderProjectKeyBuckets
    : (selected.allowedProviderProjectKeyBuckets?.length
      ? selected.allowedProviderProjectKeyBuckets
      : (summaryRoute.allowedProviderProjectKeyBuckets || [])));
  const digest = text(expected.allowedProviderProjectKeyBucketsDigest
    || selected.allowedProviderProjectKeyBucketsDigest
    || summaryRoute.allowedProviderProjectKeyBucketsDigest);
  const rotationOwner = text(expected.rotationOwner || selected.rotationOwner || summaryRoute.rotationOwner);
  // Rotation is an explicit route policy, not an inference from set cardinality.  A
  // one-member sealed set is still rotating when the route names the direct Gemini
  // adapter (for example, a current bucket B replacing historical bucket A).
  return {allowed, digest, rotationOwner, rotating: rotationOwner === "direct-gemini-adapter"};
}

function fail(errorClass, reason, details = {}) {
  return {ok: false, errorClass, reason, ...details};
}

function safeResolve(root, value) {
  try {
    const resolved=assertInside(root,path.resolve(root,String(value || "").replaceAll("\\", "/")));
    return resolved===path.resolve(root)?null:resolved;
  } catch { return null; }
}

function sha256File(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function selectedAdapter(summary, capability) {
  const row = summary?.routing?.[String(capability || "")];
  if (!row || row.routeUnavailableReason) return {row, adapter: null, selected: ""};
  const selected = text(row.selected);
  const adapter = selected.includes("direct") ? row.directQualifiedAdapter : row.omniRoute;
  return {row, adapter, selected};
}

function summaryUnit(summary, unit) {
  const allocationId = text(unit?.allocationId || unit?.name);
  const candidateId = text(unit?.candidateId);
  const sourceWorkId = text(unit?.sourceWorkId);
  const reviewContract = text(unit?.reviewContract);
  const artifactHash = lower(unit?.artifactHash);
  const rows = Array.isArray(summary?.units) ? summary.units.filter(row =>
    text(row?.candidateId) === candidateId
      && (text(row?.allocationId) === allocationId || (Array.isArray(row?.allocationIds) && row.allocationIds.map(text).includes(allocationId)))
      && text(row?.sourceWorkId) === sourceWorkId
      && text(row?.reviewContract) === reviewContract
      && lower(row?.artifactHash) === artifactHash) : [];
  return {allocationId, candidateId, sourceWorkId, reviewContract, artifactHash, rows};
}

/**
 * The one shared check at the last local boundary before an exact S15 cache,
 * direct adapter, gateway, or Live call.  It re-reads every mutable byte and
 * validates the complete sealed tuple; callers must not replace it with a
 * cheaper candidate-id check.
 */
export function validateS15ProviderDispatchBoundary({root = process.cwd(), routeProvenance = null, unit = null} = {}) {
  const seal = routeProvenance?.dispatchSeal;
  if (!seal) return {ok: true, exact: false};
  const summaryPath = safeResolve(root, seal.dispatchSummaryPath);
  const expectedSummarySha = lower(seal.dispatchSummarySha256 || routeProvenance?.dispatchSummarySha256);
  if (!summaryPath || !SHA256.test(expectedSummarySha) || !fs.existsSync(summaryPath)) {
    return fail("s15-review-scope-invalid", "exact provider dispatch summary path/SHA is missing or unsafe");
  }
  let summary;
  try {
    if (lower(sha256File(summaryPath)) !== expectedSummarySha) return fail("s15-review-scope-invalid", "exact provider dispatch summary bytes drifted");
    summary = JSON.parse(fs.readFileSync(summaryPath, "utf8"));
  } catch {
    return fail("s15-review-scope-invalid", "exact provider dispatch summary is unreadable");
  }
  if (summary?.status !== "read-only-plan"
      || text(summary.episode) !== text(seal.episode)
      || text(summary.stage) !== text(seal.stage || "S15")
      || text(summary.batchHash) !== text(seal.batchHash)
      || text(summary.recoveryId) !== text(seal.recoveryId)
      || text(summary.frontierDigest) !== text(seal.frontierDigest)) {
    return fail("s15-review-scope-invalid", "exact provider dispatch summary identity drifted", {summary});
  }
  const candidatePath = safeResolve(root, summary.candidateBatchPath);
  const candidateSha = lower(summary.candidateBatchSha256);
  if (!candidatePath || !SHA256.test(candidateSha) || !fs.existsSync(candidatePath)) {
    return fail("s15-review-scope-invalid", "exact provider dispatch candidate batch seal is missing or unsafe");
  }
  let candidates;
  try {
    if (lower(sha256File(candidatePath)) !== candidateSha) return fail("s15-review-scope-invalid", "exact provider dispatch candidate bytes drifted");
    candidates = JSON.parse(fs.readFileSync(candidatePath, "utf8"));
  } catch {
    return fail("s15-review-scope-invalid", "exact provider dispatch candidate batch is unreadable");
  }
  if (lower(candidates?.batchHash) !== lower(summary.batchHash)) return fail("s15-review-scope-invalid", "exact provider dispatch candidate batchHash drifted");
  const requestedUnits = Array.isArray(routeProvenance?.reviewUnits) && routeProvenance.reviewUnits.length
    ? routeProvenance.reviewUnits
    : (unit ? [unit] : []);
  if (!requestedUnits.length) return fail("s15-review-scope-invalid", "exact provider dispatch has no sealed unit");
  const checked = [];
  for (const requested of requestedUnits) {
    const match = summaryUnit(summary, requested);
    if (match.rows.length !== 1) return fail("s15-review-scope-invalid", match.rows.length ? "exact provider dispatch unit is ambiguous" : "exact provider dispatch unit is absent", {unit: requested});
    const canonical = match.rows[0];
    const requestedCapability = text(requested.capability || requested.requestedCapability);
    const requestedModality = text(requested.modality);
    const canonicalCapability = text(canonical.capability || (canonical.modality === "video" ? "temporal-video-review" : "image-semantic"));
    const canonicalModality = text(canonical.modality || (canonicalCapability === "temporal-video-review" ? "video" : "image"));
    if ((requestedCapability && requestedCapability !== canonicalCapability)
      || (requestedModality && requestedModality !== canonicalModality)) {
      return fail("s15-review-scope-invalid", "exact provider dispatch capability/modality changed", {unit: requested, canonical: {capability: canonicalCapability, modality: canonicalModality}});
    }
    const exclusionState = routeProvenance?.verifierExclusions || summary.verifierExclusions || null;
    if (isS15VerifierEdgeExcluded(exclusionState, {
      allocationId: match.allocationId,
      candidateId: match.candidateId,
      sourceWorkId: match.sourceWorkId,
      reviewContract: match.reviewContract,
      artifactHash: match.artifactHash,
    })) {
      return fail("s15-review-scope-invalid", "exact provider dispatch unit is canonically verifier-rejected", {unit: requested});
    }
    const evidenceSources = Array.isArray(canonical.evidenceSources) ? canonical.evidenceSources : [];
    const evidenceValidation = canonical.evidenceValidation && typeof canonical.evidenceValidation === "object" ? canonical.evidenceValidation : null;
    const temporalEvidenceValid = canonicalCapability !== "temporal-video-review" || evidenceValidation?.temporalProvenanceAdmissible === true;
    if (evidenceSources.length > 0 && evidenceValidation?.admissible === true && temporalEvidenceValid) {
      return fail("s15-review-scope-invalid", "exact provider dispatch unit already has admissible hash-bound evidence", {unit: requested});
    }
    if (!SHA256.test(match.artifactHash) || !text(canonical.artifactPath)) return fail("s15-review-scope-invalid", "exact provider dispatch artifact binding is incomplete", {unit: requested});
    const artifactPath = safeResolve(root, canonical.artifactPath);
    if (!artifactPath || !fs.existsSync(artifactPath)) return fail("s15-review-scope-invalid", "exact provider dispatch artifact is missing", {unit: requested});
    try {
      if (lower(sha256File(artifactPath)) !== match.artifactHash) return fail("s15-review-scope-invalid", "exact provider dispatch artifact bytes drifted", {unit: requested});
    } catch {
      return fail("s15-review-scope-invalid", "exact provider dispatch artifact is unreadable", {unit: requested});
    }
    const capability = canonicalCapability;
    const selected = selectedAdapter(summary, capability);
    const adapter = selected.adapter;
    if (!adapter) return fail("resolved-provider-mismatch", "exact provider dispatch selected route is unavailable", {unit: requested});
    const expected = routeProvenance || {};
    const expectedProvider = lower(expected.requestedProvider || expected.provider);
    const expectedModel = text(expected.requestedModel || expected.model);
    const expectedFingerprint = text(expected.qualificationFingerprint);
    const expectedContract = text(expected.adapterContractVersion || expected.contract);
    const expectedBucket = text(expected.providerProjectKeyBucket);
    const policy = routeBucketPolicy({expected, selected: adapter, summaryRoute: selected.row});
    if (policy.allowed.length && policy.digest && policy.digest !== bucketDigest(policy.allowed)) {
      return fail("s15-review-scope-invalid", "exact provider dispatch bucket-membership digest drifted", {unit: requested, expectedDigest: policy.digest, actualDigest: bucketDigest(policy.allowed)});
    }
    if (policy.rotating && (!policy.allowed.length || !SHA256.test(policy.digest) || policy.digest !== bucketDigest(policy.allowed))) {
      return fail("s15-review-scope-invalid", "explicitly rotating provider dispatch requires a nonempty valid bucket-membership digest", {unit: requested, rotationOwner: policy.rotationOwner, allowedProviderProjectKeyBuckets: policy.allowed, allowedProviderProjectKeyBucketsDigest: policy.digest});
    }
    const selectedProvider = lower(adapter.provider);
    const selectedModel = text(adapter.model || adapter.actualModel);
    const actualProvider = lower(adapter.actualResolvedProvider || adapter.provider);
    const actualModel = text(adapter.actualResolvedModel || adapter.model || adapter.actualModel);
    const actualFingerprint = text(adapter.actualQualificationFingerprint || adapter.qualificationFingerprint);
    const actualContract = text(adapter.adapterContractVersion || adapter.contract || summary.routing?.[capability]?.contract);
    const actualBucket = text(adapter.actualProviderProjectKeyBucket || adapter.providerProjectKeyBucket);
    if (!actualProvider || !actualModel || !actualFingerprint || !actualBucket) {
      return fail("resolved-provider-mismatch", "exact provider dispatch selected route lacks complete resolved qualification/project identity", {unit: requested, selected: {provider: actualProvider, model: actualModel, qualificationFingerprint: actualFingerprint, providerProjectKeyBucket: actualBucket}});
    }
    if ((expectedProvider && expectedProvider !== selectedProvider)
      || (expectedModel && expectedModel !== selectedModel)
      || (expectedFingerprint && expectedFingerprint !== actualFingerprint)
      || (expectedContract && expectedContract !== actualContract)
      || (!policy.rotating && expectedBucket && expectedBucket !== actualBucket)
      || (policy.allowed.length && !policy.allowed.includes(actualBucket))) {
      return fail("resolved-provider-mismatch", "exact provider dispatch selected route provenance differs from sealed route", {expected: {provider: expectedProvider, model: expectedModel, qualificationFingerprint: expectedFingerprint, contract: expectedContract, providerProjectKeyBucket: expectedBucket}, selected: {provider: selectedProvider, model: selectedModel, actualResolvedProvider: actualProvider, actualResolvedModel: actualModel, qualificationFingerprint: actualFingerprint, contract: actualContract, providerProjectKeyBucket: actualBucket}});
    }
    checked.push({unit: canonical, capability, selected, provider: actualProvider, model: actualModel, qualificationFingerprint: actualFingerprint, adapterContractVersion: actualContract, providerProjectKeyBucket: actualBucket, allowedProviderProjectKeyBuckets: policy.allowed, allowedProviderProjectKeyBucketsDigest: policy.digest || bucketDigest(policy.allowed), rotationOwner: policy.rotationOwner});
  }
  return {ok: true, exact: true, summary, candidates, units: checked, summaryPath, candidatePath};
}

/** Compare resolved telemetry to the sealed selected route after a gateway call. */
export function validateS15ResolvedProvider({boundary, actual = {}} = {}) {
  if (!boundary?.ok || boundary.exact !== true) return {ok: true};
  const expected = boundary.units?.[0] || {};
  const provider = lower(actual.actualResolvedProvider || actual.provider);
  const model = text(actual.actualResolvedModel || actual.model);
  const fingerprint = text(actual.qualificationFingerprint || actual.routeProvenance?.qualificationFingerprint);
  const bucket = text(actual.providerProjectKeyBucket || actual.routeProvenance?.providerProjectKeyBucket);
  const contract = text(actual.adapterContractVersion || actual.routeProvenance?.adapterContractVersion);
  if (!provider || !model || provider !== lower(expected.provider) || model !== expected.model) return fail("resolved-provider-mismatch", "provider response resolved identity differs from sealed selected route", {expected, actual});
  if (expected.qualificationFingerprint && fingerprint !== expected.qualificationFingerprint) return fail("resolved-provider-mismatch", "provider response qualification fingerprint differs from sealed selected route", {expected, actual});
  if (expected.adapterContractVersion && contract !== expected.adapterContractVersion) return fail("resolved-provider-mismatch", "provider response adapter contract differs from sealed selected route", {expected, actual});
  const policy = routeBucketPolicy({expected, selected: expected, summaryRoute: expected});
  if (policy.digest && policy.digest !== bucketDigest(policy.allowed)) return fail("s15-review-scope-invalid", "provider response bucket-membership digest drifted", {expected, actual});
  if (policy.rotating && (!policy.allowed.length || !SHA256.test(policy.digest) || policy.digest !== bucketDigest(policy.allowed))) {
    return fail("s15-review-scope-invalid", "explicitly rotating provider response requires a nonempty valid bucket-membership digest", {expected, actual});
  }
  if (policy.rotating ? !policy.allowed.includes(bucket) : (expected.providerProjectKeyBucket && bucket !== expected.providerProjectKeyBucket)) {
    return fail("resolved-provider-mismatch", "provider response project/key bucket differs from sealed selected route", {expected, actual});
  }
  return {ok: true};
}
