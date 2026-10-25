#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  checkAvailability,
  quotaBaselinePath,
  quotaUsagePath,
  quotaBucketId,
  recordCall,
  recordCooldown,
  reserveIfAvailable,
  writeQuotaBaseline,
} from "./lib/llm_rate_tracker.mjs";
import {makeTestTempDir} from "./lib/test_temp.mjs";

const root = makeTestTempDir("quota-epoch-");
const bucket = quotaBucketId("test-provider-key");
const limits = { rpm: 10, rpd: 10, tpm: 10000, monthly: 1, monthlyTpm: 100 };

await recordCall(root, "gemini-test", 0, 100, bucket);
assert.equal(checkAvailability(root, "gemini-test", 0, limits, 1, bucket).available, false,
  "pre-epoch monthly usage must block before a baseline exists");
writeQuotaBaseline(root, { provider: "gemini", model: "gemini-test", bucketId: bucket });
assert.equal(checkAvailability(root, "gemini-test", 0, limits, 1, bucket, "gemini").available, true,
  "a user-confirmed epoch must exclude only pre-epoch monthly usage");

recordCooldown(root, "gemini-test", bucket, Date.now() + 60_000, "rate-limited");
assert.equal(checkAvailability(root, "gemini-test", 0, limits, 1, bucket).available, false,
  "provider cooldown must remain enforced across an epoch refresh");

const reservationRoot = makeTestTempDir("quota-prune-");
const reservation = reserveIfAvailable(reservationRoot, "gemini-test", 0, limits, 25, bucket);
assert(reservation, "reservation should be admitted");
const usageFile = quotaUsagePath(reservationRoot);
const usage = JSON.parse(fs.readFileSync(usageFile, "utf8"));
usage.reservations[reservation.id].expiresAt = Date.now() - 1;
fs.writeFileSync(usageFile, `${JSON.stringify(usage)}\n`);
await recordCall(reservationRoot, "gemini-test", 0, 1, bucket);
const pruned = JSON.parse(fs.readFileSync(usageFile, "utf8"));
assert.equal(Object.keys(pruned.reservations).length, 0, "expired reservations must be pruned during locked maintenance");

const baselineText = fs.readFileSync(quotaBaselinePath(root), "utf8");
assert(!baselineText.includes("test-provider-key"), "baseline must persist only hashed bucket identity, never secrets");
assert(!baselineText.includes("GEMINI_API_KEY"), "baseline must not persist environment variable names or key material");

// W739: the parsed baselines are reused within the recheck window and refreshed when the file changes on disk.
{
  const {readBaselinesCached} = await import("./lib/llm_rate_tracker.mjs");
  const file = quotaBaselinePath(root), t0 = Date.now() + 10_000;
  const first = readBaselinesCached(file, t0);
  assert.equal(readBaselinesCached(file, t0 + 500), first, "inside the recheck window the parsed document is reused");
  const doc = JSON.parse(fs.readFileSync(file, "utf8")); doc.entries["w739::probe::bucket:x"] = {baselineAt: 1};
  fs.writeFileSync(file, JSON.stringify(doc)); const later = (Date.now() + 5_000) / 1000; fs.utimesSync(file, later, later);
  assert.ok(readBaselinesCached(file, t0 + 2_500).entries["w739::probe::bucket:x"], "a changed file is re-read after the window");
}
console.log("test_quota_epoch: PASS (fresh provider epoch, cooldown preservation, reservation pruning, secret-safe baseline)");
