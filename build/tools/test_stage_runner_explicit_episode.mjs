import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { episodeFrom } from "./lib/stage_journal.mjs";

const sourceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const stageRunner = path.join(sourceRoot, "tools", "stage_runner.mjs");
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "build1-stage-runner-episode-"));
const explicitEpisode = ["EP", String(2).padStart(3, "0")].join("");
const persistedEpisode = ["EP", String(902).padStart(3, "0")].join("");
const put = (relative, value) => {
  const file = path.join(tempRoot, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2));
};
const run = childArgs => spawnSync(process.execPath, [stageRunner, "fixture-stage", "--next", "done", "--", ...childArgs], {
  cwd: tempRoot,
  encoding: "utf8",
  windowsHide: true,
  shell: false,
  env: { ...process.env, npm_lifecycle_event: "fixture", PRODUCTION_AGENT: "codex" },
});

try {
  // The active explicit episode intentionally conflicts with the old persisted mode. Supplying
  // the explicit scope to the approved wrapper must bind both its event and top-level journal.
  put("build/production_mode.json", { mode: "codex-only", episode: persistedEpisode });
  put("production/jobs/ep002/job.json", { jobId: "ep002", episode: explicitEpisode, inputs: { audio: "audio.mp3", script: "script.md" } });
  put("build/stage_journal.json", { schemaVersion: 1, project: "fixture", episode: persistedEpisode, updatedAt: new Date().toISOString(), lastCompleted: null, active: {}, terminalIndex: {}, history: [] });
  const route = (exitCode, episode) => `node build/tools/stage_runner.mjs fixture-stage --next done -- node -e "process.exit(${exitCode})" ${episode}`;
  put("package.json", { type: "module", scripts: { fixture: route(0, explicitEpisode) } });
  let result = run(["node", "-e", "process.exit(0)", explicitEpisode]);
  assert.equal(result.status, 0, `explicit episode reaches child despite persisted conflict: ${result.stderr || result.stdout}`);
  const journal = JSON.parse(fs.readFileSync(path.join(tempRoot, "build", "stage_journal.json"), "utf8"));
  assert.equal(journal.history.at(-1)?.event, "completed", "explicit episode route records completion");
  assert.equal(journal.history.at(-1)?.episode, explicitEpisode, "journal completion is bound to the explicit episode");
  assert.equal(journal.episode, explicitEpisode, "explicit episode takes precedence over stale top-level journal identity");

  // A child failure still propagates through the wrapper and is journaled as a failure.
  put("package.json", { type: "module", scripts: { fixture: route(7, explicitEpisode) } });
  result = run(["node", "-e", "process.exit(7)", explicitEpisode]);
  assert.equal(result.status, 7, `child exit code is preserved: ${result.stderr || result.stdout}`);
  const failedJournal = JSON.parse(fs.readFileSync(path.join(tempRoot, "build", "stage_journal.json"), "utf8"));
  assert.equal(failedJournal.history.at(-1)?.event, "failed", "child failure is journaled");
  assert.equal(failedJournal.history.at(-1)?.episode, explicitEpisode, "failed child remains bound to the explicit episode");

  // An absent journal is initialized from the explicit scope and must not evaluate the divergent
  // persisted sources before the wrapper has established that scope.
  fs.rmSync(path.join(tempRoot, "build", "stage_journal.json"), { force: true });
  put("package.json", { type: "module", scripts: { fixture: route(0, explicitEpisode) } });
  result = run(["node", "-e", "process.exit(0)", explicitEpisode]);
  assert.equal(result.status, 0, `absent journal accepts explicit scope: ${result.stderr || result.stdout}`);
  const absentJournal = JSON.parse(fs.readFileSync(path.join(tempRoot, "build", "stage_journal.json"), "utf8"));
  assert.equal(absentJournal.episode, explicitEpisode, "absent journal is initialized with explicit scope");

  // Corrupt and incompatible journals fail closed before a child can run.
  fs.writeFileSync(path.join(tempRoot, "build", "stage_journal.json"), "{not-json");
  result = run(["node", "-e", "process.exit(0)", explicitEpisode]);
  assert.equal(result.status, 1, "corrupt journal refuses to start");
  assert.match(`${result.stderr}\n${result.stdout}`, /stage journal is corrupt/, "corrupt journal reason is explicit");
  put("build/stage_journal.json", { schemaVersion: 2, project: "fixture", episode: explicitEpisode, active: {}, history: [] });
  result = run(["node", "-e", "process.exit(0)", explicitEpisode]);
  assert.equal(result.status, 1, "incompatible journal refuses to start");
  assert.match(`${result.stderr}\n${result.stdout}`, /unsupported shape/, "incompatible journal reason is explicit");

  // Without an explicit episode, divergent persisted sources remain fail-closed.
  assert.throws(() => episodeFrom(tempRoot, ""), /persisted state conflicts/, "implicit resolution still rejects divergent episodes");

  // A non-conflicting matching beginStage remains unchanged.
  fs.rmSync(path.join(tempRoot, "production", "jobs"), { recursive: true, force: true });
  put("production/jobs/matching/job.json", { jobId: "matching", episode: persistedEpisode, inputs: { audio: "audio.mp3", script: "script.md" } });
  put("build/production_mode.json", { mode: "codex-only", episode: persistedEpisode });
  put("build/stage_journal.json", { schemaVersion: 1, project: "fixture", episode: persistedEpisode, updatedAt: new Date().toISOString(), lastCompleted: null, active: {}, terminalIndex: {}, history: [] });
  put("package.json", { type: "module", scripts: { fixture: route(0, persistedEpisode) } });
  result = run(["node", "-e", "process.exit(0)", persistedEpisode]);
  assert.equal(result.status, 0, `matching beginStage remains valid: ${result.stderr || result.stdout}`);
  assert.equal(episodeFrom(tempRoot, ""), persistedEpisode, "default resolution remains the persisted mode episode");
  console.log("test_stage_runner_explicit_episode: PASS");
} finally {
  fs.rmSync(tempRoot, { recursive: true, force: true });
}
