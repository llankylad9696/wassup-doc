#!/usr/bin/env node
import { HYPERFRAMES_VERSION } from "./lib/hyperframes_version.mjs";
// W744 item 2 + the episode-run trigger (user 2026-10-25): findings -> one deduplicated order each, a digest of new and
// resolved findings, session-start attention for unlinked high findings, and maintenance due by age (never by clock).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {findingClass, findingKey, maintenanceAttention, writeMaintenanceDigest} from "./lib/maintenance_digest.mjs";
import {dailyMaintenanceDue, maintenanceRoots} from "./autopilot.mjs";
import {runDaily} from "./maintenance_daily.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("maintenance-digest-");
const write = (rel, value) => { const file = path.join(root, rel); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`); return file; };
const read = rel => JSON.parse(fs.readFileSync(path.join(root, rel), "utf8"));
try {
  fs.mkdirSync(path.join(root, "plan", "tools"), {recursive: true});
  const hf = v => ({type: "dependency-outdated", severity: "medium", package: "hyperframes", current: HYPERFRAMES_VERSION, latest: v, message: `hyperframes ${HYPERFRAMES_VERSION} -> ${v}`});
  const degraded = {type: "provider-contract-degraded", severity: "high", provider: "usgs", message: "usgs degraded"};
  const info = {type: "active-render-skip", severity: "info", message: "deferred"};

  assert.equal(findingKey(hf("0.8.195")), findingKey(hf("0.8.196")), "a newer version of the same package stays one finding identity");
  assert.notEqual(findingKey(degraded), findingKey({...degraded, provider: "noaa-photo"}));
  assert.deepEqual([findingClass(hf("1")), findingClass(degraded), findingClass({type: "skills-refresh-failed"})], [2, 3, 1]);
  assert.deepEqual([findingClass({type: "youtube-policy-change"}), findingClass({type: "gemini-live-qualification"})], [4, 5], "policy and unknown findings never get the provider-contract steps");

  const day1 = writeMaintenanceDigest({root, findings: [hf("0.8.195"), degraded, info, degraded], now: new Date("2026-10-25T06:00:00Z"), skillsRefresh: {status: "refreshed"}});
  assert.deepEqual(day1.counts, {open: 2, new: 2, resolved: 0, high: 1}, "info findings open no order; duplicates collapse");
  const orders = fs.readdirSync(path.join(root, "plan/orders/auto")).filter(name => name.startsWith("maintenance-"));
  assert.equal(orders.length, 2);
  const hfOrder = day1.new.find(row => row.type === "dependency-outdated").orderPath;
  const body = fs.readFileSync(path.join(root, hfOrder), "utf8");
  assert.match(body, /render regression with --gpu/, "a dependency order carries the class-2 release-train steps");
  const mtime = fs.statSync(path.join(root, hfOrder)).mtimeMs;

  const day2 = writeMaintenanceDigest({root, findings: [hf("0.8.196")], now: new Date("2026-10-26T06:00:00Z")});
  assert.deepEqual(day2.counts, {open: 1, new: 0, resolved: 1, high: 0}, "a persisting finding is not new; the cleared one resolves");
  assert.equal(fs.statSync(path.join(root, hfOrder)).mtimeMs, mtime, "an open order is written once, so its age is the finding's age");
  assert.equal(fs.existsSync(path.join(root, day1.high[0].orderPath)), false, "a resolved finding's own order is removed");
  assert.equal(read("build/runtime/maintenance/digest_state.json").open[findingKey(hf("x"))].firstSeen, "2026-10-25T06:00:00.000Z");
  const foreign = write("plan/orders/auto/2026-09-24-usgs.md", "director-era order");
  writeMaintenanceDigest({root, findings: [], now: new Date("2026-10-27T06:00:00Z")});
  assert.equal(fs.existsSync(foreign), true, "only maintenance-owned orders are ever removed");

  const day4 = writeMaintenanceDigest({root, findings: [degraded], now: new Date("2026-10-28T06:00:00Z")});
  const nowMs = Date.parse("2026-10-28T07:00:00Z");
  assert.equal(maintenanceAttention(root, {now: nowMs}).length, 1, "an unlinked high finding shows at session start");
  write("plan/orders/W999/W999.opus.md", `usgs is provider-blocked: ${day4.high[0].orderPath}`);
  assert.deepEqual(maintenanceAttention(root, {now: nowMs}), [], "a director order naming the order acknowledges it");
  assert.match(maintenanceAttention(root, {now: Date.parse("2026-10-31T07:00:00Z")})[0], /stale/, "a digest nobody refreshes is itself a finding");
  assert.match(maintenanceAttention(makeTestTempDir("maintenance-digest-empty-"))[0], /no maintenance digest/);

  const autoAdoptRoot = makeTestTempDir("maintenance-auto-adopt-digest-");
  try {
    fs.mkdirSync(path.join(autoAdoptRoot, "plan", "tools"), {recursive: true});
    const failedAdopt = {type: "auto-adopt-failed", severity: "high", package: "hyperframes", message: "auto-adopt failed at clean-base"};
    const digest = writeMaintenanceDigest({root: autoAdoptRoot, findings: [failedAdopt], now: new Date("2026-10-29T06:00:00Z")});
    assert.equal(digest.new[0].class, 2);
    const order = fs.readFileSync(path.join(autoAdoptRoot, digest.new[0].orderPath), "utf8");
    assert.match(order, /class: 2/);
    assert.match(order, /fresh worktree/);
    assert.match(order, /batched release train/);
  } finally {
    removeTempDirSafe(autoAdoptRoot);
  }

  // Due by age at any hour (the laptop may be off at any fixed time); offline retries after 15 minutes.
  const due = makeTestTempDir("maintenance-due-");
  const stamp = (name, at) => { const file = path.join(due, "build/runtime/maintenance", name); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, JSON.stringify({checkedAt: at})); };
  assert.equal(dailyMaintenanceDue(due, new Date("2026-10-25T02:00:00Z")), true, "no report: due even at 02:00");
  stamp("daily_report.json", "2026-10-25T02:00:00Z");
  assert.equal(dailyMaintenanceDue(due, new Date("2026-10-25T21:00:00Z")), false);
  assert.equal(dailyMaintenanceDue(due, new Date("2026-10-25T22:30:00Z")), true, "due once the report is 20 h old");
  stamp("offline_deferred.json", "2026-10-25T22:30:00Z");
  assert.equal(dailyMaintenanceDue(due, new Date("2026-10-25T22:40:00Z")), false, "offline: wait before retrying");
  assert.equal(dailyMaintenanceDue(due, new Date("2026-10-25T22:46:00Z")), true, "offline: retry after 15 minutes");
  removeTempDirSafe(due);

  const channel = makeTestTempDir("maintenance-roots-"), engine = path.join(channel, "engine");
  for (const dir of [channel, engine]) { fs.mkdirSync(path.join(dir, "build/tools"), {recursive: true}); fs.writeFileSync(path.join(dir, "build/tools/maintenance_daily.mjs"), ""); }
  fs.writeFileSync(path.join(channel, "build/channel_project.json"), JSON.stringify({schemaVersion: 1, engineRoot: "engine"}));
  assert.deepEqual(maintenanceRoots(channel), [path.resolve(channel), path.resolve(engine)], "an episode run refreshes the channel and its engine");
  removeTempDirSafe(channel);

  const offlineRoot = makeTestTempDir("maintenance-offline-");
  const offline = await runDaily({root: offlineRoot, now: new Date("2026-10-25T06:00:00Z"), onlineCheck: async () => false});
  assert.equal(offline.status, "DEFERRED-OFFLINE");
  assert.equal(fs.existsSync(path.join(offlineRoot, "build/runtime/maintenance/daily_report.json")), false, "offline never writes a report that reads as current");
  assert.equal(fs.existsSync(path.join(offlineRoot, "build/runtime/maintenance/offline_deferred.json")), true);
  removeTempDirSafe(offlineRoot);
  console.log("test_maintenance_digest: PASS");
} finally {
  removeTempDirSafe(root);
}
