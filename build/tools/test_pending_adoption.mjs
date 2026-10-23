import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {applyPendingAdoption, queuePendingAdoption, readPendingAdoption, openWatcherLog} from "./lib/pending_adoption.mjs";
import {autopilotDrainRequested, clearShipDrainRequest, stopAutopilot} from "./lib/autopilot_drain.mjs";
import {AutopilotSupervisor} from "./lib/autopilot_supervisor.mjs";
import {runEngineOnly} from "./lib/director_tooling.mjs";

const dirs = [];
const hash = "a".repeat(64), tag = `engine-release-${hash}-${"b".repeat(64)}`;
function fixture() {
  const tempRoot = path.join(process.cwd(), ".tmp"); fs.mkdirSync(tempRoot, {recursive: true});
  const base = fs.mkdtempSync(path.join(tempRoot, "w527-pending-")); dirs.push(base);
  const engineRoot = path.join(base, "engine"), root = path.join(base, "channel");
  fs.mkdirSync(engineRoot); fs.mkdirSync(root);
  fs.writeFileSync(path.join(root, "engine.txt"), "old engine\n");
  fs.mkdirSync(path.join(root, "build")); fs.writeFileSync(path.join(root, "build/gate_manifest.json"), "old gate\n");
  fs.mkdirSync(path.join(base, "channels"));
  fs.writeFileSync(path.join(base, "channels/registry.json"), JSON.stringify({schemaVersion: 1, channels: {fixture: {slug: "fixture", root, branch: "channel/fixture"}}}));
  const queue = (shipId, shipStartedAt) => queuePendingAdoption({root, engineRoot, releaseTag: tag, engineTreeHash: hash,
    shipId, shipStartedAt, slug: "fixture", episode: "EP123", lookupChannel: () => ({root})});
  let head = "old-head";
  const gitCommand = (_root, command, ...args) => {
    if (command === "rev-parse") return head;
    if (command === "reset") { head = args[1]; fs.writeFileSync(path.join(root, "engine.txt"), "old engine\n"); }
    if (command === "commit") head = "new-head";
    return "";
  };
  const options = {root, engineRoot, lookupChannel: () => ({root, branch: "channel/fixture"}), releaseHash: () => hash,
    channelHash: () => hash, refreshPacket() {}, onAdopted: () => false, gitCommand,
    stagedChanges: () => false, resolveLineageState: () => null};
  return {root, engineRoot, queue, options, currentHead: () => head, setHead: value => {head = value;}};
}

test("ship queues the released tag and newer ships supersede older pending work", () => {
  const f = fixture();
  assert.throws(()=>queuePendingAdoption({root:f.root,engineRoot:f.engineRoot,releaseTag:tag,engineTreeHash:"0".repeat(64),
    shipId:"unvalidated",shipStartedAt:1,slug:"fixture",episode:["EP","123"].join(""),lookupChannel:()=>({root:f.root})}),/malformed/,
    "W545 adoption refuses a release tag whose tested engine hash does not match");
  f.queue("ship-1", 100);
  f.queue("ship-2", 200);
  f.queue("ship-1", 100);
  assert.equal(readPendingAdoption(f.root).shipId, "ship-2");
  assert.equal(readPendingAdoption(f.root).engineTreeHash, hash);
  assert.equal(readPendingAdoption(f.root).releaseTag, tag);
});

test("stage boundary waits for the live owner, then applies sync and adopt in order", () => {
  const f = fixture(); f.queue("ship-3", 300);
  const journal = path.join(f.root, "build/stage_journal.json");
  fs.writeFileSync(journal, JSON.stringify({active: {stage: {pid: process.pid, stage: "P04"}}}));
  const steps = [];
  const execute = (_command, args) => { steps.push(args.join(" ")); return ""; };
  assert.equal(applyPendingAdoption({...f.options, execute}).status, "pending-adoption-waiting-for-stage");
  assert.deepEqual(steps, []);
  fs.writeFileSync(journal, JSON.stringify({active: {}}));
  assert.equal(applyPendingAdoption({...f.options, execute}).status, "pending-adoption-applied");
  assert.match(steps[0], /channel_sync\.mjs.*--release engine-release-/);
  assert.match(steps[1], /production_mode\.mjs.*--adopt-release --episode EP123/);
  assert.equal(readPendingAdoption(f.root), null);
});

test("adoption failure restores old engine and blocks another claim with a typed result", () => {
  const f = fixture(); f.queue("ship-4", 400);
  const head = f.currentHead();
  let calls = 0;
  const execute = () => {
    calls++;
    if (calls === 1) {
      fs.writeFileSync(path.join(f.root, "engine.txt"), "new engine\n");
      fs.writeFileSync(path.join(f.root, "build/gate_manifest.json"), "new gate\n");
      f.setHead("synthetic-sync-head");
    } else throw new Error("synthetic adoption failure");
  };
  const result = applyPendingAdoption({...f.options, execute});
  assert.equal(result.status, "pending-adoption-failed");
  assert.equal(result.reason, "PENDING_ADOPTION_APPLY_FAILED");
  assert.equal(f.currentHead(), head);
  assert.equal(fs.readFileSync(path.join(f.root, "engine.txt"), "utf8"), "old engine\n");
  assert.equal(fs.readFileSync(path.join(f.root, "build/gate_manifest.json"), "utf8"), "old gate\n");
  assert.equal(readPendingAdoption(f.root).status, "failed");
  assert.equal(applyPendingAdoption({...f.options, execute}).status, "pending-adoption-failed");
  assert.equal(calls, 2);
});

test("supervisor stops before claim when pending adoption is malformed", () => {
  const f = fixture();
  fs.mkdirSync(path.join(f.root, "build/runtime"), {recursive: true});
  fs.writeFileSync(path.join(f.root, "build/runtime/pending_adoption.json"), "{}\n");
  fs.writeFileSync(path.join(f.root, "build/channel_project.json"), JSON.stringify({engineRoot: f.engineRoot}));
  let claims = 0;
  const supervisor = new AutopilotSupervisor({root: f.root, executor: {resolve() { claims++; }}, reasoningAdapter: {}});
  assert.deepEqual(supervisor.run(), {status: "pending-adoption-failed", reason: "PENDING_ADOPTION_MALFORMED"});
  assert.equal(claims, 0);
});

test("watcher handoff failure restores the old engine and leaves a typed stop", () => {
  const f = fixture(); f.queue("ship-5", 500);
  const result = applyPendingAdoption({...f.options, execute: () => {}, onAdopted: () => { throw new Error("handoff failed"); }});
  assert.equal(result.status, "pending-adoption-failed");
  assert.equal(readPendingAdoption(f.root).status, "failed");
  assert.equal(f.currentHead(), "old-head");
});

test("timed-out ship removes its drain request and an exited ship is swept", t => {
  // Hermetic: under a real ship (preship) TQP_SHIP_PARENT_PID names the ship, not this test process.
  const savedShipPid = process.env.TQP_SHIP_PARENT_PID; delete process.env.TQP_SHIP_PARENT_PID;
  t.after(() => { if (savedShipPid === undefined) delete process.env.TQP_SHIP_PARENT_PID; else process.env.TQP_SHIP_PARENT_PID = savedShipPid; });
  const f = fixture();
  const runtime = path.join(f.root, "build/runtime"); fs.mkdirSync(runtime, {recursive: true});
  fs.writeFileSync(path.join(runtime, "autopilot_watch_owner.json"), JSON.stringify({pid: process.pid}));
  fs.writeFileSync(path.join(f.root, "build/stage_journal.json"), JSON.stringify({active: {stage: {pid: process.pid, stage: "P04"}}}));
  assert.throws(() => stopAutopilot({root: f.root, waitMs: 5, pollMs: 1}), /drain timed out/);
  assert.equal(fs.existsSync(path.join(runtime, "autopilot_drain_request.json")), false);
  assert.throws(() => stopAutopilot({root: f.root, waitMs: 5, pollMs: 1, retainOnTimeout: true}), /drain timed out/);
  assert.equal(autopilotDrainRequested(f.root)?.shipPid, process.pid);
  assert.equal(clearShipDrainRequest(f.root, process.pid), true);
  assert.equal(fs.existsSync(path.join(runtime, "autopilot_drain_request.json")), false);
  fs.writeFileSync(path.join(runtime, "autopilot_drain_request.json"), JSON.stringify({schemaVersion: 1, requestId: "orphan", supervisorPid: process.pid, shipPid: 2147483647}));
  assert.equal(autopilotDrainRequested(f.root), null);
  assert.equal(fs.existsSync(path.join(runtime, "autopilot_drain_request.json")), false);
});

test("ship uses a short drain wait and queues only on timeout", () => runEngineOnly(path.resolve("."), "test_pending_adoption.mjs ship_release.sh queue contract", () => {
  const ship = fs.readFileSync(path.resolve("plan/tools/ship_release.sh"), "utf8");
  // The drain owner must be the Windows PID the watcher can see; an MSYS $$ looked dead and the watcher deleted the ship's request.
  assert.match(ship, /ship_winpid="\$\(cat \/proc\/\$\$\/winpid/);
  assert.match(ship, /--clear-ship-drain[^\n]*--ship-pid "\$ship_winpid"/);
  assert.match(ship, /SHIP_DRAIN_WAIT_MS:-60000/);
  assert.match(ship, /autopilot drain timed out[\s\S]*pending_adoption\.mjs" --queue/);
  assert.match(ship, /if \[ ! -f "\$channel\/build\/tools\/lib\/pending_adoption\.mjs" \]; then[\s\S]*--launch-bridge/);
  assert.match(ship, /adoption queued for next stage boundary/);
  assert.match(ship, /--queue[\s\S]*--clear-ship-drain/);
  // Ship 83: the post-stop diagnostic's exit code masked a timed-out drain and the ship synced into a live P04.
  assert.match(ship, /autopilot\.mjs" --stop[^\n]*\|\| stop_rc=\$\?[\s\S]*?return "\$stop_rc"\n\}/);
}));

test.after(() => { for (const dir of dirs) fs.rmSync(dir, {recursive: true, force: true}); });

test("boundary sync exempts only the calling supervisor's own stage, and failures keep their message (2026-10-13 live apply)", async () => {
  const {exemptCallingSupervisor} = await import("./lib/channel_runtime_state.mjs");
  const owners = () => new Map([["sup-1", {stage: "production-autopilot"}], ["p04-1", {stage: "P04"}]]);
  assert.deepEqual([...exemptCallingSupervisor(owners(), {TQP_SYNC_EXEMPT_RUN_ID: "sup-1"}).keys()], ["p04-1"], "a live stage still blocks");
  assert.deepEqual([...exemptCallingSupervisor(owners(), {TQP_SYNC_EXEMPT_RUN_ID: "p04-1"}).keys()], ["sup-1", "p04-1"], "only a production-autopilot owner can be exempted");
  assert.deepEqual([...exemptCallingSupervisor(owners(), {}).keys()], ["sup-1", "p04-1"]);
  const f = fixture(); f.queue("ship-6", 600);
  const seen = [];
  const execute = (_command, args, _cwd, env) => { seen.push(env?.TQP_SYNC_EXEMPT_RUN_ID); throw new Error("channel_sync.mjs failed (1): synthetic refusal"); };
  const previous = process.env.STAGE_RUN_ID; process.env.STAGE_RUN_ID = "sup-run";
  try {
    const result = applyPendingAdoption({...f.options, execute});
    assert.equal(result.status, "pending-adoption-failed");
    assert.equal(seen[0], "sup-run", "the sync is told which supervisor stage is its caller");
    assert.match(readPendingAdoption(f.root).failure.message, /synthetic refusal/);
  } finally { if (previous === undefined) delete process.env.STAGE_RUN_ID; else process.env.STAGE_RUN_ID = previous; }
});

test("boundary sync exempts only the calling supervisor's own job lease (2026-10-13: a stopped P04 left it live)", async () => {
  const {supervisorLeaseBlocksSync} = await import("./lib/channel_runtime_state.mjs");
  const f = fixture();
  const owner = path.join(f.root, "owner.json");
  fs.writeFileSync(owner, JSON.stringify({pid: process.pid}));
  assert.equal(supervisorLeaseBlocksSync(owner, {}), true, "a live lease blocks by default");
  assert.equal(supervisorLeaseBlocksSync(owner, {TQP_SYNC_EXEMPT_LEASE_PID: String(process.pid)}), false, "the caller's own lease does not");
  assert.equal(supervisorLeaseBlocksSync(owner, {TQP_SYNC_EXEMPT_LEASE_PID: "1"}), true, "another owner's lease still blocks");
  fs.writeFileSync(owner, JSON.stringify({pid: process.pid, released: true}));
  assert.equal(supervisorLeaseBlocksSync(owner, {}), false);
  const seen = [];
  f.queue("ship-7", 700);
  applyPendingAdoption({...f.options, execute: (_command, _args, _cwd, env) => { seen.push(env?.TQP_SYNC_EXEMPT_LEASE_PID); return ""; }});
  assert.equal(seen[0], String(process.pid), "the sync is told which lease owner is its caller");
});

test("a watcher log held by the applying watcher's parent chain gets a dated sibling, never a failed adoption", () => {
  const f = fixture(), runtime = path.join(f.root, "build/runtime"); fs.mkdirSync(runtime, {recursive: true});
  const busy = () => { throw Object.assign(new Error("EBUSY: resource busy or locked"), {code: "EBUSY"}); };
  const fd = openWatcherLog(f.root, "stdout", "20261023T123830Z", {open: busy});
  fs.closeSync(fd);
  assert.ok(fs.existsSync(path.join(runtime, "autopilot_watch.stdout.20261023T123830Z.log")), "the dated sibling log is opened");
  const other = () => { throw Object.assign(new Error("ENOSPC"), {code: "ENOSPC"}); };
  assert.throws(() => openWatcherLog(f.root, "stdout", "x", {open: other}), /ENOSPC/, "other open failures still fail");
});
