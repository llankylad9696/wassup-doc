import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {assertInside} from "./files.mjs";

import {mergeS15ParentSnapshotDelta, s15ExactCanonicalSha256} from "./s15_exact_assignment_merge.mjs";
import {assessS15StoredVerdict} from "./s15_exact_review_scope.mjs";
import {assignPartial, buildReservedReuseOwners, semanticPassGraph} from "./selection_graph.mjs";
import {hydrateStoredSelectionEvidence} from "./terminal_assignment.mjs";

export const S15_PARENT_ASSIGNMENT_SNAPSHOT_SCHEMA_VERSION = 1;
export const S15_PARENT_ASSIGNMENT_SNAPSHOT_KIND = "s15-parent-assignment-snapshot-v1";

const exactHash = value => /^[a-f0-9]{64}$/i.test(String(value || ""));
const text = value => String(value || "").trim();
const lower = value => text(value).toLowerCase();
const activeExclusion = row => lower(row?.status || "active") === "active";
const canonicalize = value => {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonicalize(value[key])]));
  return value;
};
const canonicalBytes = value => `${JSON.stringify(canonicalize(value), null, 2)}\n`;
const sha256Bytes = value => crypto.createHash("sha256").update(value).digest("hex");
const sha256File = file => sha256Bytes(fs.readFileSync(file));
const readJson = file => JSON.parse(fs.readFileSync(file, "utf8"));
const relative = (root, file) => path.relative(root, file).replaceAll("\\", "/");

function resolveInside(root, relativePath, label) {
  const rootPath = path.resolve(root);
  if (!text(relativePath)) throw new Error(`${label} path is foreign`);
  try { return assertInside(rootPath,path.resolve(rootPath,text(relativePath))); }
  catch { throw new Error(`${label} path is foreign`); }
}

function rowAllocationId(row) {
  return text(row?.allocationId || row?.name);
}

function artifactHash(candidate) {
  return lower(candidate?.reviewEvidence?.artifactSha256 || candidate?.artifactHash || candidate?.contentHash);
}

function residualProjection(manifest) {
  const queues = manifest?.queues;
  if (!queues || typeof queues !== "object" || Array.isArray(queues)) throw new Error("parent assignment manifest queues are missing");
  const queueNames = [
    "assignmentConflict",
    "actionWindow",
    "illustrativeImageTerminal",
    "providerCoverage",
    "providerDeferred",
    "evidenceRequired",
    "rightsOrTechnical",
    "semantic",
    "ambiguousReview",
  ];
  for (const name of queueNames) if (!Array.isArray(queues[name])) throw new Error(`parent assignment manifest queue ${name} is malformed`);
  const rows = queueNames.flatMap(queue => queues[queue].map(row => ({queue, allocationId: rowAllocationId(row)})));
  if (rows.some(row => !row.allocationId)) throw new Error("parent assignment manifest residual row is missing allocation identity");
  const ids = rows.map(row => row.allocationId);
  if (new Set(ids).size !== ids.length) throw new Error("parent assignment manifest residual allocations are not unique");
  return {
    total: rows.length,
    taxonomy: Object.fromEntries(queueNames.map(name => [name, queues[name].length])),
    allocationIds: [...ids].sort(),
    rows: rows.sort((a, b) => a.allocationId.localeCompare(b.allocationId) || a.queue.localeCompare(b.queue)),
  };
}

function corroboratingFailureProjection({job, manifest, manifestPath, parentResidual}) {
  const expectedRecoveryPath = text(manifestPath).replaceAll("\\", "/");
  const exhaustedAtMs = Date.parse(text(manifest?.exhaustedAt));
  if (!Number.isFinite(exhaustedAtMs)) throw new Error("parent assignment manifest exhaustedAt is missing or malformed");
  const history = Array.isArray(job?.state?.failureHistory) ? job.state.failureHistory : [];
  const matches = history.filter(row =>
    text(row?.stage) === "S15" &&
    text(row?.classification) === "review-resourcing-exhausted" &&
    lower(row?.batchHash) === lower(manifest.batchHash) &&
    text(row?.recoveryFile).replaceAll("\\", "/") === expectedRecoveryPath &&
    Number(row?.gapTaxonomy?.total) === parentResidual.total &&
    Number(row?.gapTaxonomy?.globalAssignmentConflict) === parentResidual.taxonomy.assignmentConflict &&
    Number(row?.gapTaxonomy?.videoActionWindowMissing) === parentResidual.taxonomy.actionWindow &&
    Number(row?.gapTaxonomy?.reviewNotCompleted) === parentResidual.taxonomy.ambiguousReview &&
    Number.isFinite(Date.parse(text(row?.recordedAt))) &&
    Math.abs(Date.parse(text(row.recordedAt)) - exhaustedAtMs) <= 5_000 &&
    (!text(manifest?.workOrders?.recoveryId) || !text(row?.successorDAG?.recoveryId) || text(row.successorDAG.recoveryId) === text(manifest.workOrders.recoveryId))
  );
  if (!matches.length) throw new Error("parent assignment manifest lacks corroborating S15 failure history");
  const row = [...matches].sort((a, b) => text(a?.recordedAt).localeCompare(text(b?.recordedAt))).at(-1);
  return {
    classification: row.classification,
    stage: row.stage,
    batchHash: lower(row.batchHash),
    recoveryFile: text(row.recoveryFile).replaceAll("\\", "/"),
    gapTaxonomy: row.gapTaxonomy,
    recordedAt: text(row.recordedAt),
    preservedAt: text(row.preservedAt),
    successorDAG: row.successorDAG || null,
    engineContract: row.engineContract || null,
  };
}

function exactExclusionMatches(exclusions, edge) {
  return (Array.isArray(exclusions?.entries) ? exclusions.entries : []).some(row =>
    activeExclusion(row) &&
    rowAllocationId(row) === edge.allocationId &&
    text(row?.candidateId) === edge.candidateId &&
    (!row?.artifactHash || lower(row.artifactHash) === edge.artifactHash) &&
    (!row?.reviewContract || text(row.reviewContract) === edge.reviewContract)
  );
}

// A historical manifest predates the exact review-contract field. Until its full ledger row is
// recovered, an exclusion for the same allocation/candidate/artifact must win regardless of the
// contract string carried by the rejection. A different contract is not proof of fresh evidence
// and cannot silently supersede the durable rejection.
function historicalExclusionMatches(exclusions, edge) {
  return (Array.isArray(exclusions?.entries) ? exclusions.entries : []).some(row =>
    activeExclusion(row) &&
    rowAllocationId(row) === edge.allocationId &&
    text(row?.candidateId) === edge.candidateId &&
    (!row?.artifactHash || lower(row.artifactHash) === edge.evidence.sha256)
  );
}

export function buildS15ParentAssignmentSnapshot({
  root,
  episode,
  manifestPath,
  manifestSha256,
  jobPath,
  currentCandidates,
  deltaEdges = [],
  verifierExclusions = {entries: []},
} = {}) {
  const rootPath = path.resolve(text(root));
  if (!text(root) || !fs.existsSync(rootPath)) throw new Error("parent assignment snapshot root is missing");
  if (!/^EP\d{3,}$/i.test(text(episode))) throw new Error("parent assignment snapshot episode is malformed");
  if (!exactHash(manifestSha256)) throw new Error("parent assignment manifest SHA is missing or malformed");
  const manifestFile = resolveInside(rootPath, manifestPath, "parent assignment manifest");
  const jobFile = resolveInside(rootPath, jobPath, "parent assignment job");
  if (!fs.existsSync(manifestFile) || sha256File(manifestFile) !== lower(manifestSha256)) throw new Error("parent assignment manifest SHA mismatch");
  if (!fs.existsSync(jobFile)) throw new Error("parent assignment job is missing");
  const manifest = readJson(manifestFile);
  const job = readJson(jobFile);
  if (Number(manifest?.schemaVersion) !== 1 || text(manifest?.episode) !== text(episode) || !exactHash(manifest?.batchHash)) throw new Error("parent assignment manifest identity is invalid");
  if (!currentCandidates || typeof currentCandidates !== "object" || Array.isArray(currentCandidates) || !exactHash(currentCandidates?.batchHash) || !currentCandidates?.items || typeof currentCandidates.items !== "object")
    throw new Error("current candidate batch is malformed");

  const parentResidual = residualProjection(manifest);
  const manifestRelative = relative(rootPath, manifestFile);
  const failureProjection = corroboratingFailureProjection({job, manifest, manifestPath: manifestRelative, parentResidual});
  const provisionalRows = Array.isArray(manifest?.provisionalResults) ? manifest.provisionalResults : [];
  if (!provisionalRows.length) throw new Error("parent assignment manifest has no provisional results");
  const allocationIds = new Set();
  const tupleKeys = new Set();
  const historicalProvisionalEdges = [];
  for (const row of provisionalRows) {
    const allocationId = rowAllocationId(row);
    const candidateId = text(row?.candidateId);
    const evidencePath = text(row?.evidence?.path).replaceAll("\\", "/");
    const evidenceSha256 = lower(row?.evidence?.sha256);
    if (!allocationId || !candidateId || text(row?.selectionState) !== "PROVISIONALLY_SELECTED" || !exactHash(evidenceSha256)) throw new Error("parent assignment provisional row is malformed");
    if (allocationIds.has(allocationId)) throw new Error("parent assignment provisional allocations are not unique");
    allocationIds.add(allocationId);
    if (parentResidual.allocationIds.includes(allocationId)) throw new Error("parent assignment allocation is both provisional and unresolved");
    const evidenceFile = resolveInside(rootPath, evidencePath, "parent assignment evidence");
    if (!fs.existsSync(evidenceFile) || sha256File(evidenceFile) !== evidenceSha256) throw new Error(`parent assignment evidence SHA mismatch for ${allocationId}`);
    const tupleKey = [allocationId, candidateId, evidenceSha256].join("\0");
    if (tupleKeys.has(tupleKey)) throw new Error("parent assignment provisional tuple is duplicated");
    tupleKeys.add(tupleKey);
    historicalProvisionalEdges.push({
      allocationId,
      candidateId,
      selectionState: "PROVISIONALLY_SELECTED",
      evidence: {path: relative(rootPath, evidenceFile), sha256: evidenceSha256},
      providerRoute: row.providerRoute || null,
      idempotencyKey: text(row.idempotencyKey),
    });
  }
  historicalProvisionalEdges.sort((a, b) => a.allocationId.localeCompare(b.allocationId) || a.candidateId.localeCompare(b.candidateId));

  const currentCompatibleEdges = [];
  const driftedDependencies = [];
  const provisionalSelections = {};
  for (const edge of historicalProvisionalEdges) {
    if (historicalExclusionMatches(verifierExclusions, edge)) {
      driftedDependencies.push({allocationId: edge.allocationId, candidateId: edge.candidateId, reason: "parent_dependency_drift", expectedArtifactHash: edge.evidence.sha256, actualArtifactHash: null, dependencyState: "canonical-exclusion"});
      continue;
    }
    const candidates = Array.isArray(currentCandidates.items?.[edge.allocationId]?.candidates) ? currentCandidates.items[edge.allocationId].candidates : [];
    const candidate = candidates.find(row => text(row?.id) === edge.candidateId);
    const currentHash = artifactHash(candidate);
    if (!candidate || currentHash !== edge.evidence.sha256) {
      driftedDependencies.push({
        allocationId: edge.allocationId,
        candidateId: edge.candidateId,
        reason: "parent_dependency_drift",
        expectedArtifactHash: edge.evidence.sha256,
        actualArtifactHash: currentHash || null,
        dependencyState: candidate ? "artifact-hash-drift" : "candidate-missing",
      });
      continue;
    }
    const compatible = {...edge, currentArtifactHash: currentHash};
    currentCompatibleEdges.push(compatible);
    provisionalSelections[edge.allocationId] = {
      pick: edge.candidateId,
      selectionState: "PROVISIONALLY_SELECTED",
      evidence: edge.evidence,
      restoredFromParentSnapshot: true,
    };
  }
  currentCompatibleEdges.sort((a, b) => a.allocationId.localeCompare(b.allocationId));
  driftedDependencies.sort((a, b) => a.allocationId.localeCompare(b.allocationId));

  const residualIds = new Set([...parentResidual.allocationIds, ...driftedDependencies.map(row => row.allocationId)]);
  const unresolvedDetails = Object.fromEntries(parentResidual.rows.map(row => [row.allocationId, {reason: row.queue, detail: "restored from the immutable typed parent residual"}]));
  for (const row of driftedDependencies) unresolvedDetails[row.allocationId] = {reason: "parent_dependency_drift", detail: row.dependencyState};

  const normalizedDeltas = [];
  const seenDelta = new Set();
  for (const input of Array.isArray(deltaEdges) ? deltaEdges : []) {
    const edge = {
      allocationId: rowAllocationId(input),
      candidateId: text(input?.candidateId || input?.selection?.pick),
      artifactHash: lower(input?.artifactHash),
      reviewContract: text(input?.reviewContract),
      sourceWorkId: text(input?.sourceWorkId),
      selection: input?.selection,
    };
    const key = [edge.allocationId, edge.candidateId, edge.artifactHash, edge.reviewContract].join("\0");
    if (seenDelta.has(key)) continue;
    seenDelta.add(key);
    if (!residualIds.has(edge.allocationId)) throw new Error(`parent assignment delta is outside the restored residual: ${edge.allocationId}`);
    const candidate = (currentCandidates.items?.[edge.allocationId]?.candidates || []).find(row => text(row?.id) === edge.candidateId);
    if (!candidate || artifactHash(candidate) !== edge.artifactHash) throw new Error("parent assignment delta candidate/artifact is not current");
    if (exactExclusionMatches(verifierExclusions, edge)) throw new Error("parent assignment delta is canonically excluded");
    normalizedDeltas.push(edge);
  }
  const merged = mergeS15ParentSnapshotDelta({
    provisionalSelections,
    unresolved: [...residualIds],
    unresolvedDetails,
    verifierExclusions,
    selectedEdges: normalizedDeltas,
  });

  const parentAssignmentProjection = {
    episode: text(episode),
    historicalBatchHash: lower(manifest.batchHash),
    manifestSha256: lower(manifestSha256),
    historicalProvisionalEdges,
    parentResidual,
  };
  const parentAssignmentSha256 = s15ExactCanonicalSha256(parentAssignmentProjection);
  const failureHistoryProjectionSha256 = s15ExactCanonicalSha256(failureProjection);
  const snapshot = {
    schemaVersion: S15_PARENT_ASSIGNMENT_SNAPSHOT_SCHEMA_VERSION,
    kind: S15_PARENT_ASSIGNMENT_SNAPSHOT_KIND,
    episode: text(episode),
    stage: "S15",
    historicalBatchHash: lower(manifest.batchHash),
    currentBatchHash: lower(currentCandidates.batchHash),
    parentManifest: {path: manifestRelative, sha256: lower(manifestSha256)},
    failureHistory: {jobPath: relative(rootPath, jobFile), projection: failureProjection, projectionSha256: failureHistoryProjectionSha256},
    parentAssignmentSha256,
    historicalProvisionalEdges,
    parentResidual,
    currentCompatibleEdges,
    driftedDependencies,
    admittedDeltaEdges: merged.admittedEdges.map(row => ({allocationId: row.allocationId, candidateId: row.candidateId, artifactHash: row.artifactHash, reviewContract: row.reviewContract, sourceWorkId: row.sourceWorkId, alreadyPresent: row.alreadyPresent})),
    authority: {selectionState: "PROVISIONALLY_SELECTED", finalAuthority: false, providerCalls: 0, networkRequests: 0, transmissionOpened: false},
  };
  const total = historicalProvisionalEdges.length + parentResidual.total;
  return {
    snapshot,
    sparseProjection: {
      provisionalSelections: merged.provisionalSelections,
      unresolved: merged.unresolved,
      unresolvedDetails: merged.unresolvedDetails,
      coverage: {total, resolved: Object.keys(merged.provisionalSelections).length, unresolved: merged.unresolved.length},
    },
    summary: {
      historicalProvisional: historicalProvisionalEdges.length,
      parentResidual: parentResidual.total,
      currentCompatible: currentCompatibleEdges.length,
      dependencyDrift: driftedDependencies.length,
      admittedDelta: snapshot.admittedDeltaEdges.filter(row => !row.alreadyPresent).length,
      restoredProvisional: Object.keys(merged.provisionalSelections).length,
      unresolved: merged.unresolved.length,
      parentAssignmentSha256,
      providerCalls: 0,
      networkRequests: 0,
      transmissionOpened: false,
    },
  };
}

function verdictRowFromLedgerEntry({entry, candidate, artifactSha256, currentCandidateIds}) {
  const verdict = entry?.verdict;
  const rawSelection = verdict?.selection;
  if (!rawSelection || typeof rawSelection !== "object" || Array.isArray(rawSelection)) return null;
  if (typeof verdict?.passesFloor !== "boolean" || typeof verdict?.passesTolerance !== "boolean" || !Number.isFinite(Number(verdict?.weighted))) return null;
  const selection = {
    ...rawSelection,
    rejected: Array.isArray(rawSelection.rejected) ? rawSelection.rejected.filter(row => currentCandidateIds.has(text(row?.id))) : [],
  };
  const reviewContract = text(verdict?.reviewContract || rawSelection?.authoritativeAuthoredBy?.routeProvenance?.reviewContractSha256 || rawSelection?.authoredBy?.routeProvenance?.reviewContractSha256 || entry?.reviewInputSha256);
  if (!reviewContract) return null;
  return {
    id: text(candidate?.id),
    contentHash: lower(artifactSha256),
    weighted: Number(verdict.weighted),
    passesFloor: verdict.passesFloor,
    passesTolerance: verdict.passesTolerance,
    scorecard: selection.scorecard,
    reason: selection.reason,
    selection,
    authoredBy: entry.authoredBy || selection.authoredBy || null,
    reviewContract,
  };
}

const canonicalResidualReason = queue => queue === "assignmentConflict" ? "global_assignment_conflict" : queue === "evidenceRequired" ? "evidence_required" : "review_not_completed";

// Convert only fully reconstructable, current-byte-compatible parent edges into canonical
// provisional selections. Sparse snapshot identity is never published directly: every emitted row
// must recover a complete ledger selection, pass the current validator, and survive the current
// deterministic assignment graph. Missing payloads remain typed unresolved.
export function reconstructCanonicalS15ParentAssignment({
  snapshot,
  currentCandidates,
  currentSelections,
  lookupVerdictsByContent,
  historyManifestRows = [],
  reviewerRunId,
} = {}) {
  if (!snapshot || snapshot.kind !== S15_PARENT_ASSIGNMENT_SNAPSHOT_KIND || (currentSelections?.episode && snapshot.episode !== currentSelections.episode))
    throw new Error("canonical parent reconstruction snapshot identity is invalid");
  if (lower(snapshot.currentBatchHash) !== lower(currentCandidates?.batchHash) || lower(currentSelections?.batchHash) !== lower(currentCandidates?.batchHash))
    throw new Error("canonical parent reconstruction current batch mismatch");
  if (typeof lookupVerdictsByContent !== "function") throw new Error("canonical parent reconstruction requires a provider-free ledger lookup");
  if (!text(reviewerRunId) || text(reviewerRunId) === text(currentCandidates?.producerRunId)) throw new Error("canonical parent reconstruction requires an independent machine-issued reviewer run");

  const universe = [...new Set([
    ...snapshot.historicalProvisionalEdges.map(row => row.allocationId),
    ...snapshot.parentResidual.allocationIds,
  ])].sort();
  const verdictRows = {};
  const candidateByName = new Map();
  for (const name of universe) candidateByName.set(name, Array.isArray(currentCandidates.items?.[name]?.candidates) ? currentCandidates.items[name].candidates : []);

  for (const edge of snapshot.currentCompatibleEdges) {
    if (historicalExclusionMatches(currentSelections.verifierExclusions, edge)) continue;
    const candidates = candidateByName.get(edge.allocationId) || [];
    const candidate = candidates.find(row => text(row?.id) === edge.candidateId && artifactHash(row) === edge.evidence.sha256);
    if (!candidate) continue;
    const entries = lookupVerdictsByContent({provider: candidate.provider, providerId: candidate.providerId, contentSha256: edge.evidence.sha256, mediaType: candidate.mediaType}) || [];
    const currentIds = new Set(candidates.map(row => text(row?.id)).filter(Boolean));
    for (const entry of entries) {
      const row = verdictRowFromLedgerEntry({entry, candidate, artifactSha256: edge.evidence.sha256, currentCandidateIds: currentIds});
      if (!row) continue;
      const hydrated = hydrateStoredSelectionEvidence({name: edge.allocationId, pick: edge.candidateId, verdictRows: [row]});
      if (!hydrated.ok) continue;
      row.selection = {...hydrated.selection, selectionState: "PROVISIONALLY_SELECTED"};
      const admissibility = assessS15StoredVerdict({verdict: row, candidate, item: currentCandidates.items?.[edge.allocationId], artifactHash: edge.evidence.sha256, selectionOverride: row.selection, selected: true, reviewedCount: 1});
      if (admissibility.admissible !== true) continue;
      verdictRows[edge.allocationId] = [row];
      break;
    }
  }

  for (const edge of snapshot.admittedDeltaEdges) {
    const candidates = candidateByName.get(edge.allocationId) || [];
    const candidate = candidates.find(row => text(row?.id) === edge.candidateId && artifactHash(row) === edge.artifactHash);
    const priorSelection = currentSelections?.assignmentState?.provisionalSelections?.[edge.allocationId];
    const priorRows = Array.isArray(currentSelections?.candidateVerdicts?.[edge.allocationId]) ? currentSelections.candidateVerdicts[edge.allocationId] : [];
    const prior = priorRows.find(row => text(row?.id) === edge.candidateId && lower(row?.contentHash || row?.artifactHash) === edge.artifactHash);
    if (!candidate || !prior || text(priorSelection?.pick) !== edge.candidateId) throw new Error(`canonical parent delta evidence is missing for ${edge.allocationId}/${edge.candidateId}`);
    // A one-candidate exact successor has no comparative losers. Keep the same narrow
    // normalization used by the restore entrypoint when rechecking the admitted delta, and
    // carry it into the canonical provisional projection so the strict validator sees an honest
    // empty comparison list after provider-free reconstruction.
    const selectionForAdmission = priorSelection && typeof priorSelection === "object"
      ? {...priorSelection, rejected: Array.isArray(priorSelection.rejected) ? priorSelection.rejected : []}
      : priorSelection;
    const admissibility = assessS15StoredVerdict({verdict: prior, candidate, item: currentCandidates.items?.[edge.allocationId], artifactHash: edge.artifactHash, selectionOverride: selectionForAdmission, selected: true, reviewedCount: priorRows.length});
    if (admissibility.admissible !== true) throw new Error(`canonical parent delta is no longer admissible for ${edge.allocationId}/${edge.candidateId}`);
    verdictRows[edge.allocationId] = [{...prior, selection: {...selectionForAdmission, selectionState: "PROVISIONALLY_SELECTED"}, reviewContract: edge.reviewContract, sourceWorkId: edge.sourceWorkId}];
  }

  const graph = semanticPassGraph(verdictRows, universe, {verifierExclusions: currentSelections.verifierExclusions, defaultReviewContract: S15_PARENT_ASSIGNMENT_SNAPSHOT_KIND});
  const schedulable = graph.filter(row => row.eligible.length);
  const reservedReuseOwners = buildReservedReuseOwners(historyManifestRows, universe);
  const partial = assignPartial(schedulable, {reservedReuseOwners});
  const provisionalSelections = {};
  for (const chosen of partial.selections || []) {
    const hydrated = hydrateStoredSelectionEvidence({name: chosen.name, pick: chosen.assetId, verdictRows: verdictRows[chosen.name] || []});
    if (!hydrated.ok) throw new Error(`canonical parent reconstruction cannot hydrate ${chosen.name}/${chosen.assetId}: ${hydrated.reason}`);
    provisionalSelections[chosen.name] = {...hydrated.selection, selectionState: "PROVISIONALLY_SELECTED"};
  }
  const unresolved = universe.filter(name => !provisionalSelections[name]);
  const parentQueue = new Map(snapshot.parentResidual.rows.map(row => [row.allocationId, row.queue]));
  const drift = new Map(snapshot.driftedDependencies.map(row => [row.allocationId, row]));
  const graphByName = new Map(graph.map(row => [row.name, row]));
  const unresolvedDetails = Object.fromEntries(unresolved.map(name => {
    if (drift.has(name)) return [name, {reason: "review_not_completed", detail: `parent dependency drift: ${drift.get(name).dependencyState}`}];
    if (parentQueue.has(name)) return [name, {reason: canonicalResidualReason(parentQueue.get(name)), detail: `restored typed parent residual: ${parentQueue.get(name)}`}];
    if ((graphByName.get(name)?.eligible || []).length) return [name, {reason: "global_assignment_conflict", detail: "current deterministic assignment graph could not retain this restored edge"}];
    return [name, {reason: "review_not_completed", detail: "no complete current hash-bound ledger selection payload could be reconstructed provider-free"}];
  }));
  const reviewerModels = [...new Set(Object.values(provisionalSelections).map(row => text((row.authoritativeAuthoredBy || row.authoredBy)?.model)).filter(Boolean))].sort();
  if (!reviewerModels.length) throw new Error("canonical parent reconstruction recovered no attributable reviewer model");
  const mergedVerdicts = {...(currentSelections.candidateVerdicts && typeof currentSelections.candidateVerdicts === "object" ? currentSelections.candidateVerdicts : {})};
  for (const [name, rows] of Object.entries(verdictRows)) {
    const byId = new Map((Array.isArray(mergedVerdicts[name]) ? mergedVerdicts[name] : []).map(row => [`${text(row?.id)}\0${lower(row?.contentHash)}`, row]));
    for (const row of rows) byId.set(`${text(row.id)}\0${lower(row.contentHash)}`, row);
    mergedVerdicts[name] = [...byId.values()];
  }
  return {
    selectionDoc: {
      ...currentSelections,
      batchHash: lower(currentCandidates.batchHash),
      reviewerRole: "independent-media-critic",
      reviewerRunId: text(reviewerRunId),
      candidateProducerRunId: text(currentCandidates.producerRunId),
      reviewerModels,
      candidateVerdicts: mergedVerdicts,
      items: {},
      assignmentState: {
        status: "INCOMPLETE",
        candidateBatchHash: lower(currentCandidates.batchHash),
        finalSelections: 0,
        provisionalSelections,
        unresolved,
        unresolvedDetails,
        coverage: {total: universe.length, resolved: Object.keys(provisionalSelections).length, unresolved: unresolved.length},
        solverStatus: partial.status,
        parentAssignmentSnapshot: {kind: S15_PARENT_ASSIGNMENT_SNAPSHOT_KIND, parentAssignmentSha256: snapshot.parentAssignmentSha256, finalAuthority: false},
        providerFreeReconstruction: {ledgerSelections: Object.keys(verdictRows).length, providerCalls: 0, networkRequests: 0, transmissionOpened: false},
      },
    },
    summary: {universe: universe.length, ledgerSelections: Object.keys(verdictRows).length, provisional: Object.keys(provisionalSelections).length, unresolved: unresolved.length, solverStatus: partial.status, providerCalls: 0, networkRequests: 0, transmissionOpened: false},
  };
}

export function persistS15ParentAssignmentSnapshot({root, snapshotPath, snapshot} = {}) {
  if (!snapshot || snapshot.kind !== S15_PARENT_ASSIGNMENT_SNAPSHOT_KIND || Number(snapshot.schemaVersion) !== S15_PARENT_ASSIGNMENT_SNAPSHOT_SCHEMA_VERSION)
    throw new Error("parent assignment snapshot payload is malformed");
  const file = resolveInside(path.resolve(text(root)), snapshotPath, "parent assignment snapshot");
  const bytes = canonicalBytes(snapshot);
  if (fs.existsSync(file)) {
    const current = fs.readFileSync(file, "utf8");
    if (current !== bytes) throw new Error("parent assignment snapshot path already contains different immutable bytes");
    return {path: relative(path.resolve(root), file), sha256: sha256Bytes(bytes), reused: true};
  }
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, bytes);
  fs.renameSync(temp, file);
  return {path: relative(path.resolve(root), file), sha256: sha256Bytes(bytes), reused: false};
}
