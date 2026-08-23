#!/usr/bin/env node
// Reconcile already-persisted selected-winner verifier findings into the canonical exact-edge
// exclusion projection. This is provider-free and never edits raw verdict rows.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {episodeFrom} from "./lib/stage_journal.mjs";
import {isS15VerifierEdgeExcluded, normalizeS15VerifierExclusionState, recordS15VerifierRejection, reconcileS15VerifierSummary} from "./lib/s15_verifier_exclusions.mjs";

const ROOT = process.cwd();
const REVIEW = path.join(ROOT, "assets", "history", "_review");
const read = file => JSON.parse(fs.readFileSync(file, "utf8"));
const arg = flag => { const i = process.argv.indexOf(flag); return i >= 0 ? process.argv[i + 1] : ""; };
const writeAtomic = (file, value) => {
  const temporary = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(temporary, file);
};
const EP = episodeFrom(ROOT, arg("--episode") || process.env.EPISODE_ID || "");
if (!EP) throw new Error("cannot resolve episode identity");
const summaryPath = path.resolve(ROOT, arg("--summary") || "build/runtime/maintenance/s15_verifier_repair_dispatch_summary.json");
if (summaryPath === ROOT || !summaryPath.startsWith(`${ROOT}${path.sep}`)) throw new Error("summary path escapes repository root");
const selectionsFile = path.join(REVIEW, "selections.json");
const candidatesFile = path.join(REVIEW, "candidates.json");
if (!fs.existsSync(summaryPath) || !fs.existsSync(selectionsFile)) throw new Error("current verifier summary and selections are required");
const summary = read(summaryPath);
if (!["read-only-plan", "closed"].includes(summary.status) || summary.episode !== EP || summary.stage !== "S15") throw new Error("verifier summary is foreign or not a current S15 plan");
const selections = read(selectionsFile);
const candidates = fs.existsSync(candidatesFile) ? read(candidatesFile) : {items: {}};
if (String(selections.batchHash || "") !== String(summary.batchHash || "")) throw new Error("verifier summary and selections are not bound to the same batch");
const summaryHash = crypto.createHash("sha256").update(fs.readFileSync(summaryPath)).digest("hex");
const before = normalizeS15VerifierExclusionState(selections.verifierExclusions, {episode: EP, batchHash: summary.batchHash});
let after = reconcileS15VerifierSummary(before, {episode: EP, batchHash: summary.batchHash, units: summary.units, summaryHash, recordedAt: new Date().toISOString()});
// An action-required video winner rejected by the temporal contract must not re-enter the
// parent strip/image reservoir under a different contract. Record that related edge only when the
// current item explicitly owns a required action; this is still allocation/candidate/artifact/
// contract-specific and never a candidate-wide blacklist.
const parentSummaryPath = path.join(ROOT, "build", "runtime", "maintenance", "s15_exact_dispatch_summary.json");
if (fs.existsSync(parentSummaryPath)) {
  const parentSummary = read(parentSummaryPath);
  for (const unit of Array.isArray(summary.units) ? summary.units : []) {
    if (unit.capability !== "temporal-video-review") continue;
    for (const allocationId of Array.isArray(unit.allocationIds) ? unit.allocationIds : []) {
      if (candidates.items?.[allocationId]?.actionRequirement?.mode !== "required") continue;
      const parentUnit = (parentSummary.units || []).find(row => row.candidateId === unit.candidateId && String(row.artifactHash).toLowerCase() === String(unit.artifactHash).toLowerCase() && (row.allocationIds || []).includes(allocationId) && row.reviewContract !== unit.reviewContract);
      if (!parentUnit) continue;
      after = recordS15VerifierRejection(after, {
        identity: {allocationId, candidateId: unit.candidateId, artifactHash: parentUnit.artifactHash, reviewContract: parentUnit.reviewContract},
        reason: "verifier-contract-failure",
        errors: [...(unit.evidenceValidation?.errors || []), "action-required video cannot be satisfied by the parent image-semantic contract"],
        evidence: {evidenceHash: summaryHash},
        recordedAt: new Date().toISOString(),
        source: "s15-verifier-summary-related-contract-reconciliation",
      });
    }
  }
}
const beforeKeys = new Set(before.entries.filter(row => row.status === "active").map(row => row.key));
const added = after.entries.filter(row => row.status === "active" && !beforeKeys.has(row.key));
if (added.length) {
  selections.verifierExclusions = after;
  writeAtomic(selectionsFile, selections);
}
const repairPlanPath = path.join(REVIEW, "s15_verifier_repair_work_order.json");
let repairClosed = false;
if (fs.existsSync(repairPlanPath)) {
  const plan = read(repairPlanPath);
  const planUnits = Array.isArray(plan.units) ? plan.units : [];
  const allRejected = planUnits.length > 0 && planUnits.every(unit => isS15VerifierEdgeExcluded(after, unit));
  if (allRejected) {
    writeAtomic(repairPlanPath, {...plan, status: "closed", closedAt: new Date().toISOString(), closureReason: "canonical verifier exclusions reconciled; no active selected-winner repair units", rejectedUnits: planUnits, units: []});
    repairClosed = true;
  }
}
if (summaryPath.endsWith(`${path.sep}s15_verifier_repair_dispatch_summary.json`) && repairClosed && summary.status !== "closed") {
  writeAtomic(summaryPath, {...summary, status: "closed", closedAt: new Date().toISOString(), closureReason: "canonical verifier exclusions reconciled; provider transmission remains closed", activeUnits: [], excludedUnits: (summary.units || []).length});
}
console.log(JSON.stringify({status: added.length ? "reconciled" : "no-op", episode: EP, batchHash: summary.batchHash, summary: path.relative(ROOT, summaryPath).replaceAll("\\", "/"), summaryHash, added: added.map(row => ({allocationId: row.allocationId, candidateId: row.candidateId, artifactHash: row.artifactHash, reviewContract: row.reviewContract, reason: row.reason})), activeExclusions: after.entries.filter(row => row.status === "active").length, repairClosed, transmissionOpened: false}, null, 2));
