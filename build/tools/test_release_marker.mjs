#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {beginReleaseMarker, endReleaseMarker, releaseAwareConcurrency, releaseMarkerPath, releaseMarkerStatus, stopOrphanedRelease} from "./lib/release_marker.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("engine-release-marker-");
const lane = path.join(os.tmpdir(), `engine-release-marker-lane-${process.pid}`);
const git = (cwd, ...args) => execFileSync("git", args, {cwd, encoding: "utf8", windowsHide: true, stdio: "pipe"});
try {
  git(root, "init", "-b", "main");
  git(root, "config", "user.name", "Fixture");
  git(root, "config", "user.email", "fixture@example.invalid");
  fs.writeFileSync(path.join(root, "source.txt"), "fixture\n");
  git(root, "add", "-A");
  git(root, "commit", "-m", "release marker fixture");
  git(root, "worktree", "add", "--detach", lane, "HEAD");
  const file = releaseMarkerPath(root);
  assert.equal(releaseMarkerStatus(root).active, false, "no marker means ordinary test concurrency");
  const marker = beginReleaseMarker(root, new Date("2026-09-28T02:00:00.000Z"));
  assert.equal(releaseMarkerStatus(root).active, true, "a live release process owns the marker");
  assert.equal(releaseMarkerStatus(lane).active, true, "linked lane worktrees read the release marker from the shared Git directory");
  assert.equal(releaseAwareConcurrency(root, 8), 1, "tests reduce parallelism while a release is active");
  {
    const owned = releaseMarkerStatus(root).marker;
    assert.equal(releaseAwareConcurrency(root, 8, {TQP_RELEASE_MARKER_ID: owned.markerId}), 8, "the release's own child suites keep full concurrency");
    assert.equal(releaseAwareConcurrency(root, 8, {TQP_RELEASE_MARKER_ID: "someone-else"}), 1, "a foreign marker id is still throttled");
  }
  assert.throws(() => beginReleaseMarker(root), /already in progress/, "a second release cannot replace a live marker");
  assert.equal(endReleaseMarker(root, marker), true);
  assert.equal(releaseMarkerStatus(root).active, false, "the owning release removes its marker on completion");

  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, JSON.stringify({schemaVersion: 1, pid: 99_999_999, markerId: "dead-owner", startedAt: "2026-09-28T01:00:00.000Z"}));
  assert.equal(releaseAwareConcurrency(root, 4), 4, "a dead PID makes the marker stale and restores normal concurrency");
  assert.equal(fs.existsSync(file), false, "stale markers are removed after PID liveness checks");

  // A live release whose ship parent died is an orphan: stopped (only after command-line verification) and cleared.
  const stopped = [];
  fs.writeFileSync(file, JSON.stringify({schemaVersion: 1, pid: process.pid, parentPid: 99_999_998, markerId: "orphan", startedAt: "2026-09-28T01:00:00.000Z"}));
  assert.equal(releaseMarkerStatus(root, {stopOrphan: pid => { stopped.push(pid); return true; }}).orphaned, true, "a dead ship parent marks the live release orphaned");
  assert.deepEqual(stopped, [process.pid]);
  assert.equal(fs.existsSync(file), false, "the orphan's marker is cleared so the next ship can release");
  fs.writeFileSync(file, JSON.stringify({schemaVersion: 1, pid: process.pid, parentPid: process.pid, markerId: "owned", startedAt: "2026-09-28T01:00:00.000Z"}));
  assert.equal(releaseMarkerStatus(root, {stopOrphan: () => { throw new Error("must not stop a release whose ship is alive"); }}).active, true);
  fs.writeFileSync(file, JSON.stringify({schemaVersion: 1, pid: process.pid, parentPid: 99_999_998, markerId: "unverified", startedAt: "2026-09-28T01:00:00.000Z"}));
  assert.equal(releaseMarkerStatus(root, {stopOrphan: () => false}).active, true, "an unverified process is never treated as a stopped orphan");
  assert.equal(stopOrphanedRelease(123456, {commandLine: () => "node unrelated.mjs"}), false, "a PID-reused stranger is never killed");
  fs.rmSync(file, {force: true});

  fs.writeFileSync(file, "{malformed");
  assert.equal(releaseAwareConcurrency(root, 4), 1, "a malformed marker fails safely into serial test mode");
  assert.throws(() => beginReleaseMarker(root), /marker is malformed/);
  console.log("test_release_marker: PASS (owner lifecycle, stale PID cleanup, release-aware concurrency)");
} finally {
  try { git(root, "worktree", "remove", "--force", lane); } catch {}
  removeTempDirSafe(root);
  fs.rmSync(lane, {recursive: true, force: true});
}
