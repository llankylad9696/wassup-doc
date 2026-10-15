import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {reviewWatcherRestart,shipPhaseTrends,summarizeShipTrends,writeShipWallclockReview} from "./lib/ship_wallclock_review.mjs";
import {canonicalTestInputIdentity, collectTestTrace, orderSerialLaneTests, poolLanePlan, retainCanonicalTestRecords, retryableTraceInputRace} from "./affected_tests.mjs";

const durations = new Map([["build/tools/test_fast.mjs", 100], ["build/tools/test_slow.mjs", 900], ["build/tools/test_changed.mjs", 50]]);
const tests = ["build/tools/test_fast.mjs", "build/tools/test_slow.mjs", "build/tools/test_changed.mjs"];
const changedTests = new Set(["build/tools/test_changed.mjs"]);
assert.deepEqual(orderSerialLaneTests(process.cwd(), tests, {durations, changedTests}),
  ["build/tools/test_changed.mjs", "build/tools/test_slow.mjs", "build/tools/test_fast.mjs"]);
assert.deepEqual(poolLanePlan(process.cwd(), tests, 3, {durations, changedTests})[0].queue, [2, 1, 0]);
assert.equal(poolLanePlan(process.cwd(), tests, 3, {durations, changedTests})[0].workers,3,
  "W545 independent ready checks retain three concurrent worker slots");
const records = [{test: "build/tools/test_prior.mjs", cacheScope: "traced", traceSetSha256: "trace-a", sourceEngineTreeHash: "old", identitySha256: "old", status: "passed"},
  ...Array.from({length: 5001}, (_, index) => ({test: "build/tools/test_other.mjs", cacheScope: "candidate", sourceEngineTreeHash: "new", identitySha256: String(index), status: "passed"}))];
assert.ok(retainCanonicalTestRecords(records).includes(records[0]), "a reusable PASS survives the recent-record cap");
const rollbackPasses = [
  {test: "build/tools/test_rollback.mjs", cacheScope: "traced", sourceEngineTreeHash: "tree-a", identitySha256: "identity-a", status: "passed"},
  {test: "build/tools/test_rollback.mjs", cacheScope: "traced", sourceEngineTreeHash: "tree-b", identitySha256: "identity-b", status: "passed"},
  ...Array.from({length: 5001}, (_, index) => ({test: "build/tools/test_noise.mjs", cacheScope: "candidate", sourceEngineTreeHash: `tree-${index}`, identitySha256: `noise-${index}`, status: "passed"})),
];
const retainedRollback = retainCanonicalTestRecords(rollbackPasses);
assert.ok(retainedRollback.includes(rollbackPasses[0]) && retainedRollback.includes(rollbackPasses[1]),
  "both proven input closures survive a busy ship so reverting an input can reuse its earlier PASS");
assert.equal(retryableTraceInputRace({complete: false, reasons: ["input-changed-during-test", "input-changed-during-test:build/runtime/data.json"]}), true);
assert.equal(retryableTraceInputRace({complete: false, reasons: ["input-changed-during-test", "trace-missing-child"]}), false,
  "a missing child cannot be treated as a transient input race");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "ship-wallclock-"));
try {
  const traceDir = path.join(root, "trace"); fs.mkdirSync(traceDir);
  fs.mkdirSync(path.join(root, "build/config"), {recursive: true});
  fs.writeFileSync(path.join(root, "build/config/affected_tests.json"), JSON.stringify({schemaVersion: 1, mappings: []}));
  fs.mkdirSync(path.join(root, "build/tools"), {recursive: true});
  for (const suffix of ["a", "b"]) {
    fs.writeFileSync(path.join(root, `build/tools/dep_${suffix}.mjs`), `export const value = "${suffix}";\n`);
    fs.writeFileSync(path.join(root, `build/tools/test_${suffix}.mjs`), `import "./dep_${suffix}.mjs";\n`);
  }
  const beforeA = canonicalTestInputIdentity(root, "build/tools/test_a.mjs").identitySha256;
  const beforeB = canonicalTestInputIdentity(root, "build/tools/test_b.mjs").identitySha256;
  fs.writeFileSync(path.join(root, "build/tools/dep_a.mjs"), "export const value = 'changed';\n");
  assert.notEqual(canonicalTestInputIdentity(root, "build/tools/test_a.mjs").identitySha256, beforeA,
    "the dependent test changes identity after a one-file change");
  assert.equal(canonicalTestInputIdentity(root, "build/tools/test_b.mjs").identitySha256, beforeB,
    "the independent test keeps its reusable identity");
  const affected = ["a","b"].filter(name => canonicalTestInputIdentity(root, `build/tools/test_${name}.mjs`).identitySha256 !== ({a:beforeA,b:beforeB})[name]);
  assert.deepEqual(affected,["a"],"W545 a changed unit invalidates only its own passed check");
  fs.writeFileSync(path.join(traceDir, "child.json"), JSON.stringify({schemaVersion: 1, pid: 101, ppid: 100, root, reads: [], probes: [], lists: [], trees: [], tools: [], observed: {}, outsideCount: 0, reasons: [], nodeChildren: []}));
  assert.equal(collectTestTrace(root, "build/tools/tests/test_child.test.mjs", {traceDir, pid: 100}).complete, false,
    "a missing runner-process trace stays an input gap (fail closed)");
  const channel = path.join(root, "channel"), timing = path.join(channel, "build/runtime/stage_timing/EP042.jsonl");
  const log = path.join(root, "preship.log"), cache = path.join(root, "cache.json");
  fs.mkdirSync(path.dirname(timing), {recursive: true});
  fs.mkdirSync(path.join(root, "build/config"), {recursive: true});
  fs.writeFileSync(path.join(root, "build/config/duration_budgets.json"), JSON.stringify({releaseSteps: {preship: {budgetMs: 5000}}}));
  const started = Date.now() - 1000, at = ms => new Date(started + ms).toISOString();
  fs.writeFileSync(timing, [
    {event: "release-step", releaseId: "older", step: "preship", startedAt: at(-10000), endedAt: at(-9000), actualMs: 1000, status: "completed"},
    {event: "release-step", releaseId: "current", step: "preship", startedAt: at(0), endedAt: at(7000), actualMs: 7000, status: "failed"},
  ].map(row => JSON.stringify(row)).join("\n") + "\n");
  fs.writeFileSync(log, "PRESHIP_PHASE affected_tests seconds=2\nAFFECTED_TESTS_SUMMARY passed=2 failed=0\nRERUN_REASON build/tools/test_one.mjs unchanged-identity-cache-miss\n");
  fs.writeFileSync(cache, JSON.stringify({records: [{test: "build/tools/test_one.mjs", durationMs: 2300, recordedAt: at(500)}]}));
  const input = {root, channelRoot: channel, episode: "EP042", releaseId: "current", startedMs: started, endedMs: started + 8000, preshipLog: log, cacheFile: cache};
  const failed = writeShipWallclockReview({...input, shipId: "ship-fail", status: "failed"});
  assert.ok(fs.existsSync(path.join(root,failed.reviewPath)),"W545 every ship writes a review artifact with elapsed step evidence");
  assert.equal(failed.verdict, "REUSE_DEFECT");
  assert.equal(failed.reuseAudit.defects, 1);
  assert.equal(failed.steps[0].durationMs, 7000);
  assert.equal(failed.criticalPathTests[0].seconds, 2.3);
  assert.equal(failed.preshipPhases[0].durationMs, 2000);
  assert.equal(failed.history.bestMs, 1000);
  assert.ok(fs.existsSync(path.join(root, failed.workItemPath)));
  const passed = writeShipWallclockReview({...input, shipId: "ship-ok", status: "completed"});
  assert.equal(passed.status, "completed");
  assert.equal(passed.workItemPath, failed.workItemPath);
  const item = JSON.parse(fs.readFileSync(path.join(root, passed.workItemPath), "utf8"));
  assert.equal(item.latestReview, passed.reviewPath);
  fs.writeFileSync(log, "PRESHIP_PHASE bootstrap seconds=1\n");
  assert.equal(writeShipWallclockReview({...input, shipId: "ship-over", status: "failed"}).verdict, "OVER_TARGET");
  fs.writeFileSync(path.join(root, "build/config/duration_budgets.json"), JSON.stringify({releaseSteps: {preship: {budgetMs: 10000}}}));
  assert.equal(writeShipWallclockReview({...input, shipId: "ship-slow", status: "completed"}).verdict, "SLOWER_THAN_HISTORY");
  const emptyTiming = path.join(root, "empty.jsonl"); fs.writeFileSync(emptyTiming, "");
  assert.equal(writeShipWallclockReview({...input, shipId: "ship-clear", timingFile: emptyTiming, status: "completed", endedMs: started + 100}).verdict, "OK");
  const historical=Array.from({length:4},(_,index)=>({shipId:`prior-${index}`,status:"completed",startedAt:at(-300000+index*10000),endedAt:at(-299000+index*10000),tests:{executed:2,reused:0},phases:{preship:1000+index*100,preflight:100+index*10}}));
  for(const row of historical)fs.writeFileSync(path.join(root,`build/runtime/ship_wallclock_reviews/${row.shipId}.json`),JSON.stringify(row));
  assert.equal(shipPhaseTrends({preship:1400},{executed:3,reused:0},historical)[0].verdict,"OK","more selected tests cannot use a smaller ship as baseline");
  assert.equal(shipPhaseTrends({preship:1400},{executed:2,reused:0},historical)[0].monotonic,true);
  const later=started+20000;
  fs.writeFileSync(timing,`${fs.readFileSync(timing,"utf8")}${JSON.stringify({event:"release-step",releaseId:"trend-current",step:"preship",startedAt:new Date(later).toISOString(),endedAt:new Date(later+7000).toISOString(),actualMs:7000,status:"completed"})}\n${JSON.stringify({event:"release-step",releaseId:"trend-current",step:"affected",startedAt:new Date(later+7000).toISOString(),endedAt:new Date(later+7800).toISOString(),actualMs:800,status:"completed"})}\n${JSON.stringify({event:"watcher-startup",phase:"ready",status:"observed",startedAt:new Date(later+7000).toISOString(),endedAt:new Date(later+7600).toISOString(),durationMs:600})}\n`);
  const trend=writeShipWallclockReview({...input,shipId:"ship-trend",releaseId:"trend-current",startedMs:later,endedMs:later+8000,status:"completed"});
  assert.equal(trend.verdict,"SLOWER_FOR_SAME_WORK");
  assert.equal(trend.phaseTrends.find(row=>row.phase==="preship")?.baselineMs,1000);
  assert.equal(trend.phases.restart,600);
  assert.equal(trend.phases["engine:release"],800);
  assert.equal(trend.phases.preflight,0);
  assert.match(summarizeShipTrends(root,1),/preship 7000ms baseline=1000ms verdict=SLOWER_FOR_SAME_WORK/);
  assert.equal(reviewWatcherRestart({root:channel,episode:"EP042",startedMs:later+8000,endedMs:later+10000}).verdict,"SLOWER_FOR_SAME_WORK");
  assert.ok(fs.existsSync(path.join(channel,"build/runtime/repair_queue/ship_wallclock/restart.json")));
  fs.writeFileSync(path.join(channel,"build/runtime/stage_timing/release.jsonl"),`${JSON.stringify({event:"watcher-startup",phase:"ready",status:"observed",eventId:"older-episode",endedAt:new Date(later-1000).toISOString(),durationMs:700})}\n`);
  assert.equal(reviewWatcherRestart({root:channel,episode:"EP042",startedMs:later+8000,endedMs:later+10000}).baselineMs,700,"restart comparison crosses episode boundaries through the bounded release ledger");
  assert.ok(!JSON.stringify(passed).includes(root));
  console.log("ship wall-clock review: PASS");
} finally { fs.rmSync(root, {recursive: true, force: true}); }
