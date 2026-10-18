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
  // cache entries name old-run files with Windows-escaped and POSIX separators; the superseded run's OWN artifacts name others
  write(`${pipeline}/checks_cache/live.json`, JSON.stringify({file: path.win32.join("C:\\x", "videos", ep, "_work", old, "kept.mp4"), path: `${work}/${old}/dup.mp4`}));
  write(`${pipeline}/checks_cache/live2.json`, JSON.stringify({path: `${work}/${old}/kept2.jpg`}));
  write(`${pipeline}/checks_cache/stale.json`, JSON.stringify({path: `${work}/${old}/stale.mp4`}));
  write(`${pipeline}/runs/${old}/checks/units/own.json`, JSON.stringify({path: `${work}/${old}/dead.mp4`}));
  write(`${work}/${old}/kept.mp4`, "live-only");
  write(`${work}/${old}/kept2.jpg`, "live-only-2");
  write(`${work}/${old}/dup.mp4`, "same-bytes");
  write(`${work}/${current}/dup.mp4`, "same-bytes");
  write(`${work}/${old}/dead.mp4`, "dead");
  write(`${work}/${old}/stale.mp4`, "stale-cache");
  write(`${work}/${old}/unreferenced.png`, "orphan");
  write(`${work}/${old}/p12-repair/round-1/ch1/frame.png`, "nested");
  write(`${work}/${current}/own.mp4`, "current");

  assert.deepEqual(purgeSupersededRunMedia({root}), [], "no purge while the current run has not committed P05 (its P05 may still be reusing prior-run media)");
  assert(exists(`${work}/${old}/dead.mp4`));
  write(`${pipeline}/receipts/P05.json`, JSON.stringify({runId: `run-v1-${"b".repeat(64)}`}));
  assert.deepEqual(purgeSupersededRunMedia({root}), [], "a P05 receipt from another run proves nothing");
  write(`${pipeline}/receipts/P05.json`, JSON.stringify({runId: current}));

  const [dry] = purgeSupersededRunMedia({root, dryRun: true});
  assert.equal(dry.filesRemoved, 4, "dry run counts dup, the file only the superseded run names, the unreferenced file and the nested repair frame");
  assert(exists(`${work}/${old}/dead.mp4`), "dry run removes nothing");

  const [result] = purgeSupersededRunMedia({root});
  assert.equal(result.status, "PURGED");
  assert.deepEqual(result.supersededRuns, [old]);
  assert.equal(result.filesRemoved, 4);
  assert.equal(result.kept, 3);
  assert(exists(`${work}/${old}/kept.mp4`) && exists(`${work}/${old}/kept2.jpg`) && exists(`${work}/${old}/stale.mp4`), "W569: media any episode cache names (used now or not) stays until the user-confirmed clear");
  assert(!exists(`${work}/${old}/dup.mp4`), "media the current run holds identically is released (P05 serves the current copy)");
  assert(!exists(`${work}/${old}/dead.mp4`) && !exists(`${work}/${old}/unreferenced.png`) && !exists(`${work}/${old}/p12-repair`), "media only the superseded run itself names, and unreferenced media, is released");
  assert(exists(`${work}/${current}/dup.mp4`) && exists(`${work}/${current}/own.mp4`), "the current run is never touched");
  assert(exists(`build/runtime/episode-media-retention/${ep}.superseded.json`), "the purge writes a receipt");

  // once no episode record names them (the user-confirmed clear drops the cache), the superseded run directory itself goes
  for (const name of ["live.json", "live2.json", "stale.json"]) fs.rmSync(path.join(root, `${pipeline}/checks_cache/${name}`));
  const [second] = purgeSupersededRunMedia({root});
  assert.equal(second.kept, 0);
  assert(!exists(`${work}/${old}`), "an emptied superseded run directory is removed");
  console.log("test_superseded_run_media_purge: PASS");
} finally { removeTempDirSafe(root); }
