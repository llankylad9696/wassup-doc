import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import {assignGlobally, assignPartial, buildReservedReuseOwners, semanticPassGraph} from "./selection_graph.mjs";
import {sealS15MissingReviewScope, assessS15StoredVerdict, s15ReviewUnitKey} from "./s15_exact_review_scope.mjs";
import {isS15VerifierEdgeExcluded} from "./s15_verifier_exclusions.mjs";
import {CANDIDATE_STATE, planExpansion} from "./review_frontier.mjs";
import {hydrateStoredSelectionEvidence} from "./terminal_assignment.mjs";
import {
  buildReviewAdmissibilityManifest,
  buildReviewExecutionManifest,
  buildSelectionProjectionManifest,
  executionContractSha256,
  reviewAdmissibilityContractSha256,
  resolveReviewContractIdentity,
  selectionProjectionSha256,
} from "./review_contract_identity.mjs";

export const S15_RESTORED_RESIDUAL_PLAN_KIND = "s15-restored-residual-plan-v1";
export const S15_RESTORED_RESIDUAL_SUMMARY_KIND = "s15-restored-residual-dispatch-summary-v1";

const SHA256 = /^[a-f0-9]{64}$/i;
const text = value => String(value ?? "").trim();
const lower = value => text(value).toLowerCase();
const clone = value => value == null ? value : JSON.parse(JSON.stringify(value));
const stable = value => {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
};
const sha256 = value => crypto.createHash("sha256").update(typeof value === "string" ? value : stable(value)).digest("hex");
const canonical = value => JSON.parse(stable(value));

function fail(message) { throw new Error(`s15 restored residual plan: ${message}`); }
function artifactHash(candidate) {
  return lower(candidate?.reviewEvidence?.artifactSha256 || candidate?.artifactHash || candidate?.contentHash || candidate?.fileSha256);
}
function edgeHash(edge) { return lower(edge?.evidence?.sha256 || edge?.currentArtifactHash || edge?.artifactHash); }
function candidateRows(item) { return Array.isArray(item?.candidates) ? item.candidates : []; }
function allocationId(row) { return text(row?.allocationId || row?.name); }
function mediaType(candidate, item) { return lower(candidate?.mediaType || item?.mediaType || "image") || "image"; }
function capabilityFor(type) { return type === "video" ? "temporal-video-review" : "image-semantic"; }
function modalityFor(type) { return type === "video" ? "video" : "image"; }

// The planner and sealed producer consume the same canonical semantic projection.  The
// execution/projection manifests are deliberately separate audit identities: route rotation,
// recovery restarts, or planner checkpoints may change them without making semantic evidence
// admissible (or inadmissible) by themselves.
function reviewIdentityFor({episode, batchHash, allocationId, candidate, item, reviewContract} = {}) {
  const type = mediaType(candidate, item);
  const capability = capabilityFor(type);
  const reviewAdmissibilityManifest = buildReviewAdmissibilityManifest({
    requirements: item,
    candidate,
    mediaType: type,
    capability,
    reviewerCapability: capability,
  });
  const reviewAdmissibilityContractSha256Value = reviewAdmissibilityContractSha256(reviewAdmissibilityManifest);
  const reviewExecutionManifest = buildReviewExecutionManifest({
    execution: {
      episode: text(episode),
      stage: "S15",
      allocationId: text(allocationId),
      candidateId: text(candidate?.id),
      artifactHash: artifactHash(candidate),
    },
    route: {},
    recovery: {recoveryId: "", frontierDigest: ""},
  });
  const reviewExecutionContractSha256Value = executionContractSha256(reviewExecutionManifest);
  const selectionProjectionManifest = buildSelectionProjectionManifest({
    selection: {
      allocationId: text(allocationId),
      candidateId: text(candidate?.id),
      artifactHash: artifactHash(candidate),
    },
    assignment: {batchHash: lower(batchHash)},
    planner: {reviewContract: text(reviewContract)},
  });
  const selectionProjectionSha256Value = selectionProjectionSha256(selectionProjectionManifest);
  return {
    reviewAdmissibilityManifest,
    reviewAdmissibilityContractSha256: reviewAdmissibilityContractSha256Value,
    reviewExecutionManifest,
    reviewExecutionContractSha256: reviewExecutionContractSha256Value,
    selectionProjectionManifest,
    selectionProjectionSha256: selectionProjectionSha256Value,
    capability,
    modality: modalityFor(type),
  };
}

function canonicalSelectionEqual(a, b) { return stable(a) === stable(b); }
function comparableSelection(selection, baseline) {
  const current = clone(selection) || {};
  if (baseline && typeof baseline === "object" && !Array.isArray(baseline)) {
    if (!Object.prototype.hasOwnProperty.call(baseline, "reviewTier")) delete current.reviewTier;
    // PROVISIONALLY_SELECTED is planner projection metadata, not review evidence.  A
    // canonical verdict may intentionally omit it; compare only the shared semantic fields.
    if (!Object.prototype.hasOwnProperty.call(baseline, "selectionState")) delete current.selectionState;
  }
  return current;
}
function episodeOrder(candidates) {
  return Object.keys(candidates?.items || {});
}
function episodePositions(candidates) {
  return new Map(episodeOrder(candidates).map((name, index) => [name, index]));
}

function validateIdentity({snapshot, candidates, selections}) {
  if (!snapshot || snapshot.kind !== "s15-parent-assignment-snapshot-v1" || Number(snapshot.schemaVersion) !== 1) fail("snapshot schema/kind mismatch");
  if (!candidates || typeof candidates !== "object" || !SHA256.test(text(candidates.batchHash))) fail("candidate batch is malformed");
  if (!selections || typeof selections !== "object" || !selections.assignmentState || typeof selections.assignmentState !== "object") fail("selection checkpoint is malformed");
  const episode = text(snapshot.episode);
  if (!episode || (text(candidates.episode) && text(candidates.episode) !== episode) || (text(selections.episode) && text(selections.episode) !== episode)) fail("episode mismatch");
  const batch = lower(candidates.batchHash);
  if (lower(snapshot.currentBatchHash) !== batch || (selections.batchHash && lower(selections.batchHash) !== batch) || (selections.assignmentState.candidateBatchHash && lower(selections.assignmentState.candidateBatchHash) !== batch)) fail("batch mismatch");
  if (!snapshot.parentResidual || !Array.isArray(snapshot.parentResidual.allocationIds)) fail("snapshot residual projection is missing");
  if (!Array.isArray(selections.assignmentState.unresolved)) fail("selection unresolved projection is missing");
  return {episode, batch};
}

function normalizeExclusions(selections) {
  return selections?.verifierExclusions || {entries: []};
}

function edgeMapForSnapshot(snapshot) {
  const rows = [...(Array.isArray(snapshot.currentCompatibleEdges) ? snapshot.currentCompatibleEdges : []), ...(Array.isArray(snapshot.admittedDeltaEdges) ? snapshot.admittedDeltaEdges : [])];
  const map = new Map();
  for (const edge of rows) {
    const name = allocationId(edge);
    const candidateId = text(edge?.candidateId);
    const hash = edgeHash(edge);
    if (!name || !candidateId || !SHA256.test(hash)) fail("snapshot provisional edge is malformed");
    if (map.has(name)) fail(`snapshot provisional allocation is duplicated: ${name}`);
    map.set(name, {...edge, allocationId: name, candidateId, artifactHash: hash});
  }
  return map;
}

function reviewContractFor(verdict, selection, candidate, selections) {
  return text(verdict?.reviewContract || selection?.authoritativeAuthoredBy?.routeProvenance?.reviewContractSha256 || selection?.authoredBy?.routeProvenance?.reviewContractSha256 || candidate?.reviewContract || selections?.reviewContractSha256 || "media-review-v4");
}

function findVerdict(rows, candidateId, hash) {
  return (Array.isArray(rows) ? rows : []).find(row => text(row?.id) === text(candidateId) && lower(row?.contentHash || row?.artifactHash) === lower(hash));
}

function lockRestoredWinners({snapshot, candidates, selections, exclusions}) {
  const edges = edgeMapForSnapshot(snapshot);
  const provisional = selections.assignmentState.provisionalSelections || {};
  const unresolved = new Set(selections.assignmentState.unresolved.map(text));
  const locked = [];
  for (const [name, selection] of Object.entries(provisional)) {
    if (!name || unresolved.has(name)) fail(`provisional winner overlaps unresolved allocation: ${name}`);
    if (text(selection?.selectionState) !== "PROVISIONALLY_SELECTED" || !text(selection?.pick)) fail(`provisional winner is not fully typed: ${name}`);
    const edge = edges.get(name);
    if (!edge || edge.candidateId !== text(selection.pick)) fail(`provisional winner is absent from snapshot: ${name}`);
    const item = candidates.items?.[name];
    const candidate = candidateRows(item).find(row => text(row?.id) === text(selection.pick));
    const hash = artifactHash(candidate);
    if (!candidate || !SHA256.test(hash) || hash !== edge.artifactHash) fail(`provisional winner artifact drift: ${name}`);
    const verdict = findVerdict(selections.candidateVerdicts?.[name], selection.pick, hash);
    if (!verdict || !verdict.selection || !canonicalSelectionEqual(verdict.selection, comparableSelection(selection, verdict.selection))) fail(`provisional winner stored selection mismatch: ${name}`);
    const reviewContract = reviewContractFor(verdict, selection, candidate, selections);
    if (!reviewContract) fail(`provisional winner review contract is missing: ${name}`);
    if (isS15VerifierEdgeExcluded(exclusions, {allocationId: name, candidateId: selection.pick, sourceWorkId: verdict.sourceWorkId || "", artifactHash: hash, reviewContract})) fail(`provisional winner is actively verifier-excluded: ${name}`);
    const admissibility = assessS15StoredVerdict({verdict: {...verdict, reviewContract}, candidate, item, artifactHash: hash, selectionOverride: selection, selected: true, reviewedCount: Array.isArray(selections.candidateVerdicts?.[name]) ? selections.candidateVerdicts[name].length : 1});
    if (admissibility.admissible !== true) fail(`provisional winner selection is inadmissible: ${name}`);
    locked.push({allocationId: name, candidateId: selection.pick, artifactHash: hash, reviewContract, mediaType: mediaType(candidate, item), selection: clone(selection), candidate: clone(candidate)});
  }
  locked.sort((a, b) => a.allocationId.localeCompare(b.allocationId));
  return {locked, edges, unresolved};
}

function lookupVerdictRows({episode, batchHash, allocation, candidate, item, selections, lookupVerdictsByContent, cache}) {
  const hash = artifactHash(candidate);
  if (!SHA256.test(hash)) return [];
  const reviewContract = text(selections?.reviewContractSha256 || candidate?.reviewContract || "media-review-v4");
  const identity = reviewIdentityFor({episode, batchHash, allocationId: allocation, candidate, item, reviewContract});
  const key = `${text(candidate?.provider)}\0${text(candidate?.providerId)}\0${hash}\0${mediaType(candidate, item)}`;
  let raw = cache.get(key);
  if (!raw) {
    raw = lookupVerdictsByContent({allocationId: allocation, provider: candidate?.provider, providerId: candidate?.providerId, contentSha256: hash, mediaType: mediaType(candidate, item)}) || [];
    if (!Array.isArray(raw)) raw = [];
    cache.set(key, raw);
  }
  const rows = [];
  for (const entry of raw) {
    const source = entry?.verdict && typeof entry.verdict === "object" ? entry.verdict : entry;
    const selection = source?.selection || entry?.selection;
    if (!selection || text(selection.pick) !== text(candidate.id)) continue;
    const contentHash = lower(source?.contentHash || source?.artifactHash || entry?.contentSha256 || hash);
    if (contentHash !== hash) continue;
    const storedReviewContract = reviewContractFor(source, selection, candidate, selections);
    const storedSourceWorkId = text(source?.sourceWorkId || entry?.sourceWorkId || candidate?.sourceWorkId);
    const storedAllocationId = text(source?.allocationId || entry?.allocationId || allocation);
    const storedCandidateId = text(source?.candidateId || source?.id || entry?.candidateId || candidate.id);
    const storedSemanticHash = lower(source?.reviewAdmissibilityContractSha256
      || source?.reviewAdmissibilityHash
      || selection?.reviewAdmissibilityContractSha256
      || selection?.routeProvenance?.reviewAdmissibilityContractSha256
      || entry?.reviewAdmissibilityContractSha256);
    // Stable semantic evidence is admissible only when the current semantic contract and all
    // exact lineage coordinates agree.  Runtime/recovery/projection identities remain audit data;
    // they are intentionally not compared here.  A known legacy full-contract row is typed and
    // rejected rather than silently rebound to the new semantic identity.
    const lineageMatches = storedAllocationId === text(allocation)
      && storedCandidateId === text(candidate.id)
      && storedSourceWorkId === text(candidate?.sourceWorkId);
    if (!lineageMatches) continue;
    if (storedSemanticHash !== lower(identity.reviewAdmissibilityContractSha256)) {
      const legacyResolution = resolveReviewContractIdentity({
        storedContract: storedReviewContract,
        storedAdmissibilityContractSha256: storedSemanticHash,
        currentAdmissibilityContractSha256: identity.reviewAdmissibilityContractSha256,
        currentManifest: identity.reviewAdmissibilityManifest,
      });
      // Keep the rejection typed for diagnostics, but never let a missing/legacy proof hide the
      // exact unit or mutate the provider-free graph.
      if (!legacyResolution.ok || legacyResolution.legacy !== true) continue;
    }
    const storedManifest = source?.reviewAdmissibilityManifest
      || source?.reviewAdmissibility?.manifest
      || selection?.reviewAdmissibilityManifest
      || entry?.reviewAdmissibilityManifest;
    if (storedManifest && reviewAdmissibilityContractSha256(storedManifest) !== lower(identity.reviewAdmissibilityContractSha256)) continue;
    const hydratedRow = {
      ...source,
      id: text(source?.id || candidate.id),
      contentHash,
      artifactHash: contentHash,
      weighted: Number.isFinite(Number(source?.weighted)) ? Number(source.weighted) : 0,
      passesFloor: source?.passesFloor === true,
      passesTolerance: source?.passesTolerance === true,
      selection: clone(selection),
      reviewContract: storedReviewContract,
      reviewAdmissibilityManifest: identity.reviewAdmissibilityManifest,
      reviewAdmissibilityContractSha256: storedSemanticHash || identity.reviewAdmissibilityContractSha256,
      reviewExecutionManifest: source?.reviewExecutionManifest || selection?.reviewExecutionManifest || null,
      reviewExecutionContractSha256: lower(source?.reviewExecutionContractSha256 || selection?.reviewExecutionContractSha256),
      selectionProjectionManifest: source?.selectionProjectionManifest || selection?.selectionProjectionManifest || null,
      selectionProjectionSha256: lower(source?.selectionProjectionSha256 || selection?.selectionProjectionSha256),
      authoredBy: source?.authoredBy || entry?.authoredBy || selection?.authoredBy || null,
      allocationId: storedAllocationId,
      candidateId: storedCandidateId,
      sourceWorkId: storedSourceWorkId,
    };
    if (!storedReviewContract) continue;
    const hydrated = hydrateStoredSelectionEvidence({name: allocation, pick: candidate.id, verdictRows: [hydratedRow]});
    if (!hydrated.ok) continue;
    hydratedRow.selection = hydrated.selection;
    const admissibility = assessS15StoredVerdict({
      verdict: hydratedRow,
      candidate,
      item,
      artifactHash: hash,
      selectionOverride: hydrated.selection,
      selected: true,
      reviewedCount: 1,
    });
    if (admissibility.admissible !== true) continue;
    rows.push(hydratedRow);
  }
  const seen = new Set();
  return rows.filter(row => { const key = `${row.id}\0${row.contentHash}\0${row.reviewContract}\0${row.sourceWorkId}`; if (seen.has(key)) return false; seen.add(key); return true; });
}

function addLockedOwners(historyManifestRows, locked, positions) {
  const rows = Array.isArray(historyManifestRows) ? historyManifestRows : Array.isArray(historyManifestRows?.assets) ? historyManifestRows.assets : [];
  const owners = buildReservedReuseOwners([...rows, ...locked.map(row => ({name: row.allocationId, candidateId: row.candidateId, fileSha256: row.artifactHash}))], []);
  const byName = new Map(locked.map(row => [row.allocationId, positions.get(row.allocationId)]).filter(([, position]) => Number.isFinite(position)));
  for (const row of locked) {
    const position = byName.get(row.allocationId);
    if (!Number.isInteger(position)) fail(`locked winner lacks full episode position: ${row.allocationId}`);
    for (const map of [owners.candidateIds, owners.contentHashes]) {
      const key = map === owners.candidateIds ? row.candidateId : row.artifactHash;
      const values = map.get(key) || [];
      const index = values.findIndex(value => value === row.allocationId);
      if (index >= 0) values[index] = {name: row.allocationId, position};
      else values.push({name: row.allocationId, position});
      map.set(key, values);
    }
  }
  return owners;
}

function buildSummary({episode, batchHash, planIdentity, admissibleEvidenceDigest, units, locked, assignments, expansion, identicalOccurrences, status = "read-only-plan"}) {
  const imageUnits = units.filter(row => row.capability === "image-semantic");
  const temporalUnits = units.filter(row => row.capability === "temporal-video-review");
  return {
    schemaVersion: 1,
    kind: S15_RESTORED_RESIDUAL_SUMMARY_KIND,
    status: "read-only-plan",
    planIdentity,
    residualPlanIdentity: planIdentity,
    admissibleEvidenceDigest,
    episode,
    stage: "S15",
    batchHash,
    units,
    imageSemanticUnits: imageUnits,
    temporalVideoReviewUnits: temporalUnits,
    lockedWinners: locked.map(row => ({allocationId: row.allocationId, candidateId: row.candidateId, artifactHash: row.artifactHash, reviewContract: row.reviewContract})),
    assignments,
    expansion,
    identicalOccurrences,
    counts: {units: units.length, imageSemantic: imageUnits.length, temporalVideoReview: temporalUnits.length, lockedWinners: locked.length},
    transmissionOpened: false,
    providerCalls: 0,
    networkRequests: 0,
    adaptiveWidening: false,
    broadReplayForbidden: true,
    strategyStatus: status,
  };
}

export function buildS15RestoredResidualPlan({snapshot, candidates, selections, historyManifestRows = [], lookupVerdictsByContent, priorPlan = null} = {}) {
  if (typeof lookupVerdictsByContent !== "function") fail("lookupVerdictsByContent is required");
  const {episode, batch} = validateIdentity({snapshot, candidates, selections});
  const exclusions = normalizeExclusions(selections);
  const positions = episodePositions(candidates);
  const {locked, unresolved} = lockRestoredWinners({snapshot, candidates, selections, exclusions});
  const unresolvedNames = episodeOrder(candidates).filter(name => unresolved.has(name));
  const unresolvedProjection = unresolvedNames.map(name => ({allocationId: name, detail: selections.assignmentState.unresolvedDetails?.[name] || null}));

  const cache = new Map();
  const verdictRows = {};
  const graphItems = new Map();
  let ledgerLookups = 0;
  let ledgerHits = 0;
  for (const name of unresolvedNames) {
    const item = candidates.items?.[name];
    if (!item || typeof item !== "object") fail(`unresolved allocation is absent from current candidates: ${name}`);
    const rows = [];
    for (const candidate of candidateRows(item)) {
      if (!candidate?.id) continue;
      const before = cache.size;
      const ledger = lookupVerdictRows({episode, batchHash: batch, allocation: name, candidate, item, selections, lookupVerdictsByContent, cache});
      if (cache.size > before) ledgerLookups += 1;
      ledgerHits += ledger.length;
      rows.push(...ledger);
    }
    const byKey = new Map();
    for (const row of rows) byKey.set(`${row.id}\0${row.contentHash}\0${row.reviewContract}\0${row.sourceWorkId}`, row);
    verdictRows[name] = [...byKey.values()];
    graphItems.set(name, item);
  }

  const admissibleEvidenceProjection = unresolvedNames.flatMap(name => (verdictRows[name] || []).map(row => ({
    allocationId: name,
    candidateId: text(row?.id),
    artifactHash: lower(row?.contentHash || row?.artifactHash),
    reviewContract: text(row?.reviewContract),
    sourceWorkId: text(row?.sourceWorkId),
    reviewAdmissibilityContractSha256: lower(row?.reviewAdmissibilityContractSha256),
    weighted: Number.isFinite(Number(row?.weighted)) ? Number(row.weighted) : 0,
    passesFloor: row?.passesFloor === true,
    passesTolerance: row?.passesTolerance === true,
  }))).sort((a, b) => {
    const left = stable(a);
    const right = stable(b);
    return left < right ? -1 : left > right ? 1 : 0;
  });
  const admissibleEvidenceDigest = sha256({kind: "s15-restored-residual-admissible-evidence-v1", rows: admissibleEvidenceProjection});
  const planIdentity = sha256({kind: S15_RESTORED_RESIDUAL_PLAN_KIND, snapshot: {parentAssignmentSha256: text(snapshot.parentAssignmentSha256), currentBatchHash: lower(snapshot.currentBatchHash), historicalBatchHash: lower(snapshot.historicalBatchHash)}, currentBatchHash: batch, unresolved: unresolvedProjection, admissibleEvidenceDigest});
  const priorIdentity = text(priorPlan?.residualPlanIdentity || priorPlan?.planIdentity || priorPlan?.identity);
  const priorCount = Number(priorPlan?.identicalOccurrences || 0);
  const identicalOccurrences = priorIdentity === planIdentity ? priorCount + 1 : 1;
  const strategyDead = priorIdentity === planIdentity && identicalOccurrences >= 2;

  const owners = addLockedOwners(historyManifestRows, locked, positions);
  const graph = semanticPassGraph(verdictRows, unresolvedNames, {verifierExclusions: exclusions, defaultReviewContract: selections.reviewContractSha256 || "media-review-v4"});
  for (const beat of graph) {
    const position = positions.get(beat.name);
    if (!Number.isInteger(position)) fail(`unresolved allocation lacks full episode position: ${beat.name}`);
    beat.order = position;
  }
  const assignment = assignGlobally(graph, {reservedReuseOwners: owners});
  const partial = assignPartial(graph, {reservedReuseOwners: owners});
  const assignments = {global: assignment, partial, locked: locked.map(row => ({allocationId: row.allocationId, candidateId: row.candidateId, artifactHash: row.artifactHash, reviewContract: row.reviewContract}))};

  const binding = [...(assignment.bindingBeats || []), ...(assignment.starvedBeats || []).map(row => ({beat: row.beat, deadEndCount: 1, contestedHashes: []}))];
  const uniqueBinding = [...new Map(binding.map(row => [row.beat, row])).values()].sort((a, b) => (positions.get(String(a.beat)) ?? Number.MAX_SAFE_INTEGER) - (positions.get(String(b.beat)) ?? Number.MAX_SAFE_INTEGER) || String(a.beat).localeCompare(String(b.beat)));
  const pools = new Map();
  const reviewedCounts = new Map();
  for (const row of uniqueBinding) {
    const item = graphItems.get(row.beat);
    const verdictIds = new Set((verdictRows[row.beat] || []).map(v => v.id));
    pools.set(row.beat, candidateRows(item).filter(candidate => !verdictIds.has(text(candidate.id))).map(candidate => ({id: candidate.id, state: artifactHash(candidate) ? CANDIDATE_STATE.UNREVIEWED_ELIGIBLE : CANDIDATE_STATE.UNMATERIALIZED_ELIGIBLE, relevance: Number(candidate.relevanceScore ?? candidate.relevance ?? 0), contentIdentity: artifactHash(candidate) || candidate.contentIdentity || null, planningIdentity: candidate.id, materializationRequired: !artifactHash(candidate)})));
    reviewedCounts.set(row.beat, (verdictRows[row.beat] || []).length);
  }
  const expansion = strategyDead ? {status: "STRATEGY_DEAD", exposures: []} : (uniqueBinding.length ? planExpansion({bindingBeats: uniqueBinding, pools, reviewedCounts, spent: 0, round: 0, mode: "positive"}) : {status: "NO_EXPANSION_REQUIRED", exposures: []});

  const unitsByKey = new Map();
  for (const exposure of expansion.exposures || []) {
    const item = graphItems.get(exposure.beat);
    const candidate = candidateRows(item).find(row => text(row.id) === text(exposure.candidateId));
    const hash = artifactHash(candidate);
    if (!candidate || !SHA256.test(hash)) continue;
    const type = mediaType(candidate, item);
    // Provider-bound units use the current selection contract audit id.  The semantic admissibility
    // identity is carried separately and is the only identity used to admit stored evidence.
    const reviewContract = text(selections.reviewContractSha256 || candidate.reviewContract || (type === "video" ? "s15-temporal-fallback-v1" : "media-review-v4"));
    const identity = reviewIdentityFor({episode, batchHash: batch, allocationId: exposure.beat, candidate, item, reviewContract});
    const key = `${exposure.beat}\0${candidate.id}\0${reviewContract}\0${hash}`;
    if (unitsByKey.has(key)) continue;
    const unit = {
      allocationIds: [exposure.beat],
      allocationId: exposure.beat,
      name: exposure.beat,
      candidateId: candidate.id,
      artifactHash: hash,
      reviewContract,
      sourceWorkId: text(candidate.sourceWorkId),
      capability: identity.capability,
      modality: identity.modality,
      mediaType: type,
      reviewAdmissibilityManifest: identity.reviewAdmissibilityManifest,
      reviewAdmissibilityContractSha256: identity.reviewAdmissibilityContractSha256,
      reviewExecutionManifest: identity.reviewExecutionManifest,
      reviewExecutionContractSha256: identity.reviewExecutionContractSha256,
      selectionProjectionManifest: identity.selectionProjectionManifest,
      selectionProjectionSha256: identity.selectionProjectionSha256,
      evidenceSources: [],
      evidenceValidation: null,
    };
    unitsByKey.set(key, unit);
  }
  const units = [...unitsByKey.values()].sort((a, b) => a.allocationId.localeCompare(b.allocationId) || a.candidateId.localeCompare(b.candidateId) || a.reviewContract.localeCompare(b.reviewContract) || a.artifactHash.localeCompare(b.artifactHash));
  const draftSummary = buildSummary({episode, batchHash: batch, planIdentity, admissibleEvidenceDigest, units, locked, assignments, expansion, identicalOccurrences, status: strategyDead ? "strategy-dead" : "read-only-plan"});
  const seal = sealS15MissingReviewScope({summary: draftSummary, episode, stage: "S15", batchHash: batch, recoveryId: null, frontierDigest: null, pairs: units.map(unit => ({name: unit.allocationId, allocationId: unit.allocationId, candidateId: unit.candidateId, sourceWorkId: unit.sourceWorkId})), verifierExclusions: exclusions});
  if (!seal.ok) fail(`generated review scope could not be sealed: ${seal.reason}`);
  const activeKeys = seal.missingUnitKeys;
  const activeUnits = units.filter(unit => activeKeys.has(s15ReviewUnitKey(unit)));
  const summary = buildSummary({episode, batchHash: batch, planIdentity, admissibleEvidenceDigest, units: activeUnits, locked, assignments, expansion, identicalOccurrences, status: strategyDead ? "strategy-dead" : "read-only-plan"});
  const eligibleCandidateEdgesByAllocation = Object.fromEntries(graph.map(beat => [beat.name, beat.eligible.map(edge => ({candidateId: edge.id, artifactHash: edge.contentHash, weighted: edge.weighted, reviewTier: edge.passesFloor ? "strict" : "tolerant"}))]));
  const deterministicAssignmentConflictRows = graph.filter(beat => beat.eligible.length).map(beat => ({allocationId: beat.name, eligibleEdges: beat.eligible.length, candidateIds: beat.eligible.map(edge => edge.id)}));
  const reviewNotCompletedRows = graph.filter(beat => !beat.eligible.length).map(beat => ({allocationId: beat.name, detail: selections.assignmentState.unresolvedDetails?.[beat.name]?.detail || "no current admissible hash-bound review edge"}));
  const providerFreeSelections = assignment.status === "SEMANTIC_PASS_GRAPH_FEASIBLE" ? assignment.selections : partial.selections;
  Object.assign(summary, {
    unresolvedAllocationIds: unresolvedNames,
    deterministicAssignmentConflictRows,
    reviewNotCompletedRows,
    existingEligibleCandidateEdgesByAllocation: eligibleCandidateEdgesByAllocation,
    exactMissingAdmissibleReviewUnits: activeUnits,
    allocationsWithNoUsableCandidateEdge: reviewNotCompletedRows.map(row => row.allocationId),
    providerFreeActions: providerFreeSelections.map(row => ({kind: "deterministic-assignment", allocationId: row.name, candidateId: row.assetId, artifactHash: row.contentHash})),
    externalActionsGenuinelyRequired: activeUnits.map(row => ({kind: "exact-review", allocationId: row.allocationId, candidateId: row.candidateId, artifactHash: row.artifactHash, reviewContract: row.reviewContract, sourceWorkId: row.sourceWorkId, capability: row.capability})),
  });
  summary.sealCounts = seal.counts;
  summary.excludedUnits = seal.excludedPairs;
  summary.evidenceBearingUnits = seal.evidencePairs;
  const plan = {schemaVersion: 1, kind: S15_RESTORED_RESIDUAL_PLAN_KIND, status: strategyDead ? "strategy-dead" : "read-only-plan", episode, stage: "S15", batchHash: batch, planIdentity, residualPlanIdentity: planIdentity, admissibleEvidenceDigest, identicalOccurrences, lockedWinners: summary.lockedWinners, unresolved: unresolvedNames, unresolvedProjection, assignments, expansion, units: activeUnits, seal: {ok: seal.ok, counts: seal.counts}, ledger: {lookups: ledgerLookups, hits: ledgerHits}, summary};
  return {status: strategyDead ? "strategy-dead" : "read-only-plan", planIdentity, residualPlanIdentity: planIdentity, admissibleEvidenceDigest, identicalOccurrences, plan, summary, seal};
}

export function persistS15RestoredResidualDispatchSummary({root = process.cwd(), summary, file = "build/runtime/maintenance/s15_restored_residual_dispatch_summary.json"} = {}) {
  if (!summary || summary.kind !== S15_RESTORED_RESIDUAL_SUMMARY_KIND) fail("summary payload is malformed");
  const target = path.resolve(root, file);
  const rootPath = path.resolve(root);
  if (target !== rootPath && !target.startsWith(`${rootPath}${path.sep}`)) fail("summary path is foreign");
  fs.mkdirSync(path.dirname(target), {recursive: true});
  const bytes = `${JSON.stringify(canonical(summary), null, 2)}\n`;
  const temp = `${target}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, bytes);
  fs.renameSync(temp, target);
  return {path: file.replaceAll("\\", "/"), sha256: sha256(bytes), bytes};
}
