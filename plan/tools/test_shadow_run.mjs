import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { copyProjectTree, shadowRun } from "./shadow_run.mjs";
import { mockSourceBatch } from "../../engine/tests/fixtures/pipeline_mock_responses.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const episode = `EP${String(Date.now()).slice(-3)}`;
fs.mkdirSync(path.join(ROOT, ".tmp"), { recursive: true });
const tempRoot = fs.mkdtempSync(path.join(ROOT, ".tmp", "shadow-run-regression-"));
const sourceRoot = path.join(tempRoot, "fixture-channel");
const outputRoot = path.join(tempRoot, "runs");
const writeJsonAt = (root, relative, value) => {
  const target = path.join(root, ...relative.split("/"));
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, `${JSON.stringify(value, null, 2)}\n`);
};
const writeJson = (relative, value) => writeJsonAt(sourceRoot, relative, value);
const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");

{
  const copySource = path.join(tempRoot, "profile-copy-source"), copyTarget = path.join(tempRoot, "profile-copy-target");
  fs.mkdirSync(path.join(copySource, "build/intelligence"), {recursive: true});
  const profile = path.join(copySource, "build/intelligence/channel_profile.json");
  fs.writeFileSync(profile, '{"domain_strategy":"engineering-megaprojects"}');
  fs.appendFileSync(profile, Buffer.alloc(25 * 1024 * 1024 + 1, 0x20));
  const copied = copyProjectTree(copySource, copyTarget);
  assert.equal(copied.stateSnapshots.find(row => row.path === "build/intelligence/channel_profile.json")?.sha256, sha256(fs.readFileSync(profile)), "oversize channel profile is preserved as stable shadow input");
  assert.equal(JSON.parse(fs.readFileSync(path.join(copyTarget, "build/intelligence/channel_profile.json"), "utf8")).domain_strategy, "engineering-megaprojects");
}

function bindFixtureJobAndCursor(root, stage, previous) {
  writeJsonAt(root, "build/episode_cursor.json", { episode, generatedAt: `fixture-${stage}`, stage: { id: stage, status: "NOT_STARTED" }, recovery: { lastValidCompleted: previous ? { id: previous } : null } });
  const jobDirectory = path.join(root, "production/jobs/fixture-job");
  fs.mkdirSync(path.join(jobDirectory, "inputs"), {recursive: true});
  fs.writeFileSync(path.join(jobDirectory, "inputs/audio.wav"), "synthetic offline audio input\n");
  fs.writeFileSync(path.join(jobDirectory, "inputs/script.md"), "The harbour shifts colour beside the centre marker as the tide turns.\n");
  writeJsonAt(root, "production/jobs/fixture-job/job.json", { schemaVersion: 1, jobId: "fixture-job", episode, state: { status: "ready" }, inputs: {audio: "inputs/audio.wav", script: "inputs/script.md"} });
  writeJsonAt(root, `production/reservations/${episode}/reservation.json`, {schemaVersion: 1, episode, jobId: "fixture-job"});
  writeJsonAt(root, "production/inbox/stale-revision/job.json", {schemaVersion: 1, jobId: "fixture-job", episode, state: {status: "submitted"}, inputs: {audio: "missing.wav", script: "missing.md"}});
}

function seedDeclaredProjectInputs(root) {
  const map = JSON.parse(fs.readFileSync(path.join(ROOT, "production/EXECUTION_MAP.json"), "utf8"));
  const fingerprint = map.failureInputFingerprint || {};
  const groups = new Set([
    ...(fingerprint.defaultChannelConfigGroups || []),
    ...Object.values(fingerprint.channelConfigGroupsByStage || {}).flat(),
  ]);
  const paths = new Set((map.inputSources || []).map(source => typeof source === "string" ? source : source.path).filter(Boolean));
  for (const group of groups) for (const relative of fingerprint.channelConfigGroups?.[group] || []) paths.add(relative);
  for (const relative of paths) {
    const target = path.join(root, ...relative.split("/"));
    if (fs.existsSync(target)) continue;
    fs.mkdirSync(path.dirname(target), {recursive: true});
    if (relative === "build/channel_project.json") {
      fs.writeFileSync(target, `${JSON.stringify({schemaVersion: 1, slug: "fixture-channel", engineRoot: ROOT}, null, 2)}\n`);
      continue;
    }
    const source = path.join(ROOT, ...relative.split("/"));
    if (fs.existsSync(source)) fs.copyFileSync(source, target);
  }
}

function seedCandidateLedger(root, channel) {
  const mediaPlan = JSON.parse(fs.readFileSync(path.join(root, "build/media_plan.json"), "utf8"));
  const base = { runIdentity: "fixture-candidate-run", projectIdentity: "fixture-channel", episodeIdentity: episode };
  const sourceMock = mockSourceBatch({ kind: `${channel}-shadow` }, mediaPlan.items, base);
  const items = {};
  for (const [index, item] of mediaPlan.items.entries()) {
    const mock = sourceMock.results[index];
    items[item.name] = { allocationId: item.allocationId, candidates: [{ id: mock.candidateId, identitySha256: mock.sha256, provider: sourceMock.provider, providerId: mock.candidateId, sourceUrl: `https://example.test/${channel}/${mock.candidateId}`, recordUrl: `https://example.test/${channel}/${mock.candidateId}`, mediaType: mock.mediaType, rights: mock.rights, reviewEvidence: { mediaSha256: mock.sha256, artifactSha256: sha256(`candidate-review:${mock.candidateId}`) }, localPreview: `assets/history/_review/strips/${mock.candidateId}.jpg` }] };
  }
  writeJsonAt(root, "assets/history/_review/candidates.json", { schemaVersion: 2, episode, producerRunId: "fixture-source-mock", batchHash: sha256(JSON.stringify(items)), items });
}

try {
  fs.mkdirSync(sourceRoot, { recursive: true });
  seedDeclaredProjectInputs(sourceRoot);
  bindFixtureJobAndCursor(sourceRoot, "S12", "S11");
  writeJson("build/config/media_review_policy.json", JSON.parse(fs.readFileSync(path.join(ROOT, "build/config/media_review_policy.json"), "utf8")));
  writeJson("build/media_plan.json", {
    schemaVersion: 3,
    episode,
    durationSec: 1,
    items: [
      { name: "beat-one-shot001-owned-miss", allocationId: "beat-one-primary", scriptBeatId: "beat-one", timelineStartSec: 0, timelineEndSec: 1, visualIntent: "Show the harbour colour marker", evidenceSources: [{ id: "S1" }] },
      { name: "beat-one-shot001-history", allocationId: "beat-one-primary", scriptBeatId: "beat-one", timelineStartSec: 0, timelineEndSec: 1, visualIntent: "Show the harbour colour marker", evidenceSources: [{ id: "S1" }] },
    ],
  });
  writeJson("build/intelligence/channel_profile.json", { channel_id: "fixture-channel", channel_name: "Fixture Channel", domain_strategy: "engineering-megaprojects", format_id: "documentary", audience: { language: "en-GB" } });
  writeJson(`scripts/${episode}/beats.json`, { episode, beats: [{ id: "beat-one", sectionTitle: "One | The colour", narration: "The harbour's colour shifts beside the centre marker.", visualIntent: "Harbour evidence", approxDurationSec: 1 }] });
  writeJson(`videos/${episode}/build/transcript/audio.json`, { text: "The harbour's colour shifts beside the centre marker.", language: "en-GB", segments: [{ start: 0, end: 1, text: "The harbour's colour shifts beside the centre marker." }] });
  writeJson("assets/history/_review/library_inventory.json", { schemaVersion: 1, episode, producerRunId: "fixture-library-producer", batchHash: sha256("fixture-inventory"), files: [{ id: "fixture-library-file", fileSha256: sha256("fixture-library-file"), kind: "image", role: "subject-media", rights: { license: "fixture", rightsStatus: "approved" } }] });
  writeJson("assets/history/_review/library_review.json", { schemaVersion: 1, batchHash: sha256("fixture-inventory"), reviewerRole: "independent-media-critic", items: { "beat-one-owned-miss": { outcome: "documented-miss", reason: "The fixture library has no matching local candidate.", reviewedCandidates: [] } } });
  writeJson("assets/history/_review/library_review_attestation.json", { schemaVersion: 1, episode, inventoryBatchHash: sha256("fixture-inventory"), producerRunId: "fixture-library-producer", reviewerRunId: "fixture-library-reviewer", policy: { schemaVersion: 1, policy: "media-review-cost-policy", initialReviewBudgetPerBeat: 3, maxExpansionRounds: 3, maxReviewedPerBeat: 6, maxNewJudgmentsPerRun: 48 } });
  const transientMedia = path.join(sourceRoot, `build/runtime/episode-media/${episode}/generated/temporary.png`);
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
  assert.equal(report.status, "succeeded", JSON.stringify({failure: report.failure, unproducedInputs: report.fixtureDependencyAudit?.unproducedConsumers}));
  assert.equal(report.startingState.jobPath, "production/jobs/fixture-job/job.json", "the reservation resolves to the active job while ignoring a stale inbox revision");
  assert.equal(report.closed, true);
  assert.equal(report.destructiveReset, false);
  assert.equal(report.summary.lastStage, "S30");
  assert.equal(report.mediaRetention.filesRemoved, 0, "transient source media is excluded during copy, so S30 has no copied episode bytes to purge");
  assert.equal(report.prerequisites.planItems, 2);
  assert.equal(report.prerequisites.uniqueAllocations, 1);
  assert.deepEqual(report.stageResults.map((stage) => stage.id), ["S12", "S13", "S14", "S15", "S16", "S17", "S18", "S19", "S20", "S21", "S22", "S23", "S24", "S25", "S26", "S27", "S28", "S29", "S30"]);
  assert.deepEqual(report.routingChecks.map((check) => [check.afterStage, check.route, check.status]), [["S27", "fresh-final-verification", "succeeded"]]);
  assert.equal(report.stageResults.find((stage) => stage.id === "S13").assignments, 1);
  assert.ok(report.copy.reasons["large-file"] >= 1, "large repository files are excluded from the shadow copy");
  assert.ok(report.gateStateCopies.some(row => row.path === "build/intelligence/channel_profile.json" && row.byteIdentical), "the channel profile is included in the stable shadow snapshot");
  assert.ok(report.copy.excludedDirectories >= 3, "git, dependencies and transient temp state are excluded");
  assert.ok(!fs.existsSync(path.join(report.shadowRoot, ".git")));
  assert.ok(!fs.existsSync(path.join(report.shadowRoot, "node_modules")));
  assert.ok(!fs.existsSync(path.join(report.shadowRoot, ".tmp")));
  assert.ok(!fs.existsSync(path.join(report.shadowRoot, `build/runtime/episode-media/${episode}/generated/temporary.png`)));
  assert.equal(sha256(fs.readFileSync(path.join(sourceRoot, "build", "media_plan.json"))), planBefore, "shadow run leaves its source copy untouched");
  const unsafeOutputRoot = path.join(sourceRoot, ".tmp", "shadow-output");
  const rejectedUnsafe = await shadowRun({ channel: "fixture-channel", fromStage: "S12", sourceRoot, outputRoot: unsafeOutputRoot });
  assert.equal(rejectedUnsafe.status, "failed");
  assert.match(rejectedUnsafe.failure.message, /outside the source channel tree/);
  assert.equal(fs.existsSync(unsafeOutputRoot), false, "unsafe output paths are rejected before the source tree is written");

  const freshRoot = path.join(tempRoot, "fresh-channel");
  fs.cpSync(sourceRoot, freshRoot, { recursive: true });
  for (const relative of ["build/media_plan.json", `scripts/${episode}/beats.json`, `scripts/${episode}/narration.txt`, `videos/${episode}/build/transcript/audio.json`]) fs.rmSync(path.join(freshRoot, ...relative.split("/")), {force: true});
  bindFixtureJobAndCursor(freshRoot, "S01", null);
  const fresh = await shadowRun({ channel: "fresh-synthetic", fromStage: "S01", sourceRoot: freshRoot, outputRoot });
  assert.equal(fresh.status, "succeeded", JSON.stringify({failure: fresh.failure, unproducedInputs: fresh.fixtureDependencyAudit?.unproducedConsumers}));
  assert.equal(fresh.stageResults[0].id, "S01");
  assert.ok(fresh.stageResults.some((stage) => stage.id === "S08"));
  assert.ok(fresh.mockedResponses.setup.stages.includes("S05"));
  assert.ok(fs.existsSync(path.join(fresh.shadowRoot, `videos/${episode}/build/transcript/audio.json`)), "fresh S01 fixture receives a mocked transcript");
  assert.ok(fs.existsSync(path.join(fresh.shadowRoot, `scripts/${episode}/beats.json`)), "fresh S01 fixture receives mocked beats");
  assert.ok(fs.existsSync(path.join(fresh.shadowRoot, "build/media_plan.json")), "fresh S01 fixture receives a mocked media plan");
  for (let index = 1; index < 5; index += 1) {
    const stage = `S${String(index + 1).padStart(2, "0")}`;
    bindFixtureJobAndCursor(freshRoot, stage, `S${String(index).padStart(2, "0")}`);
    const early = await shadowRun({ channel: `fresh-${stage.toLowerCase()}`, fromStage: stage, sourceRoot: freshRoot, outputRoot });
    assert.equal(early.status, "succeeded", `${stage}: ${JSON.stringify(early.failure)}`);
    assert.equal(early.stageResults[0].id, stage);
  }
  const stage06Root = path.join(tempRoot, "stage06-channel");
  fs.cpSync(fresh.shadowRoot, stage06Root, {recursive: true});
  bindFixtureJobAndCursor(stage06Root, "S06", "S05");
  fs.rmSync(path.join(stage06Root, `scripts/${episode}/beats.json`), {force: true});
  fs.rmSync(path.join(stage06Root, `scripts/${episode}/narration.txt`), {force: true});
  fs.rmSync(path.join(stage06Root, "build/media_plan.json"), {force: true});
  const fromS06 = await shadowRun({channel: "fresh-s06", fromStage: "S06", sourceRoot: stage06Root, outputRoot});
  assert.equal(fromS06.status, "succeeded", `S06: ${JSON.stringify(fromS06.failure)}`);
  assert.equal(fromS06.stageResults[0].id, "S06");
  const stage07Root = path.join(tempRoot, "stage07-channel");
  fs.cpSync(fresh.shadowRoot, stage07Root, {recursive: true});
  bindFixtureJobAndCursor(stage07Root, "S07", "S06");
  fs.rmSync(path.join(stage07Root, "build/media_plan.json"), {force: true});
  const fromS07 = await shadowRun({channel: "fresh-s07", fromStage: "S07", sourceRoot: stage07Root, outputRoot});
  assert.equal(fromS07.status, "succeeded", `S07: ${JSON.stringify(fromS07.failure)}`);
  assert.equal(fromS07.stageResults[0].id, "S07");
  for (let index = 7; index < 11; index += 1) {
    const stage = `S${String(index + 1).padStart(2, "0")}`;
    bindFixtureJobAndCursor(fresh.shadowRoot, stage, `S${String(index).padStart(2, "0")}`);
    const early = await shadowRun({ channel: `fresh-${stage.toLowerCase()}`, fromStage: stage, sourceRoot: fresh.shadowRoot, outputRoot });
    assert.equal(early.status, "succeeded", `${stage}: ${JSON.stringify(early.failure)}`);
    assert.equal(early.stageResults[0].id, stage);
  }

  bindFixtureJobAndCursor(sourceRoot, "S13", "S12");
  seedCandidateLedger(sourceRoot, "cross-channel");
  const fromS13 = await shadowRun({ channel: "cross-channel", fromStage: "S13", sourceRoot, outputRoot });
  assert.equal(fromS13.status, "succeeded", JSON.stringify(fromS13.failure));
  assert.equal(fromS13.stageResults[0].id, "S13");
  assert.ok(fromS13.stageResults.some((stage) => stage.id === "S30"));
  const domainStrategies = fs.readFileSync(path.join(process.cwd(), "build/config/domain_strategies.json"));
  assert.equal(fromS13.domainStrategiesCopy?.path, "build/config/domain_strategies.json");
  assert.equal(fromS13.domainStrategiesCopy?.sha256, sha256(domainStrategies), "shadow run records the explicit engine config source digest");
  assert.deepEqual(fs.readFileSync(path.join(fromS13.shadowRoot, "build/config/domain_strategies.json")), domainStrategies,
    "shadow run copies domain strategy bytes into its contained project tree");

  const s14PrerequisiteRoot = fromS13.shadowRoot;
  bindFixtureJobAndCursor(s14PrerequisiteRoot, "S14", "S13");
  const s13Shortlist = JSON.parse(fs.readFileSync(path.join(s14PrerequisiteRoot, "assets/history/_review/shortlist.json"), "utf8"));
  writeJsonAt(s14PrerequisiteRoot, "assets/history/_review/shortlist.json", {...s13Shortlist, episode});
  fs.rmSync(path.join(s14PrerequisiteRoot, "assets/history/_review/candidates.json"), {force: true});
  const fromS14 = await shadowRun({ channel: "cross-channel-s14", fromStage: "S14", sourceRoot: s14PrerequisiteRoot, outputRoot });
  assert.equal(fromS14.status, "succeeded", JSON.stringify(fromS14.failure));
  assert.equal(fromS14.stageResults[0].id, "S14");
  assert.equal(fromS14.mockedPrerequisites.candidates.status, "synthetic-offline-prerequisite", "S14 can shadow-test from a retained shortlist without rewriting source evidence");
  const middleRoot = fromS14.shadowRoot;
  seedCandidateLedger(middleRoot, "cross-channel-middle");
  for (let index = 14; index < 20; index += 1) {
    const stage = `S${String(index + 1).padStart(2, "0")}`;
    bindFixtureJobAndCursor(middleRoot, stage, `S${String(index).padStart(2, "0")}`);
    const middle = await shadowRun({ channel: `middle-${stage.toLowerCase()}`, fromStage: stage, sourceRoot: middleRoot, outputRoot });
    assert.equal(middle.status, "succeeded", `${stage}: ${JSON.stringify(middle.failure)}`);
    assert.equal(middle.stageResults[0].id, stage);
  }

  const s21Root = path.join(report.shadowRoot);
  bindFixtureJobAndCursor(s21Root, "S21", "S20");
  const fromS21 = await shadowRun({ channel: "another-channel", fromStage: "S21", sourceRoot: s21Root, outputRoot });
  assert.equal(fromS21.status, "succeeded", JSON.stringify(fromS21.failure));
  assert.equal(fromS21.stageResults[0].id, "S21");
  assert.ok(fromS21.stageResults.some((stage) => stage.id === "S30"));
  for (let index = 21; index < 30; index += 1) {
    const stage = `S${String(index + 1).padStart(2, "0")}`;
    bindFixtureJobAndCursor(s21Root, stage, `S${String(index).padStart(2, "0")}`);
    if (stage === "S27") {
      const route = JSON.parse(fs.readFileSync(path.join(s21Root, "build/run_summary_route.json"), "utf8"));
      writeJsonAt(s21Root, "build/run_summary_route.json", { ...route, route: "semantic-review", nextStage: "S27", reason: "semantic_qa_required" });
    } else if (index >= 27) {
      const route = JSON.parse(fs.readFileSync(path.join(s21Root, "build/run_summary_route.json"), "utf8"));
      writeJsonAt(s21Root, "build/run_summary_route.json", { ...route, route: "fresh-final-verification", nextStage: "S28", reason: "semantic_qa_already_passed" });
    }
    const later = await shadowRun({ channel: `stage-${stage.toLowerCase()}`, fromStage: stage, sourceRoot: s21Root, outputRoot });
    assert.equal(later.status, "succeeded", `${stage}: ${JSON.stringify(later.failure)}`);
    assert.equal(later.stageResults[0].id, stage);
  }
  assert.equal(sha256(fs.readFileSync(path.join(sourceRoot, "build", "media_plan.json"))), planBefore, "shadow runs leave their source copy untouched");
  console.log("shadow runner: PASS (all S01-S30 starts; mocked providers; copied source preserved; S30 retention)");
} finally {
  fs.rmSync(tempRoot, { recursive: true, force: true });
}
