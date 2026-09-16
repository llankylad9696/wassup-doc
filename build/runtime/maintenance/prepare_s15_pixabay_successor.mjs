import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {
  prepareS15DeficiencySuccessor,
  validateS15DeficiencySuccessorPreparation,
  writeS15DeficiencySuccessorPreparation,
  s15DeficiencyDigest,
} from "../../tools/lib/s15_deficiency_successor.mjs";
import {makeWorkOrder, ensureWorkOrders} from "../../tools/lib/work_orders.mjs";
import {AutopilotSupervisor} from "../../tools/lib/autopilot_supervisor.mjs";
import {sourceQueryDescriptor} from "../../tools/lib/source_query_contract.mjs";

const root = process.cwd();
const jobId = "phase35-canary-20260809-225535";
const episode = "EP002";
const jobDir = path.join(root, "production", "jobs", jobId);
const priorManifestPath = String(process.env.S15_SOURCE_PARENT_MANIFEST || "assets/history/_review/s15_deficiency_successor.S15R-EP002-ff62530bbe652466d2aed85ba43b6f52.json").replaceAll("\\", "/");
const priorReceiptPath = String(process.env.S15_SOURCE_PARENT_RECEIPT || "assets/history/_review/s15_deficiency_source_receipt.S15R-EP002-ff62530bbe652466d2aed85ba43b6f52.json").replaceAll("\\", "/");
const alternateProvider = String(process.env.S15_SOURCE_PROVIDER || "pixabay").trim().toLowerCase();
const alternateStrategy = String(process.env.S15_SOURCE_STRATEGY || "free-first-pixabay-independent-visual-family-after-openverse-review-no-yield").trim();
const alternateCycle = Number(process.env.S15_SOURCE_CYCLE || 2);
const lineageReason = String(process.env.S15_SOURCE_LINEAGE_REASON || "materially-different-Pixabay-visual-source-family-after-Openverse-review-no-yield").trim();
const candidatesPath = "assets/history/_review/candidates.json";
const readJson = relative => JSON.parse(fs.readFileSync(path.resolve(root, relative), "utf8"));
const sha = relative => crypto.createHash("sha256").update(fs.readFileSync(path.resolve(root, relative))).digest("hex");
const deepClone = value => JSON.parse(JSON.stringify(value));
const now = new Date().toISOString();

const priorManifest = readJson(priorManifestPath);
const priorReceiptFile = path.resolve(root, priorReceiptPath);
const priorReceipt = fs.existsSync(priorReceiptFile) ? readJson(priorReceiptPath) : null;
const selectionsPath = String(priorManifest.current?.selectionsPath || "assets/history/_review/selections.json").replaceAll("\\\\", "/");
const candidates = readJson(candidatesPath);
const candidatesSha256 = sha(candidatesPath);
if (String(candidates.batchHash || "").length !== 64) throw new Error("current candidates batch hash is malformed");
const priorResultingCandidatesSha256 = String(
  priorReceipt?.resultingCandidatesSha256
  || priorManifest.execution?.resultingCandidatesSha256
  || priorManifest.sourceAcquisition?.resultingCandidatesSha256
  || priorManifest.resultingCandidatesSha256
  || priorManifest.current?.candidatesSha256
  || "",
).toLowerCase();
// A completed source generation is an immutable lineage parent even when the
// canonical candidate batch has since advanced.  This opt-in rebase binds the
// successor to the current batch/proof below while preserving the old bytes.
const allowCurrentBatchRebase = process.env.S15_SOURCE_ALLOW_CURRENT_BATCH_REBASE === "1";
if (!/^[a-f0-9]{64}$/.test(priorResultingCandidatesSha256) || (!allowCurrentBatchRebase && candidatesSha256 !== priorResultingCandidatesSha256))
  throw new Error("current candidates bytes do not match the immutable prior source checkpoint");
const priorSourceStatus = String(priorManifest.sourceAcquisition?.status || "");
const priorNoYield = priorSourceStatus === "no-yield-circuited" &&
  (!Array.isArray(priorManifest.sourceAcquisition?.freshRows) || priorManifest.sourceAcquisition.freshRows.length === 0);
const priorCompletedSource = priorSourceStatus === "completed" &&
  priorManifest.sourceAcquisition?.transmissionOpened === true &&
  Number(priorManifest.sourceAcquisition?.providerCalls || 0) > 0 &&
  Array.isArray(priorManifest.sourceAcquisition?.freshRows) &&
  priorManifest.sourceAcquisition.freshRows.length > 0;
const priorWorkOrderStore = readJson(path.join("production", "jobs", jobId, "work_orders.json"));
const priorSourceOrderIds = Array.isArray(priorManifest.workOrders?.ids)
  ? priorManifest.workOrders.ids.filter(id => priorWorkOrderStore.orders?.[id]?.type === "ACQUIRE_SOURCE_CANDIDATES")
  : [];
const priorPreEgressFailure = priorSourceStatus === "pending" &&
  priorManifest.sourceAcquisition?.transmissionOpened === false &&
    Number(priorManifest.sourceAcquisition?.providerCalls) === 0 &&
    priorSourceOrderIds.length === 7 &&
    priorSourceOrderIds.every(id => priorWorkOrderStore.orders?.[id]?.status === "failed" &&
    Number(priorWorkOrderStore.orders?.[id]?.attempts || 0) === 1);
if (!priorReceipt && !priorPreEgressFailure && !priorCompletedSource)
  throw new Error("prior source receipt is missing outside a typed pre-egress source failure");
const priorReviewOrderIds = Array.isArray(priorManifest.execution?.reviewOrderIds)
  ? priorManifest.execution.reviewOrderIds.filter(Boolean)
  : [];
const priorReviewNoYield = priorSourceStatus === "completed" &&
  priorManifest.execution?.newOnlyFrontierStatus === "solver-pending" &&
  !String(priorManifest.execution?.solverResultSha256 || "").trim() &&
  Array.isArray(priorManifest.execution?.materializedRows) && priorManifest.execution.materializedRows.length > 0 &&
  priorReviewOrderIds.length > 0 &&
  priorReviewOrderIds.every(id => ["failed", "blocked"].includes(String(priorWorkOrderStore.orders?.[id]?.status || ""))) &&
  (!Array.isArray(priorManifest.reviewedRows) || priorManifest.reviewedRows.length === 0);
if (!priorNoYield && !priorPreEgressFailure && !priorReviewNoYield && !priorCompletedSource)
  throw new Error("prior source generation is neither an immutable source/review no-yield circuit nor a typed pre-egress work-order failure");

const parentManifestSha256 = sha(priorManifestPath);
const parent = {
  // A no-yield source generation is an immutable lineage parent, not the current
  // candidate batch. Omitting parent.batchHash lets the canonical source-only
  // preparation bind the current post-source candidate bytes without replaying
  // the old batch.
  manifestPath: priorManifestPath,
  manifestSha256: parentManifestSha256,
  recoveryId: priorManifest.recoveryId,
  recoveryToken: priorManifest.recoveryToken,
  frontierDigest: priorManifest.frontierDigest,
  dispatchSummaryPath: priorManifest.parent.dispatchSummaryPath,
  dispatchSummarySha256: priorManifest.parent.dispatchSummarySha256,
  batchHash: null,
};
const current = {
  episode,
  stage: "S15",
  batchHash: candidates.batchHash,
  candidatesSha256,
  selectionsSha256: sha(selectionsPath),
  residualFingerprint: priorManifest.current.residualFingerprint,
  solverGraphSha256: priorManifest.current.solverGraphSha256,
  outOfScopeNames: priorManifest.current.outOfScopeNames,
  candidatesPath,
  selectionsPath,
  solverGraphPath: "",
};
const proof = {
  ...deepClone(priorManifest.solverProof),
  batchHash: current.batchHash,
  candidatesSha256: current.candidatesSha256,
  selectionsSha256: current.selectionsSha256,
};

let preparation = prepareS15DeficiencySuccessor({root, parent, current, proof, candidates, sourceOnly: true, now: () => now});
const querySets = {
  brandfetch: {
    "conflict:any-of": "bimbo.com",
    "singleton:item04_pepperidge_farm_shot003_open-media": "pepperidgefarm.com",
    "singleton:item06_thomas_shot011_stock": "thomasbreads.com",
    "singleton:item08_sara_lee_shot012_open-media": "saraleebread.com",
    "singleton:outro_shot004_open-media": "silverhillsbakery.com",
    "singleton:ownership_structure_shot005_open-media": "flowersfoods.com",
    "singleton:ownership_structure_shot012_stock": "bimbo.com",
  },
  openverse: {
    "conflict:any-of": "bread shelves supermarket",
    "singleton:item04_pepperidge_farm_shot003_open-media": "white bread bakery package",
    "singleton:item06_thomas_shot011_stock": "toasted english muffin",
    "singleton:item08_sara_lee_shot012_open-media": "sliced sandwich loaf",
    "singleton:outro_shot004_open-media": "bread label ingredients",
    "singleton:ownership_structure_shot005_open-media": "grocery store bread aisle",
    "singleton:ownership_structure_shot012_stock": "bread factory conveyor",
  },
  unsplash: {
    "conflict:any-of": "bread aisle grocery store shelves",
    "singleton:item04_pepperidge_farm_shot003_open-media": "artisan bread bakery package label",
    "singleton:item06_thomas_shot011_stock": "english muffin toasted breakfast",
    "singleton:item08_sara_lee_shot012_open-media": "sandwich bread slices kitchen",
    "singleton:outro_shot004_open-media": "bread nutrition label closeup",
    "singleton:ownership_structure_shot005_open-media": "supermarket bakery aisle",
    "singleton:ownership_structure_shot012_stock": "commercial bakery conveyor bread",
  },
  pixabay: {
    "conflict:any-of": "grocery aisle bread section sealed loaves shelf labels overhead",
    "singleton:item04_pepperidge_farm_shot003_open-media": "white sandwich loaf wrapper back ingredients panel closeup",
    "singleton:item06_thomas_shot011_stock": "toasted English muffin ceramic breakfast plate",
    "singleton:item08_sara_lee_shot012_open-media": "sliced packaged sandwich loaf kitchen counter",
    "singleton:outro_shot004_open-media": "bread wrapper ingredients panel handheld closeup",
    "singleton:ownership_structure_shot005_open-media": "retail bakery bread display aisle refrigerated shelf",
    "singleton:ownership_structure_shot012_stock": "industrial bakery oven conveyor loaves factory floor",
  },
  wikimedia: {
    "conflict:any-of": "packaged bread loaves supermarket shelf",
    "singleton:item04_pepperidge_farm_shot003_open-media": "white bread package nutrition label",
    "singleton:item06_thomas_shot011_stock": "toasted English muffin breakfast plate",
    "singleton:item08_sara_lee_shot012_open-media": "sliced sandwich bread kitchen table",
    "singleton:outro_shot004_open-media": "bread package ingredient label closeup",
    "singleton:ownership_structure_shot005_open-media": "supermarket bakery bread shelves",
    "singleton:ownership_structure_shot012_stock": "industrial bakery bread production conveyor",
  },
};
const queryByRequirement = querySets[alternateProvider] || querySets.openverse;
const conflictAllocationIds = [...preparation.requirements.find(row => row.requirementId === "conflict:any-of").allocationIds];
const sourceRequirements = preparation.sourceRequirements.map(requirement => ({
  ...requirement,
  providers: [alternateProvider],
  strategy: alternateStrategy,
  cycle: alternateCycle,
  query: queryByRequirement[requirement.allocationId === "ownership_structure_shot003_stock" ? "conflict:any-of" : `singleton:${requirement.allocationId}`],
}));
const requirementQuery = requirement => requirement.allocationId === "ownership_structure_shot003_stock"
  ? "conflict:any-of"
  : `singleton:${requirement.allocationId}`;
const sourceQueries = sourceRequirements.map((requirement, index) => {
  const requirementId = requirementQuery(requirement);
  const descriptor = sourceQueryDescriptor({providerId: alternateProvider, queryKind: requirement.queryKind, query: requirement.query, operation: requirement.operation, endpoint: requirement.endpoint});
  const base = {
    requirementId,
  sourceWorkId: `S15D-ALT12-${s15DeficiencyDigest({priorRecoveryId: priorManifest.recoveryId, requirementId, provider: alternateProvider, strategy: alternateStrategy, query: requirement.query, cycle: alternateCycle}).slice(0, 20)}`,
    allocationId: requirement.allocationId,
    allocationIds: requirementId === "conflict:any-of" ? conflictAllocationIds : [requirement.allocationId],
    allowedAllocationIds: requirementId === "conflict:any-of" ? conflictAllocationIds : [requirement.allocationId],
    candidateId: null,
    provider: descriptor.providerId,
    query: descriptor.normalizedQuery,
    queryKind: descriptor.queryKind,
    operation: descriptor.operation,
    endpoint: descriptor.endpoint,
    strategy: alternateStrategy,
    queryRole: "solver-source-deficiency-successor-alternate",
    queryPass: alternateCycle,
    cycle: alternateCycle,
    mediaType: requirement.mediaType,
    priorCandidateIds: requirement.priorCandidateIds,
    unusableCandidateHashes: requirement.unusableCandidateHashes,
    mustShow: requirement.mustShow,
    mustAvoid: requirement.mustAvoid,
    semanticRequirement: requirement.semanticRequirement,
    actionRequirement: requirement.actionRequirement,
    prohibitedContentHashes: requirement.prohibitedContentHashes,
    maxResults: 20,
    networkAllowed: false,
    zeroEdgeReason: requirement.zeroEdgeReason || "solver-proof-zero-eligible-edge",
  };
  const strategyFingerprint = s15DeficiencyDigest({strategy: base.strategy, provider: base.provider, mediaType: base.mediaType, cycle: base.cycle});
  return {...base, strategyFingerprint, queryHash: s15DeficiencyDigest({...base, strategyFingerprint}), queryIndex: index};
});
for (const requirement of sourceRequirements) requirement.sourceQueries = sourceQueries.filter(row => row.requirementId === requirementQuery(requirement));

const requirements = preparation.requirements.map(requirement => {
  const source = sourceRequirements.find(row => requirement.requirementId === (requirement.kind === "conflict-any-of" ? "conflict:any-of" : `singleton:${requirement.allocationId}`));
  return source ? {...requirement, query: source.query, providers: source.providers, strategy: source.strategy, cycle: source.cycle} : requirement;
});
const sourceOrderDigest = s15DeficiencyDigest(sourceQueries);
const generationDigest = s15DeficiencyDigest({
  kind: "s15-alternate-source-generation-v1",
  episode,
  priorRecoveryId: priorManifest.recoveryId,
  priorReceiptPath: priorReceipt ? priorReceiptPath : null,
  priorReceiptSha256: priorReceipt ? sha(priorReceiptPath) : null,
  parent,
  current,
  sourceOrderDigest,
  provider: alternateProvider,
  strategy: alternateStrategy,
  cycle: alternateCycle,
});
const recoveryId = `S15R-${episode}-${generationDigest.slice(0, 32)}`;
const recoveryToken = `s15-recovery-deficiency-alt2-${generationDigest.slice(0, 48)}`;
const frontierDigest = generationDigest;
const manifestPath = `assets/history/_review/s15_deficiency_successor.${recoveryId}.json`;
if (fs.existsSync(path.resolve(root, manifestPath))) throw new Error(`fresh source generation already exists: ${manifestPath}`);

const identity = {batchHash: current.batchHash, recoveryId, recoveryToken, purpose: "targeted-source-replenishment", frontierDigest};
const inputHashes = {
  [parent.manifestPath]: parent.manifestSha256,
  [parent.dispatchSummaryPath]: parent.dispatchSummarySha256,
};
const specs = [];
const add = (type, inputs, dependencies, allowedCapabilities, completionContract) => {
  specs.push({type, inputs: {...identity, ...inputs, networkAllowed: false, transmissionOpened: false, providerCalls: 0}, dependencies, allowedCapabilities, completionContract});
  return specs.length - 1;
};
const reconcileIndex = add("RECONCILE_S15_DEFICIENCY_SUCCESSOR", {
  parent,
  current,
  residualNames: [...priorManifest.sourceDeficiency.zeroEligibleAllocationIds].sort(),
  outOfScopeNames: [...current.outOfScopeNames].sort(),
  allowAllocationIds: [...preparation.allowedAllocationIds].sort(),
  genericReplay: false,
}, [], ["s15-reconciler"], {validation: "s15-deficiency-reconcile-v1", exactFrontierRequired: true, networkForbidden: true});
const requirementIds = sourceQueries.map(row => row.requirementId).sort();
const sealIndex = add("SEAL_S15_DEFICIENCY_SOURCE_QUERIES", {requirementIds, sourceQueryCount: 7, adaptiveWidening: false}, [reconcileIndex], ["s15-source-query-sealer"], {validation: "s15-deficiency-source-query-seal-v1", exactRequirements: true, networkForbidden: true});
const proveIndex = add("PROVE_S15_DEFICIENCY_SOURCE_QUERIES", {sourceSealOrder: sealIndex, sourceQueryCount: 7}, [sealIndex], ["s15-source-query-prover"], {validation: "s15-deficiency-source-query-proof-v1", transmissionOpened: false, providerCalls: 0, networkForbidden: true});
const activateIndex = add("ACTIVATE_S15_DEFICIENCY_SOURCE_QUERIES", {sourceProofOrder: proveIndex, freshRecoveryIdentity: true}, [proveIndex], ["s15-source-query-activator"], {validation: "s15-deficiency-source-query-activation-v1", freshRecoveryIdentity: true, transmissionOpened: false, providerCalls: 0, networkForbidden: true});
const sourceIndexes = sourceQueries.map(query => add("ACQUIRE_SOURCE_CANDIDATES", {
    sourceWorkId: query.sourceWorkId,
  requirementId: query.requirementId,
  allocationIds: query.allowedAllocationIds,
  allocationId: query.allocationId,
  queryHash: query.queryHash,
  strategyFingerprint: query.strategyFingerprint,
  cycle: query.cycle,
  mediaType: query.mediaType,
    provider: query.provider,
    query: query.query,
    queryKind: query.queryKind,
    operation: query.operation,
    endpoint: query.endpoint,
  maxResults: query.maxResults,
  adaptiveWidening: false,
  fullCandidateBatchForbidden: true,
}, [activateIndex], ["targeted-source-replenishment"], {validation: "s15-deficiency-source-query-v1", exactSourceQueryRequired: true, networkForbiddenUntilActivated: true, transmissionOpened: false, providerCalls: 0}));
const frontierIndex = add("BUILD_S15_NEW_ONLY_REVIEW_FRONTIER", {
  sourceWorkIds: sourceQueries.map(query => query.sourceWorkId).sort(),
  exactNewOnly: true,
  candidateIds: [],
  allocationIds: [...preparation.allowedAllocationIds].sort(),
  sourceDeficiency: true,
  fullCandidateBatchForbidden: true,
  historicalAllocationsForbidden: true,
  adaptiveWidening: false,
}, sourceIndexes, ["s15-new-only-frontier-builder"], {validation: "s15-new-only-review-frontier-v1", exactSourceResultsRequired: true, candidateIdsRequired: true, broadReplayForbidden: true, networkForbidden: true});

const orderIds = [];
const orderByIndex = new Map();
for (let index = 0; index < specs.length; index += 1) {
  const spec = specs[index];
  const dependencies = spec.dependencies.map(value => orderByIndex.get(value)).filter(Boolean);
  const order = makeWorkOrder({root, episode, stage: "S15", type: spec.type, inputs: spec.inputs, inputHashes, dependencies, allowedCapabilities: spec.allowedCapabilities, completionContract: spec.completionContract, attemptPolicy: {maxAttempts: 1}});
  orderByIndex.set(index, order.id);
  orderIds.push(order.id);
  spec.order = order;
}
const store = ensureWorkOrders({root, episode, jobId, recoveryToken, orders: specs.map(spec => spec.order)});
const orderDigest = crypto.createHash("sha256").update(JSON.stringify(orderIds)).digest("hex");
const dag = {
  reconcile: specs[reconcileIndex].order,
  sourceSeal: specs[sealIndex].order,
  sourceProve: specs[proveIndex].order,
  sourceActivate: specs[activateIndex].order,
  sourceQueries: sourceQueries.map((query, index) => ({...query, orderId: specs[sourceIndexes[index]].order.id})),
  materializations: [],
  seal: null,
  prove: null,
};
preparation = {
  ...preparation,
  sourceRequirements,
  requirements,
  sourceQueries,
  sourceOrderDigest,
  parent,
  current,
  solverProof: proof,
  recoveryId,
  recoveryToken,
  frontierDigest,
  status: "prepared",
  transmission: {opened: false, providerCalls: 0, authorized: false},
  sourceActivation: {status: "pending", recoveryId, recoveryToken, frontierDigest, transmissionOpened: false, providerCalls: 0, networkAllowed: false},
  sourceLineage: {
    kind: "s15-source-strategy-transition-v1",
    priorRecoveryId: priorManifest.recoveryId,
    priorRecoveryToken: priorManifest.recoveryToken,
    priorManifestPath,
    priorManifestSha256: parentManifestSha256,
    priorReceiptPath: priorReceipt ? priorReceiptPath : null,
    priorReceiptSha256: priorReceipt ? sha(priorReceiptPath) : null,
    priorStatus: priorNoYield ? "no-yield-circuited" : priorReviewNoYield ? "review-no-yield-circuited" : priorCompletedSource ? "completed-source-generation" : "pre-egress-work-order-failed",
    priorFreshRows: Array.isArray(priorManifest.sourceAcquisition?.freshRows) ? priorManifest.sourceAcquisition.freshRows.length : 0,
    priorProvider: String(priorManifest.sourceQueries?.[0]?.provider || "unknown"),
    priorStrategy: priorManifest.sourceQueries?.[0]?.strategy || "free-first-bounded-diversified",
    priorCycle: Number(priorManifest.sourceQueries?.[0]?.cycle || 2),
    nextProvider: alternateProvider,
    nextStrategy: alternateStrategy,
    nextCycle: alternateCycle,
    reason: lineageReason,
  },
  sourceDeficiency: {...preparation.sourceDeficiency, sourceDeficiencyFingerprint: s15DeficiencyDigest({purpose: preparation.purpose, parent, current, requirements})},
  antiLoop: {
    maxCycles: 2,
    maxConsecutiveNoEdgeCycles: 2,
    cycle: alternateCycle,
    adaptiveWideningDisabled: true,
    noYieldCount: 0,
    stopped: false,
    lastYieldFingerprint: null,
    providerQueryCircuit: (priorNoYield || priorReviewNoYield)
      ? {lane: [String(priorManifest.sourceQueries?.[0]?.provider || "unknown")], reason: "no-admissible-new-edge", cycle: Number(priorManifest.sourceQueries?.[0]?.cycle || alternateCycle)}
      : {lane: [], reason: "pre-egress-work-order-failed", cycle: Number(priorManifest.sourceQueries?.[0]?.cycle || alternateCycle)},
    strategyChanged: true,
    strategyTransition: {from: {provider: String(priorManifest.sourceQueries?.[0]?.provider || "unknown"), strategy: priorManifest.sourceQueries?.[0]?.strategy || "free-first-bounded-diversified", cycle: Number(priorManifest.sourceQueries?.[0]?.cycle || 2)}, to: {provider: alternateProvider, strategy: alternateStrategy, cycle: alternateCycle}},
    sourceWorkIds: sourceQueries.map(query => query.sourceWorkId).sort(),
  },
  cycles: [{cycle: 1, strategy: "free-first-bounded", maxQueries: 7}, {cycle: alternateCycle, strategy: alternateStrategy, provider: alternateProvider, maxQueries: 7}],
  dag,
  execution: {kind: "s15-source-only-successor-dag-v1", sourcePreparation: true, sourceSeal: true, sourceProof: true, sourceActivation: "pending", newOnlyReviewFrontier: true, networkAllowed: false, providerCalls: 0, orderIds, frontierOrderId: specs[frontierIndex].order.id, fullCandidateBatchForbidden: true, historicalAllocationsForbidden: true, adaptiveWidening: false},
  workOrders: {path: `production/jobs/${jobId}/work_orders.json`, ids: orderIds, orderCount: orderIds.length, orderDigest, readyCount: Object.values(store.orders || {}).filter(order => orderIds.includes(order.id) && order.status === "ready").length},
  sourceAcquisition: {status: "pending", provider: alternateProvider, strategy: alternateStrategy, cycle: alternateCycle, providerCalls: 0, transmissionOpened: false},
  sourceOnly: true,
  createdAt: now,
};
try {
  validateS15DeficiencySuccessorPreparation({root, preparation});
} catch (error) {
  console.error(JSON.stringify({
    error: error.message,
    parent: preparation.parent,
    current: preparation.current,
    proof: preparation.solverProof,
    parentManifestSha256,
    candidatesSha256,
  }, null, 2));
  throw error;
}
const written = writeS15DeficiencySuccessorPreparation({root, preparation, manifestPath});

const jobFile = path.join(jobDir, "job.json");
const job = JSON.parse(fs.readFileSync(jobFile, "utf8"));
const supervisor = new AutopilotSupervisor({root});
const priorProgress = job.state?.terminalRecoveryProgress || {};
const priorTyped = job.state?.qualityGapRecovery?.typedRecovery || {};
supervisor.persist(jobDir, job, {
  status: "claimed",
  failure: null,
  deferredWorker: {
    status: "deferred-exact-source-successor",
    nextEligibleAt: null,
    provider: alternateProvider,
    reason: `fresh exact cycle-${alternateCycle} source strategy after immutable ${String(priorManifest.sourceQueries?.[0]?.provider || "prior")} no-yield circuit`,
    manifestPath: written.manifestPath,
    manifestSha256: written.manifestSha256,
    recoveryId,
    recoveryToken,
    frontierDigest,
    providerCalls: 0,
    transmissionOpened: false,
    recordedAt: new Date().toISOString(),
  },
  terminalRecoveryProgress: {
    ...priorProgress,
    stage: "S15",
    manifestPath: written.manifestPath,
    manifestSha256: written.manifestSha256,
    batchHash: current.batchHash,
    purpose: "targeted-source-replenishment",
    recoveryId,
    recoveryToken,
    frontierDigest,
    sourceDeficiencySuccessorCompiledAt: new Date().toISOString(),
    sourceDeficiencySuccessorManifestPath: written.manifestPath,
    sourceDeficiencySuccessorManifestSha256: written.manifestSha256,
    sourceDeficiencySuccessorOrderIds: orderIds,
    sourceDeficiencySuccessorFrontierOrderId: specs[frontierIndex].order.id,
    sourceDeficiencySourceReceiptPath: null,
    sourceDeficiencyNewRows: [],
    sourceDeficiencyTransmissionOpened: false,
    sourceDeficiencyProviderCalls: 0,
    sourceDeficiencyNewOnlyFrontierStatus: "pending",
    sourceStrategyTransition: preparation.sourceLineage,
  },
  qualityGapRecovery: {
    ...(job.state?.qualityGapRecovery || {}),
    typedRecovery: {
      ...priorTyped,
      status: "source-deficiency-successor-prepared",
      recoveryId,
      recoveryToken,
      frontierDigest,
      batchHash: current.batchHash,
      purpose: "targeted-source-replenishment",
      manifestPath: written.manifestPath,
      manifestSha256: written.manifestSha256,
      sourceDeficiencySuccessor: {
        manifestPath: written.manifestPath,
        manifestSha256: written.manifestSha256,
        orderIds,
        frontierOrderId: specs[frontierIndex].order.id,
        residualNames: preparation.sourceDeficiency.zeroEligibleAllocationIds,
        allowAllocationIds: preparation.allowedAllocationIds,
        sourceQueryCount: sourceQueries.length,
        provider: alternateProvider,
        strategy: alternateStrategy,
        cycle: alternateCycle,
        transmissionOpened: false,
        providerCalls: 0,
        priorGeneration: preparation.sourceLineage,
        recordedAt: new Date().toISOString(),
      },
    },
  },
});

const persistedJob = JSON.parse(fs.readFileSync(jobFile, "utf8"));
console.log(JSON.stringify({
  status: "prepared",
  manifestPath: written.manifestPath,
  manifestSha256: written.manifestSha256,
  recoveryId,
  recoveryToken,
  frontierDigest,
  currentBatchHash: current.batchHash,
  candidatesSha256,
  parentManifestSha256,
  sourceQueryCount: sourceQueries.length,
  providers: [...new Set(sourceQueries.map(row => row.provider))],
  strategyFingerprints: [...new Set(sourceQueries.map(row => row.strategyFingerprint))],
  queryHashes: sourceQueries.map(row => row.queryHash),
  allocationIds: preparation.allowedAllocationIds,
  sourceWorkIds: sourceQueries.map(row => row.sourceWorkId),
  orderIds,
  orderCount: orderIds.length,
  readyCount: Object.values(ensureWorkOrders({root, episode, jobId, recoveryToken, orders: []}).orders || {}).filter(order => orderIds.includes(order.id) && order.status === "ready").length,
  transmission: preparation.transmission,
  jobManifestPath: persistedJob.state?.terminalRecoveryProgress?.sourceDeficiencySuccessorManifestPath,
}, null, 2));
