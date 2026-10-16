import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {activateBuildDelegation} from "./lib/build_delegation.mjs";
import {runShipPreflight} from "./ship_preflight.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const temp = makeTestTempDir("ship-preflight-");
const sourceRoot = process.cwd();
const engineRoot = path.join(temp, "engine");
const channelRoot = path.join(temp, "channel");
const fixtureEpisode = `EP${String((Date.now() % 999) + 1).padStart(3, "0")}`;
const git = (...args) => {
  const result = spawnSync("git", args, {cwd: channelRoot, encoding: "utf8", windowsHide: true, shell: false});
  if (result.status !== 0) throw new Error(result.stderr || `git ${args.join(" ")} failed status=${result.status} error=${result.error?.message || "none"}`);
  return String(result.stdout || "").trim();
};
const write = (relative, value) => {
  const file = path.join(channelRoot, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, value);
};

try {
  fs.mkdirSync(path.join(engineRoot, "build/config"), {recursive: true});
  fs.copyFileSync(path.join(sourceRoot, "build/config/engine_tree_policy.json"), path.join(engineRoot, "build/config/engine_tree_policy.json"));
  fs.mkdirSync(path.join(channelRoot, "build/config"), {recursive: true});
  fs.copyFileSync(path.join(engineRoot, "build/config/engine_tree_policy.json"), path.join(channelRoot, "build/config/engine_tree_policy.json"));
  write("build/channel_project.json", "{}\n");
  write("build/gate_manifest.json", "{}\n");
  write("build/intelligence/channel_profile.json", JSON.stringify({profile_mix: {documentary: 1}}));
  git("init", "-b", "fixture"); git("config", "user.name", "Fixture"); git("config", "user.email", "fixture@example.invalid");
  git("add", "."); git("commit", "-m", "channel fixture");
  activateBuildDelegation({root: channelRoot, actor: "agent", userStatement: "The user authorizes this bounded ship preflight fixture.", reason: "Fixture grants the gate capability to exercise the ship preflight.", episode: fixtureEpisode, capabilities: ["protected-gate-repin"]});

  write("build/runtime/change.json", JSON.stringify({version: 1}));
  const beforeStarted = performance.now();
  const ready = runShipPreflight({engineRoot, channelRoot, episode: fixtureEpisode});
  const beforeMs = performance.now() - beforeStarted;
  assert.equal(ready.status, "ready");
  assert.ok(ready.jsonFilesChecked >= 3);
  assert.ok(ready.parsed >= 1);
  const afterStarted = performance.now();
  const reuse = runShipPreflight({engineRoot, channelRoot, episode: fixtureEpisode});
  const afterMs = performance.now() - afterStarted;
  assert.equal(reuse.parsed, 0);
  assert.equal(reuse.reused, ready.parsed);
  write("build/runtime/change.json", JSON.stringify({version: 2, changed: true}));
  const changed = runShipPreflight({engineRoot, channelRoot, episode: fixtureEpisode});
  assert.equal(changed.parsed, 1);
  console.log(`SHIP_PREFLIGHT_FIXTURE_TIMING before=${beforeMs.toFixed(1)}ms after=${afterMs.toFixed(1)}ms`);

  write("build/runtime/broken.json", "{");
  assert.throws(() => runShipPreflight({engineRoot, channelRoot, episode: fixtureEpisode}), /channel JSON is unreadable: build\/runtime\/broken\.json/);
  fs.rmSync(path.join(channelRoot, "build/runtime/broken.json"));

  // Episode media can carry provider bytes under a .json name; only adopt-read state is parsed.
  write(`build/runtime/episode-media/${fixtureEpisode}/review/a/source-1.json`, "\xff\xd8\xff\xe0JFIF");
  assert.equal(runShipPreflight({engineRoot, channelRoot, episode: fixtureEpisode}).status, "ready");
  fs.rmSync(path.join(channelRoot, "build/runtime/episode-media"), {recursive: true, force: true});

  write("build/runtime/large.json", "123456789");
  assert.throws(() => runShipPreflight({engineRoot, channelRoot, episode: fixtureEpisode, maxJsonBytes: 8}), /channel JSON exceeds safe size limit/);
  fs.rmSync(path.join(channelRoot, "build/runtime/large.json"));

  // Sealed invocation-ledger segments are archives nothing loads; they never block a ship.
  write("build/tool_invocation_log.segments/00000001.json", "x".repeat(1024 * 1024));
  assert.equal(runShipPreflight({engineRoot, channelRoot, episode: fixtureEpisode, maxJsonBytes: 512 * 1024}).status, "ready");
  fs.rmSync(path.join(channelRoot, "build/tool_invocation_log.segments"), {recursive: true, force: true});

  write("channel-owned.txt", "uncommitted");
  assert.throws(() => runShipPreflight({engineRoot, channelRoot, episode: fixtureEpisode}), /channel tree has dirty channel-owned\/engine files; commit or review before syncing: channel-owned\.txt/);
  fs.rmSync(path.join(channelRoot, "channel-owned.txt"));

  fs.rmSync(path.join(channelRoot, "build/runtime/build_delegation.json"));
  assert.throws(() => runShipPreflight({engineRoot, channelRoot, episode: fixtureEpisode}), /adopt-release authority unavailable: no active user-delegated build authority/);

  activateBuildDelegation({root: channelRoot, actor: "agent", userStatement: "The user authorizes this bounded ship preflight fixture.", reason: "Fixture grants the gate capability to exercise the ship preflight.", episode: fixtureEpisode, capabilities: ["protected-validation"]});
  assert.throws(() => runShipPreflight({engineRoot, channelRoot, episode: fixtureEpisode}), /adopt-release authority unavailable: active build delegation lacks capability protected-gate-repin/);
  fs.rmSync(path.join(channelRoot, "build/runtime/build_delegation.json"));
  activateBuildDelegation({root: channelRoot, actor: "agent", userStatement: "The user authorizes this bounded ship preflight fixture.", reason: "Fixture grants the gate capability to exercise the ship preflight.", episode: fixtureEpisode, capabilities: ["protected-gate-repin"]});
  write("build/runtime/autopilot_watch_owner.json", JSON.stringify({pid: process.pid}));
  write("production/jobs/fixture/.supervisor-lease/owner.json", JSON.stringify({pid: process.ppid, released: false}));
  assert.throws(() => runShipPreflight({engineRoot, channelRoot, episode: fixtureEpisode}), /multiple live autopilot supervisors own this channel/);
} finally {
  removeTempDirSafe(temp);
}

console.log("ship preflight: PASS (cleanliness, channel JSON size/parse, delegated gate scope)");
