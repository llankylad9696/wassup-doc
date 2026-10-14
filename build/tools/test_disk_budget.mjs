#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  classifyPath,
  diskBudgetPreflight,
  ensureDiskBudget,
  formatDiskBudgetReport,
  loadDiskBudgetConfig,
  measureDiskBudget,
  estimateAssemblyBytes,
  estimateProjectedNeed,
  ensureStageDiskBudget,
} from "./lib/disk_budget.mjs";
import {writeClearAuthorization} from "./lib/episode_clear_gate.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("wassup-disk-budget-");
const closedEpisode = `EP${String(1).padStart(3, "0")}`;
const activeEpisode = `EP${String(2).padStart(3, "0")}`;
const write = (relative, bytes = 128, value = "x") => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value.repeat(Math.max(1, bytes)) : Buffer.alloc(bytes));
  return file;
};
const writeAt = (base, relative, bytes = 128, value = "x") => {
  const file = path.join(base, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value.repeat(Math.max(1, bytes)) : Buffer.alloc(bytes));
  return file;
};
const free = 100_000;
const freeSpaceProbe = () => ({availableBytes: free});
try {
  const canonical = write("assets/history/selected/keep.mp4", 64);
  write("assets/history/history_manifest.json", 1, JSON.stringify({ items: [{ artifactPath: "assets/history/selected/keep.mp4" }] }));
  const selection = write("assets/history/_review/selections.json", 1, JSON.stringify({ items: { intro: { artifactPath: "assets/history/selected/keep.mp4" } } }));
  const candidateManifest = write("assets/history/_review/candidates.json", 1, "{}");
  const reviewCache = write("assets/history/_review/media/unselected.mp4", 4096, "m");
  const providerCache = write("build/runtime/media-cache/review/old.json", 4096, "r");
  const closedCache = write(`videos/${closedEpisode}/chapters/chapter.mp4`, 4096, "c");
  write(`videos/${closedEpisode}/${closedEpisode}_FINAL.mp4`, 1, "f");
  const activeCache = write(`videos/${activeEpisode}/chapters/chapter.mp4`, 4096, "a");
  const frozenLease = write("production/jobs/frozen/.supervisor-lease/owner.json", 64, "l");
  const unknown = write(".codex/sessions/keep.json", 64, "u");

  const measured = measureDiskBudget({ root });
  assert.equal(classifyPath(canonical, { root }).class, "canonical");
  assert.equal(classifyPath(selection, { root }).class, "canonical");
  assert.equal(classifyPath(candidateManifest, { root }).class, "canonical");
  assert.equal(classifyPath(reviewCache, { root }).class, "cache");
  assert.equal(classifyPath(providerCache, { root }).class, "cache");
  assert.equal(classifyPath(closedCache, { root }).class, "cache");
  assert.equal(classifyPath(activeCache, { root }).class, "unknown");
  assert.equal(classifyPath(unknown, { root }).class, "unknown");
  assert(measured.totals.canonical > 0 && measured.totals.cache > 0 && measured.totals.unknown > 0);

  const floorPressure = free + measured.totals.cache + 1;
  const sharedCacheConfig = {...loadDiskBudgetConfig(root), retention: {cache: {closedEpisodesOnly: true, allowSharedCaches: true}}};
  const dryRun = ensureDiskBudget({ root, floorBytes: floorPressure, dryRun: true, config: sharedCacheConfig, freeSpaceProbe });
  // W571: the closed episode has no user "safe to clear" record, so its episode cache is never planned for eviction; this
  // shortfall exceeds every cache byte, so it is plain insufficiency (NOT_AUTHORIZED is reserved for a confirmable shortfall).
  assert.equal(dryRun.classification, "disk_budget_insufficient");
  assert(!dryRun.plannedEntries.some(entry => String(entry.path || entry.relativePath || "").replaceAll("\\", "/").includes("/${closedEpisode}/") ), "an unconfirmed episode cache is not planned for eviction");
  assert(fs.existsSync(reviewCache), "dry-run must not remove cache");
  assert(fs.existsSync(canonical), "dry-run must not touch canonical evidence");

  const closedCacheBytes = fs.statSync(closedCache).size;
  let postCloseProbeCount = 0;
  const postCloseProbe = () => ({availableBytes: 10_000 + (postCloseProbeCount++ === 0 ? 0 : closedCacheBytes)});
  const unconfirmed = ensureDiskBudget({ root, floorBytes: 10_001, episode: closedEpisode, dryRun: false, freeSpaceProbe: () => ({availableBytes: 10_000}) });
  assert.equal(unconfirmed.ok, false);assert(fs.existsSync(closedCache), "a delivered episode keeps its working media until the user confirms safe to clear");
  writeClearAuthorization({ root, episode: closedEpisode, statement: "yes safe to clear EP001" });
  const postClose = ensureDiskBudget({ root, floorBytes: 10_001, episode: closedEpisode, dryRun: false, freeSpaceProbe: postCloseProbe });
  assert.equal(postClose.ok, true);
  assert(!fs.existsSync(closedCache), "post-close eviction should remove only the closed episode cache");
  assert(fs.existsSync(activeCache), "active episode cache is not evictable");
  assert(fs.existsSync(frozenLease), "lease files are never evictable");
  assert(fs.existsSync(canonical), "canonical evidence must survive eviction");

  const otherFirst = ensureDiskBudget({ root, floorBytes: free + 1, excludeEpisode: closedEpisode, preferOtherEpisodes: true, dryRun: true, freeSpaceProbe });
  assert(otherFirst.plannedEntries.every(entry => entry.episode !== closedEpisode));

  const impossible = diskBudgetPreflight({ root, floorBytes: free + 10 ** 9, dryRun: true, freeSpaceProbe });
  assert.equal(impossible.ok, false);
  assert.equal(impossible.classification, "disk_budget_insufficient");
  assert.equal(typeof impossible.bytesNeeded, "number");
  assert.equal(typeof impossible.bytesAvailable, "number");
  assert.equal(typeof impossible.bytesEvictable, "number");
  assert.equal(formatDiskBudgetReport(postClose).status, "PASS");

  assert.equal(estimateProjectedNeed({stage: "S14", candidateCount: 3, config: {estimators: {reviewPreviewBytesPerCandidate: 100}}}), 300, "S14 estimator is deterministic");
  assert.equal(estimateProjectedNeed({stage: "S23", durationsSeconds: [2, 3], config: {estimators: {renderBytesPerSecond: 100}}}), 500, "S23 estimator is duration-based");
  assert.equal(estimateAssemblyBytes({chapterBytes: [100, 200], config: {estimators: {assemblyOverheadFactor: 1.1}}}), 330, "S25 estimator applies assembly overhead");

  const projectedRoot = makeTestTempDir("wassup-disk-budget-projected-");
  try {
    const projectedClosedEpisode = `EP${String(3).padStart(3, "0")}`;
    const projectedActiveEpisode = `EP${String(4).padStart(3, "0")}`;
    const projectedConfig = {...loadDiskBudgetConfig(projectedRoot), hardFloorBytes: 100, estimators: {reviewPreviewBytesPerCandidate: 100}};
    writeAt(projectedRoot, `videos/${projectedClosedEpisode}/${projectedClosedEpisode}_FINAL.mp4`, 1, "f");
    writeAt(projectedRoot, `videos/${projectedClosedEpisode}/chapters/cache.bin`, 300, "c");
    const projectedFree = () => ({availableBytes: fs.existsSync(path.join(projectedRoot, `videos/${projectedClosedEpisode}/chapters/cache.bin`)) ? 0 : 400});
    const heldUntilConfirmed = ensureStageDiskBudget({root: projectedRoot, stage: "S14", episode: projectedActiveEpisode, config: projectedConfig, freeSpaceProbe: projectedFree, candidateCount: 1});
    assert.equal(heldUntilConfirmed.ok, false, "an unconfirmed sibling episode is never evicted for space");
    assert.equal(heldUntilConfirmed.classification, "NOT_AUTHORIZED_EPISODE_MEDIA", "the shortfall names the missing clear confirmation");
    assert(fs.existsSync(path.join(projectedRoot, `videos/${projectedClosedEpisode}/chapters/cache.bin`)));
    writeClearAuthorization({ root: projectedRoot, episode: projectedClosedEpisode, statement: "yes safe to clear EP003" });
    const passesAfterEviction = ensureStageDiskBudget({root: projectedRoot, stage: "S14", episode: projectedActiveEpisode, config: projectedConfig, freeSpaceProbe: projectedFree, candidateCount: 1});
    assert.equal(passesAfterEviction.ok, true, "projected need evicts closed sibling cache before retry");
    assert.equal(fs.existsSync(path.join(projectedRoot, `videos/${projectedClosedEpisode}/chapters/cache.bin`)), false, "projected eviction removes only closed sibling cache");
    const impossibleProjected = ensureStageDiskBudget({root: projectedRoot, stage: "S14", episode: projectedActiveEpisode, config: projectedConfig, freeSpaceProbe: () => ({availableBytes: 0}), candidateCount: 2, floorBytes: 500});
    assert.equal(impossibleProjected.ok, false, "projected need remains typed when no safe cache can meet it");
    assert.equal(impossibleProjected.classification, "disk_budget_insufficient", "projected shortfall is typed");
  } finally { removeTempDirSafe(projectedRoot); }
  console.log("disk budget tests: all passed");
} finally {
  removeTempDirSafe(root);
}
