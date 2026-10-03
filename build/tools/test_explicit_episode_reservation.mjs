#!/usr/bin/env node
// A job that names a fresh episode must still receive this job's reservation (intake requires it);
// an explicit episode that already exists (resume) or is reserved by another job is left alone and
// a direct reservation attempt stays a collision. Fixture-only: all writes go to os.tmpdir().
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {AutopilotSupervisor} from "./lib/autopilot_supervisor.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const ep = n => `EP${String(n).padStart(3, "0")}`;

const root = makeTestTempDir("explicit-episode-reservation-");
try {
  const supervisor = new AutopilotSupervisor({root, executor: {}, reasoningAdapter: {}});
  const policy = {};
  const job = {jobId: "fixture-job-a", episode: ep(1)};
  assert.equal(supervisor.explicitEpisodeUnreserved(policy, job), true, "a fresh explicit episode needs a reservation");
  assert.equal(supervisor.reserve(policy, job), ep(1), "the explicit episode id is reserved as named");
  const record = JSON.parse(fs.readFileSync(path.join(root, `production/reservations/${ep(1)}/reservation.json`), "utf8"));
  assert.equal(record.jobId, "fixture-job-a", "the reservation is bound to the claiming job");
  assert.equal(supervisor.explicitEpisodeUnreserved(policy, job), false, "a reserved episode is not reserved again");
  assert.throws(() => supervisor.reserve(policy, {jobId: "fixture-job-b", episode: ep(1)}), new RegExp(`episode reservation collision: ${ep(1)}`), "an explicit episode held by another job stays a collision");
  fs.mkdirSync(path.join(root, "scripts", ep(5)), {recursive: true});
  assert.equal(supervisor.explicitEpisodeUnreserved(policy, {jobId: "resume", episode: ep(5)}), false, "an existing episode (resume) is not re-reserved");
  assert.equal(supervisor.explicitEpisodeUnreserved(policy, {jobId: "unnamed"}), false, "an unnamed job uses the normal reservation path");
  assert.equal(supervisor.reserve(policy, {jobId: "fixture-job-c"}), ep(2), "an unnamed job still reserves the next free episode");
  console.log("test_explicit_episode_reservation: PASS (fresh explicit episode reserved, resume untouched, foreign reservation collides, unnamed job advances)");
} finally {
  removeTempDirSafe(root);
}
