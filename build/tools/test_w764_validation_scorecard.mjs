import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import {fileURLToPath} from "node:url";
import {spawnSync} from "node:child_process";
import {appendValidationDefect, computeValidationScorecard, readValidationDefects, validationStageDefinitions} from "./lib/validation_scorecard.mjs";
import {captureCanary, verifyCanary} from "./canary_capture.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const tempParent = path.join(ROOT, ".tmp");
fs.mkdirSync(tempParent, {recursive: true});
const fixture = fs.mkdtempSync(path.join(tempParent, "w764-scorecard-"));
const episode = `EP${String(Date.now() % 1000).padStart(3, "0")}`;
const projectSha = value => crypto.createHash("sha256").update(value).digest("hex");
const write = (relative, contents) => {
  const file = path.join(fixture, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, contents);
  return file;
};
const hash = file => projectSha(fs.readFileSync(file));
const safeHash = `sha256:${"a".repeat(64)}`;

function authoringOutputHash(relative) {
  const target = path.join(fixture, relative), stat = fs.lstatSync(target);
  if (stat.isFile()) return hash(target);
  const rows = [];
  const walk = (dir, prefix) => {
    for (const row of fs.readdirSync(dir, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name))) {
      const file = path.join(dir, row.name), child = `${prefix}/${row.name}`;
      if (row.isDirectory()) walk(file, child);
      else rows.push({path: child, sha256: hash(file)});
    }
  };
  walk(target, relative);
  return projectSha(JSON.stringify(rows));
}

try {
  fs.cpSync(path.join(ROOT, "production"), path.join(fixture, "production"), {recursive: true});
  fs.cpSync(path.join(ROOT, "build/config/duration_budgets.json"), path.join(fixture, "build/config/duration_budgets.json"));
  write("build/episode_cursor.json", JSON.stringify({schemaVersion: 2, episode, stage: {status: "running", id: "P13"}}));
  const authorMapFile = path.join(fixture, "production/AUTHORING_MAP.json");
  const authorMap = JSON.parse(fs.readFileSync(authorMapFile, "utf8"));
  authorMap.stages.push({id: "A07", executable: "fixture-only", requires: [], outputs: ["research/{episode}/extra.json"], reuse: "input-sha256"});
  fs.writeFileSync(authorMapFile, `${JSON.stringify(authorMap, null, 2)}\n`);

  const budgetsFile = path.join(fixture, "build/config/duration_budgets.json");
  const budgets = JSON.parse(fs.readFileSync(budgetsFile, "utf8"));
  for (const row of authorMap.stages) budgets.stages[row.id] = {budgetMs: 1000};
  fs.writeFileSync(budgetsFile, `${JSON.stringify(budgets, null, 2)}\n`);

  const mediaBytes = Buffer.from("fixture still image bytes");
  const mediaHash = projectSha(mediaBytes);
  write("assets/canary-source/still.jpg", mediaBytes);

  const authoringStages = {};
  for (const stage of authorMap.stages) {
    const outputs = [];
    for (const template of stage.outputs) {
      const relative = template.replaceAll("{episode}", episode);
      const target = path.join(fixture, relative);
      fs.mkdirSync(path.dirname(target), {recursive: true});
      if (relative.endsWith(".mp3")) fs.writeFileSync(target, Buffer.from("narration audio fixture"));
      else if (!path.extname(relative)) {
        fs.mkdirSync(target, {recursive: true});
        write(`${relative}/archive_pull.json`, JSON.stringify({items: []}));
      } else if (relative.endsWith("evidence_research.json")) {
        write(relative, JSON.stringify({items: [{provider: "fixture-provider", id: "still-1", localPath: "assets/canary-source/still.jpg", sha256: mediaHash, url: "https://example.test/still-1"}]}));
      } else if (relative.endsWith(".json")) write(relative, JSON.stringify({schemaVersion: 1, stageId: stage.id}));
      else write(relative, `fixture text for ${stage.id}\n`);
      outputs.push({path: relative, sha256: authoringOutputHash(relative)});
    }
    authoringStages[stage.id] = {inputSha256: projectSha("input:" + stage.id), upstreamOutputHashes: [], outputs, status: "success", exitCode: 0, reused: false, attempt: 1, startedAt: "2026-10-26T00:00:00.000Z", endedAt: "2026-10-26T00:00:00.100Z", wallClockMs: 100, bytesWritten: 1};
  }
  write(`research/${episode}/authoring_run.json`, JSON.stringify({schemaVersion: "AuthoringRunV1", episodeId: episode, stages: authoringStages, updatedAt: "2026-10-26T00:00:00.100Z"}));

  const runId = `run-v1-${"b".repeat(64)}`, jobId = "fixture-job";
  write(`build/runtime/pipeline/${episode}/current.json`, JSON.stringify({episodeId: episode, runId, jobId}));
  const executionMap = JSON.parse(fs.readFileSync(path.join(fixture, "production/EXECUTION_MAP.json"), "utf8"));
  for (const stage of executionMap.stages) {
    const stageRunId = `fixture-${stage.id}`;
    const receipt = {
      schemaVersion: "PipelineStageReceiptV1", episodeId: episode, jobId, runId, stageId: stage.id, stageRunId, producerVersion: "fixture",
      inputHashes: {}, dependencies: [], outputs: [], workUnits: [],
      gate: {id: `fixture-${stage.id}`, version: "1", status: "PASS", validationHash: safeHash}, completedAt: "2026-10-26T00:00:00.100Z",
    };
    const receiptPath = `build/runtime/pipeline/${episode}/receipts/${stage.id}.json`;
    const receiptFile = write(receiptPath, JSON.stringify(receipt));
    const attempt = `build/runtime/pipeline/${episode}/runs/${runId}/stages/${stage.id}/attempts/${stageRunId}`;
    write(`${attempt}/result.json`, JSON.stringify({schemaVersion: "PipelineStageResultV1", episodeId: episode, jobId, runId, stageId: stage.id, stageRunId, status: "COMPLETE", receiptPath, receiptHash: `sha256:${hash(receiptFile)}`}));
    const budgetMs = budgets.stages[stage.id].budgetMs;
    write(`build/runtime/stage_wallclock_reviews/${episode}/${stage.id}/${stageRunId}.json`, JSON.stringify({
      schemaVersion: "StageWallclockReviewV1", episode, stage: stage.id, runId: stageRunId, status: "completed",
      startedAt: "2026-10-26T00:00:00.000Z", endedAt: "2026-10-26T00:00:00.100Z", wallMs: 100,
      processCpuMs: null, waitMs: null, peakRssBytes: null, phases: [], workUnits: {fresh: 1, reused: 0, failed: 0, total: 1},
      provider: {calls: null, latencyMs: null}, modelCalls: null,
      profile: {path: null, status: "missing", summary: {samples: 0, topSelf: [], topInclusive: []}},
      history: {completedRuns: 0, medianMs: null, bestMs: null}, budgetMs, verdict: "OK",
      reviewPath: `build/runtime/stage_wallclock_reviews/${episode}/${stage.id}/${stageRunId}.json`, workItemPath: null, reuseAudit: [],
    }));
  }

  const p04ReceiptPath = `build/runtime/pipeline/${episode}/receipts/P04.json`;
  const p04Receipt = JSON.parse(fs.readFileSync(path.join(fixture, p04ReceiptPath), "utf8"));
  const reusedAttemptId = "zz-reused-P04";
  const reusedAttemptPath = `build/runtime/pipeline/${episode}/runs/${runId}/stages/P04/attempts/${reusedAttemptId}`;
  const p04ReceiptFile = path.join(fixture, p04ReceiptPath);
  write(`${reusedAttemptPath}/result.json`, JSON.stringify({schemaVersion: "PipelineStageResultV1", episodeId: episode, jobId, runId, stageId: "P04", stageRunId: p04Receipt.stageRunId, status: "COMPLETE", receiptPath: p04ReceiptPath, receiptHash: `sha256:${hash(p04ReceiptFile)}`}));
  const p04Review = JSON.parse(fs.readFileSync(path.join(fixture, `build/runtime/stage_wallclock_reviews/${episode}/P04/${p04Receipt.stageRunId}.json`), "utf8"));
  p04Review.runId = reusedAttemptId;
  p04Review.wallMs = 200;
  p04Review.reviewPath = `build/runtime/stage_wallclock_reviews/${episode}/P04/${reusedAttemptId}.json`;
  write(p04Review.reviewPath, JSON.stringify(p04Review));

  const stageList = validationStageDefinitions(fixture);
  assert.equal(stageList.length, authorMap.stages.length + executionMap.stages.length);
  assert.ok(stageList.some(row => row.id === "A07"), "stage list follows the authoring map");
  const clean = computeValidationScorecard({root: fixture, passId: "clean-pass"});
  assert.equal(clean.status, "CLEAN", JSON.stringify(clean.blockers));
  assert.equal(clean.stages.length, stageList.length);
  assert.equal(clean.stages.find(row => row.id === "P04").reuse, "identity-reuse");
  assert.equal(clean.stages.find(row => row.id === "P04").wallClockMs, 200);
  const scorecardCli = spawnSync(process.execPath, [path.join(ROOT, "build/tools/validation_scorecard.mjs"), "--pass", "clean-pass", "--json"], {cwd: fixture, encoding: "utf8"});
  assert.equal(scorecardCli.status, 0, scorecardCli.stderr);
  assert.equal(JSON.parse(scorecardCli.stdout).status, "CLEAN");
  const badScorecardCli = spawnSync(process.execPath, [path.join(ROOT, "build/tools/validation_scorecard.mjs"), "--pass", "clean-pass", "--unexpected"], {cwd: fixture, encoding: "utf8"});
  assert.equal(badScorecardCli.status, 1);
  assert.match(badScorecardCli.stderr, /unknown option/u);

  const missingPath = path.join(fixture, `build/runtime/pipeline/${episode}/receipts/P05.json`);
  const missingBytes = fs.readFileSync(missingPath);
  fs.rmSync(missingPath);
  const missing = computeValidationScorecard({root: fixture, passId: "missing-pass"});
  assert.equal(missing.stages.find(row => row.id === "P05").status, "FAIL");
  assert.ok(missing.stages.find(row => row.id === "P05").reasons.includes("missing-evidence"));
  fs.writeFileSync(missingPath, missingBytes);

  const wallPath = path.join(fixture, `build/runtime/stage_wallclock_reviews/${episode}/P03/fixture-P03.json`);
  const wall = JSON.parse(fs.readFileSync(wallPath, "utf8"));
  wall.wallMs = budgets.stages.P03.budgetMs + 1;
  fs.writeFileSync(wallPath, JSON.stringify(wall));
  const overBudget = computeValidationScorecard({root: fixture, passId: "slow-pass"});
  assert.ok(overBudget.stages.find(row => row.id === "P03").reasons.includes("over-budget"));
  fs.writeFileSync(wallPath, JSON.stringify({...wall, wallMs: 100}));

  appendValidationDefect({root: fixture, passId: "intervention-pass", stageId: "P04", kind: "intervention", summary: "director unblocked stage", intervention: true});
  const intervened = computeValidationScorecard({root: fixture, passId: "intervention-pass"});
  assert.equal(intervened.status, "BLOCKED");
  assert.ok(intervened.blockers.some(row => row.reason === "intervention-recorded"));
  assert.equal(readValidationDefects({root: fixture}).length, 1);
  const defectCli = spawnSync(process.execPath, [path.join(ROOT, "build/tools/validation_scorecard.mjs"), "--defect", "--pass", "cli-defect", "--stage", "A01", "--kind", "slow", "--summary", "fixture row"], {cwd: fixture, encoding: "utf8"});
  assert.equal(defectCli.status, 0, defectCli.stderr);
  const cliRow = JSON.parse(defectCli.stdout);
  assert.equal(cliRow.fixCommit, null);
  const fixedCli = spawnSync(process.execPath, [path.join(ROOT, "build/tools/validation_scorecard.mjs"), "--fix-defect", cliRow.rowId, "--fix", "0123456789abcde"], {cwd: fixture, encoding: "utf8"});
  assert.equal(fixedCli.status, 0, fixedCli.stderr);
  assert.equal(JSON.parse(fixedCli.stdout).fixCommit, "0123456789abcde");

  const out = "build/runtime/validation/canary_fixture";
  const captured = captureCanary({root: fixture, passId: "clean-pass", out});
  assert.ok(captured.fixtureId.startsWith("sha256:"));
  const verified = verifyCanary({root: fixture, directory: out});
  assert.equal(verified.ok, true);
  const manifest = JSON.parse(fs.readFileSync(path.join(fixture, captured.manifestPath), "utf8"));
  assert.ok(manifest.artifacts.some(row => row.kind === "narration-audio"));
  assert.ok(manifest.artifacts.some(row => row.kind === "text"));
  assert.equal(manifest.media.length, 1);
  assert.equal(manifest.media[0].provider, "fixture-provider");
  assert.equal(manifest.media[0].id, "still-1");
  assert.ok(manifest.artifacts.every(row => !/\.(?:jpg|jpeg|png|mp4|mov)$/iu.test(row.sourcePath)));
  const captureCli = spawnSync(process.execPath, [path.join(ROOT, "build/tools/canary_capture.mjs"), "--pass", "clean-pass", "--out", "build/runtime/validation/cli_canary", "capture"], {cwd: fixture, encoding: "utf8"});
  assert.equal(captureCli.status, 0, captureCli.stderr);
  assert.equal(JSON.parse(captureCli.stdout).fixtureId.startsWith("sha256:"), true);
  const objectPath = path.join(fixture, out, manifest.artifacts[0].fixturePath);
  fs.appendFileSync(objectPath, "tamper");
  assert.throws(() => verifyCanary({root: fixture, directory: out}), /hash or size mismatch/u);
  const verifyCli = spawnSync(process.execPath, [path.join(ROOT, "build/tools/canary_capture.mjs"), "--verify", out], {cwd: fixture, encoding: "utf8"});
  assert.equal(verifyCli.status, 1);
  assert.match(verifyCli.stderr, /hash or size mismatch/u);
  const badVerifyCli = spawnSync(process.execPath, [path.join(ROOT, "build/tools/canary_capture.mjs"), "--verify", out, "unexpected"], {cwd: fixture, encoding: "utf8"});
  assert.equal(badVerifyCli.status, 1);
  assert.match(badVerifyCli.stderr, /usage/u);
  assert.throws(() => captureCanary({root: fixture, passId: "intervention-pass", out: "build/runtime/validation/blocked-capture"}), /requires a CLEAN pass/u);

  const defectFile = path.join(fixture, "build/runtime/validation/defects.jsonl");
  fs.appendFileSync(defectFile, "{bad row}\n");
  assert.throws(() => readValidationDefects({root: fixture}), /malformed/u);
  process.stdout.write("W764 validation scorecard and canary fixtures PASS\n");
} finally {
  fs.rmSync(fixture, {recursive: true, force: true});
}
