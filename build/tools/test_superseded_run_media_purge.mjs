#!/usr/bin/env node
// Storage HARD RULE (2026-10-18): superseded-run media of a live episode is released once the current run's P05 proves it dead.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {purgeSupersededRunMedia} from "./lib/episode_media_retention.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("superseded-run-media-");
const ep = `EP${937}`, current = `run-v1-${"c".repeat(64)}`, old = `run-v1-${"a".repeat(64)}`;
const write = (relative, value) => { const file = path.join(root, relative); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, value); return file; };
const work = `videos/${ep}/_work`, pipeline = `build/runtime/pipeline/${ep}`;
const exists = relative => fs.existsSync(path.join(root, relative));
try {
  write(`${pipeline}/current.json`, JSON.stringify({runId: current}));
  write(`${pipeline}/runs/${current}/checks/units/live.json`, "{}");
  write(`${pipeline}/runs/${current}/checks/units/recheck-live2.json`, "{}");
  // live cache entries reference old-run files with Windows-escaped and POSIX separators; a dead entry references another
  write(`${pipeline}/checks_cache/live.json`, JSON.stringify({file: path.win32.join("C:\\x", "videos", ep, "_work", old, "kept.mp4"), path: `${work}/${old}/dup.mp4`}));
  write(`${pipeline}/checks_cache/live2.json`, JSON.stringify({path: `${work}/${old}/kept2.jpg`}));
  write(`${pipeline}/checks_cache/dead.json`, JSON.stringify({path: `${work}/${old}/dead.mp4`}));
  write(`${work}/${old}/kept.mp4`, "live-only");
  write(`${work}/${old}/kept2.jpg`, "live-only-2");
  write(`${work}/${old}/dup.mp4`, "same-bytes");
  write(`${work}/${current}/dup.mp4`, "same-bytes");
  write(`${work}/${old}/dead.mp4`, "dead");
  write(`${work}/${old}/unreferenced.png`, "orphan");
  write(`${work}/${old}/p12-repair/round-1/ch1/frame.png`, "nested");
  write(`${work}/${current}/own.mp4`, "current");

  assert.deepEqual(purgeSupersededRunMedia({root}), [], "no purge before the current run has committed P05 (the live cache set is not proven)");
  assert(exists(`${work}/${old}/dead.mp4`));
  write(`${pipeline}/receipts/P05.json`, JSON.stringify({runId: `run-v1-${"b".repeat(64)}`}));
  assert.deepEqual(purgeSupersededRunMedia({root}), [], "a P05 receipt from another run proves nothing");
  write(`${pipeline}/receipts/P05.json`, JSON.stringify({runId: current}));

  const [dry] = purgeSupersededRunMedia({root, dryRun: true});
  assert.equal(dry.filesRemoved, 4, "dry run counts dup, dead, unreferenced and the nested repair frame");
  assert(exists(`${work}/${old}/dead.mp4`), "dry run removes nothing");

  const [result] = purgeSupersededRunMedia({root});
  assert.equal(result.status, "PURGED");
  assert.deepEqual(result.supersededRuns, [old]);
  assert.equal(result.filesRemoved, 4);
  assert.equal(result.kept, 2);
  assert(exists(`${work}/${old}/kept.mp4`) && exists(`${work}/${old}/kept2.jpg`), "media a live P05 cache entry needs and the current run lacks is retained");
  assert(!exists(`${work}/${old}/dup.mp4`), "media the current run holds identically is released (P05 serves the current copy)");
  assert(!exists(`${work}/${old}/dead.mp4`) && !exists(`${work}/${old}/unreferenced.png`) && !exists(`${work}/${old}/p12-repair`), "dead and unreferenced superseded media is released");
  assert(exists(`${work}/${current}/dup.mp4`) && exists(`${work}/${current}/own.mp4`), "the current run is never touched");
  assert(exists(`build/runtime/episode-media-retention/${ep}.superseded.json`), "the purge writes a receipt");

  // once nothing live references it, the superseded run directory itself goes
  fs.rmSync(path.join(root, `${pipeline}/runs/${current}/checks/units/live.json`));
  fs.rmSync(path.join(root, `${pipeline}/runs/${current}/checks/units/recheck-live2.json`));
  write(`${pipeline}/runs/${current}/checks/units/other.json`, "{}");
  const [second] = purgeSupersededRunMedia({root});
  assert.equal(second.kept, 0);
  assert(!exists(`${work}/${old}`), "an emptied superseded run directory is removed");
  console.log("test_superseded_run_media_purge: PASS");
} finally { removeTempDirSafe(root); }
