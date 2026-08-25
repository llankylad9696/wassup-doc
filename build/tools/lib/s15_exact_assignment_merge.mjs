import crypto from "node:crypto";

// Keep the parent-assignment identity deliberately small and deterministic. Candidate verdicts
// are expected to grow during an exact continuation; final/provisional selections, their typed
// assignment state, and canonical verifier exclusions are the durable parent projection that may
// not be replaced by the continuation's frontier-only result.
function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonicalize(value[key])]));
  return value;
}

export function s15ExactParentAssignmentProjection(selectionDoc = {}) {
  return {
    items: selectionDoc?.items && typeof selectionDoc.items === "object" && !Array.isArray(selectionDoc.items) ? selectionDoc.items : {},
    assignmentState: selectionDoc?.assignmentState && typeof selectionDoc.assignmentState === "object" && !Array.isArray(selectionDoc.assignmentState) ? selectionDoc.assignmentState : {},
    verifierExclusions: selectionDoc?.verifierExclusions && typeof selectionDoc.verifierExclusions === "object" && !Array.isArray(selectionDoc.verifierExclusions)
      ? selectionDoc.verifierExclusions
      : {entries: []},
  };
}

export function s15ExactParentAssignmentSha256(selectionDoc = {}) {
  return crypto.createHash("sha256").update(JSON.stringify(canonicalize(s15ExactParentAssignmentProjection(selectionDoc)))).digest("hex");
}

export function s15ExactCanonicalSha256(value) {
  return crypto.createHash("sha256").update(JSON.stringify(canonicalize(value))).digest("hex");
}

const exactHash = value => /^[a-f0-9]{64}$/i.test(String(value || ""));
const text = value => String(value || "").trim();
const lower = value => text(value).toLowerCase();

function edgeKey(edge = {}) {
  return [text(edge.allocationId), text(edge.candidateId), lower(edge.artifactHash), text(edge.reviewContract || "media-review-v4")].join("\0");
}

function exclusionMatches(edge, exclusions = {}) {
  const rows = Array.isArray(exclusions?.entries) ? exclusions.entries : [];
  return rows.some(row => lower(row?.status || "active") === "active" &&
    text(row?.allocationId || row?.name) === text(edge.allocationId) &&
    text(row?.candidateId) === text(edge.candidateId) &&
    (!row?.artifactHash || lower(row.artifactHash) === lower(edge.artifactHash)) &&
    (!row?.reviewContract || text(row.reviewContract) === text(edge.reviewContract || "media-review-v4")));
}

// A restored parent snapshot carries only durable provisional assignment identity.  A current
// exact edge may reduce that historical residual, but it may not rewrite a restored winner or
// introduce work outside the parent's typed unresolved set.
export function mergeS15ParentSnapshotDelta({
  provisionalSelections = {},
  unresolved = [],
  unresolvedDetails = {},
  verifierExclusions = {entries: []},
  selectedEdges = [],
} = {}) {
  const mergedProvisional = {...provisionalSelections};
  const mergedUnresolved = new Set((Array.isArray(unresolved) ? unresolved : []).map(text).filter(Boolean));
  const mergedDetails = {...(unresolvedDetails && typeof unresolvedDetails === "object" && !Array.isArray(unresolvedDetails) ? unresolvedDetails : {})};
  const admittedEdges = [];
  const seen = new Set();
  const allocationTuples = new Map();

  for (const input of Array.isArray(selectedEdges) ? selectedEdges : []) {
    const edge = {
      allocationId: text(input?.allocationId),
      candidateId: text(input?.candidateId || input?.selection?.pick),
      artifactHash: lower(input?.artifactHash),
      reviewContract: text(input?.reviewContract),
      sourceWorkId: text(input?.sourceWorkId),
      selection: input?.selection,
    };
    if (!edge.allocationId || !edge.candidateId || !exactHash(edge.artifactHash) || !edge.reviewContract || !edge.selection || typeof edge.selection !== "object" || Array.isArray(edge.selection))
      throw new Error("parent snapshot delta edge is malformed");
    if (text(edge.selection.pick) !== edge.candidateId) throw new Error("parent snapshot delta pick is not tuple-bound");
    const key = edgeKey(edge);
    const priorTuple = allocationTuples.get(edge.allocationId);
    if (priorTuple && priorTuple !== key) throw new Error(`parent snapshot delta contains conflicting edges for ${edge.allocationId}`);
    allocationTuples.set(edge.allocationId, key);
    if (seen.has(key)) continue;
    seen.add(key);
    if (exclusionMatches(edge, verifierExclusions)) throw new Error("parent snapshot delta edge is canonically excluded");

    const prior = mergedProvisional[edge.allocationId];
    if (prior) {
      if (text(prior.pick) !== edge.candidateId) throw new Error(`parent snapshot delta overlaps restored provisional selection for ${edge.allocationId}`);
      admittedEdges.push({...edge, selection: prior, alreadyPresent: true});
      continue;
    }
    if (!mergedUnresolved.has(edge.allocationId)) throw new Error(`parent snapshot delta allocation is outside the parent unresolved set: ${edge.allocationId}`);
    mergedProvisional[edge.allocationId] = {...edge.selection, selectionState: "PROVISIONALLY_SELECTED"};
    mergedUnresolved.delete(edge.allocationId);
    delete mergedDetails[edge.allocationId];
    admittedEdges.push({...edge, selection: mergedProvisional[edge.allocationId], alreadyPresent: false});
  }

  return {
    provisionalSelections: mergedProvisional,
    unresolved: [...mergedUnresolved].sort(),
    unresolvedDetails: mergedDetails,
    admittedEdges,
  };
}

/**
 * Merge selected exact-frontier edges into the durable parent assignment.
 *
 * This helper is intentionally pure and provider-free. It never solves, widens, or reconstructs
 * the parent graph. The caller supplies only edges selected by the exact sealed frontier solver;
 * all unrelated final/provisional rows, unresolved details, and verifier exclusions survive byte
 * for byte. A parent assignment hash is mandatory for an exact continuation so a stale/foreign
 * checkpoint cannot be silently hydrated.
 */
export function mergeS15ExactAssignment({
  parentSelectionDoc,
  currentSelectionDoc,
  expectedParentAssignmentSha256,
  batchHash,
  selectedEdges = [],
} = {}) {
  if (!parentSelectionDoc || typeof parentSelectionDoc !== "object" || Array.isArray(parentSelectionDoc))
    throw new Error("exact successor parent assignment is missing");
  if (!currentSelectionDoc || typeof currentSelectionDoc !== "object" || Array.isArray(currentSelectionDoc))
    throw new Error("exact successor current selection document is missing");
  if (!exactHash(expectedParentAssignmentSha256)) throw new Error("exact successor parent assignment hash is missing or malformed");
  const expected = lower(expectedParentAssignmentSha256);
  const actual = s15ExactParentAssignmentSha256(parentSelectionDoc);
  if (actual !== expected) throw new Error("exact successor parent assignment hash mismatch");
  const expectedBatch = lower(batchHash);
  if (!exactHash(expectedBatch)) throw new Error("exact successor parent assignment batch hash is missing or malformed");
  if (lower(parentSelectionDoc.batchHash) !== expectedBatch || lower(currentSelectionDoc.batchHash) !== expectedBatch)
    throw new Error("exact successor parent assignment batch identity mismatch");

  const parentState = parentSelectionDoc.assignmentState;
  if (!parentState || typeof parentState !== "object" || Array.isArray(parentState)) throw new Error("exact successor parent assignment state is missing");
  const parentItems = parentSelectionDoc.items && typeof parentSelectionDoc.items === "object" && !Array.isArray(parentSelectionDoc.items) ? parentSelectionDoc.items : {};
  const parentProvisional = parentState.provisionalSelections && typeof parentState.provisionalSelections === "object" && !Array.isArray(parentState.provisionalSelections)
    ? parentState.provisionalSelections
    : {};
  const parentUnresolved = Array.isArray(parentState.unresolved) ? parentState.unresolved.map(text).filter(Boolean) : [];
  const parentExclusions = parentSelectionDoc.verifierExclusions && typeof parentSelectionDoc.verifierExclusions === "object" && !Array.isArray(parentSelectionDoc.verifierExclusions)
    ? parentSelectionDoc.verifierExclusions
    : {entries: []};
  const mergedItems = {...parentItems};
  const mergedProvisional = {...parentProvisional};
  const mergedUnresolved = new Set(parentUnresolved);
  const mergedDetails = {...(parentState.unresolvedDetails && typeof parentState.unresolvedDetails === "object" ? parentState.unresolvedDetails : {})};
  const admittedEdges = [];
  const seen = new Set();

  for (const input of Array.isArray(selectedEdges) ? selectedEdges : []) {
    const edge = {
      allocationId: text(input?.allocationId),
      candidateId: text(input?.candidateId || input?.selection?.pick),
      artifactHash: lower(input?.artifactHash),
      reviewContract: text(input?.reviewContract || "media-review-v4"),
      sourceWorkId: text(input?.sourceWorkId),
      selection: input?.selection,
    };
    if (!edge.allocationId || !edge.candidateId || !exactHash(edge.artifactHash) || !edge.reviewContract || !edge.selection || typeof edge.selection !== "object" || Array.isArray(edge.selection))
      throw new Error("exact successor selected edge is malformed");
    if (text(edge.selection.pick) !== edge.candidateId) throw new Error("exact successor selected edge pick is not hash-bound");
    const key = edgeKey(edge);
    if (seen.has(key)) continue;
    seen.add(key);
    if (exclusionMatches(edge, parentExclusions)) throw new Error("exact successor selected edge is canonically excluded");
    const parentFinal = mergedItems[edge.allocationId];
    if (parentFinal && text(parentFinal.pick) !== edge.candidateId)
      throw new Error(`exact successor edge overlaps parent final selection for ${edge.allocationId}`);
    const prior = mergedProvisional[edge.allocationId];
    if (prior && text(prior.pick) !== edge.candidateId) throw new Error(`exact successor parent provisional selection conflicts for ${edge.allocationId}`);
    if (prior && text(prior.pick) === edge.candidateId) {
      admittedEdges.push({...edge, selection: prior, alreadyPresent: true});
      continue;
    }
    if (!mergedUnresolved.has(edge.allocationId)) throw new Error(`exact successor admitted allocation is outside the parent unresolved set: ${edge.allocationId}`);
    mergedProvisional[edge.allocationId] = {...edge.selection, selectionState: "PROVISIONALLY_SELECTED"};
    mergedUnresolved.delete(edge.allocationId);
    delete mergedDetails[edge.allocationId];
    admittedEdges.push({...edge, selection: mergedProvisional[edge.allocationId]});
  }

  const parentTotal = Number(parentState.coverage?.total);
  const total = Number.isFinite(parentTotal) ? parentTotal : Math.max(Object.keys(mergedItems).length + mergedUnresolved.size + Object.keys(mergedProvisional).length, 0);
  const resolved = new Set([...Object.keys(mergedItems), ...Object.keys(mergedProvisional)]);
  const mergedState = {
    ...parentState,
    // An exact continuation is a provisional checkpoint. It may reduce the residual but cannot
    // promote the whole episode to FINAL_SELECTED or authorize S16 by itself.
    status: parentState.status === "COMPLETE" && mergedUnresolved.size === 0 ? "COMPLETE" : "INCOMPLETE",
    candidateBatchHash: batchHash,
    finalSelections: parentState.status === "COMPLETE" && mergedUnresolved.size === 0 ? Object.keys(mergedItems).length : Number(parentState.finalSelections || 0),
    provisionalSelections: mergedProvisional,
    unresolved: [...mergedUnresolved].sort(),
    unresolvedDetails: mergedDetails,
    coverage: {total, resolved: resolved.size, unresolved: mergedUnresolved.size},
    updatedAt: parentState.updatedAt,
  };
  return {
    selectionDoc: {
      ...currentSelectionDoc,
      items: mergedItems,
      assignmentState: mergedState,
      verifierExclusions: parentExclusions,
    },
    admittedEdges,
    parentAssignmentSha256: actual,
  };
}
