import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import {
  buildS15RestoredResidualPlan,
  persistS15RestoredResidualDispatchSummary,
  S15_RESTORED_RESIDUAL_SUMMARY_KIND,
} from "./s15_restored_residual_plan.mjs";
import {lookupLedgerVerdictsByContent} from "./media_review_ledger.mjs";
import {assessS15StoredVerdict, s15ReviewUnitKey} from "./s15_exact_review_scope.mjs";
import {isS15VerifierEdgeExcluded} from "./s15_verifier_exclusions.mjs";
import {temporalStoredEvidenceAdmissible} from "./s15_temporal_provenance.mjs";
import {assertInside} from "./files.mjs";
import {
  executionContractSha256,
  reviewAdmissibilityContractSha256,
  selectionProjectionSha256,
} from "./review_contract_identity.mjs";
import {
  S15_RECOVERY_CONTINUATION_BATCH,
  S15_RECOVERY_CONTINUATION_EPISODE,
  S15_RECOVERY_CONTINUATION_FRONTIER,
  S15_RECOVERY_CONTINUATION_ID,
  S15_RECOVERY_CONTINUATION_PURPOSE,
  S15_RECOVERY_CONTINUATION_PATH,
  S15_RECOVERY_PROVIDER_ROUTE,
  writeS15RecoveryContinuation,
} from "./s15_recovery_continuation.mjs";

export const S15_RESTORED_RESIDUAL_EXACT_SUMMARY_KIND = "s15-exact-dispatch-summary";
export const S15_RESTORED_RESIDUAL_EXACT_SUMMARY_PATH = "build/runtime/maintenance/s15_restored_residual_exact_dispatch_summary.json";
export const S15_RESTORED_RESIDUAL_CONTINUATION_PATH = S15_RECOVERY_CONTINUATION_PATH;

const SHA256 = /^[a-f0-9]{64}$/i;
const text = value => String(value ?? "").trim();
const lower = value => text(value).toLowerCase();
const clone = value => value == null ? value : JSON.parse(JSON.stringify(value));
const canonical = value => {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  return value;
};
const sha256Bytes = value => crypto.createHash("sha256").update(value).digest("hex");
const sha256File = file => sha256Bytes(fs.readFileSync(file));

function fail(message) {
  throw new Error(`s15 restored residual continuation: ${message}`);
}

function inside(root, relativePath) {
  try {
    const target=assertInside(root,path.resolve(root,text(relativePath).replaceAll("\\", "/")));
    return target===path.resolve(root)?null:target;
  } catch { return null; }
}

function readJson(root, relativePath, label) {
  const file = inside(root, relativePath);
  if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) return null;
  try {
    const raw = fs.readFileSync(file, "utf8");
    return JSON.parse(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw);
  } catch (error) {
    fail(`${label} is not valid JSON: ${error.message}`);
  }
}

function writeCanonicalJson(root, relativePath, value) {
  const file = inside(root, relativePath);
  if (!file) fail(`output path escapes repository: ${relativePath}`);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const bytes = `${JSON.stringify(canonical(value), null, 2)}\n`;
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, bytes);
  fs.renameSync(temp, file);
  return {path: path.relative(root, file).replaceAll("\\", "/"), sha256: sha256Bytes(bytes), bytes};
}

function candidateArtifactHash(candidate) {
  return lower(candidate?.reviewEvidence?.artifactSha256 || candidate?.artifactHash || candidate?.contentHash || candidate?.fileSha256);
}

function mediaType(candidate, item) {
  return lower(candidate?.mediaType || item?.mediaType || "image") || "image";
}

function capabilityFor(type) {
  return type === "video" ? "temporal-video-review" : "image-semantic";
}

function modalityFor(type) {
  return type === "video" ? "video" : "image";
}

function selectionForVerdict(verdict) {
  return verdict?.selection && typeof verdict.selection === "object" ? verdict.selection : null;
}

function reviewContractFor(verdict, selection, candidate, selections) {
  return text(
    verdict?.reviewContract
      || selection?.authoritativeAuthoredBy?.routeProvenance?.reviewContractSha256
      || selection?.authoredBy?.routeProvenance?.reviewContractSha256
      || candidate?.reviewContract
      || selections?.reviewContractSha256
      || "media-review-v4",
  );
}

function exactVerdictRows({selections, allocationId, candidate, artifactHash}) {
  const candidateId = text(candidate?.id);
  const expectedSourceWorkId = text(candidate?.sourceWorkId);
  const rows = (Array.isArray(selections?.candidateVerdicts?.[allocationId]) ? selections.candidateVerdicts[allocationId] : [])
    .filter(row => text(row?.candidateId || row?.id) === candidateId)
    .filter(row => lower(row?.contentHash || row?.artifactHash) === lower(artifactHash))
    .filter(row => text(row?.sourceWorkId) === expectedSourceWorkId);
  const unique = new Map();
  for (const row of rows) {
    const selection = selectionForVerdict(row);
    const reviewContract = reviewContractFor(row, selection, candidate, selections);
    const key = [candidateId, expectedSourceWorkId, reviewContract, lower(artifactHash)].join("\0");
    const prior = unique.get(key);
    if (prior && sha256Bytes(JSON.stringify(canonical(prior))) !== sha256Bytes(JSON.stringify(canonical(row)))) {
      fail(`hydrated selection checkpoint contains conflicting exact verdict rows: ${allocationId}/${candidateId}`);
    }
    unique.set(key, row);
  }
  return [...unique.values()];
}

function contractIdentity({verdict, selection}) {
  const reviewAdmissibilityManifest = verdict?.reviewAdmissibilityManifest || selection?.reviewAdmissibilityManifest || null;
  const reviewAdmissibilityContractSha256Value = lower(
    verdict?.reviewAdmissibilityContractSha256
      || verdict?.reviewAdmissibilityHash
      || selection?.reviewAdmissibilityContractSha256
      || selection?.routeProvenance?.reviewAdmissibilityContractSha256,
  );
  const reviewExecutionManifest = verdict?.reviewExecutionManifest || selection?.reviewExecutionManifest || null;
  const reviewExecutionContractSha256Value = lower(verdict?.reviewExecutionContractSha256 || selection?.reviewExecutionContractSha256);
  const selectionProjectionManifest = verdict?.selectionProjectionManifest || selection?.selectionProjectionManifest || null;
  const selectionProjectionSha256Value = lower(verdict?.selectionProjectionSha256 || selection?.selectionProjectionSha256);
  if (!SHA256.test(reviewAdmissibilityContractSha256Value) || !SHA256.test(reviewExecutionContractSha256Value) || !SHA256.test(selectionProjectionSha256Value)) {
    return {ok: false, reason: "hydrated verdict is missing its semantic, execution, or selection-projection identity"};
  }
  if (reviewAdmissibilityManifest && reviewAdmissibilityContractSha256(reviewAdmissibilityManifest) !== reviewAdmissibilityContractSha256Value) {
    return {ok: false, reason: "hydrated verdict admissibility manifest drifted"};
  }
  if (reviewExecutionManifest && executionContractSha256(reviewExecutionManifest) !== reviewExecutionContractSha256Value) {
    return {ok: false, reason: "hydrated verdict execution manifest drifted"};
  }
  if (selectionProjectionManifest && selectionProjectionSha256(selectionProjectionManifest) !== selectionProjectionSha256Value) {
    return {ok: false, reason: "hydrated verdict selection projection drifted"};
  }
  return {
    ok: true,
    reviewAdmissibilityManifest,
    reviewAdmissibilityContractSha256: reviewAdmissibilityContractSha256Value,
    reviewExecutionManifest,
    reviewExecutionContractSha256: reviewExecutionContractSha256Value,
    selectionProjectionManifest,
    selectionProjectionSha256: selectionProjectionSha256Value,
  };
}

function evidenceUnit({allocationId, candidate, item, verdict, selections}) {
  const selection = selectionForVerdict(verdict);
  const artifactHash = candidateArtifactHash(candidate);
  const candidateId = text(candidate?.id);
  const sourceWorkId = text(candidate?.sourceWorkId);
  const reviewContract = reviewContractFor(verdict, selection, candidate, selections);
  const type = mediaType(candidate, item);
  const capability = capabilityFor(type);
  if (!candidateId || !SHA256.test(artifactHash) || !reviewContract || !selection) {
    return {ok: false, reason: `hydrated exact verdict is structurally incomplete: ${allocationId}/${candidateId || "unknown"}`};
  }
  if (verdict?.passesFloor !== true && verdict?.passesTolerance !== true) {
    return {ok: false, reason: `hydrated exact verdict is not solver-eligible: ${allocationId}/${candidateId}`};
  }
  if (isS15VerifierEdgeExcluded(selections?.verifierExclusions, {allocationId, candidateId, sourceWorkId, reviewContract, artifactHash})) {
    return {ok: false, reason: `hydrated exact verdict is canonically verifier-excluded: ${allocationId}/${candidateId}`};
  }
  const admissibility = assessS15StoredVerdict({
    verdict: {...verdict, id: text(verdict?.id || candidateId), contentHash: artifactHash, reviewContract},
    candidate,
    item,
    artifactHash,
    selectionOverride: selection,
    selected: false,
    reviewedCount: Array.isArray(selections?.candidateVerdicts?.[allocationId]) ? selections.candidateVerdicts[allocationId].length : 1,
  });
  if (admissibility.admissible !== true) {
    return {ok: false, reason: `hydrated exact verdict failed structural admissibility: ${allocationId}/${candidateId}`, errors: admissibility.errors || []};
  }
  const identities = contractIdentity({verdict, selection});
  if (!identities.ok) return identities;
  const temporal = capability === "temporal-video-review"
    ? temporalStoredEvidenceAdmissible({verdict: {...verdict, selection}, candidateId, artifactHash})
    : {ok: true};
  if (!temporal.ok) {
    return {ok: false, reason: `hydrated temporal verdict is not authoritative: ${allocationId}/${candidateId}: ${temporal.reason}`};
  }
  const unit = {
    allocationIds: [allocationId],
    allocationId,
    name: allocationId,
    candidateId,
    sourceWorkId,
    artifactHash,
    reviewContract,
    capability,
    modality: modalityFor(type),
    mediaType: type,
    ...identities,
    evidenceSources: ["selection-candidate-verdict"],
    evidenceValidation: {admissible: true, temporalProvenanceAdmissible: temporal.ok === true, errors: []},
    verifierExcluded: false,
  };
  if (!s15ReviewUnitKey(unit)) return {ok: false, reason: `hydrated exact verdict could not be key-bound: ${allocationId}/${candidateId}`};
  return {ok: true, unit};
}

function excludedUnit({raw, candidates, selections}) {
  const allocationId = text(raw?.allocationId || raw?.name);
  const candidateId = text(raw?.candidateId);
  const item = candidates?.items?.[allocationId];
  const candidate = (Array.isArray(item?.candidates) ? item.candidates : []).find(row => text(row?.id) === candidateId);
  const artifactHash = lower(raw?.artifactHash || candidateArtifactHash(candidate));
  const sourceWorkId = text(raw?.sourceWorkId || candidate?.sourceWorkId);
  const reviewContract = text(raw?.reviewContract || candidate?.reviewContract || selections?.reviewContractSha256 || "media-review-v4");
  const type = mediaType(candidate, item);
  const capability = text(raw?.capability || capabilityFor(type));
  const modality = text(raw?.modality || modalityFor(type));
  if (!allocationId || !candidate || !SHA256.test(artifactHash) || !reviewContract) return null;
  if (!isS15VerifierEdgeExcluded(selections?.verifierExclusions, {allocationId, candidateId, sourceWorkId, reviewContract, artifactHash})) return null;
  const unit = {
    allocationIds: [allocationId],
    allocationId,
    name: allocationId,
    candidateId,
    sourceWorkId,
    artifactHash,
    reviewContract,
    capability,
    modality,
    mediaType: type,
    evidenceSources: [],
    evidenceValidation: {admissible: false, temporalProvenanceAdmissible: false, errors: ["canonical verifier exclusion"]},
    verifierExcluded: true,
  };
  return s15ReviewUnitKey(unit) ? unit : null;
}

function exactUnitsFromHydratedSelections({planSummary, candidates, selections}) {
  const units = [];
  const errors = [];
  const eligibleByAllocation = planSummary?.existingEligibleCandidateEdgesByAllocation || {};
  for (const allocationId of Array.isArray(planSummary?.unresolvedAllocationIds) ? planSummary.unresolvedAllocationIds : []) {
    const item = candidates?.items?.[allocationId];
    if (!item) {
      errors.push(`current candidate allocation is missing: ${allocationId}`);
      continue;
    }
    const seenPairs = new Set();
    for (const edge of Array.isArray(eligibleByAllocation?.[allocationId]) ? eligibleByAllocation[allocationId] : []) {
      const candidateId = text(edge?.candidateId);
      const artifactHash = lower(edge?.artifactHash);
      const pairKey = `${allocationId}\0${candidateId}`;
      if (!candidateId || !SHA256.test(artifactHash) || seenPairs.has(pairKey)) continue;
      seenPairs.add(pairKey);
      const candidate = (Array.isArray(item.candidates) ? item.candidates : []).find(row => text(row?.id) === candidateId && candidateArtifactHash(row) === artifactHash);
      if (!candidate) {
        errors.push(`solver-eligible candidate artifact is absent or drifted: ${allocationId}/${candidateId}`);
        continue;
      }
      const verdictRows = exactVerdictRows({selections, allocationId, candidate, artifactHash});
      if (verdictRows.length !== 1) {
        errors.push(verdictRows.length ? `hydrated exact verdict is ambiguous: ${allocationId}/${candidateId}` : `solver-eligible verdict has not been hydrated into canonical selections: ${allocationId}/${candidateId}`);
        continue;
      }
      const built = evidenceUnit({allocationId, candidate, item, verdict: verdictRows[0], selections});
      if (!built.ok) errors.push(built.reason);
      else units.push(built.unit);
    }
  }
  for (const raw of Array.isArray(planSummary?.excludedUnits) ? planSummary.excludedUnits : []) {
    const unit = excludedUnit({raw, candidates, selections});
    if (unit) units.push(unit);
  }
  const byUnit = new Map();
  const byPair = new Map();
  for (const unit of units) {
    const key = s15ReviewUnitKey(unit);
    const pair = `${unit.allocationId}\0${unit.candidateId}`;
    if (!key) continue;
    const priorPair = byPair.get(pair);
    if (priorPair && priorPair !== key) errors.push(`exact continuation pair has ambiguous source/contract identity: ${unit.allocationId}/${unit.candidateId}`);
    byPair.set(pair, key);
    byUnit.set(key, unit);
  }
  const exactUnits = [...byUnit.values()].sort((a, b) => a.allocationId.localeCompare(b.allocationId) || a.candidateId.localeCompare(b.candidateId) || a.sourceWorkId.localeCompare(b.sourceWorkId) || a.reviewContract.localeCompare(b.reviewContract) || a.artifactHash.localeCompare(b.artifactHash));
  const covered = new Set(exactUnits.map(unit => unit.allocationId));
  const unresolved = Array.isArray(planSummary?.unresolvedAllocationIds) ? planSummary.unresolvedAllocationIds.map(text).filter(Boolean) : [];
  const uncovered = unresolved.filter(allocationId => !covered.has(allocationId));
  return {units: exactUnits, errors: [...new Set(errors)], uncovered};
}

function typedQueuesForUnits(units, candidates, batchHash) {
  const grouped = new Map();
  for (const unit of units) {
    const item = candidates?.items?.[unit.allocationId];
    const type = mediaType(null, item) || unit.mediaType;
    const prior = grouped.get(unit.allocationId) || {allocationId: unit.allocationId, mediaType: type, candidateIds: []};
    if (prior.mediaType !== type) fail(`exact continuation allocation mixes media types: ${unit.allocationId}`);
    if (!prior.candidateIds.includes(unit.candidateId)) prior.candidateIds.push(unit.candidateId);
    grouped.set(unit.allocationId, prior);
  }
  const ambiguousReview = [];
  const actionWindow = [];
  for (const row of [...grouped.values()].sort((a, b) => a.allocationId.localeCompare(b.allocationId))) {
    row.candidateIds.sort();
    const normalized = {
      ...row,
      name: row.allocationId,
      batchHash,
      reason: "restored-residual verdicts are hydrated in canonical selections; exact review work is provider-free",
      normalizedReason: row.mediaType === "video" ? "ACTION_WINDOW_MISSING" : "REVIEW_NOT_COMPLETED",
    };
    (row.mediaType === "video" ? actionWindow : ambiguousReview).push(normalized);
  }
  return {ambiguousReview, actionWindow};
}

function buildExactSummary({planSummary, units}) {
  const evidenceBearing = units.filter(unit => unit.evidenceValidation?.admissible === true).length;
  const excluded = units.filter(unit => unit.verifierExcluded === true).length;
  return {
    schemaVersion: 1,
    kind: S15_RESTORED_RESIDUAL_EXACT_SUMMARY_KIND,
    status: "read-only-plan",
    episode: S15_RECOVERY_CONTINUATION_EPISODE,
    stage: "S15",
    batchHash: S15_RECOVERY_CONTINUATION_BATCH,
    recoveryId: S15_RECOVERY_CONTINUATION_ID,
    frontierDigest: S15_RECOVERY_CONTINUATION_FRONTIER,
    sourcePlanIdentity: text(planSummary?.planIdentity),
    residualPlanIdentity: text(planSummary?.residualPlanIdentity || planSummary?.planIdentity),
    admissibleEvidenceDigest: text(planSummary?.admissibleEvidenceDigest),
    unresolvedAllocationIds: clone(planSummary?.unresolvedAllocationIds || []),
    lockedWinners: clone(planSummary?.lockedWinners || []),
    providerFreeActions: clone(planSummary?.providerFreeActions || []),
    units,
    counts: {
      units: units.length,
      evidenceBearingUnits: evidenceBearing,
      excludedUnits: excluded,
      unitsActuallyRequiringNewExternalInference: 0,
    },
    transmissionOpened: false,
    providerCalls: 0,
    networkRequests: 0,
    adaptiveWidening: false,
    broadReplayForbidden: true,
  };
}

export function compileS15RestoredResidualContinuation({
  root = process.cwd(),
  jobId,
  snapshotPath = "assets/history/_review/s15_parent_assignment_snapshot.v1.json",
  candidatesPath = "assets/history/_review/candidates.json",
  selectionsPath = "assets/history/_review/selections.json",
  historyManifestPath = "assets/history/history_manifest.json",
  gapsPath = "assets/history/_review/shortlist_gaps.json",
  typedRecoveryPath = "assets/history/_review/typed_review_gap_recovery.json",
  planSummaryPath = "build/runtime/maintenance/s15_restored_residual_dispatch_summary.json",
  exactSummaryPath = S15_RESTORED_RESIDUAL_EXACT_SUMMARY_PATH,
  manifestPath = S15_RESTORED_RESIDUAL_CONTINUATION_PATH,
  lookupVerdictsByContent = input => lookupLedgerVerdictsByContent(root, input),
  tokenFactory,
  now = () => new Date().toISOString(),
} = {}) {
  if (!text(jobId)) fail("canonical supervisor job id is required");
  const normalizedManifestPath = text(manifestPath).replaceAll("\\", "/");
  if (normalizedManifestPath !== S15_RECOVERY_CONTINUATION_PATH) {
    fail(`canonical supervisor manifest path is required: ${S15_RECOVERY_CONTINUATION_PATH}`);
  }
  const snapshot = readJson(root, snapshotPath, "parent assignment snapshot");
  const candidates = readJson(root, candidatesPath, "candidate batch");
  const selections = readJson(root, selectionsPath, "selection checkpoint");
  const historyManifest = readJson(root, historyManifestPath, "history manifest");
  const gaps = readJson(root, gapsPath, "current shortlist gaps");
  const typedRecovery = readJson(root, typedRecoveryPath, "typed recovery checkpoint");
  if (!snapshot || !candidates || !selections || !historyManifest || !gaps || !typedRecovery) {
    return {eligible: false, status: "restored-residual-inputs-missing", providerCalls: 0, networkRequests: 0, transmissionOpened: false};
  }
  if (text(snapshot.episode) !== S15_RECOVERY_CONTINUATION_EPISODE || text(candidates.episode) !== S15_RECOVERY_CONTINUATION_EPISODE || lower(candidates.batchHash) !== S15_RECOVERY_CONTINUATION_BATCH) {
    return {eligible: false, status: "restored-residual-identity-mismatch", reason: `restored residual inputs are not the Sol-authorized ${S15_RECOVERY_CONTINUATION_EPISODE}/current batch`, providerCalls: 0, networkRequests: 0, transmissionOpened: false};
  }
  const priorPlan = readJson(root, planSummaryPath, "prior restored residual plan");
  const planned = buildS15RestoredResidualPlan({
    snapshot,
    candidates,
    selections,
    historyManifestRows: Array.isArray(historyManifest) ? historyManifest : historyManifest.assets || [],
    priorPlan,
    lookupVerdictsByContent,
  });
  const persistedPlan = persistS15RestoredResidualDispatchSummary({root, summary: planned.summary, file: planSummaryPath});
  const external = Array.isArray(planned.summary?.externalActionsGenuinelyRequired) ? planned.summary.externalActionsGenuinelyRequired : [];
  if (external.length) {
    return {
      eligible: false,
      status: "restored-residual-external-review-pending",
      reason: "current restored residual plan still contains exact review units requiring external inference",
      externalActionsGenuinelyRequired: external,
      planPath: persistedPlan.path,
      planSha256: persistedPlan.sha256,
      planIdentity: planned.planIdentity,
      providerCalls: 0,
      networkRequests: 0,
      transmissionOpened: false,
    };
  }
  const exact = exactUnitsFromHydratedSelections({planSummary: planned.summary, candidates, selections});
  if (exact.errors.length || exact.uncovered.length || !exact.units.length) {
    return {
      eligible: false,
      status: exact.errors.some(error => /not been hydrated|ambiguous|identity|admissibility|authoritative/.test(error)) ? "restored-residual-hydration-pending" : "restored-residual-provider-free-coverage-incomplete",
      reason: exact.errors[0] || (exact.uncovered.length ? `provider-free exact unit coverage is incomplete: ${exact.uncovered.join(", ")}` : "provider-free exact continuation has no unresolved units"),
      errors: exact.errors,
      uncoveredAllocationIds: exact.uncovered,
      planPath: persistedPlan.path,
      planSha256: persistedPlan.sha256,
      planIdentity: planned.planIdentity,
      providerCalls: 0,
      networkRequests: 0,
      transmissionOpened: false,
    };
  }
  const exactSummary = buildExactSummary({planSummary: planned.summary, units: exact.units});
  const persistedExact = writeCanonicalJson(root, exactSummaryPath, exactSummary);
  const typedQueues = typedQueuesForUnits(exact.units, candidates, candidates.batchHash);
  const gapsFile = inside(root, gapsPath);
  const continuation = writeS15RecoveryContinuation({
    root,
    episode: S15_RECOVERY_CONTINUATION_EPISODE,
    jobId: text(jobId),
    candidatesPath,
    gapsPath,
    typedRecoveryPath,
    selectionsPath,
    manifestPath: normalizedManifestPath,
    recoveryId: S15_RECOVERY_CONTINUATION_ID,
    purpose: S15_RECOVERY_CONTINUATION_PURPOSE,
    frontierDigest: S15_RECOVERY_CONTINUATION_FRONTIER,
    expectedBatchHash: S15_RECOVERY_CONTINUATION_BATCH,
    expectedGapSha256: sha256File(gapsFile),
    typedQueues,
    providerRoute: S15_RECOVERY_PROVIDER_ROUTE,
    exactFrontier: {summary: exactSummary, summaryPath: persistedExact.path, summarySha256: persistedExact.sha256},
    ...(typeof tokenFactory === "function" ? {tokenFactory} : {}),
    now,
  });
  const manifestFile = inside(root, continuation.manifestPath);
  const annotatedManifest = {
    ...continuation.manifest,
    source: {...(continuation.manifest.source || {}), selections: selectionsPath.replaceAll("\\", "/")},
    restoredResidual: {
      kind: "s15-restored-residual-continuation-binding-v1",
      planPath: persistedPlan.path,
      planSha256: persistedPlan.sha256,
      planIdentity: planned.planIdentity,
      admissibleEvidenceDigest: planned.admissibleEvidenceDigest,
      exactSummaryPath: persistedExact.path,
      exactSummarySha256: persistedExact.sha256,
      providerCalls: 0,
      networkRequests: 0,
      transmissionOpened: false,
      compiledAt: now(),
    },
  };
  writeCanonicalJson(root, continuation.manifestPath, annotatedManifest);
  return {
    eligible: true,
    status: "restored-residual-continuation-compiled",
    planPath: persistedPlan.path,
    planSha256: persistedPlan.sha256,
    planIdentity: planned.planIdentity,
    exactSummaryPath: persistedExact.path,
    exactSummarySha256: persistedExact.sha256,
    manifestPath: continuation.manifestPath,
    manifestSha256: sha256File(manifestFile),
    manifest: annotatedManifest,
    store: continuation.store,
    exactUnitCount: exact.units.length,
    providerCalls: 0,
    networkRequests: 0,
    transmissionOpened: false,
  };
}
