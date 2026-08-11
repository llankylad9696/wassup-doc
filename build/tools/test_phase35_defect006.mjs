#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { RecoveryState, resolveRecovery } from "./lib/recovery_resolver.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "defect006-")), episode = ["EP", "777"].join(""), wrongEpisode = ["EP", "778"].join(""), jobId = "job-startup-777";
const write = (rel, value) => { const file = path.join(root, rel); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`); };
const hash = rel => crypto.createHash("sha256").update(fs.readFileSync(path.join(root, rel))).digest("hex");
const map = { stages: [
  { id: "S02", name: "production-mode", evidence: ["build/production_mode.json", "production/SUPERVISOR_POLICY.json"], recoveryValidator: "production-mode-startup-v1", recoveryAuthoritativeCheckpoint: true },
  { id: "S03", name: "preflight", stageRunnerName: "production-preflight", evidence: ["build/production_mode.json", "build/preflight_result.json", "build/preflight_pass.json"], recoveryValidator: "preflight-startup-v1", recoveryAuthoritativeCheckpoint: true },
  { id: "S04", name: "intake", stageRunnerName: "grocery-episode-intake", evidence: ["build/intake/EP###.json", "build/intake/current_input_binding.json"], recoveryValidator: "intake-startup-v1", recoveryAuthoritativeCheckpoint: true },
] };
const journal = { active: {}, history: [] };
const setup = legacy => {
  journal.history = [];
  write("build/production_mode.json", { mode: "codex-only", episode, declaredAt: "2027-04-01T00:00:00.000Z" });
  write("production/SUPERVISOR_POLICY.json", { productionMode: "codex-only" });
  const result = { schemaVersion: legacy ? 1 : 2, status: "PASS", classification: null, failedChecks: [], checkedAt: "2027-04-01T00:01:00.000Z", ...(legacy ? {} : { episode, productionMode: "codex-only" }) };
  write("build/preflight_result.json", result);
  write("build/preflight_pass.json", legacy ? { passedAt: "2027-04-01T00:02:00.000Z", checks: 2 } : { schemaVersion: 2, episode, productionMode: "codex-only", passedAt: "2027-04-01T00:02:00.000Z", checks: 2, preflightResultSha256: hash("build/preflight_result.json"), productionModeSha256: hash("build/production_mode.json") });
  write(`production/jobs/${jobId}/audio.mp3`, "audio"); write(`production/jobs/${jobId}/script.md`, "script");
  write(`production/jobs/${jobId}/job.json`, { jobId, episode, inputs: { audio: "audio.mp3", script: "script.md" } });
  write(`production/reservations/${episode}/reservation.json`, { episode, jobId });
  const audioSha = hash(`production/jobs/${jobId}/audio.mp3`), scriptSha = hash(`production/jobs/${jobId}/script.md`);
  write("build/intake/current_input_binding.json", { schemaVersion: 1, status: "bound", episode, jobId, audio: { path: "assets/TH_Converted.mp3", sha256: audioSha, source: "audio.mp3" }, script: { path: `scripts/${episode}/script.md`, sha256: scriptSha, source: "script.md" }, reservation: `production/reservations/${episode}/reservation.json`, preparedAt: "2027-04-01T00:00:00.000Z", engineIdentity: null });
  write("assets/TH_Converted.mp3", "audio"); write(`scripts/${episode}/script.md`, "script");
  write(`build/intake/${episode}.json`, { schemaVersion: 2, channel: "Fixture", episode, preparedAt: "2027-04-01T00:00:00.000Z", inputs: { audio: { originalPath: path.join(root, "production", "jobs", jobId, "audio.mp3"), file: "assets/TH_Converted.mp3", bytes: 5, sha256: audioSha }, script: { originalPath: path.join(root, "production", "jobs", jobId, "script.md"), file: `scripts/${episode}/script.md`, narrationFile: `scripts/${episode}/narration.txt`, bytes: 6, characters: 6, sha256: scriptSha } }, supervisor: { jobId, binding: "build/intake/current_input_binding.json" } });
  for (const stage of map.stages) journal.history.push({ stage: stage.stageRunnerName || stage.name, episode, event: "completed", updatedAt: "2027-04-01T00:03:00.000Z", evidence: legacy ? [] : stage.evidence.map(rel => ({ path: rel.replaceAll("EP###", episode), exists: true, sha256: hash(rel.replaceAll("EP###", episode)) })) });
};
const recover = () => resolveRecovery({ root, episode, map, journal });

setup(true); assert.equal(recover().firstRequired, null, "actual legacy empty-evidence startup records recover canonically");
setup(true); write("build/production_mode.json", { mode: "codex-only", episode: wrongEpisode, declaredAt: "2027-04-01T00:00:00.000Z" }); assert.equal(recover().stages[0].state, RecoveryState.COMPLETED_STALE, "wrong production-mode episode fails");
setup(true); write("build/production_mode.json", { mode: "claude-only", episode, declaredAt: "2027-04-01T00:00:00.000Z" }); assert.equal(recover().stages[0].state, RecoveryState.COMPLETED_STALE, "wrong configured mode fails");
setup(true); write("build/preflight_result.json", { schemaVersion: 1, status: "FAIL", failedChecks: [{ name: "fixture", detail: "failed" }], checkedAt: "2027-04-01T00:01:00.000Z" }); assert.equal(recover().stages[1].state, RecoveryState.COMPLETED_STALE, "failed preflight fails");
setup(true); write("build/preflight_result.json", { schemaVersion: 1, status: "PASS", failedChecks: [], checkedAt: "2027-03-31T23:59:00.000Z" }); assert.equal(recover().stages[1].state, RecoveryState.COMPLETED_STALE, "stale preflight fails");
setup(true); write("build/production_mode.json", { mode: "codex-only", episode, declaredAt: "2027-04-01T00:02:00.000Z" }); assert.equal(recover().stages[1].state, RecoveryState.COMPLETED_STALE, "preflight checked before production mode declaration fails closed");
setup(false); write("build/preflight_pass.json", { schemaVersion: 2, episode, productionMode: "codex-only", passedAt: "2027-04-01T00:02:00.000Z", checks: 2, preflightResultSha256: "0".repeat(64), productionModeSha256: hash("build/production_mode.json") }); assert.equal(recover().stages[1].state, RecoveryState.COMPLETED_STALE, "tampered preflight fails");
setup(true); write(`build/intake/${episode}.json`, { schemaVersion: 2, channel: "Fixture", episode: wrongEpisode }); assert.equal(recover().stages[2].state, RecoveryState.COMPLETED_STALE, "wrong intake episode fails");
setup(true); write(`production/jobs/${jobId}/job.json`, { jobId, episode, inputs: { audio: "foreign.mp3", script: "script.md" } }); assert.equal(recover().stages[2].state, RecoveryState.COMPLETED_STALE, "wrong supervisor input binding fails");

const pkg = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), "package.json"), "utf8"));
assert.match(pkg.scripts.mode, /--evidence build\/production_mode\.json/); assert.match(pkg.scripts.preflight, /--evidence build\/preflight_pass\.json/); assert.match(pkg.scripts["prepare:episode"], /build\/intake\/EP###\.json/);

const stageRunner = path.resolve(process.cwd(), "build/tools/stage_runner.mjs"), runnerRoot = fs.mkdtempSync(path.join(os.tmpdir(), "defect006-stage-runner-"));
fs.mkdirSync(path.join(runnerRoot, "build", "intake"), { recursive: true });
fs.writeFileSync(path.join(runnerRoot, "build", "production_mode.json"), JSON.stringify({ episode }, null, 2));
fs.writeFileSync(path.join(runnerRoot, "build", "intake", `${episode}.json`), "fixture episode evidence\n");
fs.writeFileSync(path.join(runnerRoot, "package.json"), JSON.stringify({ scripts: { fixture: `node build/tools/stage_runner.mjs fixture-stage --evidence build/intake/EP###.json -- node -e "process.exit(0)" ${episode}` } }, null, 2));
const runner = spawnSync(process.execPath, [stageRunner, "fixture-stage", "--evidence", "build/intake/EP###.json", "--", "node", "-e", "process.exit(0)", episode], { cwd: runnerRoot, encoding: "utf8", windowsHide: true, shell: false, env: { ...process.env, npm_lifecycle_event: "fixture" } });
assert.equal(runner.status, 0, `harmless stage_runner fixture exits 0: ${runner.stderr || runner.stdout}`);
const runnerJournal = JSON.parse(fs.readFileSync(path.join(runnerRoot, "build", "stage_journal.json"), "utf8")), runnerEvidence = runnerJournal.lastCompleted.evidence[0];
assert.equal(runnerEvidence.path.replaceAll("\\", "/"), `build/intake/${episode}.json`, "stage_runner substitutes EP### with the actual episode evidence path");
assert.equal(runnerEvidence.sha256, crypto.createHash("sha256").update(fs.readFileSync(path.join(runnerRoot, "build", "intake", `${episode}.json`))).digest("hex"), "stage_runner binds the substituted evidence path to its content hash");
fs.rmSync(runnerRoot, { recursive: true, force: true });
fs.rmSync(root, { recursive: true, force: true }); console.log("test_phase35_defect006: PASS");
