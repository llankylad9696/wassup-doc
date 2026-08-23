#!/usr/bin/env node
// Emit a bounded, provider-free plan for CURRENT selected winners that fail the independent S15
// verifier.  This is a producer, not a repair executor: it never edits selections or discovers
// candidates.  The generated work order is the only input accepted by --verifier-repair.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {episodeFrom} from "./lib/stage_journal.mjs";
import {classifyS15SelectedWinner, buildS15VerifierRepairWorkOrder} from "./lib/s15_evidence_repair.mjs";

const ROOT = process.cwd();
const REVIEW = path.join(ROOT, "assets", "history", "_review");
const SUMMARY = path.join(ROOT, "build", "runtime", "maintenance", "s15_exact_dispatch_summary.json");
const REPAIR_SUMMARY = path.join(ROOT, "build", "runtime", "maintenance", "s15_verifier_repair_dispatch_summary.json");
const OUTPUT = path.join(REVIEW, "s15_verifier_repair_work_order.json");
const read = file => JSON.parse(fs.readFileSync(file, "utf8"));
const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const writeAtomic = (file, value) => { const temporary = `${file}.${process.pid}.tmp`; fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, {flag: "wx"}); fs.renameSync(temporary, file); };
const arg = flag => { const i = process.argv.indexOf(flag); return i >= 0 ? process.argv[i + 1] : ""; };
const EP = episodeFrom(ROOT, arg("--episode") || process.env.EPISODE_ID || "");
if (!EP) throw new Error("cannot resolve episode identity");
const candidatesFile = path.join(REVIEW, "candidates.json");
const selectionsFile = path.join(REVIEW, "selections.json");
if (!fs.existsSync(candidatesFile) || !fs.existsSync(selectionsFile) || !fs.existsSync(SUMMARY)) throw new Error("current candidates, selections, and exact dispatch summary are required");
const candidates = read(candidatesFile), selections = read(selectionsFile), summary = read(SUMMARY);
if (candidates.batchHash !== summary.batchHash || summary.episode !== EP || summary.stage !== "S15" || summary.status !== "read-only-plan") throw new Error("current candidates and exact dispatch summary are not bound to the same episode/batch");
const selected = selections.assignmentState?.provisionalSelections && typeof selections.assignmentState.provisionalSelections === "object"
  ? selections.assignmentState.provisionalSelections
  : selections.items || {};
const verdictsByName = selections.candidateVerdicts || {};
const rows = [];
for (const [allocationId, selection] of Object.entries(selected)) {
  const record = candidates.items?.[allocationId];
  if (!record || record.outcome !== "selected" || !selection?.pick) continue;
  const candidate = (record.candidates || []).find(row => String(row?.id) === String(selection.pick));
  const verdict = (verdictsByName[allocationId] || []).find(row => String(row?.id) === String(selection.pick));
  if (!candidate || !verdict) continue;
  const unit = (summary.units || []).find(row => String(row?.candidateId) === String(candidate.id) && Array.isArray(row?.allocationIds) && row.allocationIds.map(String).includes(String(allocationId)));
  if (!unit) continue;
  const classified = classifyS15SelectedWinner({allocationId, candidate, item: record, verdict, selectionOverride: selection, artifactHash: candidate.reviewEvidence?.artifactSha256, reviewedCount: (verdictsByName[allocationId] || []).length, unit});
  if (classified.canonicalEvidenceComplete) continue;
  rows.push({...classified, unit});
}
if (rows.length === 0) throw new Error("no current selected-winner verifier defects found; refusing to emit an empty repair plan");
// The parent allocation summary is intentionally semantic/image-first for materialized strips,
// including video candidates. A selected winner whose verifier defect is specifically a missing
// action window is a temporal contract, however: route it through the qualified temporal lane and
// never let the image lane silently answer an action question. Keep candidate/artifact/allocation
// identity unchanged while upgrading only the capability contract for this repair.
const normalizeRepairUnit = row => row.classification === "TEMPORAL_ACTION_WINDOW_MISSING"
  ? {...row.unit, reviewContract: "s15-temporal-fallback-v1", capability: "temporal-video-review", modality: "video", mediaType: "video"}
  : row.unit;
const repairRows = rows.map(row => ({...row, unit: normalizeRepairUnit(row)}));
const repairUnitRows = repairRows.map(row => row.unit);
const repairIdentity = sha256(JSON.stringify({episode: EP, batchHash: summary.batchHash, parentRecoveryId: summary.recoveryId, units: repairUnitRows.map(row => [row.allocationIds?.[0], row.candidateId, row.reviewContract, row.artifactHash])}));
const repairRecoveryId = `S15R-VR-${EP}-${repairIdentity.slice(0, 16)}`;
const repairFrontierDigest = sha256(JSON.stringify(repairUnitRows.map(row => ({allocationIds: row.allocationIds, candidateId: row.candidateId, reviewContract: row.reviewContract, artifactHash: row.artifactHash, capability: row.capability, modality: row.modality}))));
const repairSummary = {
  ...summary,
  status: "read-only-plan",
  purpose: "selected-winner-verifier-repair",
  parentRecoveryId: summary.recoveryId,
  parentFrontierDigest: summary.frontierDigest,
  recoveryId: repairRecoveryId,
  frontierDigest: repairFrontierDigest,
  units: repairUnitRows,
  unresolvedAllocationRows: rows.length,
  uniqueReviewUnits: repairUnitRows.length,
  unitsActuallyRequiringNewExternalInference: rows.filter(row => row.requiresFreshInference).length,
  generatedAt: new Date().toISOString(),
};
const plan = buildS15VerifierRepairWorkOrder({
  episode: EP,
  batchHash: summary.batchHash,
  recoveryId: repairRecoveryId,
  frontierDigest: repairFrontierDigest,
  generatedAt: new Date().toISOString(),
  units: repairRows,
});
plan.dispatchSummaryPath = path.relative(ROOT, REPAIR_SUMMARY).replaceAll("\\", "/");
writeAtomic(REPAIR_SUMMARY, repairSummary);
writeAtomic(OUTPUT, plan);
console.log(JSON.stringify({output: path.relative(ROOT, OUTPUT).replaceAll("\\", "/"), episode: EP, batchHash: plan.batchHash, count: plan.count, classifications: Object.fromEntries(plan.units.reduce((m, row) => m.set(row.classification, (m.get(row.classification) || 0) + 1), new Map())), providerFreeRecovery: plan.units.filter(row => row.providerFreeRecovery).length, requiresFreshInference: plan.units.filter(row => row.requiresFreshInference).length}, null, 2));
