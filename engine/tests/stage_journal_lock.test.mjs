// The stage journal lock waits (time-bounded) through contention and recovers a dead owner's stale lock;
// a 3-second attempt bound crashed the live autopilot watcher on 2026-09-28.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawn} from "node:child_process";
import {beginStage,mutateStageJournal,readStageJournal,recordJobInputRevision} from "../../build/tools/lib/stage_journal.mjs";
import {makeTestTempDir} from "../../build/tools/lib/test_temp.mjs";

const fixture = () => {
  const root = makeTestTempDir("journal-lock-");
  fs.mkdirSync(path.join(root, "build"), {recursive: true});
  fs.writeFileSync(path.join(root, "build", "stage_journal.json"), JSON.stringify({schemaVersion: 1, active: {}, history: [], terminalIndex: {}}));
  return root;
};

test("a dead owner's stale lock is recovered instead of timing out", () => {
  const root = fixture(), lock = path.join(root, "build", "stage_journal.json.lock");
  fs.writeFileSync(lock, JSON.stringify({kind: "stage-journal", pid: 2147483646, acquiredAt: "2026-09-28T00:00:00.000Z"}));
  const old = new Date(Date.now() - 120000); fs.utimesSync(lock, old, old);
  mutateStageJournal(root, journal => { journal.history.push({event: "probe"}); return journal; });
  assert.equal(fs.existsSync(lock), false);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, "build", "stage_journal.json"), "utf8")).history.at(-1).event, "probe");
});

test("contention longer than three seconds waits instead of throwing", async () => {
  const root = fixture(), lock = path.join(root, "build", "stage_journal.json.lock");
  const holder = spawn(process.execPath, ["-e", "setTimeout(()=>{}, 60000)"], {stdio: "ignore"});
  try {
    fs.writeFileSync(lock, JSON.stringify({kind: "stage-journal", pid: holder.pid, acquiredAt: new Date().toISOString()}));
    setTimeout(() => fs.rmSync(lock, {force: true}), 4000);
    const started = Date.now();
    await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ["--input-type=module", "-e", `import {mutateStageJournal} from ${JSON.stringify(new URL("../../build/tools/lib/stage_journal.mjs", import.meta.url).href)}; mutateStageJournal(${JSON.stringify(root)}, j => j);`], {stdio: "inherit"});
      child.on("exit", code => code === 0 ? resolve() : reject(new Error(`exit ${code}`)));
    });
    assert.ok(Date.now() - started >= 3500, "the writer waited for the live holder");
  } finally { holder.kill(); }
});

test("channel runtime sync shares the bounded journal lock instead of refusing on a momentary writer", async () => {
  const {openStageJournalLock} = await import("../../build/tools/lib/stage_journal.mjs");
  const source = fs.readFileSync(new URL("../../build/tools/lib/channel_runtime_state.mjs", import.meta.url), "utf8");
  assert.match(source, /openStageJournalLock\(lock, \{timeoutMs:/, "release sync waits through journal contention (refused three releases on 2026-09-28)");
  assert.doesNotMatch(source, /fs\.openSync\(lock, "wx"\)/, "no instant-refusal lock path remains in runtime sync");
  const root = fixture(), lock = path.join(root, "build", "stage_journal.json.lock");
  fs.writeFileSync(lock, JSON.stringify({kind: "stage-journal", pid: process.pid, acquiredAt: new Date().toISOString()}));
  const releaser = spawn(process.execPath, ["-e", `setTimeout(()=>require("fs").rmSync(${JSON.stringify(lock)},{force:true}),300)`], {stdio: "ignore"});
  const fd = openStageJournalLock(lock, {timeoutMs: 10000});
  fs.closeSync(fd); fs.rmSync(lock, {force: true});
  await new Promise(resolve => releaser.once("exit", resolve));
});

test("a heartbeat never blocks or throws on a held journal lock (S13 was killed by a 60 s heartbeat wait)", async () => {
  const {beginStage} = await import("../../build/tools/lib/stage_journal.mjs");
  const root = fixture(), lock = path.join(root, "build", "stage_journal.json.lock");
  const tracker = beginStage("fixture-heartbeat", {root, episode: "", next: "fixture", command: ["node", "fixture"]});
  fs.writeFileSync(lock, JSON.stringify({kind: "stage-journal", pid: process.pid, acquiredAt: new Date().toISOString()}));
  const started = Date.now();
  assert.doesNotThrow(() => tracker.heartbeat("held lock"));
  assert.ok(Date.now() - started < 5000, "the heartbeat gives up quickly instead of freezing the wrapper");
  fs.rmSync(lock, {force: true});
  tracker.complete({summary: "fixture"});
});

test("terminal completion writes an idempotent receipt when a slow holder outlives the bounded wait", async () => {
  const root = fixture(), lock = path.join(root, "build", "stage_journal.json.lock");
  const tracker = beginStage("fixture-slow-completion", {root, episode: "", command: [], terminalLockTimeoutMs: 75});
  fs.writeFileSync(lock, JSON.stringify({kind: "stage-journal", pid: process.pid, acquiredAt: new Date().toISOString()}));
  const holder = spawn(process.execPath, ["-e", `setTimeout(()=>require("fs").rmSync(${JSON.stringify(lock)},{force:true}),350)`], {stdio: "ignore"});
  try {
    const started = Date.now();
    tracker.complete({summary: "finished while lock was held"});
    assert.ok(Date.now() - started >= 75, "completion used its bounded terminal wait");
    const virtual = readStageJournal(root), completion = virtual.history.findLast(row => row.runId === tracker.runId && row.event === "completed");
    assert.equal(completion?.summary, "finished while lock was held", "the resolver accepts the completion receipt immediately");
    assert.equal(fs.existsSync(path.join(root, "build", "runtime", "stage_journal", "completion-receipts", `${tracker.runId}.json`)), true, "receipt remains until a writer can fold it into the journal");
  } finally {
    holder.kill();
    fs.rmSync(lock, {force: true});
  }
  mutateStageJournal(root, journal => journal);
  assert.equal(fs.existsSync(path.join(root, "build", "runtime", "stage_journal", "completion-receipts", `${tracker.runId}.json`)), false, "a later writer consumes the receipt");
  assert.equal(readStageJournal(root).history.findLast(row => row.runId === tracker.runId && row.event === "completed")?.summary, "finished while lock was held");
  const holdRows = fs.readFileSync(path.join(root, "build", "runtime", "stage_journal", "lock-holds.jsonl"), "utf8").trim().split(/\r?\n/).map(JSON.parse);
  assert.ok(holdRows.every(row => Number.isSafeInteger(row.holdMs)), "journal writers record lock hold durations");
});

test("revision fingerprints move to an episode sidecar while recovery keeps the compact marker", () => {
  const root = fixture();
  fs.mkdirSync(path.join(root, "production", "jobs", "job"), {recursive: true});
  fs.writeFileSync(path.join(root, "production", "jobs", "job", "job.json"), JSON.stringify({jobId: "job", episode: "EP900"}));
  fs.mkdirSync(path.join(root, "production", "reservations", "EP900"), {recursive: true});
  fs.writeFileSync(path.join(root, "production", "reservations", "EP900", "reservation.json"), JSON.stringify({jobId: "job", episode: "EP900"}));
  const huge = {changedStageFingerprints: Array.from({length: 20}, (_, index) => ({id: `S${String(index + 1).padStart(2, "0")}`, changedPaths: ["x".repeat(5000)]}))};
  recordJobInputRevision(root, {episode: "EP900", jobId: "job", revision: 1, from: {}, to: {}, reason: "fixture", fingerprints: {before: huge, after: huge}});
  const compact = JSON.parse(fs.readFileSync(path.join(root, "build", "stage_journal.json"), "utf8"));
  assert.equal(Object.hasOwn(compact.jobInputRevisions[0], "fingerprints"), false, "large fingerprints are absent from the canonical journal");
  assert.equal(readStageJournal(root).jobInputRevisions[0].fingerprints.before.changedStageFingerprints.length, 20, "readers hydrate the sidecar for recovery and diagnostics");
  const legacy = readStageJournal(root).jobInputRevisions[0];
  fs.writeFileSync(path.join(root, "build", "stage_journal.json"), JSON.stringify({...compact, jobInputRevisions: [{...legacy, detailSha256: undefined, detailSidecar: undefined, fingerprints: legacy.fingerprints}]}, null, 2));
  mutateStageJournal(root, journal => journal);
  const migrated = JSON.parse(fs.readFileSync(path.join(root, "build", "stage_journal.json"), "utf8"));
  assert.equal(Object.hasOwn(migrated.jobInputRevisions[0], "fingerprints"), false, "legacy fingerprints migrate out of the canonical journal");
  assert.equal(readStageJournal(root).jobInputRevisions[0].fingerprints.after.changedStageFingerprints.length, 20, "migration preserves the recovery details");
});

test("release sync never holds the journal lock while an active wrapper can still complete", () => {
  const source = fs.readFileSync(new URL("../../build/tools/lib/channel_runtime_state.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(source, /const ownerDeadline = Date\.now\(\) \+ 120_000;/, "sync must not hold the journal lock while waiting for an owner");
  assert.match(source, /const active = readLiveStageOwners\(journalFile\)/, "active owners are checked before and immediately after lock acquisition");
  assert.match(source, /if \(!ownerProcessAlive\(row\?\.pid\)\) active\.delete\(key\)/, "dead owners never block the sync");
});
