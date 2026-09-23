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
  probeFreeSpace,
} from "./lib/disk_budget.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "wassup-disk-budget-"));
const closedEpisode = `EP${String(1).padStart(3, "0")}`;
const activeEpisode = `EP${String(2).padStart(3, "0")}`;
const write = (relative, bytes = 128, value = "x") => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value.repeat(Math.max(1, bytes)) : Buffer.alloc(bytes));
  return file;
};
const free = probeFreeSpace(root).availableBytes;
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

  const floorPressure = probeFreeSpace(root).availableBytes + measured.totals.cache + 1;
  const sharedCacheConfig = {...loadDiskBudgetConfig(root), retention: {cache: {closedEpisodesOnly: true, allowSharedCaches: true}}};
  const dryRun = ensureDiskBudget({ root, floorBytes: floorPressure, dryRun: true, config: sharedCacheConfig });
  assert.equal(dryRun.classification, "disk_budget_insufficient");
  assert(dryRun.plannedEntries.length > 0);
  assert(fs.existsSync(reviewCache), "dry-run must not remove cache");
  assert(fs.existsSync(canonical), "dry-run must not touch canonical evidence");

  const postClose = ensureDiskBudget({ root, floorBytes: probeFreeSpace(root).availableBytes + 1, episode: closedEpisode, dryRun: false });
  assert.equal(postClose.ok, true);
  assert(!fs.existsSync(closedCache), "post-close eviction should remove only the closed episode cache");
  assert(fs.existsSync(activeCache), "active episode cache is not evictable");
  assert(fs.existsSync(canonical), "canonical evidence must survive eviction");

  const otherFirst = ensureDiskBudget({ root, floorBytes: free + 1, excludeEpisode: closedEpisode, preferOtherEpisodes: true, dryRun: true });
  assert(otherFirst.plannedEntries.every(entry => entry.episode !== closedEpisode));

  const impossible = diskBudgetPreflight({ root, floorBytes: free + 10 ** 9, dryRun: true });
  assert.equal(impossible.ok, false);
  assert.equal(impossible.classification, "disk_budget_insufficient");
  assert.equal(typeof impossible.bytesNeeded, "number");
  assert.equal(typeof impossible.bytesAvailable, "number");
  assert.equal(typeof impossible.bytesEvictable, "number");
  assert.equal(formatDiskBudgetReport(postClose).status, "PASS");
  console.log("disk budget tests: all passed");
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
