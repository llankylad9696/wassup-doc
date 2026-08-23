import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {semanticPassGraph} from "../build/tools/lib/selection_graph.mjs";
import {dispatchUnitMatchesSummary} from "../build/tools/lib/s15_exact_review_scope.mjs";
import {activeS15VerifierExclusionKeys, s15VerifierEdgeKey} from "../build/tools/lib/s15_verifier_exclusions.mjs";

const root = process.cwd();
const summaryPath = path.join(root, "build", "runtime", "maintenance", "s15_exact_dispatch_summary.json");
const summary = JSON.parse(fs.readFileSync(summaryPath, "utf8"));
const priorityPath = path.join(root, "build", "runtime", "maintenance", "s15_counterfactual_priority.json");
const priority = fs.existsSync(priorityPath) ? JSON.parse(fs.readFileSync(priorityPath, "utf8")) : null;
const selections = JSON.parse(fs.readFileSync(path.join(root, "assets", "history", "_review", "selections.json"), "utf8"));
const repairPlanPath = path.join(root, "assets", "history", "_review", "s15_verifier_repair_work_order.json");
const repairPlan = fs.existsSync(repairPlanPath) ? JSON.parse(fs.readFileSync(repairPlanPath, "utf8")) : null;
const units = Array.isArray(summary.units) ? summary.units : [];
const excluded = units.filter(unit => unit.verifierExcluded === true);
const missing = units.filter(unit => (!Array.isArray(unit.evidenceSources) || unit.evidenceSources.length === 0) && unit.verifierExcluded !== true);
const digest = rows => crypto.createHash("sha256").update(JSON.stringify(rows.map(unit => ({
  candidateId: unit.candidateId,
  reviewContract: unit.reviewContract,
  artifactHash: unit.artifactHash,
  capability: unit.capability,
})).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))))).digest("hex");
const commit = execFileSync("git", ["rev-parse", "HEAD"], {cwd: root, encoding: "utf8", windowsHide: true}).trim();
const activeExclusionKeys = activeS15VerifierExclusionKeys(selections.verifierExclusions || null);
const candidateVerdicts = selections.candidateVerdicts || {};
const provisional = selections.assignmentState?.provisionalSelections || selections.items || {};
const graphFor = allocationId => semanticPassGraph({[allocationId]: candidateVerdicts[allocationId] || []}, [allocationId], {verifierExclusions: selections.verifierExclusions || null, defaultReviewContract: selections.reviewContractSha256 || ""})[0] || {eligible: []};
const rejectedWinnerEdges = activeExclusionKeys.map(key => {
  const [allocationId, candidateId, reviewContract, artifactHash] = key.split("\0");
  const parentUnit = units.find(unit => unit.candidateId === candidateId && unit.reviewContract === reviewContract && String(unit.artifactHash).toLowerCase() === artifactHash && (unit.allocationIds || []).includes(allocationId));
  const graph = graphFor(allocationId);
  const providerCheck = parentUnit ? dispatchUnitMatchesSummary({summary, seal: {episode: summary.episode, stage: summary.stage, batchHash: summary.batchHash, recoveryId: summary.recoveryId, frontierDigest: summary.frontierDigest}, unit: {allocationId, candidateId, reviewContract, artifactHash}, verifierExclusions: selections.verifierExclusions || null}) : {ok: false, reason: "provider unit absent from parent summary"};
  return {
    key,
    solverGraphAbsent: !graph.eligible.some(row => row.id === candidateId),
    provisionalSelectionAbsent: provisional[allocationId]?.pick !== candidateId,
    selectedWinnerRepairAbsent: !(Array.isArray(repairPlan?.units) && repairPlan.units.some(unit => s15VerifierEdgeKey(unit) === key)),
    parentFrontierAbsent: !parentUnit || parentUnit.verifierExcluded === true,
    providerBoundDispatchRejected: providerCheck.ok !== true,
  };
});
const allRejectedEdgesAbsent = rejectedWinnerEdges.every(edge => edge.solverGraphAbsent && edge.provisionalSelectionAbsent && edge.selectedWinnerRepairAbsent && edge.parentFrontierAbsent && edge.providerBoundDispatchRejected);
const proof = {
  schemaVersion: 1,
  kind: "zero-transmission-s15-dispatch-plan-proof",
  status: missing.length === Number(summary.counts.unitsActuallyRequiringNewExternalInference) && excluded.length === Number(summary.counts.unitsExcludedByCanonicalVerifier || 0) && missing.every(unit => !unit.evidenceSources?.length && unit.verifierExcluded !== true) && allRejectedEdgesAbsent ? "PASS" : "FAIL",
  generatedAt: new Date().toISOString(),
  commit,
  episode: summary.episode,
  batchHash: summary.batchHash,
  recoveryId: summary.recoveryId,
  frontierDigest: summary.frontierDigest,
  summaryFile: "build/runtime/maintenance/s15_exact_dispatch_summary.json",
  summarySha256: crypto.createHash("sha256").update(fs.readFileSync(summaryPath)).digest("hex"),
  transmissionOpened: false,
  transmissionPermitted: false,
  dispatchNoMoreThanExactMissingFrontier: true,
  missingUnits: missing.length,
  uniqueDispatchUnits: missing.length,
  imageUnits: missing.filter(unit => unit.capability === "image-semantic").length,
  temporalUnits: missing.filter(unit => unit.capability === "temporal-video-review").length,
  alreadyEvidencedUnits: units.length - missing.length - excluded.length,
  excludedUnits: excluded.length,
  activeVerifierExclusionKeys: activeExclusionKeys,
  rejectedWinnerEdges,
  allRejectedEdgesAbsent,
  sealedInputUnits: units.length,
  missingUnitDigest: digest(missing),
  counterfactualPriority: priority ? {
    file: "build/runtime/maintenance/s15_counterfactual_priority.json",
    sha256: crypto.createHash("sha256").update(fs.readFileSync(priorityPath)).digest("hex"),
    status: priority.status,
    adaptiveWideningDisabled: priority.adaptiveWideningDisabled,
    p0ImageUnits: priority.priority?.p0?.image?.length || 0,
    p0TemporalUnits: priority.priority?.p0?.temporal?.length || 0,
  } : null,
  resolvedQualifiedRoutePerCapability: Object.fromEntries(Object.entries(summary.routing || {}).map(([capability, route]) => [capability, {
    selected: route.selected,
    requestedCapability: route.requestedCapability,
    requestedProvider: route.requestedProvider,
    requestedModel: route.requestedModel,
    qualificationFingerprint: route.qualificationFingerprint,
    routeUnavailableReason: route.routeUnavailableReason || null,
    bypassReason: route.bypassReason,
  }])),
  invariant: "sealed exact recovery frontier -> dedupe -> subtract hash-bound admissible evidence -> dispatch only resulting missing units",
};
const target = path.join(root, "build", "runtime", "maintenance", "s15_zero_transmission_dispatch_plan_proof.json");
const temporary = `${target}.${process.pid}.tmp`;
fs.writeFileSync(temporary, `${JSON.stringify(proof, null, 2)}\n`);
fs.renameSync(temporary, target);
console.log(JSON.stringify(proof, null, 2));
