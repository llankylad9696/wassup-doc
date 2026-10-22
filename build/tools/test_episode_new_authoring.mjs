#!/usr/bin/env node
// A fresh episode is authored before its job exists: production-mode may declare it only when nothing else is active.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
import {resolveEpisodeAuthority} from "./lib/episode_arbitration.mjs";
import {authoringEpisodeFrom} from "./lib/stage_journal.mjs";

const root = makeTestTempDir("episode-new-authoring-");
const write = (relative, value) => { const file = path.join(root, relative); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`); };
try {
  for (const dir of ["production/jobs", "production/inbox", "production/reservations", "production/completed"]) fs.mkdirSync(path.join(root, dir), {recursive: true});
  assert.throws(() => resolveEpisodeAuthority(root, {explicit: "EP945", source: "stage"}), /no active job, reservation, or cursor authority/u,
    "an ordinary stage still needs job, reservation, or cursor authority");
  assert.deepEqual(resolveEpisodeAuthority(root, {explicit: "EP945", source: "new-authoring"}), {episode: "EP945", authority: "new-authoring", jobId: null},
    "new-authoring declares a fresh episode when nothing is active");

  // A05 narration runs before A06 publishes the job (2026-10-22: tts_ai33 refused EP001 in the channel).
  assert.equal(authoringEpisodeFrom(root, "EP945"), "EP945", "an authoring tool binds its explicit episode when nothing is active");
  write("production/reservations/EP946/reservation.json", {schemaVersion: 1, episode: "EP946", jobId: "job-ep946", status: "active"});
  assert.throws(() => resolveEpisodeAuthority(root, {explicit: "EP945", source: "new-authoring"}),
    "new-authoring is refused while another episode holds a reservation");
  assert.throws(() => authoringEpisodeFrom(root, "EP945"), "an authoring tool cannot bind a fresh episode while another holds a reservation");
  console.log("test_episode_new_authoring: PASS (fresh episode declared only when no job, cursor or reservation is active)");
} finally { removeTempDirSafe(root); }
