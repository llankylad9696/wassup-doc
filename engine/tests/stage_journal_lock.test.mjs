// The stage journal lock waits (time-bounded) through contention and recovers a dead owner's stale lock;
// a 3-second attempt bound crashed the live autopilot watcher on 2026-09-28.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawn} from "node:child_process";
import {mutateStageJournal} from "../../build/tools/lib/stage_journal.mjs";

const fixture = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "journal-lock-"));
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

test("release sync waits (bounded) for a just-stopped supervisor's live wrapper row", () => {
  const source = fs.readFileSync(new URL("../../build/tools/lib/channel_runtime_state.mjs", import.meta.url), "utf8");
  assert.match(source, /const ownerDeadline = Date\.now\(\) \+ 120_000;/, "live owners get a bounded wait before the sync refuses (refused 20 s early, 2026-09-29)");
  assert.match(source, /if \(!ownerProcessAlive\(row\?\.pid\)\) active\.delete\(key\)/, "dead owners never block the sync");
});
