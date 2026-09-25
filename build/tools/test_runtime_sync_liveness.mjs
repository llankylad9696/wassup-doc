#!/usr/bin/env node
// Runtime sync refuses only LIVE ownership: a killed autopilot's journal entry or lease must not block
// channel sync forever, while unknown/unreadable ownership stays fail-closed. Fixture-only (os.tmpdir()).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {ownerProcessAlive, supervisorLeaseLive} from "./lib/channel_runtime_state.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "runtime-sync-liveness-"));
try {
  assert.equal(ownerProcessAlive(process.pid), true, "the current process is alive");
  assert.equal(ownerProcessAlive(2 ** 22 + 12345), false, "a non-existent pid is not a live owner");
  assert.equal(ownerProcessAlive(undefined), true, "an owner without a pid stays fail-closed");
  const lease = path.join(dir, "owner.json");
  fs.writeFileSync(lease, JSON.stringify({instanceId: "x", pid: process.pid}));
  assert.equal(supervisorLeaseLive(lease), true, "a lease held by a live process is live");
  fs.writeFileSync(lease, JSON.stringify({instanceId: "x", pid: 2 ** 22 + 12345}));
  assert.equal(supervisorLeaseLive(lease), false, "a lease held by a dead process is stale");
  fs.writeFileSync(lease, JSON.stringify({instanceId: "x", pid: process.pid, released: true}));
  assert.equal(supervisorLeaseLive(lease), false, "a released lease is not live");
  fs.writeFileSync(lease, "{not json");
  assert.equal(supervisorLeaseLive(lease), true, "an unreadable lease stays fail-closed");
  console.log("test_runtime_sync_liveness: PASS (dead owners and released leases do not block sync; unknown ownership stays fail-closed)");
} finally {
  fs.rmSync(dir, {recursive: true, force: true});
}
