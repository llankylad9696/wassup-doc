#!/usr/bin/env node
// One-shot migration for the known pre-8067bfa terminal-review partial-write incident.  This is
// deliberately narrower than a general "repair artifacts" command: it reverses only the exact
// subset that resolve_review_gaps.mjs can prove it converted, and it verifies the original batch
// identity before committing any replacement files.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { verifyGateIntegrity } from "./lib/gate_integrity.mjs";
import { computeBatchHash } from "./lib/batch_hash.mjs";
import { planContentHash } from "./lib/plan_binding.mjs";
import { renameWithRetry } from "./lib/invocation_log.mjs";
import { terminalPartialRecoveryEligibility } from "./lib/terminal_review_recovery.mjs";

verifyGateIntegrity("repair_terminal_review_state.mjs");
const ROOT = process.cwd();
const argv = process.argv.slice(2);
const arg = (flag, fallback = null) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] ?? fallback : fallback; };
const episode = String(arg("--episode", "")).toUpperCase();
const jobFile = arg("--job");
const expectedBatchHash = arg("--expected-batch");
if (!episode || !jobFile || !expectedBatchHash) throw new Error("repair_terminal_review_state: --episode, --job, and --expected-batch are required");

const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");
const jsonText = (value) => `${JSON.stringify(value, null, 2)}\n`;
const resolve = (file) => path.isAbsolute(file) ? file : path.resolve(ROOT, file);
const job = read(resolve(jobFile));
const eligibility = terminalPartialRecoveryEligibility({root: ROOT, episode, job, expectedBatchHash});
if (!eligibility) throw new Error("repair_terminal_review_state: current artifacts do not match the known partial terminal-conversion shape; refusing migration");

const candidatesFile = eligibility.candidatesFile;
const planFile = eligibility.planFile;
const missesFile = eligibility.missesFile;
const gapsFile = eligibility.gapFile;
const shortlistFile = path.join(ROOT, "assets", "history", "_review", "shortlist.json");
const selectionsFile = path.join(ROOT, "assets", "history", "_review", "selections.json");
const candidates = read(candidatesFile);
const plan = read(planFile);
const misses = read(missesFile);
const gaps = read(gapsFile);
const shortlist = read(shortlistFile);
const selections = read(selectionsFile);
const oldBatchHash = String(candidates.batchHash || "");
const planByName = new Map((plan.items || []).map((item) => [item.name, item]));

for (const name of eligibility.convertedNames) {
  const item = planByName.get(name);
  const generated = planByName.get(`${name}_generated`);
  const ladder = Array.isArray(item.fallbackLadder) ? item.fallbackLadder.filter((tier) => tier !== "generated-last") : [];
  if (!ladder.length || ladder.includes("generated-last") || item.tier !== ladder[Number(item.rung) - 1])
    throw new Error(`${name}: terminal rollback cannot prove the pre-terminal fallback ladder`);
  item.outcome = "selected";
  item.fallbackLadder = ladder;
  delete misses.items[name];
  candidates.items[name].outcome = "selected";
  const generatedIndex = plan.items.indexOf(generated);
  if (generatedIndex < 0) throw new Error(`${name}: generated terminal is not present in media_plan.json`);
  plan.items.splice(generatedIndex, 1);
}

const planText = jsonText(plan);
const restoredPlanSha256 = sha256(planText);
const restoredPlanContentSha256 = planContentHash(plan);
candidates.planSha256 = restoredPlanSha256;
candidates.planContentSha256 = restoredPlanContentSha256;
candidates.batchHash = computeBatchHash(candidates);
if (candidates.batchHash !== expectedBatchHash)
  throw new Error(`repair_terminal_review_state: rollback would produce batch ${candidates.batchHash}, not the recorded pre-terminal batch ${expectedBatchHash}`);

for (const record of Object.values(candidates.items || {})) {
  for (const candidate of record.candidates || []) {
    if (candidate.reviewEvidence) candidate.reviewEvidence.batchHash = candidates.batchHash;
  }
}
shortlist.batchHash = candidates.batchHash;
misses.batchHash = candidates.batchHash;
selections.batchHash = candidates.batchHash;
const restoredGaps = [...(gaps.gaps || []).filter((gap) => gap?.source !== "review-quality"), ...eligibility.expectedNames
  .map((name) => job.state.qualityGapRecovery.gaps.find((gap) => gap?.name === name))
  .filter(Boolean)]
  .filter((gap, index, rows) => rows.findIndex((candidate) => candidate.name === gap.name && candidate.source === gap.source) === index)
  .sort((a, b) => String(a.name).localeCompare(String(b.name)));
gaps.episode = episode;
gaps.batchHash = candidates.batchHash;
gaps.gaps = restoredGaps;
gaps.generatedAt = new Date().toISOString();

const receiptFile = path.join(ROOT, "build", "runtime", "terminal-review-repair-receipt.json");
const receipt = {
  schemaVersion: 1,
  kind: "terminal-review-partial-write-repair",
  episode,
  jobId: job.jobId || null,
  convertedNames: eligibility.convertedNames,
  restoredGapCount: restoredGaps.filter((gap) => gap.source === "review-quality").length,
  oldBatchHash,
  restoredBatchHash: candidates.batchHash,
  recordedBatchHash: expectedBatchHash,
  restoredPlanSha256,
  restoredAt: new Date().toISOString(),
};

// Stage all replacements before touching the live files.  Retain a runtime backup and a receipt
// for audit/recovery; no source media or committed artifacts are deleted.
const transactionDir = path.join(ROOT, "build", "runtime", `terminal-review-repair-${process.pid}-${crypto.randomUUID()}`);
fs.mkdirSync(transactionDir, {recursive: true});
const writes = new Map([
  [planFile, planText],
  [candidatesFile, jsonText(candidates)],
  [shortlistFile, jsonText(shortlist)],
  [missesFile, jsonText(misses)],
  [selectionsFile, jsonText(selections)],
  [gapsFile, jsonText(gaps)],
  [receiptFile, jsonText(receipt)],
]);
const backups = [];
try {
  for (const [file, text] of writes) {
    fs.mkdirSync(path.dirname(file), {recursive: true});
    const backup = path.join(transactionDir, `${backups.length}.bak`);
    if (fs.existsSync(file)) { fs.copyFileSync(file, backup); backups.push({file, backup}); }
    const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
    fs.writeFileSync(temp, text);
    renameWithRetry(temp, file, {attempts: 20, delayMs: 75});
  }
} catch (error) {
  for (const {file, backup} of backups.reverse()) {
    try {
      const temp = `${file}.${process.pid}.${crypto.randomUUID()}.rollback.tmp`;
      fs.copyFileSync(backup, temp);
      renameWithRetry(temp, file, {attempts: 20, delayMs: 75});
    } catch { /* preserve the original error and the runtime backup for manual inspection */ }
  }
  throw error;
}
console.log(`repair_terminal_review_state: restored ${eligibility.convertedNames.length} partial terminal conversion(s); batch ${candidates.batchHash}; receipt ${path.relative(ROOT, receiptFile)}`);
