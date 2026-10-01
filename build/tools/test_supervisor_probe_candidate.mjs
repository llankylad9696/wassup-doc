import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { AutopilotSupervisor } from "./lib/autopilot_supervisor.mjs";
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

test("pool-first release adoption preserves completed sourcing work on a copied Video 1 job", () => {
  const scratch = path.join(ROOT, ".tmp");
  fs.mkdirSync(scratch, { recursive: true });
  const channelRoot = fs.mkdtempSync(path.join(scratch, "w191-upgrade-probe-copy-"));
  const episode = "EP900";
  const candidateHash = "c".repeat(64);
  const jobDirectory = path.join(channelRoot, "production/jobs/video1-copy");
  try {
    fs.mkdirSync(jobDirectory, {recursive: true});
    fs.mkdirSync(path.join(channelRoot, "production"), {recursive: true});
    fs.copyFileSync(path.join(ROOT, "production/EXECUTION_MAP.json"), path.join(channelRoot, "production/EXECUTION_MAP.json"));
    write(channelRoot, "build/media_plan.json", {schemaVersion: 3, episode, flowId: "pool-first-v1", items: []});
    write(channelRoot, "build/intelligence/channel_profile.json", {channel_id: "titanic-works", domain_strategy: "engineering-megaprojects"});
    write(channelRoot, "build/episode_cursor.json", {episode, stage: {id: "S15", status: "NOT_STARTED"}, recovery: {lastValidCompleted: {id: "S14"}}});
    const job = {
      schemaVersion: 1,
      jobId: "video1-copy",
      episode,
      state: {status: "ready", lastProgressStage: "S14", completedStages: ["S09", "S10", "S11", "S12", "S13", "S14"]},
    };
    write(channelRoot, "production/jobs/video1-copy/job.json", job);
    const jobFile = path.join(jobDirectory, "job.json");
    const before = fs.readFileSync(jobFile);
    const supervisor = new AutopilotSupervisor({
      root: channelRoot,
      executor: {},
      reasoningAdapter: {},
      candidateEngineRoot: ROOT,
      candidateEngineTreeHash: candidateHash,
      getEngineTreeHash: () => candidateHash,
    });
    const adoption = supervisor.adoptPoolFirstFlowReleaseRevision({
      dir: jobDirectory,
      job,
      release: {engineTreeHash: candidateHash},
      resolveFlow: () => ({ok: true, flowId: "pool-first-v1"}),
    });
    assert.equal(adoption.ok, true);
    assert.equal(adoption.alreadyPoolFirst, true, "the existing pool-first plan does not trigger the one-time S09-S30 route revision");
    assert.deepEqual(fs.readFileSync(jobFile), before, "release adoption leaves the copied job evidence byte-identical");

    const probe = probeSupervisor({channelRoot, candidateEngineRoot: ROOT, candidateEngineTreeHash: candidateHash});
    const row = probe.rows.find(item => item.folder === "video1-copy");
    assert.equal(row.stage, "S14", "the read-only candidate probe sees the completed sourcing boundary");
    assert.equal(row.claimable, true, "the supervisor can continue at the next stage without reopening S09-S14");
    const cli = spawnSync(process.execPath, [
      path.join(ROOT, "build/tools/supervisor_probe.mjs"),
      "--json",
      "--candidate-engine-root", ROOT,
      "--candidate-engine-tree-hash", candidateHash,
    ], {cwd: channelRoot, encoding: "utf8", timeout: 30_000, windowsHide: true});
    assert.equal(cli.status, 0, `supervisor_probe CLI failed on copied job: ${cli.stderr}`);
    const cliReport = JSON.parse(cli.stdout);
    const cliRow = cliReport.rows.find(item => item.folder === "video1-copy");
    assert.equal(cliRow.stage, "S14", "the supervisor_probe CLI sees the copied completed sourcing boundary");
    assert.equal(cliRow.claimable, true, "the CLI can continue at the next stage without reopening S09-S14");
    assert.deepEqual(fs.readFileSync(jobFile), before, "supervisor_probe does not mutate the copied job");
    assert.deepEqual(JSON.parse(fs.readFileSync(jobFile, "utf8")).state.completedStages, job.state.completedStages);
  } finally {
    fs.rmSync(channelRoot, {recursive: true, force: true});
  }
});
