#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {commitStaleReservationRecovery, planStaleReservationRecovery} from "./lib/stale_reservation_recovery.mjs";

const HEAD = "a".repeat(40), episode = ["EP", "777"].join(""), jobId = "stale-job-777";
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const temp = label => fs.mkdtempSync(path.join(os.tmpdir(), `stale-reservation-${label}-`));
const put = (root, rel, value) => { const file = path.join(root, ...rel.split("/")); fs.mkdirSync(path.dirname(file), {recursive:true}); fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`); return file; };
const read = file => JSON.parse(fs.readFileSync(file, "utf8"));
const authority = {ok:true, head:HEAD, commit:HEAD, recoveryCapabilities:["production-recovery"], delegationId:"delegation-test"};
const delegation = {status:"active", delegationId:"delegation-test", capabilities:["production-recovery"]};
const makeFixture = ({alive = false, status = "blocked-infrastructure"} = {}) => {
  const root = temp("fixture"), oldHeartbeat = "2020-01-01T00:00:00.000Z";
  put(root, "production/SUPERVISOR_POLICY.json", {leaseTimeoutSeconds: 30});
  const job = {jobId, episode, state:{status, leaseOwner:{instanceId:"dead-owner", pid:99999}, productionProof:{schemaVersion:1, episode, jobId, engine:{manifestCommit:"b".repeat(40)}}}};
  const jobFile = put(root, `production/jobs/${jobId}/job.json`, job);
  const reservationFile = put(root, `production/reservations/${episode}/reservation.json`, {episode, jobId, reservedAt:oldHeartbeat});
  const ownerFile = put(root, `production/jobs/${jobId}/.supervisor-lease/owner.json`, {instanceId:"dead-owner", pid:99999, leaseId:"lease-dead", hostBootId:"boot-old", heartbeatAt:oldHeartbeat});
  const request = {schemaVersion:1, command:"recover-stale-reservation", expectedHead:HEAD, episode, jobId, expectedJobSha256:sha(fs.readFileSync(jobFile)), expectedReservationSha256:sha(fs.readFileSync(reservationFile)), expectedLeaseSha256:sha(fs.readFileSync(ownerFile))};
  const options = {root, request, actor:"agent", now:() => Date.parse("2026-09-14T00:00:00.000Z"), isProcessAlive:() => alive, gitHeadResolver:() => HEAD, authorityResolver:() => authority, delegationResolver:(_root, actor) => { if (actor !== "agent") throw new Error("delegated production-recovery requires PRODUCTION_AGENT=agent"); return delegation; }};
  return {root, request, options, jobFile, reservationFile, ownerFile};
};
const clean = root => fs.rmSync(root, {recursive:true, force:true});

// Actor/authentication is explicit and fail closed.
{
  const f = makeFixture();
  assert.throws(() => planStaleReservationRecovery({...f.options, actor:"user"}), /PRODUCTION_AGENT=agent|active delegated production-recovery/i);
  clean(f.root);
}

// Exact-head and digest mismatches cannot be converted into a recovery operation.
{
  const f = makeFixture();
  assert.throws(() => planStaleReservationRecovery({...f.options, request:{...f.request, expectedHead:"b".repeat(40)}}), /expectedHead does not match/i);
  assert.throws(() => planStaleReservationRecovery({...f.options, request:{...f.request, expectedJobSha256:"c".repeat(64)}}), /job digest/i);
  clean(f.root);
}

// A live owner and a non-expired lease are never quarantined.
{
  const live = makeFixture({alive:true});
  assert.throws(() => planStaleReservationRecovery(live.options), /live lease owner/i);
  clean(live.root);
  const fresh = makeFixture();
  assert.throws(() => planStaleReservationRecovery({...fresh.options, now:() => Date.parse("2020-01-01T00:00:10.000Z")}), /expired lease heartbeat/i);
  clean(fresh.root);
}

// Commit quarantines both live namespaces while preserving immutable receipt/history, and does
// not authorize a fresh submission. The second identical call is a harmless replay.
{
  const f = makeFixture();
  const plan = planStaleReservationRecovery(f.options);
  assert.equal(plan.status, "ready");
  const result = commitStaleReservationRecovery(f.options);
  assert.equal(result.status, "recovered");
  assert.equal(result.receipt.replacementSubmissionAuthorized, false);
  assert.equal(fs.existsSync(f.jobFile), false);
  assert.equal(fs.existsSync(f.reservationFile), false);
  assert.equal(fs.existsSync(path.join(f.root, result.receipt.archives.jobDir)), true);
  assert.equal(fs.existsSync(path.join(f.root, result.receipt.archives.reservationDir)), true);
  const replay = commitStaleReservationRecovery(f.options);
  assert.equal(replay.status, "already-recovered");
  assert.deepEqual(replay.receipt, result.receipt, "replay returns the immutable original receipt");
  clean(f.root);
}

// Existing exclusive lease guard serializes the operation; a held guard is a typed retry, not a
// second writer or a lease steal.
{
  const f = makeFixture();
  const guard = `${path.join(f.root, "production/jobs", jobId)}.supervisor-lease.lock`;
  fs.mkdirSync(guard, {recursive:true});
  put(f.root, `production/jobs/${jobId}.supervisor-lease.lock/owner.json`, {pid:process.pid});
  assert.throws(() => commitStaleReservationRecovery({...f.options, lockTimeoutMs:20}), /canonical supervisor lease guard/i);
  fs.rmSync(guard, {recursive:true, force:true});
  clean(f.root);
}

// Crash-safe resume: a pre-existing archive destination leaves the immutable receipt and source
// untouched; removing the collision lets the same operation resume to completion.
{
  const f = makeFixture();
  const plan = planStaleReservationRecovery(f.options);
  fs.mkdirSync(path.join(f.root, plan.archive.jobDir), {recursive:true});
  assert.throws(() => commitStaleReservationRecovery(f.options), /archive destination already exists/i);
  assert.equal(fs.existsSync(f.jobFile), true);
  assert.equal(fs.existsSync(path.join(f.root, plan.paths.receipt)), true);
  fs.rmSync(path.join(f.root, plan.archive.jobDir), {recursive:true, force:true});
  const resumed = commitStaleReservationRecovery(f.options);
  assert.equal(resumed.status, "recovered");
  clean(f.root);
}

// A crash after the job quarantine but before the reservation quarantine is also resumable.
{
  const f = makeFixture();
  const plan = planStaleReservationRecovery(f.options);
  fs.mkdirSync(path.join(f.root, plan.archive.reservationDir), {recursive:true});
  assert.throws(() => commitStaleReservationRecovery(f.options), /archive destination already exists/i);
  assert.equal(fs.existsSync(path.join(f.root, plan.archive.jobDir)), true, "job is durably quarantined before the reservation move");
  assert.equal(fs.existsSync(f.reservationFile), true, "reservation remains live after the interrupted partial move");
  fs.rmSync(path.join(f.root, plan.archive.reservationDir), {recursive:true, force:true});
  const resumed = commitStaleReservationRecovery(f.options);
  assert.equal(resumed.status, "recovered");
  clean(f.root);
}

console.log("test_stale_reservation_recovery: PASS (authority, exact-head/digest, dead-owner fencing, replay/race, crash-safe quarantine)");
