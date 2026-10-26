#!/usr/bin/env node
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {execFileSync} from "node:child_process";
import {runAuthoring} from "./lib/author_episode.mjs";
import {buildP00FreezeIdentity, channelBenchmarkPath} from "./lib/p_stage_runtime.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
import {REMOTION_QUALIFIER_FILES} from "./lib/remotion_catalog.mjs";
import {CATALOG_QUALIFIER_IMPLEMENTATION_FILES} from "./lib/catalog_qualification_identity.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const episode = "EP900";
const put = (root, relative, value) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`);
  return file;
};
const copy = (root, relative) => {
  const source = path.join(ROOT, relative), target = path.join(root, relative);
  fs.mkdirSync(path.dirname(target), {recursive: true});
  fs.cpSync(source, target, {recursive: true, force: true});
};
const band = {n: 1, p25: 100, p50: 200, p75: 300};
const cutBand = {p25: 100, median: 200, p75: 300, n: 1, source: "W692-measured"};
const benchmark = () => ({
  schemaVersion: "BenchmarkV1",
  createdAt: "2026-10-20T00:00:00.000Z",
  competitorSet: {path: "research/channels/x/competitors.json", sha256: "a".repeat(64)},
  videos: ["competitor-one", "competitor-two"].map(videoId => ({videoId, title: videoId, views: 1, status: "ok", metrics: null})),
  bands: Object.fromEntries([
    "wpm.overall", "wpm.hook_0_30s", "wpm.build_30_120s", "wpm.body", "wpm.final_60s",
    "hook.wordsFirst30s", "hook.firstQuestionMs", "hook.promiseCount60s", "hook.specificsFirst60s", "hook.firstNamedEntityMs",
    "openLoopsPerMin", "patternInterruptsPerMin", "sentenceWords.p25", "sentenceWords.p50", "sentenceWords.p75",
    "chapters.count", "chapters.meanMs", "durationMs",
  ].map(key => [key, band])),
  cutCadence: {hook_0_30s: cutBand, build_30_120s: cutBand, body: cutBand, final_60s: cutBand},
});

function setupP00Root() {
  const root = makeTestTempDir("w698b-p00-project-");
  for (const relative of ["build/config", "build/schemas", "build/qualification", "build/treatments", "build/tools/lib/p_stage_gates"]) copy(root, relative);
  // A real project carries the qualifier sources and lock its copied qualification records are bound to (2026-10-27: Remotion records
  // were copied without remotion_library_intake.mjs and the identity read crashed with ENOENT).
  for (const relative of [...REMOTION_QUALIFIER_FILES, ...CATALOG_QUALIFIER_IMPLEMENTATION_FILES, "package-lock.json"]) if (fs.existsSync(path.join(ROOT, relative))) copy(root, relative);
  for (const relative of [
    "build/tools/render_treatment_fixture.mjs", "build/tools/render_catalog_adopted_fixture.mjs",
    "build/tools/lib/treatment_qa_review.mjs", "build/tools/lib/treatment_registry.mjs",
    "production/SUPERVISOR_POLICY.json", "production/EXECUTION_MAP.json", "package-lock.json", "hyperframes.lock.json",
  ]) copy(root, relative);
  put(root, "build/channel_project.json", {schemaVersion: 1, channelId: "titanic-works", profileId: "titanic-works", domainStrategy: "x"});
  put(root, "build/gate_manifest.json", {schemaVersion: 1, files: {}});
  put(root, "production/reservations/EP900/reservation.json", {});
  put(root, "build/intelligence/channel_profile.json", {});
  put(root, "build/intake/EP900.json", {});
  put(root, "build/intake/current_input_binding.json", {});
  put(root, "build/config/narration_profile.json", {});
  put(root, "assets/TH_Converted.mp3", "fixture-audio");
  put(root, "videos/EP900/build/transcript/audio.json", {});
  put(root, "research/EP900/evidence_queries.json", {});
  put(root, "research/EP900/evidence_research.json", {});
  for (const relative of [
    "scripts/EP900/script.md", "scripts/EP900/narration.txt", "scripts/EP900/beats.json",
    "scripts/EP900/sources.json", "scripts/EP900/pronunciations.json", "scripts/EP900/authoring_manifest.json",
    "scripts/EP900/standards_preflight.json",
  ]) put(root, relative, relative.endsWith(".json") ? {} : "Fixture script input");
  put(root, "research/channels/x/benchmark/benchmark.json", benchmark());
  return root;
}

function setupAuthoringRoot() {
  const root = makeTestTempDir("w698b-authoring-");
  put(root, "production/AUTHORING_MAP.json", fs.readFileSync(path.join(ROOT, "production/AUTHORING_MAP.json"), "utf8"));
  put(root, "build/channel_project.json", {schemaVersion: 1, channelId: "fixture-channel", profileId: "fixture-profile", domainStrategy: "x"});
  put(root, "build/config/platform_compliance_policy.json", fs.readFileSync(path.join(ROOT, "build/config/platform_compliance_policy.json"), "utf8"));
  put(root, "build/config/narration_profile.json", {schemaVersion: 1, status: "locked", voiceId: "selected", selectionSource: "user", locale: "en-GB"});
  put(root, "build/config/llm_routing.json", {tasks: {}});
  put(root, "build/creative_contract.json", {adaptiveContract: {kind: "fixture"}});
  put(root, "production/SUPERVISOR_POLICY.json", {creativeAuthor: {}});
  put(root, "build/intelligence/channel_profile.json", {channel_id: "fixture-channel", research: {claimsFile: "research/episodes/{episode}/claims.json", sourcesFile: "research/episodes/{episode}/sources.json"}});
  put(root, "research/inputs/seed.json", {seed: "stable"});
  put(root, "research/terms.json", {terms: [{term: "first", kind: "entity"}]});
  put(root, "research/candidates.json", [{id: "fixture-topic", title: "Fixture topic", pull: "research/topic-pull.json"}]);
  put(root, "research/topic-pull.json", {schemaVersion: "ArchivePullV1", items: []});
  put(root, "research/channels/x/benchmark/benchmark.json", benchmark());
  return root;
}

function absoluteGitDir(root) {
  const marker = path.join(root, ".git");
  if (fs.statSync(marker).isDirectory()) return marker;
  const match = /^gitdir:\s*(.+)$/mu.exec(fs.readFileSync(marker, "utf8"));
  if (!match) throw new Error("worktree .git marker is malformed");
  return path.resolve(root, match[1].trim());
}

function writeStageOutputs(root, stageId, outputs) {
  for (const relative of outputs) {
    if (stageId === "A01" && relative.endsWith("topic_decision.json")) {
      put(root, relative, {schemaVersion: "TopicDecisionV1", winner: {id: "fixture-topic", title: "Fixture topic"}, runnersUp: []});
    } else if (stageId === "A02" && relative.endsWith("claims.json")) {
      put(root, relative, {claims: [{id: "claim-one", status: "verified", support: [{source_id: "source-one"}]}]});
    } else if (stageId === "A02" && relative.endsWith("sources.json")) {
      put(root, relative, {sources: [{id: "source-one", url: "https://example.test/source", tier: "Tier 1", accessed: "2026-10-20"}]});
    } else if (stageId === "A02") {
      put(root, relative, {schemaVersion: 1, items: []});
    } else if (stageId === "A03" && relative.endsWith("/archive_pull")) {
      put(root, `${relative}/archive_pull.json`, {schemaVersion: "ArchivePullV1", items: []});
    } else if (stageId === "A03") {
      put(root, relative, {schemaVersion: "ShotBankV1", items: []});
    } else if (stageId === "A04") {
      put(root, relative, relative.endsWith(".json") ? {schemaVersion: 1, episode, beats: []} : "# Fixture script\n");
    } else if (stageId === "A05" && relative.endsWith(".mp3")) {
      put(root, relative, "fixture-mp3");
    } else {
      put(root, relative, {schemaVersion: 1, episode});
    }
  }
}

test("P00 freezes only an existing valid channel BenchmarkV1", () => {
  const root = setupP00Root();
  try {
    const relative = "research/channels/x/benchmark/benchmark.json";
    const file = path.join(root, relative);
    assert.equal(channelBenchmarkPath(root), relative);
    const gitCwd = makeTestTempDir("w698b-git-cwd-");
    const gitDir = execFileSync("git", [`--git-dir=${absoluteGitDir(ROOT)}`, `--work-tree=${ROOT}`, "rev-parse", "--absolute-git-dir"], {cwd: gitCwd, encoding: "utf8"}).trim();
    removeTempDirSafe(gitCwd);
    const previousGitDir = process.env.GIT_DIR, previousGitWorkTree = process.env.GIT_WORK_TREE;
    process.env.GIT_DIR = gitDir;
    process.env.GIT_WORK_TREE = root;
    try {
      const hash = `sha256:${crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex")}`;
      const frozen = buildP00FreezeIdentity({root, episode, job: {jobId: "fixture-job", revision: 0, inputs: {}}});
      assert.equal(frozen.identity.inputHashes[relative], hash);
      fs.unlinkSync(file);
      assert.equal(channelBenchmarkPath(root), relative);
      assert.equal(Object.hasOwn(buildP00FreezeIdentity({root, episode, job: {jobId: "fixture-job", revision: 0, inputs: {}}}).identity.inputHashes, relative), false, "a missing channel benchmark is not frozen");
      put(root, relative, {schemaVersion: "BenchmarkV1"});
      assert.throws(() => buildP00FreezeIdentity({root, episode, job: {jobId: "fixture-job", revision: 0, inputs: {}}}), /P00 channel benchmark is invalid at research\/channels\/x\/benchmark\/benchmark\.json/);
      put(root, relative, {schemaVersion: "NotBenchmarkV1"});
      assert.throws(() => buildP00FreezeIdentity({root, episode, job: {jobId: "fixture-job", revision: 0, inputs: {}}}), /P00 channel benchmark is invalid at research\/channels\/x\/benchmark\/benchmark\.json/);
      fs.unlinkSync(path.join(root, "build/channel_project.json"));
      assert.equal(channelBenchmarkPath(root), null);
      put(root, "build/channel_project.json", {profileId: "missing-strategy"});
      assert.equal(channelBenchmarkPath(root), null);
    } finally {
      if (previousGitDir === undefined) delete process.env.GIT_DIR; else process.env.GIT_DIR = previousGitDir;
      if (previousGitWorkTree === undefined) delete process.env.GIT_WORK_TREE; else process.env.GIT_WORK_TREE = previousGitWorkTree;
    }
  } finally { removeTempDirSafe(root); }
});

test("authoring resolves its benchmark default from domainStrategy", async () => {
  const root = setupAuthoringRoot();
  try {
    assert.equal(channelBenchmarkPath(root), "research/channels/x/benchmark/benchmark.json");
    const commandsByStage = new Map();
    const result = await runAuthoring({
      root, episode, channel: "fixture-channel",
      inputs: {candidates: "research/candidates.json", research: ["research/inputs"], terms: "research/terms.json"},
      run: async ({stageId, commands, outputs}) => {
        commandsByStage.set(stageId, commands);
        writeStageOutputs(root, stageId, outputs);
        return {exitCode: 0};
      },
      now: () => new Date("2026-10-20T00:00:00.000Z"),
    });
    assert.equal(result.status, "completed");
    const command = commandsByStage.get("A04")[0];
    assert.equal(command.args[command.args.indexOf("--benchmark") + 1], "research/channels/x/benchmark/benchmark.json");
    const source = fs.readFileSync(path.join(ROOT, "build/tools/lib/author_episode.mjs"), "utf8");
    assert.equal(source.includes("research/channels/engineering-megaprojects/benchmark/benchmark.json"), false);
  } finally { removeTempDirSafe(root); }
});

test("authoring requires --benchmark when domainStrategy is unavailable", async () => {
  const root = setupAuthoringRoot();
  try {
    put(root, "build/channel_project.json", {schemaVersion: 1, channelId: "fixture-channel", profileId: "fixture-profile"});
    const plan = await runAuthoring({root, episode, channel: "fixture-channel", inputs: {candidates: "research/candidates.json", research: ["research/inputs"], terms: "research/terms.json"}, dryRun: true});
    assert.match(plan.plan.find(row => row.id === "A04").reason, /--benchmark/);
  } finally { removeTempDirSafe(root); }
});
