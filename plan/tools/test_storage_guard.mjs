import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LANE_MAX_AGE_MS, STORAGE_OVER_BUDGET_EXIT, laneStorageCheck, measureStorage, releaseRefreshLock, runStorageGuard } from "./storage_guard.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const testRoot = path.join(repoRoot, ".tmp", `w690-storage-guard-${process.pid}-${Date.now()}`);
const area = path.join(testRoot, "area");
const outside = path.join(testRoot, "unscanned");
const linkPath = path.join(area, "junction");
const budgetPath = path.join(testRoot, "storage_budget.json");
const cachePath = path.join(testRoot, "storage_guard.json");

function writeBudget(workspaceTotal = 100 * 1024 * 1024) {
  fs.writeFileSync(budgetPath, `${JSON.stringify({
    schemaVersion: "StorageBudgetV1",
    workspaceRoot: "..",
    areas: [{ id: "fixture", path: "area", budgetBytes: 512, reclaim: "manual" }],
    workspaceTotal
  })}\n`);
}

function runGit(cwd, args) {
  execFileSync("git", args, { cwd, stdio: "ignore" });
}

function checkBlobGuard() {
  const gitRoot = path.join(testRoot, "blob-repo");
  fs.mkdirSync(gitRoot, { recursive: true });
  runGit(gitRoot, ["init", "--quiet"]);
  runGit(gitRoot, ["config", "user.email", "w690-test@example.invalid"]);
  runGit(gitRoot, ["config", "user.name", "W690 test"]);
  const largePath = path.join(gitRoot, "large.bin");
  const largeBytes = 21 * 1024 * 1024;
  fs.writeFileSync(largePath, Buffer.alloc(largeBytes));
  runGit(gitRoot, ["add", "--", "large.bin"]);
  const guardPath = path.join(repoRoot, "plan", "tools", "blob_guard.sh");
  const refused = spawnSync("bash", [guardPath], { cwd: gitRoot, encoding: "utf8" });
  assert.equal(refused.status, 1, "a staged blob above 20 MiB must be refused");
  assert.match(refused.stderr, /large\.bin/u);
  assert.match(refused.stderr, new RegExp(String(largeBytes), "u"));

  runGit(gitRoot, ["reset", "--quiet", "--", "large.bin"]);
  fs.writeFileSync(largePath, Buffer.alloc(1024));
  runGit(gitRoot, ["add", "--", "large.bin"]);
  const accepted = spawnSync("bash", [guardPath], { cwd: gitRoot, encoding: "utf8" });
  assert.equal(accepted.status, 0, "a staged 1 KiB blob must pass");

  // Release evidence has its own 48 MiB cap; the same 21 MiB outside build/releases is refused above.
  const evidenceRelative = `build/releases/${"a".repeat(64)}.${"b".repeat(64)}.json`;
  fs.mkdirSync(path.join(gitRoot, "build", "releases"), { recursive: true });
  fs.writeFileSync(path.join(gitRoot, evidenceRelative), Buffer.alloc(largeBytes));
  runGit(gitRoot, ["add", "--", evidenceRelative]);
  const evidence = spawnSync("bash", [guardPath], { cwd: gitRoot, encoding: "utf8" });
  assert.equal(evidence.status, 0, "a 21 MiB release evidence blob is under its 48 MiB cap");
  runGit(gitRoot, ["reset", "--quiet", "--", evidenceRelative]);
  fs.writeFileSync(path.join(gitRoot, evidenceRelative), Buffer.alloc(49 * 1024 * 1024));
  runGit(gitRoot, ["add", "--", evidenceRelative]);
  const evidenceLarge = spawnSync("bash", [guardPath], { cwd: gitRoot, encoding: "utf8" });
  assert.equal(evidenceLarge.status, 1, "release evidence above 48 MiB is refused");
}

try {
  fs.mkdirSync(area, { recursive: true });
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(area, "payload.bin"), Buffer.alloc(1024));
  fs.writeFileSync(path.join(outside, "unscanned.bin"), Buffer.alloc(1024 * 1024));
  fs.symlinkSync(outside, linkPath, "junction");
  writeBudget();

  const now = Date.now();
  const first = runStorageGuard({ root: testRoot, budgetPath, cachePath, check: true, nowMs: now });
  assert.equal(first.exitCode, STORAGE_OVER_BUDGET_EXIT, "--check result must use exit code 75 when an area exceeds budget");
  assert.equal(first.report.areas[0].bytes, 1024, "junction target bytes must not be followed or counted");
  assert.equal(first.report.areas[0].over, true);
  assert.equal(first.report.areas[0].topEntries.find(entry => entry.path === "junction")?.bytes, 0);
  assert.equal(first.report.areas[0].permissionErrors.count, 0);
  assert.deepEqual(Object.keys(first.report).sort(), ["areas", "measuredAt", "over", "reclaimHints", "workspaceTotal"].sort());

  fs.writeFileSync(path.join(area, "added-after-cache.bin"), Buffer.alloc(2048));
  const reused = measureStorage({ root: testRoot, budgetPath, cachePath, nowMs: now + 1000 });
  assert.equal(reused.measuredAt, first.report.measuredAt, "a current cache should retain the prior measurement timestamp");
  assert.equal(reused.areas[0].bytes, 1024, "a matching budget hash should reuse the measurement within 30 minutes");

  writeBudget(100 * 1024 * 1024 + 1);
  const refreshed = measureStorage({ root: testRoot, budgetPath, cachePath, nowMs: now + 2000 });
  assert.equal(refreshed.areas[0].bytes, 3072, "a changed budget hash must force a fresh measurement");
  assert.notEqual(refreshed.measuredAt, first.report.measuredAt);

  // Lane check never walks the tree: it reads the last measurement and starts at most one background refresh.
  const lockPath = path.join(testRoot, "storage_guard.refresh.lock");
  const refreshedAt = Date.parse(refreshed.measuredAt);
  let refreshes = 0;
  const startRefresh = () => { refreshes += 1; return 424242; };
  const young = laneStorageCheck({ budgetPath, cachePath, lockPath, nowMs: refreshedAt + 60 * 1000, startRefresh });
  assert.equal(young.refreshStarted, false, "a measurement inside the cache window needs no refresh");
  assert.equal(young.exitCode, STORAGE_OVER_BUDGET_EXIT, "an over-budget cached report keeps the over-budget exit code");
  const stale = laneStorageCheck({ budgetPath, cachePath, lockPath, nowMs: refreshedAt + 2 * 60 * 60 * 1000, startRefresh, isAlive: () => true });
  assert.equal(stale.report.measuredAt, refreshed.measuredAt, "a stale but usable measurement is still reported");
  assert.equal(stale.refreshStarted, true);
  const again = laneStorageCheck({ budgetPath, cachePath, lockPath, nowMs: refreshedAt + 2 * 60 * 60 * 1000 + 1000, startRefresh, isAlive: () => true });
  assert.equal(again.refreshStarted, false, "a live refresh owner keeps the single refresh slot");
  assert.equal(refreshes, 1);
  const deadOwner = laneStorageCheck({ budgetPath, cachePath, lockPath, nowMs: refreshedAt + 2 * 60 * 60 * 1000 + 2000, startRefresh, isAlive: () => false });
  assert.equal(deadOwner.refreshStarted, true, "a dead refresh owner's lock is replaced");
  const expired = laneStorageCheck({ budgetPath, cachePath, lockPath, nowMs: refreshedAt + LANE_MAX_AGE_MS + 1, startRefresh, isAlive: () => false });
  assert.equal(expired.report, null, "a measurement older than the lane limit is not shown as current");
  assert.equal(expired.exitCode, 0);
  releaseRefreshLock(lockPath, 424242);
  assert.equal(fs.existsSync(lockPath), false, "the refresh owner releases its lock");
  assert.throws(() => laneStorageCheck({ budgetPath, cachePath, lockPath }), /startRefresh/);

  checkBlobGuard();
  process.stdout.write("PASS storage guard symlink, budget exit, cache reuse, and blob guard checks\n");
} finally {
  try { fs.rmSync(linkPath); } catch (error) { if (error?.code !== "ENOENT") throw error; }
  fs.rmSync(testRoot, { recursive: true, force: true });
}
