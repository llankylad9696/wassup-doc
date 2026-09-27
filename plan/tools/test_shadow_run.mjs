import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { shadowRun } from "./shadow_run.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
fs.mkdirSync(path.join(ROOT, ".tmp"), { recursive: true });
const tempRoot = fs.mkdtempSync(path.join(ROOT, ".tmp", "shadow-run-regression-"));
const sourceRoot = path.join(tempRoot, "fixture-channel");
const outputRoot = path.join(tempRoot, "runs");
const writeJson = (relative, value) => {
  const target = path.join(sourceRoot, ...relative.split("/"));
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, `${JSON.stringify(value, null, 2)}\n`);
};
const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");

try {
  fs.mkdirSync(sourceRoot, { recursive: true });
  writeJson("build/episode_cursor.json", { episode: "EP900", generatedAt: "fixture", stage: { id: "S12", status: "NOT_STARTED" }, recovery: { lastValidCompleted: { id: "S11" } } });
  writeJson("build/media_plan.json", {
    schemaVersion: 3,
    episode: "EP900",
    durationSec: 1,
    items: [
      { name: "beat-one-shot001-owned-miss", allocationId: "beat-one-primary", scriptBeatId: "beat-one", timelineStartSec: 0, timelineEndSec: 1, visualIntent: "Show the harbour colour marker", evidenceSources: [{ id: "S1" }] },
      { name: "beat-one-shot001-history", allocationId: "beat-one-primary", scriptBeatId: "beat-one", timelineStartSec: 0, timelineEndSec: 1, visualIntent: "Show the harbour colour marker", evidenceSources: [{ id: "S1" }] },
    ],
  });
  writeJson("build/intelligence/channel_profile.json", { channel_id: "fixture-channel", channel_name: "Fixture Channel", format_id: "documentary", audience: { language: "en-GB" } });
  writeJson("scripts/EP900/beats.json", { episode: "EP900", beats: [{ id: "beat-one", sectionTitle: "One | The colour", narration: "The harbour's colour shifts beside the centre marker.", visualIntent: "Harbour evidence", approxDurationSec: 1 }] });
  writeJson("videos/EP900/build/transcript/audio.json", { text: "The harbour's colour shifts beside the centre marker.", language: "en-GB", segments: [{ start: 0, end: 1, text: "The harbour's colour shifts beside the centre marker." }] });
  writeJson("assets/history/_review/library_inventory.json", { schemaVersion: 1, episode: "EP900", producerRunId: "fixture-library-producer", batchHash: sha256("fixture-inventory"), files: [{ id: "fixture-library-file", fileSha256: sha256("fixture-library-file"), kind: "image", role: "subject-media", rights: { license: "fixture", rightsStatus: "approved" } }] });
  writeJson("assets/history/_review/library_review.json", { schemaVersion: 1, batchHash: sha256("fixture-inventory"), reviewerRole: "independent-media-critic", items: { "beat-one-owned-miss": { outcome: "documented-miss", reason: "The fixture library has no matching local candidate.", reviewedCandidates: [] } } });
  writeJson("assets/history/_review/library_review_attestation.json", { schemaVersion: 1, episode: "EP900", inventoryBatchHash: sha256("fixture-inventory"), producerRunId: "fixture-library-producer", reviewerRunId: "fixture-library-reviewer", policy: { schemaVersion: 1, policy: "media-review-cost-policy", initialReviewBudgetPerBeat: 3, maxExpansionRounds: 3, maxReviewedPerBeat: 6, maxNewJudgmentsPerRun: 48 } });
  const transientMedia = path.join(sourceRoot, "build/runtime/episode-media/EP900/generated/temporary.png");
  fs.mkdirSync(path.dirname(transientMedia), { recursive: true });
  fs.writeFileSync(transientMedia, "fixture media bytes");
  fs.mkdirSync(path.join(sourceRoot, ".git"), { recursive: true });
  fs.writeFileSync(path.join(sourceRoot, ".git", "HEAD"), "must-not-copy\n");
  fs.mkdirSync(path.join(sourceRoot, "node_modules"), { recursive: true });
  fs.writeFileSync(path.join(sourceRoot, "node_modules", "must-not-copy"), "fixture\n");
  fs.mkdirSync(path.join(sourceRoot, ".tmp"), { recursive: true });
  fs.writeFileSync(path.join(sourceRoot, ".tmp", "must-not-copy"), "fixture\n");
  const largeFile = fs.openSync(path.join(sourceRoot, "large-media.bin"), "w");
  fs.ftruncateSync(largeFile, 25 * 1024 * 1024 + 1);
  fs.closeSync(largeFile);

  const planBefore = sha256(fs.readFileSync(path.join(sourceRoot, "build", "media_plan.json")));
  const report = await shadowRun({ channel: "fixture-channel", fromStage: "S12", sourceRoot, outputRoot });
  assert.equal(report.status, "succeeded", JSON.stringify(report.failure));
  assert.equal(report.closed, true);
  assert.equal(report.destructiveReset, false);
  assert.equal(report.summary.lastStage, "S30");
  assert.ok(report.mediaRetention.filesRemoved >= 1, "S30 purges transient episode media from the shadow copy");
  assert.equal(report.prerequisites.planItems, 2);
  assert.equal(report.prerequisites.uniqueAllocations, 1);
  assert.deepEqual(report.stageResults.map((stage) => stage.id), ["S12", "S13", "S14", "S15", "S16", "S17", "S18", "S19", "S20", "S21", "S22", "S23", "S24", "S25", "S26", "S27", "S26", "S28", "S29", "S30"]);
  assert.equal(report.stageResults.find((stage) => stage.id === "S13").assignments, 1);
  assert.ok(report.copy.reasons["large-file"] >= 1, "large repository files are excluded from the shadow copy");
  assert.ok(report.copy.excludedDirectories >= 3, "git, dependencies and transient temp state are excluded");
  assert.ok(!fs.existsSync(path.join(report.shadowRoot, ".git")));
  assert.ok(!fs.existsSync(path.join(report.shadowRoot, "node_modules")));
  assert.ok(!fs.existsSync(path.join(report.shadowRoot, ".tmp")));
  assert.ok(!fs.existsSync(path.join(report.shadowRoot, "build/runtime/episode-media/EP900/generated/temporary.png")));
  assert.equal(sha256(fs.readFileSync(path.join(sourceRoot, "build", "media_plan.json"))), planBefore, "shadow run leaves its source copy untouched");
  console.log("shadow runner: PASS (fixture copy, mocked S12-S30, non-destructive S30)");
} finally {
  fs.rmSync(tempRoot, { recursive: true, force: true });
}
