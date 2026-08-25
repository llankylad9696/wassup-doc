import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import {mergeS15ParentSnapshotDelta, s15ExactCanonicalSha256} from "./s15_exact_assignment_merge.mjs";

export const S15_PARENT_ASSIGNMENT_SNAPSHOT_SCHEMA_VERSION = 1;
export const S15_PARENT_ASSIGNMENT_SNAPSHOT_KIND = "s15-parent-assignment-snapshot-v1";

const exactHash = value => /^[a-f0-9]{64}$/i.test(String(value || ""));
const text = value => String(value || "").trim();
const lower = value => text(value).toLowerCase();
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
  const file = path.resolve(rootPath, text(relativePath));
  if (!text(relativePath) || (file !== rootPath && !file.startsWith(`${rootPath}${path.sep}`))) throw new Error(`${label} path is foreign`);
  return file;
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
    rowAllocationId(row) === edge.allocationId &&
    text(row?.candidateId) === edge.candidateId &&
    (!row?.artifactHash || lower(row.artifactHash) === edge.artifactHash) &&
    (!row?.reviewContract || text(row.reviewContract) === edge.reviewContract)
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
  const selectionDoc = {
    schemaVersion: 1,
    batchHash: lower(currentCandidates.batchHash),
    reviewerRole: "independent-media-critic",
    items: {},
    verifierExclusions,
    assignmentState: {
      status: "INCOMPLETE",
      candidateBatchHash: lower(currentCandidates.batchHash),
      finalSelections: 0,
      provisionalSelections: merged.provisionalSelections,
      unresolved: merged.unresolved,
      unresolvedDetails: merged.unresolvedDetails,
      coverage: {total, resolved: Object.keys(merged.provisionalSelections).length, unresolved: merged.unresolved.length},
      solverStatus: "PARENT_ASSIGNMENT_SNAPSHOT_RESTORED",
      parentAssignmentSnapshot: {kind: S15_PARENT_ASSIGNMENT_SNAPSHOT_KIND, parentAssignmentSha256, finalAuthority: false},
    },
  };
  return {
    snapshot,
    selectionDoc,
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
