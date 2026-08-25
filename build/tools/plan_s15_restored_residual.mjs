#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {buildS15RestoredResidualPlan, persistS15RestoredResidualDispatchSummary} from "./lib/s15_restored_residual_plan.mjs";
import {lookupLedgerVerdictsByContent} from "./lib/media_review_ledger.mjs";

const root = process.cwd();
const readJson = relative => JSON.parse(fs.readFileSync(path.join(root, relative), "utf8"));
const snapshot = readJson("assets/history/_review/s15_parent_assignment_snapshot.v1.json");
const candidates = readJson("assets/history/_review/candidates.json");
const selections = readJson("assets/history/_review/selections.json");
const historyManifest = readJson("assets/history/history_manifest.json");
const outputFile = path.join(root, "build/runtime/maintenance/s15_restored_residual_dispatch_summary.json");
const priorPlan = fs.existsSync(outputFile) ? JSON.parse(fs.readFileSync(outputFile, "utf8")) : null;

const result = buildS15RestoredResidualPlan({
  snapshot,
  candidates,
  selections,
  historyManifestRows: Array.isArray(historyManifest) ? historyManifest : historyManifest.assets || [],
  priorPlan,
  lookupVerdictsByContent: input => lookupLedgerVerdictsByContent(root, input),
});
persistS15RestoredResidualDispatchSummary({root, summary: result.summary});
process.stdout.write(`${JSON.stringify({status: result.status, planIdentity: result.planIdentity, identicalOccurrences: result.identicalOccurrences, summary: "build/runtime/maintenance/s15_restored_residual_dispatch_summary.json"}, null, 2)}\n`);
