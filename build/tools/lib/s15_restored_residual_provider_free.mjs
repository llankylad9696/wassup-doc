import {assessS15StoredVerdict} from "./s15_exact_review_scope.mjs";
import {isS15VerifierEdgeExcluded} from "./s15_verifier_exclusions.mjs";
import {hydrateStoredSelectionEvidence} from "./terminal_assignment.mjs";
import {mergeS15ExactAssignment, s15ExactParentAssignmentSha256} from "./s15_exact_assignment_merge.mjs";
import {semanticPassGraph} from "./selection_graph.mjs";
import {
  buildReviewAdmissibilityManifest,
  reviewAdmissibilityContractSha256,
} from "./review_contract_identity.mjs";

const SHA256 = /^[a-f0-9]{64}$/i;
const text = value => String(value ?? "").trim();
const lower = value => text(value).toLowerCase();

function fail(message) {
  throw new Error(`s15 restored residual provider-free: ${message}`);
}

function artifactHash(candidate) {
  return lower(candidate?.reviewEvidence?.artifactSha256 || candidate?.artifactHash || candidate?.contentHash || candidate?.fileSha256);
}

function mediaType(candidate, item) {
  return lower(candidate?.mediaType || item?.mediaType || "image") || "image";
}

function capabilityFor(type) {
  return type === "video" ? "temporal-video-review" : "image-semantic";
}

function actionKey(action) {
  return `${text(action?.allocationId)}\0${text(action?.candidateId)}\0${lower(action?.artifactHash)}`;
}

function verdictKey(row) {
  return `${text(row?.id)}\0${lower(row?.contentHash || row?.artifactHash)}\0${text(row?.reviewContract)}\0${text(row?.sourceWorkId)}`;
}

function deterministicBest(rows) {
  return [...rows].sort((a, b) =>
    Number(b?.weighted || 0) - Number(a?.weighted || 0)
    || text(a?.id).localeCompare(text(b?.id))
    || text(a?.reviewContract).localeCompare(text(b?.reviewContract))
    || text(a?.sourceWorkId).localeCompare(text(b?.sourceWorkId))
  )[0] || null;
}

/**
 * Apply one planner-emitted provider-free exact assignment.
 *
 * The caller supplies the already-read plan, current candidate batch and selection checkpoint.
 * This function never discovers candidates, opens a provider route, or widens a frontier. It
 * proves that the action is still present in the sealed plan, reconstructs the exact current
 * semantic verdict from the shared ledger, and uses the canonical exact-assignment merge.
 */
export function applyS15RestoredResidualProviderFree({
  plan,
  candidates,
  selectionDoc,
  episode,
  batchHash,
  action,
  lookupVerdictsByContent,
} = {}) {
  if (!plan || typeof plan !== "object" || Array.isArray(plan)) fail("plan is missing");
  if (plan.kind !== "s15-restored-residual-dispatch-summary-v1" || plan.status !== "read-only-plan" || plan.stage !== "S15" || text(plan.episode) !== text(episode))
    fail("plan is foreign, malformed, or not a read-only S15 plan");
  const expectedBatch = lower(batchHash);
  if (!SHA256.test(expectedBatch) || lower(plan.batchHash) !== expectedBatch) fail("plan batch identity mismatch");
  if (!candidates || typeof candidates !== "object" || Array.isArray(candidates) || lower(candidates.batchHash) !== expectedBatch)
    fail("candidate batch identity mismatch");
  if (!selectionDoc || typeof selectionDoc !== "object" || Array.isArray(selectionDoc) || lower(selectionDoc.batchHash) !== expectedBatch)
    fail("selection checkpoint identity mismatch");
  if (typeof lookupVerdictsByContent !== "function") fail("provider-free ledger lookup is unavailable");

  const requested = {
    kind: text(action?.kind || "deterministic-assignment"),
    allocationId: text(action?.allocationId),
    candidateId: text(action?.candidateId),
    artifactHash: lower(action?.artifactHash),
  };
  if (requested.kind !== "deterministic-assignment" || !requested.allocationId || !requested.candidateId || !SHA256.test(requested.artifactHash))
    fail("exact provider-free action is malformed");
  const planActions = Array.isArray(plan.providerFreeActions) ? plan.providerFreeActions : [];
  const matching = planActions.filter(row => actionKey(row) === actionKey(requested));
  if (matching.length !== 1) fail(matching.length ? "exact provider-free action is ambiguous" : "exact provider-free action is absent from the sealed plan");
  if (planActions.some(row => !text(row?.allocationId) || !text(row?.candidateId) || !SHA256.test(lower(row?.artifactHash))))
    fail("sealed plan contains a malformed provider-free action");

  const item = candidates.items?.[requested.allocationId];
  const candidate = Array.isArray(item?.candidates)
    ? item.candidates.find(row => text(row?.id) === requested.candidateId)
    : null;
  const currentHash = artifactHash(candidate);
  if (!candidate || currentHash !== requested.artifactHash) fail("provider-free action candidate/artifact binding drifted");
  if (candidate.reviewEvidence?.batchHash && lower(candidate.reviewEvidence.batchHash) !== expectedBatch)
    fail("provider-free action candidate belongs to a foreign batch");

  const assignmentState = selectionDoc.assignmentState;
  if (!assignmentState || typeof assignmentState !== "object" || Array.isArray(assignmentState)) fail("selection assignment state is missing");
  const unresolved = new Set(Array.isArray(assignmentState.unresolved) ? assignmentState.unresolved.map(text).filter(Boolean) : []);
  const provisional = assignmentState.provisionalSelections && typeof assignmentState.provisionalSelections === "object" && !Array.isArray(assignmentState.provisionalSelections)
    ? assignmentState.provisionalSelections
    : {};
  const final = selectionDoc.items && typeof selectionDoc.items === "object" && !Array.isArray(selectionDoc.items) ? selectionDoc.items : {};
  const currentPick = text(provisional[requested.allocationId]?.pick || final[requested.allocationId]?.pick);
  if (!unresolved.has(requested.allocationId) && currentPick && currentPick !== requested.candidateId)
    fail("provider-free action conflicts with an existing assignment");
  if (!unresolved.has(requested.allocationId) && !currentPick)
    fail("provider-free action allocation is outside the current unresolved assignment");
  if (isS15VerifierEdgeExcluded(selectionDoc.verifierExclusions, {
    allocationId: requested.allocationId,
    candidateId: requested.candidateId,
    sourceWorkId: text(candidate.sourceWorkId),
    artifactHash: requested.artifactHash,
    reviewContract: text(selectionDoc.reviewContractSha256 || candidate.reviewContract || "media-review-v4"),
  })) fail("provider-free action is canonically verifier-excluded");

  const type = mediaType(candidate, item);
  const capability = capabilityFor(type);
  const reviewContract = text(selectionDoc.reviewContractSha256 || candidate.reviewContract || "media-review-v4");
  const admissibilityManifest = buildReviewAdmissibilityManifest({
    requirements: item,
    candidate,
    mediaType: type,
    capability,
    reviewerCapability: capability,
  });
  const semanticHash = lower(reviewAdmissibilityContractSha256(admissibilityManifest));
  const rawRows = lookupVerdictsByContent({
    allocationId: requested.allocationId,
    provider: candidate.provider,
    providerId: candidate.providerId,
    contentSha256: requested.artifactHash,
    mediaType: type,
  }) || [];
  if (!Array.isArray(rawRows)) fail("provider-free ledger lookup returned a malformed result");

  const hydratedRows = [];
  for (const entry of rawRows) {
    const source = entry?.verdict && typeof entry.verdict === "object" ? entry.verdict : entry;
    const sourceSelection = source?.selection || entry?.selection;
    if (!sourceSelection || text(sourceSelection.pick) !== requested.candidateId) continue;
    const contentHash = lower(source?.contentHash || source?.artifactHash || entry?.contentSha256);
    if (contentHash !== requested.artifactHash) continue;
    const storedAllocationId = text(source?.allocationId || entry?.allocationId || requested.allocationId);
    const storedCandidateId = text(source?.candidateId || source?.id || entry?.candidateId || requested.candidateId);
    const sourceWorkId = text(source?.sourceWorkId || entry?.sourceWorkId || candidate.sourceWorkId);
    const storedSemanticHash = lower(source?.reviewAdmissibilityContractSha256
      || source?.reviewAdmissibilityHash
      || sourceSelection?.reviewAdmissibilityContractSha256
      || entry?.reviewAdmissibilityContractSha256);
    if (storedAllocationId !== requested.allocationId || storedCandidateId !== requested.candidateId || sourceWorkId !== text(candidate.sourceWorkId) || storedSemanticHash !== semanticHash) continue;
    const storedReviewContract = text(source?.reviewContract || sourceSelection?.routeProvenance?.reviewContractSha256 || entry?.reviewContract || candidate.reviewContract || reviewContract);
    const row = {
      ...source,
      id: requested.candidateId,
      allocationId: requested.allocationId,
      candidateId: requested.candidateId,
      sourceWorkId,
      contentHash,
      artifactHash: contentHash,
      reviewContract: storedReviewContract,
      reviewAdmissibilityManifest: admissibilityManifest,
      reviewAdmissibilityContractSha256: semanticHash,
      reviewExecutionManifest: source?.reviewExecutionManifest || sourceSelection?.reviewExecutionManifest || null,
      reviewExecutionContractSha256: lower(source?.reviewExecutionContractSha256 || sourceSelection?.reviewExecutionContractSha256),
      selectionProjectionManifest: source?.selectionProjectionManifest || sourceSelection?.selectionProjectionManifest || null,
      selectionProjectionSha256: lower(source?.selectionProjectionSha256 || sourceSelection?.selectionProjectionSha256),
      authoredBy: source?.authoredBy || entry?.authoredBy || sourceSelection?.authoredBy || null,
      selection: sourceSelection,
      weighted: Number.isFinite(Number(source?.weighted)) ? Number(source.weighted) : 0,
      passesFloor: source?.passesFloor === true,
      passesTolerance: source?.passesTolerance === true,
    };
    const hydrated = hydrateStoredSelectionEvidence({name: requested.allocationId, pick: requested.candidateId, verdictRows: [row]});
    if (!hydrated.ok) continue;
    row.selection = hydrated.selection;
    const admissibility = assessS15StoredVerdict({
      verdict: row,
      candidate,
      item,
      artifactHash: requested.artifactHash,
      selectionOverride: hydrated.selection,
      selected: true,
      reviewedCount: 1,
    });
    if (admissibility.admissible === true && (row.passesFloor || row.passesTolerance)) hydratedRows.push(row);
  }
  const deduped = [...new Map(hydratedRows.map(row => [verdictKey(row), row])).values()];
  const chosen = deterministicBest(deduped);
  if (!chosen) fail("provider-free action has no exact current admissible ledger verdict");
  const graph = semanticPassGraph({[requested.allocationId]: [chosen]}, [requested.allocationId], {
    verifierExclusions: selectionDoc.verifierExclusions,
    defaultReviewContract: reviewContract,
  });
  if (!graph[0]?.eligible?.some(edge => edge.id === requested.candidateId && lower(edge.contentHash) === requested.artifactHash))
    fail("provider-free action verdict was not accepted by the semantic graph");

  const beforeResidual = unresolved.size;
  const parentAssignmentSha = s15ExactParentAssignmentSha256(selectionDoc);
  const merged = mergeS15ExactAssignment({
    parentSelectionDoc: selectionDoc,
    currentSelectionDoc: selectionDoc,
    expectedParentAssignmentSha256: parentAssignmentSha,
    batchHash: expectedBatch,
    selectedEdges: [{
      allocationId: requested.allocationId,
      candidateId: requested.candidateId,
      artifactHash: requested.artifactHash,
      reviewContract,
      sourceWorkId: text(candidate.sourceWorkId),
      selection: chosen.selection,
    }],
  });
  const currentVerdicts = Array.isArray(selectionDoc.candidateVerdicts?.[requested.allocationId])
    ? selectionDoc.candidateVerdicts[requested.allocationId]
    : [];
  const mergedVerdicts = [...currentVerdicts.filter(row => verdictKey(row) !== verdictKey(chosen)), chosen]
    .sort((a, b) => verdictKey(a).localeCompare(verdictKey(b)));
  merged.selectionDoc.candidateVerdicts = {
    ...(selectionDoc.candidateVerdicts && typeof selectionDoc.candidateVerdicts === "object" && !Array.isArray(selectionDoc.candidateVerdicts) ? selectionDoc.candidateVerdicts : {}),
    [requested.allocationId]: mergedVerdicts,
  };
  return {
    selectionDoc: merged.selectionDoc,
    action: {
      kind: requested.kind,
      allocationId: requested.allocationId,
      candidateId: requested.candidateId,
      artifactHash: requested.artifactHash,
      sourceWorkId: text(candidate.sourceWorkId),
      reviewContract,
      reviewAdmissibilityContractSha256: semanticHash,
      provider: text(candidate.provider),
      providerId: text(candidate.providerId),
      capability,
      modality: type === "video" ? "video" : "image",
    },
    residualBefore: beforeResidual,
    residualAfter: merged.selectionDoc.assignmentState.unresolved.length,
    idempotent: merged.admittedEdges.every(edge => edge.alreadyPresent) && JSON.stringify(selectionDoc.candidateVerdicts?.[requested.allocationId] || []) === JSON.stringify(mergedVerdicts),
    admittedEdges: merged.admittedEdges.map(edge => ({
      allocationId: edge.allocationId,
      candidateId: edge.candidateId,
      artifactHash: edge.artifactHash,
      reviewContract: edge.reviewContract,
      sourceWorkId: edge.sourceWorkId,
      alreadyPresent: edge.alreadyPresent === true,
    })),
    providerCalls: 0,
    networkRequests: 0,
    transmissionOpened: false,
    adaptiveWidening: false,
    broadReplayForbidden: true,
  };
}
