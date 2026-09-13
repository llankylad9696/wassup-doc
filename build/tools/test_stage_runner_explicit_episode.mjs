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
const put = (relative, value) => {
  const file = path.join(tempRoot, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2));
};
const run = (script, childArgs) => spawnSync(process.execPath, [stageRunner, "fixture-stage", "--next", "done", "--", ...childArgs], {
  cwd: tempRoot,
  encoding: "utf8",
  windowsHide: true,
  shell: false,
  env: { ...process.env, npm_lifecycle_event: "fixture", PRODUCTION_AGENT: "codex" },
});

try {
  // The active EP002 job intentionally conflicts with the old persisted EP902 mode.
  // Supplying EP002 to the approved wrapper must bind its journal entry to the explicit child scope.
  put("build/production_mode.json", { mode: "codex-only", episode: "EP902" });
  put("production/jobs/ep002/job.json", { jobId: "ep002", episode: "EP002", inputs: { audio: "audio.mp3", script: "script.md" } });
  // A real checkout already has a durable journal. Keep its prior episode bound to the active
  // job so this regression isolates the wrapper's missing explicit-episode propagation.
  put("build/stage_journal.json", { schemaVersion: 1, project: "fixture", episode: "EP002", updatedAt: new Date().toISOString(), lastCompleted: null, active: {}, terminalIndex: {}, history: [] });
  put("package.json", { type: "module", scripts: { fixture: "node build/tools/stage_runner.mjs fixture-stage --next done -- node -e \"process.exit(0)\" EP002" } });
  let result = run("fixture", ["node", "-e", "process.exit(0)", "EP002"]);
  assert.equal(result.status, 0, `explicit episode reaches child despite persisted conflict: ${result.stderr || result.stdout}`);
  const journal = JSON.parse(fs.readFileSync(path.join(tempRoot, "build", "stage_journal.json"), "utf8"));
  assert.equal(journal.history.at(-1)?.event, "completed", "explicit episode route records completion");
  assert.equal(journal.history.at(-1)?.episode, "EP002", "journal completion is bound to explicit EP002");

  // A child failure still propagates through the wrapper and is journaled as a failure.
  put("package.json", { type: "module", scripts: { fixture: "node build/tools/stage_runner.mjs fixture-stage --next done -- node -e \"process.exit(7)\" EP002" } });
  result = run("fixture", ["node", "-e", "process.exit(7)", "EP002"]);
  assert.equal(result.status, 7, `child exit code is preserved: ${result.stderr || result.stdout}`);
  const failedJournal = JSON.parse(fs.readFileSync(path.join(tempRoot, "build", "stage_journal.json"), "utf8"));
  assert.equal(failedJournal.history.at(-1)?.event, "failed", "child failure is journaled");
  assert.equal(failedJournal.history.at(-1)?.episode, "EP002", "failed child remains bound to explicit EP002");

  // Without an explicit episode, divergent persisted sources remain fail-closed.
  assert.throws(() => episodeFrom(tempRoot, ""), /persisted state conflicts/, "implicit resolution still rejects divergent episodes");

  // A non-conflicting default remains unchanged.
  fs.rmSync(path.join(tempRoot, "production", "jobs"), { recursive: true, force: true });
  assert.equal(episodeFrom(tempRoot, ""), "EP902", "default resolution remains the persisted mode episode");
  console.log("test_stage_runner_explicit_episode: PASS");
} finally {
  fs.rmSync(tempRoot, { recursive: true, force: true });
}
