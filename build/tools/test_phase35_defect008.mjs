#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {AutopilotSupervisor, terminalRepairEligibility} from "./lib/autopilot_supervisor.mjs";
import {normalizeAssemblyAiLanguage} from "./lib/assemblyai_language.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "defect008-"));
const put = (relative, value) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2));
};
const policy = {activeRoot: "production/jobs", inboxRoot: "production/inbox", completedRoot: "production/completed", retryLimit: 3, noProgressLimit: 2, leaseTimeoutSeconds: 30};
put("production/SUPERVISOR_POLICY.json", {schemaVersion: 1, productionMode: "codex-only", ...policy});
const languages = [
  ["en-US", "en_us"], ["en_US", "en_us"], ["en-us", "en_us"],
  ["en-GB", "en_uk"], ["en_GB", "en_uk"], ["en-gb", "en_uk"],
  ["en-AU", "en_au"], ["en_AU", "en_au"], ["en-au", "en_au"],
  ["en", "en"], ["en_us", "en_us"], ["en_uk", "en_uk"], ["en_au", "en_au"],
];
for (const [input, expected] of languages) assert.equal(normalizeAssemblyAiLanguage(input), expected, `${input} adapts to ${expected}`);
assert.equal(normalizeAssemblyAiLanguage(), "en_us", "omitted language preserves AssemblyAI default");
assert.equal(normalizeAssemblyAiLanguage("fr-FR"), "fr", "multilingual channel portability normalizes a supported locale at the provider boundary");
assert.throws(
  () => normalizeAssemblyAiLanguage("xx-YY"),
  /invalid local language configuration|unsupported AssemblyAI language locale/i,
  "unsupported provider language still fails locally before upload",
);

const transcribe = fs.readFileSync(path.join(process.cwd(), "build/tools/transcribe_aai.mjs"), "utf8");
assert(transcribe.includes('from "./lib/assemblyai_language.mjs"'), "transcriber imports the shared provider helper");
assert(transcribe.indexOf("normalizeAssemblyAiLanguage(language)") < transcribe.indexOf("async function upload"), "locale validation precedes upload");
assert(transcribe.includes("payload.language_code = providerLanguage"), "adapter output is AssemblyAI language_code");
assert(!/spawnSync\([^)]*whisper/i.test(transcribe), "no local Whisper fallback execution was introduced");

const map = JSON.parse(fs.readFileSync(path.join(process.cwd(), "production/EXECUTION_MAP.json"), "utf8"));
assert.equal(map.stages.find((x) => x.id === "S05").persistentSupervisor.workflow[0].args[2], "{channelProfile.audience.language}");
const profile = JSON.parse(fs.readFileSync(path.join(process.cwd(), "build/intelligence/channel_profile.json"), "utf8"));
assert.equal(profile.audience.language, "en-US");
assert.equal(normalizeAssemblyAiLanguage(profile.audience.language), "en_us");

const authority = {ok: true, commit: "repair-commit", pinnedAt: Date.parse("2026-08-11T16:20:00.000Z"), reason: "Defect 008: AssemblyAI locale adapter and safe terminal recovery"};
const failed = {
  jobId: "phase35-canary-20260809-225535", episode: ["EP", "002"].join(""), inputs: {audio: "narration.mp3", script: "script.md"},
  state: {
    status: "failed-nonretryable", startupComplete: true, updatedAt: "2026-08-11T16:14:20.571Z",
    unownedBoundary: {stage: "S05", classification: "unowned-stage", reason: "no persistent-supervisor ownership and not recovery-safe", recordedAt: "2026-08-11T15:55:39.722Z"},
    failure: {classification: "nonretryable", stage: "S05", message: "transcribe exit: exit 1", engineContract: {commit: "older-engine"}},
  },
};
assert.equal(terminalRepairEligibility(failed, authority).eligible, true, "strict historical Defect 008 case is eligible");
for (const altered of [
  {...failed, state: {...failed.state, failure: {...failed.state.failure, message: "different exit"}}},
  {...failed, state: {...failed.state, unownedBoundary: {...failed.state.unownedBoundary, reason: "different ownership reason"}}},
  {...failed, state: {...failed.state, unownedBoundary: {...failed.state.unownedBoundary, recordedAt: failed.state.updatedAt}}},
  {...failed, state: {...failed.state, failure: {...failed.state.failure, stage: "S06"}}},
]) assert.equal(terminalRepairEligibility(altered, authority).eligible, false, "historical predicate is strict");
assert.equal(terminalRepairEligibility(failed, {...authority, reason: "Defect 007: unrelated later repair"}).eligible, false, "unrelated reapproval cannot authorize this lineage");
assert.equal(terminalRepairEligibility(failed, {...authority, commit: "another-commit"}).eligible, true, "Defect 008 authority remains stage-specific, not commit-specific");
assert.equal(terminalRepairEligibility({...failed, state: {...failed.state, terminalRecovery: {attemptedAt: "2026-08-11T16:21:00.000Z"}}}, authority).eligible, false, "second recovery remains terminal");
assert.equal(terminalRepairEligibility(failed, {ok: false, reason: "malformed gate manifest"}).eligible, false, "malformed manifest remains closed");

const jobDir = "job-ep002";
put("build/gate_manifest.json", {reapproval: true, commit: authority.commit, pinnedAt: "2026-08-11T16:20:00.000Z", reason: authority.reason});
put("production/EXECUTION_MAP.json", {stages: []});
put(`production/jobs/${jobDir}/job.json`, failed);
put(`production/jobs/${jobDir}/narration.mp3`, "fixture");
put(`production/jobs/${jobDir}/script.md`, "fixture");
const jobFile = path.join(root, "production/jobs", jobDir, "job.json");
const before = fs.readFileSync(jobFile);
put(`production/jobs/${jobDir}/.supervisor-lease/owner.json`, {instanceId: "other-live-instance", pid: 999999, heartbeatAt: "2026-08-11T16:19:59.000Z"});
const contender = new AutopilotSupervisor({root, executor: {}, reasoningAdapter: {}, instanceId: "contender", gitHead: authority.commit, now: () => Date.parse("2026-08-11T16:20:10.000Z"), isProcessAlive: () => true});
assert.equal(contender.run().status, "leased", "blocked contender reports leased");
assert.deepEqual(fs.readFileSync(jobFile), before, "blocked contender leaves terminal job byte-identical");
const afterBlocked = JSON.parse(fs.readFileSync(jobFile));
assert.equal(afterBlocked.state.terminalRecovery, undefined, "blocked contender cannot create terminalRecovery");
assert.equal(afterBlocked.state.failureHistory, undefined, "blocked contender cannot create failureHistory");

fs.rmSync(path.join(root, "production/jobs", jobDir, ".supervisor-lease"), {recursive: true, force: true});
const owner = new AutopilotSupervisor({root, executor: {startup: () => ({ok: true}), resolve: () => null}, reasoningAdapter: {}, instanceId: "legitimate-owner", gitHead: authority.commit});
assert.equal(owner.run({dryRun: true}).status, "repair-required", "legitimate lease owner reaches post-reopen control flow");
const reopened = JSON.parse(fs.readFileSync(jobFile));
assert.equal(reopened.state.status, "claimed");
assert.equal(reopened.state.failureHistory.length, 1, "historical failure is retained");
assert.equal(reopened.state.terminalRecovery.stage, "S05");
reopened.state.status = "failed-nonretryable";
fs.writeFileSync(jobFile, JSON.stringify(reopened, null, 2));
assert.equal(terminalRepairEligibility(reopened, authority).eligible, false, "a second failure remains terminal");

fs.rmSync(root, {recursive: true, force: true});
console.log("test_phase35_defect008: PASS (shared multilingual locale boundary, lease-owned one-shot recovery, no network)");
