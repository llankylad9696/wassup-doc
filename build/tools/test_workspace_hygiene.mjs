import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {checkPreshipUntracked} from "./lib/preship_untracked_guard.mjs";
import {readControlPacket} from "./lib/control_packet.mjs";
import {CRITICAL_TESTS} from "./lib/hardening_test_catalog.mjs";
import {runStaleStateSweep, STALE_STATE_REGISTRY} from "./lib/stale_state.mjs";
import {runEngineOnly} from "./lib/director_tooling.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const roots = [];
const fixture = prefix => {
  const root = makeTestTempDir(prefix);
  roots.push(root);
  return root;
};
const write = (root, relative, value) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`);
  return file;
};
const git = (root, args) => execFileSync("git", ["-c", "core.autocrlf=false", "-C", root, ...args], {encoding: "utf8", windowsHide: true, maxBuffer: 16 * 1024 * 1024});
const initRepo = root => git(root, ["init", "-q"]);
const commitFiles = (root, message = "fixture") => {
  git(root, ["add", "-A"]);
  git(root, ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", message]);
};
// W424 sweeps mutate only a registered engine or channel root: the fixture engine lives at <parent>/engine with its
// sibling <parent>/channels/registry.json declaring it, exactly like the real layout.
const registeredEngineFixture = prefix => {
  const root = path.join(fixture(prefix), "engine");
  fs.mkdirSync(root, {recursive: true});
  write(path.dirname(root), "channels/registry.json", {schemaVersion: 1, engine: {root, branch: "codex/astra"}, channels: {}});
  return root;
};
const addEnginePolicy = root => write(root, "build/config/engine_tree_policy.json", {
  schemaVersion: 1,
  channelOwnedPaths: [],
  runtimeStatePaths: ["build/**/*.tmp", "build/runtime/**", ".tmp/**"],
  releaseArtifactPaths: [],
});
const writeIgnore = root => write(root, ".gitignore", [
  ".codex/control-packet.runtime.json", ".tmp/", "archive/untracked-leftovers-*/", "build/runtime/", "build/*.json.*.tmp", "__pycache__/", "",
].join("\n"));

function testStaleClassesAndArchive() {
  const root = registeredEngineFixture("workspace-hygiene-sweep-");
  initRepo(root);
  writeIgnore(root);
  addEnginePolicy(root);
  write(root, ".codex/control-packet.json", {
    current_revision_sha: "a".repeat(40),
    next_action: {exact_head: "a".repeat(40)},
    evidence: [".codex/worker-checkpoints/keep.json"],
  });
  const trackedZero = write(root, "tracked.empty", "");
  commitFiles(root);
  write(root, ".codex/control-packet.runtime.json", {
    schemaVersion: 1,
    current_revision_sha: "b".repeat(40),
    updated_at: "2026-09-28T00:00:00.000Z",
    next_action: {exact_head: "b".repeat(40)},
  });
  write(root, ".codex/worker-checkpoints/keep.json", {id: "referenced"});
  write(root, ".codex/worker-checkpoints/obsolete.json", {id: "unreferenced"});
  const deadPid = 98765432;
  const deadTemp = write(root, `build/orphan.json.${deadPid}.tmp`, "partial");
  const liveTemp = write(root, "build/live.json.12345.tmp", "partial");
  write(root, "build/tools/__pycache__/module.cpython-314.pyc", "cache-bytes");
  write(root, "__pycache__/root.cpython-314.pyc", "cache-bytes");
  write(root, "debug.log", "debug output");
  write(root, "{}", "{}");
  const emptyRootFile = write(root, "empty-root-artifact", "");
  const now = new Date("2026-09-28T12:00:00.000Z");
  const result = runStaleStateSweep({
    root, now, phase: "workspace-hygiene-fixture",
    isProcessAlive: pid => Number(pid) !== deadPid,
  });

  assert.equal(result.ok, true, "a normal hygiene sweep completes safely");
  assert(fs.existsSync(deadTemp) === false, "dead-PID .json.<pid>.tmp is removed without an age wait");
  assert(fs.existsSync(liveTemp), "a live-PID JSON temp is retained");
  assert.equal(fs.existsSync(path.join(root, "build/tools/__pycache__")), false, "Python bytecode cache is deleted as pure cache");
  assert.equal(fs.existsSync(path.join(root, "__pycache__")), false, "root-level Python bytecode cache is deleted too");
  assert(fs.existsSync(trackedZero), "tracked zero-byte root files are never moved");
  assert(fs.existsSync(path.join(root, ".codex/worker-checkpoints/keep.json")), "packet-referenced evidence is retained");
  assert(fs.existsSync(path.join(root, ".codex/control-packet.runtime.json")), "runtime sidecar is retained");
  assert.equal(fs.existsSync(path.join(root, ".codex/worker-checkpoints/obsolete.json")), false, "unreferenced Codex evidence is archived");
  assert.equal(fs.existsSync(emptyRootFile), false, "untracked empty root files are archived");
  const archiveRoot = path.join(root, "archive/untracked-leftovers-20260928");
  for (const relative of ["debug.log", "{}", "empty-root-artifact", ".codex/worker-checkpoints/obsolete.json"]) {
    assert(fs.existsSync(path.join(archiveRoot, relative)), `${relative} is preserved in the leftover archive`);
  }
  assert.deepEqual(STALE_STATE_REGISTRY.filter(row => ["orphan-json-temp", "python-bytecode-cache", "junk-root-file", "codex-unreferenced-evidence"].includes(row.id)).map(row => row.id), [
    "orphan-json-temp", "python-bytecode-cache", "junk-root-file", "codex-unreferenced-evidence",
  ]);
  assert(result.actions.some(row => row.path === ".codex/worker-checkpoints/keep.json" && row.action === "retain"));
}

function testCacheRefusesJunctions() {
  const root = registeredEngineFixture("workspace-hygiene-reparse-");
  initRepo(root);
  writeIgnore(root);
  addEnginePolicy(root);
  write(root, ".codex/control-packet.json", {current_revision_sha: "c".repeat(40), next_action: {exact_head: "c".repeat(40)}});
  commitFiles(root);
  const outside = fixture("workspace-hygiene-outside-");
  const sentinel = write(outside, "keep.txt", "must remain outside cache");
  const cache = path.join(root, "build/tools/__pycache__");
  fs.mkdirSync(cache, {recursive: true});
  let linked = false;
  try { fs.symlinkSync(outside, path.join(cache, "outside"), process.platform === "win32" ? "junction" : "dir"); linked = true; }
  catch (error) { assert.fail(`fixture could not create a directory reparse point: ${error.code || error.message}`); }
  assert(linked);
  const result = runStaleStateSweep({root, now: new Date("2026-09-28T12:00:00.000Z")});
  assert.equal(fs.existsSync(sentinel), true, "a cache junction target is never traversed or removed");
  assert.equal(fs.existsSync(cache), true, "a cache containing a reparse point is retained");
  assert(result.actions.some(row => row.path === "build/tools/__pycache__" && row.action === "retained-error"));
}

function testGitInventoryFailureFailsClosed() {
  const root = fixture("workspace-hygiene-no-git-index-");
  fs.mkdirSync(path.join(root, ".git"));
  writeIgnore(root);
  addEnginePolicy(root);
  const scratch = write(root, "debug.log", "do not move without a trusted tracked-path inventory");
  // W424: a root Git cannot resolve is refused before any inventory or mutation (fail closed by throwing).
  assert.throws(() => runStaleStateSweep({root, now: new Date("2026-09-28T12:00:00.000Z")}), /requires the exact root of a Git repository\/worktree/, "a sweep refuses an unusable Git inventory");
  assert(fs.existsSync(scratch), "failed tracked-path enumeration cannot archive a possibly tracked file");
}

function testPreshipListsOnlyVisibleUntrackedFiles() {
  const root = fixture("workspace-hygiene-preship-");
  initRepo(root);
  writeIgnore(root);
  addEnginePolicy(root);
  write(root, ".codex/control-packet.json", {current_revision_sha: "d".repeat(40)});
  commitFiles(root);
  assert.match(fs.readFileSync(path.resolve(".gitignore"), "utf8"), /^\.codex\/control-packet\.runtime\.json$/m, "the real repository ignores the runtime sidecar");
  write(root, ".tmp/transient.json", "runtime");
  write(root, ".codex/control-packet.runtime.json", {runtime: true});
  write(root, "archive/untracked-leftovers-20260928/debug.log", "archived");
  assert.deepEqual(checkPreshipUntracked(root).paths, [], "declared ignored runtime files do not block preship");
  write(root, "build/audit/provider_qualification_release.json", "{}");
  assert.deepEqual(checkPreshipUntracked(root).paths, [], "the release candidate projection does not block preship");
  write(root, "build/audit/other_candidate.json", "{}");
  assert.deepEqual(checkPreshipUntracked(root).paths, ["build/audit/other_candidate.json"], "only the exact candidate path is exempt");
  fs.rmSync(path.join(root, "build/audit/other_candidate.json"));
  write(root, "forgotten-prototype.bin", "leftover");
  const report = checkPreshipUntracked(root);
  assert.equal(report.ok, false);
  assert.deepEqual(report.paths, ["forgotten-prototype.bin"], "preship returns the exact untracked path list");
  runEngineOnly(process.cwd(), "test_workspace_hygiene.mjs preship ordering assertion", () => {
    const script = fs.readFileSync(path.resolve("plan/tools/preship_check.sh"), "utf8");
    assert(script.indexOf("preship_untracked_guard.mjs") < script.indexOf("preship_test_requirement.mjs"), "the untracked guard runs before test selection");
  });
}

function testPacketRuntimeSidecar() {
  runEngineOnly(process.cwd(), "test_workspace_hygiene.mjs packet sync and lane/release assertions", () => {
  const root = registeredEngineFixture("workspace-hygiene-packet-");
  initRepo(root);
  writeIgnore(root);
  const packet = {
    schemaVersion: 1,
    current_revision_sha: "e".repeat(40),
    updated_at: "2026-09-27T00:00:00.000Z",
    authority_mode: {mode: "opus-fallback"},
    work_orders: [{id: "W146", status: "active"}],
    next_action: {exact_head: "e".repeat(40), work_order_id: "W146"},
  };
  const packetPath = write(root, ".codex/control-packet.json", packet);
  commitFiles(root);
  git(root, ["branch", "-M", "codex/astra"]);
  assert.equal(readControlPacket(root).current_revision_sha, packet.current_revision_sha, "packet readers retain compatibility before the first sidecar write");
  const before = fs.readFileSync(packetPath);
  const previousBranch = process.env.PACKET_SYNC_BRANCH;
  delete process.env.PACKET_SYNC_BRANCH;
  const packetSync = path.resolve("plan/tools/packet_sync.mjs");
  try { execFileSync(process.execPath, [packetSync, "--root", root, "--quiet"], {encoding: "utf8", windowsHide: true}); }
  finally { if (previousBranch !== undefined) process.env.PACKET_SYNC_BRANCH = previousBranch; }
  const head = git(root, ["rev-parse", "HEAD"]).trim();
  assert.deepEqual(fs.readFileSync(packetPath), before, "packet sync never dirties tracked governance");
  const runtime = JSON.parse(fs.readFileSync(path.join(root, ".codex/control-packet.runtime.json"), "utf8"));
  assert.equal(runtime.current_revision_sha, head);
  assert.equal(runtime.next_action.exact_head, head);
  const effective = readControlPacket(root);
  assert.equal(effective.current_revision_sha, head);
  assert.equal(effective.next_action.exact_head, head);
  assert.deepEqual(effective.authority_mode, packet.authority_mode);
  assert.deepEqual(effective.work_orders, packet.work_orders);
  const firstRuntimeStat = fs.statSync(path.join(root, ".codex/control-packet.runtime.json")).mtimeMs;
  execFileSync(process.execPath, [packetSync, "--root", root, "--quiet"], {encoding: "utf8", windowsHide: true});
  assert.equal(fs.statSync(path.join(root, ".codex/control-packet.runtime.json")).mtimeMs, firstRuntimeStat, "same-head packet sync is idempotent");
  write(root, ".codex/control-packet.runtime.json", {schemaVersion: 1, current_revision_sha: "f".repeat(40), updated_at: "bad", next_action: {exact_head: "f".repeat(40)}});
  assert.throws(() => readControlPacket(root), /runtime sidecar/, "malformed sidecars fail closed");

  const prepare = fs.readFileSync(path.resolve("plan/tools/prepare_lane_worktree.sh"), "utf8");
  const ship = fs.readFileSync(path.resolve("plan/tools/ship_release.sh"), "utf8");
  const dispatcher = fs.readFileSync(path.resolve("build/tools/lib/auto_repair_dispatch.mjs"), "utf8");
  assert(prepare.includes("control-packet.runtime.json"), "lane worktree preparation carries runtime identity");
  assert(ship.includes("control-packet.runtime.json"), "release worktree refreshes runtime identity");
  assert(dispatcher.includes("readControlPacket(engineRoot)"), "automatic repair validates the effective packet through the sidecar reader");
  assert(dispatcher.includes("CONTROL_PACKET_RUNTIME_PATH"), "automatic repair lanes receive the runtime identity sidecar");
  });
}

try {
  assert(CRITICAL_TESTS.includes("test_workspace_hygiene.mjs"), "workspace hygiene regressions are part of the critical hardening suite");
  testStaleClassesAndArchive();
  testCacheRefusesJunctions();
  testGitInventoryFailureFailsClosed();
  testPreshipListsOnlyVisibleUntrackedFiles();
  testPacketRuntimeSidecar();
  console.log("test_workspace_hygiene: PASS (dead temps, Python caches, archive-only leftovers, preship inventory, packet runtime sidecar)");
} finally {
  for (const root of roots) removeTempDirSafe(root);
}
