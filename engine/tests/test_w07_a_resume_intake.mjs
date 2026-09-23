import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { reconcileResume } from "../stages/S01/resume/resume_stage.mjs";
import { establishProductionMode } from "../stages/S02/production-mode/production_mode_stage.mjs";
import { runPreflight } from "../stages/S03/preflight/preflight_stage.mjs";
import { bindIntake } from "../stages/S04/intake/intake_stage.mjs";
import { validateIntakeBinding } from "../stages/S04/intake/intake_contract.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
function resolveExactHead(repoRoot) {
  try {
    const headFile = fs.readFileSync(path.join(repoRoot, ".git", "HEAD"), "utf8").trim();
    const ref = headFile.match(/^ref:\s*(.+)$/)?.[1];
    const candidate = ref
      ? fs.readFileSync(path.join(repoRoot, ".git", ref), "utf8").trim()
      : headFile;
    if (/^[0-9a-f]{40}$/.test(candidate)) return { exactHead: candidate, exactHeadSource: "git-head-file" };
  } catch {}
  const envHead = process.env.TQP_EXACT_HEAD?.trim();
  if (/^[0-9a-f]{40}$/.test(envHead ?? "")) return { exactHead: envHead, exactHeadSource: "env" };
  return { exactHead: null, exactHeadSource: "unresolved" };
}
const { exactHead, exactHeadSource } = resolveExactHead(root);
const base = { expectedHead: exactHead, actualHead: exactHead, runIdentity: "w07-a-run", projectIdentity: "demo-project", episodeIdentity: "EP900", channel: "youtube", profile: "documentary" };

const resumeState = { episode: base.episodeIdentity, stageId: "S01", nextAction: "start" };
const fresh = reconcileResume({ ...base, resumeState });
assert.equal(fresh.status, "succeeded");
assert.equal(fresh.decision, "fresh");
const checkpoint = { schemaVersion: 1, checkpointType: "engine-runtime-dag", runIdentity: base.runIdentity, states: { S01: { status: "succeeded" }, S02: { status: "pending" }, S03: { status: "pending" } }, sequence: 1 };
const resumed = reconcileResume({ ...base, resumeState, checkpoint });
assert.equal(resumed.decision, "resume");
assert.equal(resumed.continuity.nextStageId, "S02");
assert.equal(reconcileResume({ ...base, resumeState: { ...resumeState, episode: "EP901" } }).reason, "resume_state_episode_mismatch");
assert.equal(reconcileResume({ ...base }).status, "blocked");

const mode = establishProductionMode({ ...base, resume: fresh });
assert.equal(mode.status, "succeeded");
assert.equal(mode.modeDocument.reapprovalRequired, false);
assert.equal(establishProductionMode({ ...base, resume: fresh, actualHead: "0".repeat(40) }).status, "blocked");

const checks = { capabilities: true, dependencies: "ready", credentials: { qualified: true }, gates: "pass", storage: "available", providers: { zeroEgress: true } };
const preflight = runPreflight({ expectedHead: exactHead, actualHead: exactHead, mode, checks });
assert.equal(preflight.status, "succeeded");
assert.deepEqual(preflight.failedChecks, []);
assert.equal(runPreflight({ expectedHead: exactHead, actualHead: exactHead, mode, checks: { ...checks, providers: "unavailable" } }).status, "deferred");
assert.equal(runPreflight({ expectedHead: exactHead, actualHead: exactHead, mode, checks: { ...checks, gates: false } }).status, "blocked");

const audioBytes = Buffer.from("synthetic-audio-for-contract-test", "utf8");
const script = "A complete, placeholder-free narration.";
const intake = bindIntake({ ...base, preflight, audio: { bytes: audioBytes, durationMs: 1200, mimeType: "audio/wav" }, script: { text: script, language: "en" }, rights: { audio: "owned", script: "owned" } });
assert.equal(intake.status, "succeeded");
assert.equal(validateIntakeBinding(intake.currentInputBinding).valid, true);
assert.equal(intake.currentInputBinding.atomic, true);
assert.equal(bindIntake({ ...base, preflight, audio: { bytes: audioBytes, durationMs: 1200 }, script: "TODO", rights: {} }).status, "blocked");
assert.equal(JSON.stringify(bindIntake({ ...base, preflight, audio: { bytes: audioBytes, durationMs: 1200 }, script: { text: script }, rights: { audio: "owned" } })), JSON.stringify(bindIntake({ ...base, preflight, audio: { bytes: audioBytes, durationMs: 1200 }, script: { text: script }, rights: { audio: "owned" } })));

for (const relative of [
  "engine/stages/S01/resume/resume_contract.mjs",
  "engine/stages/S01/resume/resume_stage.mjs",
  "engine/stages/S02/production-mode/production_mode_contract.mjs",
  "engine/stages/S02/production-mode/production_mode_stage.mjs",
  "engine/stages/S03/preflight/preflight_contract.mjs",
  "engine/stages/S03/preflight/preflight_stage.mjs",
  "engine/stages/S04/intake/intake_contract.mjs",
  "engine/stages/S04/intake/intake_stage.mjs",
  "engine/tests/test_w07_a_resume_intake.mjs"
]) execFileSync(process.execPath, ["--check", relative], { cwd: root, stdio: "pipe" });

const reportTargets = [
  "engine/stages/S01/resume",
  "engine/stages/S02/production-mode",
  "engine/stages/S03/preflight",
  "engine/stages/S04/intake",
  "engine/tests/test_w07_a_resume_intake.mjs"
];
for (const target of reportTargets) {
  let tracked = "";
  try { tracked = execFileSync("git", ["ls-files", "--error-unmatch", "--", target], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); } catch (error) { assert.equal(error.status, 1); }
  assert.notEqual(tracked.trim(), "", `${target} must be tracked at HEAD`);
  if (target !== "engine/tests/test_w07_a_resume_intake.mjs") {
    try { execFileSync("git", ["diff", "--quiet", "HEAD", "--", target], { cwd: root, stdio: "ignore" }); }
    catch { assert.fail(`${target} worktree content must equal HEAD`); }
  }
}

const sha = (relative) => createHash("sha256").update(fs.readFileSync(path.join(root, relative))).digest("hex");
console.log(JSON.stringify({ status: "passed", stageIds: ["S01", "S02", "S03", "S04"], deterministic: true, exactHead, exactHeadSource, tests: { resume: "passed", productionMode: "passed", preflight: "passed", intake: "passed", syntax: "passed" }, outputHashes: { intakeBinding: intake.currentInputBinding.bindingHash }, newFilesOnly: true }));
