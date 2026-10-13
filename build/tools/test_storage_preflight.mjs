import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {removeTempDirSafe} from "./lib/test_temp.mjs";
import {sweepRepoTemp, preflightDiskBudget} from "./storage_preflight.mjs";
import {tracedTestLaunch, finishTestLaunch, collectTestTrace} from "./affected_tests.mjs";

const checkout = process.cwd();
fs.mkdirSync(path.join(checkout, ".tmp", "t"), {recursive: true});
const fixture = fs.mkdtempSync(path.join(checkout, ".tmp", "t", "storage-"));
const write = (file, value = "data") => { fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, value); };
try {
  fs.mkdirSync(path.join(fixture, ".tmp", "t"), {recursive: true});
  write(path.join(fixture, "build/config/disk_budget.json"), JSON.stringify({repoTempFloorBytes: 100}));
  const sentinel = path.join(fixture, "sentinel");
  write(path.join(sentinel, "keep"));
  const stale = path.join(fixture, ".tmp", "t", "stale");
  write(path.join(stale, "bytes"), "12345");
  fs.symlinkSync(sentinel, path.join(stale, "link"), process.platform === "win32" ? "junction" : "dir");
  const living = path.join(fixture, ".tmp", "t", "living");
  write(path.join(living, ".owner-pid"), String(process.pid));
  write(path.join(living, "keep"));
  const nestedLiving = path.join(fixture, ".tmp", "nested-living");
  write(path.join(nestedLiving, "child", ".child-pid"), String(process.pid));
  const old = new Date(Date.now() - 10000);
  fs.utimesSync(stale, old, old); fs.utimesSync(living, old, old); fs.utimesSync(nestedLiving, old, old);
  const result = sweepRepoTemp(fixture, {beforeMs: Date.now() - 1000});
  assert.equal(result.removed, 1);
  assert.equal(fs.existsSync(stale), false);
  assert.equal(fs.existsSync(path.join(sentinel, "keep")), true);
  assert.equal(fs.existsSync(living), true);
  assert.equal(fs.existsSync(nestedLiving), true);
  const pressure = path.join(fixture, ".tmp", "t", "pressure");
  write(path.join(pressure, "bytes"), "12345"); fs.utimesSync(pressure, old, old);
  assert.throws(() => preflightDiskBudget(fixture, {floorBytes: 100, freeSpace: () => 0, closeLanes: false}), /DISK_BUDGET_LOW/);
  assert.equal(fs.existsSync(pressure), false);
  assert.throws(() => preflightDiskBudget(fixture, {releaseRoot: checkout, floorBytes: 100, freeSpace: () => 0, closeLanes: false}), /outside repo/);
  const failure = path.join(fixture, "cleanup-failure");
  write(path.join(failure, "data"));
  const original = fs.rmSync;
  try {
    fs.rmSync = () => { throw new Error("simulated lock"); };
    assert.throws(() => removeTempDirSafe(failure, {allowedRoot: fixture, maxRetries: 1, retryDelay: 0}), /TEMP_CLEANUP_FAILED.*simulated lock/);
  } finally { fs.rmSync = original; }
  const launch = tracedTestLaunch(fixture, process.env, "killed-test");
  const locked = path.join(launch.env.TQP_TEST_TEMP_ROOT, "locked");
  write(locked);
  const unlink = fs.unlinkSync;
  try {
    fs.unlinkSync = file => { if (file === locked) { const error = new Error("simulated child lock"); error.code = "EBUSY"; throw error; } return unlink(file); };
    assert.match(finishTestLaunch(fixture, launch, {generatedDirs: []}), /TEMP_CLEANUP_FAILED.*simulated child lock/);
  } finally { fs.unlinkSync = unlink; launch.finish(); }
  const extra = path.join(fixture, "generated-elsewhere");
  write(path.join(extra, "bytes"));
  const completed = tracedTestLaunch(fixture, process.env, "generated-test");
  assert.equal(finishTestLaunch(fixture, completed, {generatedDirs: [extra]}), null);
  assert.equal(fs.existsSync(extra), false);
  const interrupted = tracedTestLaunch(fixture, process.env, "interrupted-test");
  const orphan = path.join(fixture, "orphan-generated");
  write(path.join(orphan, "bytes"));
  fs.writeFileSync(path.join(interrupted.traceDir, ".generated-123.json"), JSON.stringify([orphan]));
  const interruptedTrace = collectTestTrace(fixture, "interrupted-test", {traceDir: interrupted.traceDir, pid: 123});
  assert.equal(interruptedTrace.complete, false);
  assert.ok(interruptedTrace.generatedDirs.includes(orphan));
  assert.equal(finishTestLaunch(fixture, interrupted, interruptedTrace), null);
  assert.equal(fs.existsSync(orphan), false);
} finally {
  removeTempDirSafe(fixture, {allowedRoot: checkout});
}
console.log("storage preflight: PASS (runner cleanup, generated dirs, stale sweep, live owner, junction target, disk floor, typed failure)");
