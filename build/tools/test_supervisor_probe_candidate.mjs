import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { probeSupervisor } from "./supervisor_probe.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const write = (root, relative, value) => {
  const file = path.join(root, ...relative.split("/"));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
};

test("supervisor probe reads the candidate release config and engine-tree hash", () => {
  const scratch = path.join(ROOT, ".tmp");
  fs.mkdirSync(scratch, { recursive: true });
  const root = fs.mkdtempSync(path.join(scratch, "w119-supervisor-probe-"));
  const candidateRoot = path.join(root, "candidate-engine");
  const channelRoot = path.join(root, "channel");
  try {
    const candidatePolicy = JSON.parse(fs.readFileSync(path.join(ROOT, "production/SUPERVISOR_POLICY.json"), "utf8"));
    candidatePolicy.activeRoot = "production/candidate-jobs";
    write(candidateRoot, "production/SUPERVISOR_POLICY.json", candidatePolicy);
    for (const relative of ["build/schemas/creative_author_policy.schema.json", "build/config/llm_routing.json"]) {
      const target = path.join(candidateRoot, relative);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(path.join(ROOT, relative), target);
    }

  const candidateHash = "a".repeat(64);
  const oldHash = "b".repeat(64);
  const repairId = "repair-candidate-config-1";
  const fingerprint = "failure-fingerprint-1";
  write(channelRoot, "build/runtime/repair_queue/repair-candidate-config-1.json", {
    repairId,
    status: "pending",
    engineTreeHash: oldHash,
    shippedEngineTreeHash: candidateHash,
    failureFingerprint: fingerprint,
    retry: { maxAttempts: 1, attempted: false },
  });
  write(channelRoot, "production/candidate-jobs/fixture-job/job.json", {
    jobId: "fixture-job",
    episode: "EP900",
    state: {
      status: "blocked-engine-defect-repair-pending",
      lastProgressStage: "S09",
      failure: { repairId, repairFingerprint: fingerprint, stage: "S09" },
    },
  });
  write(channelRoot, "production/candidate-jobs/unknown-fixture-job/job.json", {
    jobId: "unknown-fixture-job",
    episode: "EP901",
    state: {
      status: "blocked-unknown-failure-classification",
      lastProgressStage: "S12",
      failure: {classification: "stale-reconciliation-provider-budget", stage: "S12"},
      failureDisposition: {class: "unknown", action: "fail-closed", unknownClassification: "stale-reconciliation-provider-budget", blockedEngineTreeHash: oldHash, humanRequired: true},
    },
  });

    const result = probeSupervisor({ channelRoot, candidateEngineRoot: candidateRoot, candidateEngineTreeHash: candidateHash });
    assert.equal(result.candidateEngineRoot, candidateRoot);
    assert.equal(result.candidateEngineTreeHash, candidateHash);
    assert.equal(result.rows.length, 2, "the candidate policy's activeRoot is used");
    const repairRow = result.rows.find(row => row.folder === "fixture-job");
    const unknownRow = result.rows.find(row => row.folder === "unknown-fixture-job");
    assert.equal(repairRow.claimable, true, "the candidate release tree hash un-parks the repair-pending job");
    assert.equal(unknownRow.claimable, true, "a newer candidate release un-parks an unknown-classification job once");
    assert.deepEqual(result.idle, []);

    const unchanged = probeSupervisor({ channelRoot, candidateEngineRoot: candidateRoot, candidateEngineTreeHash: oldHash });
    assert.equal(unchanged.rows.find(row => row.folder === "fixture-job").claimable, false, "the same engine tree hash cannot authorize the one post-release repair retry");
    assert.equal(unchanged.rows.find(row => row.folder === "unknown-fixture-job").claimable, false, "the release recorded on an unknown-classification block must differ before re-evaluation");
    assert.equal(unchanged.idle.length, 2);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
