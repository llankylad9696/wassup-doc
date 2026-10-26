#!/usr/bin/env node
// W765 collection: the pulse ticks in a sidecar because stages block the watch loop (spawnSync); this proves the sidecar
// ticks on the policy interval, stops when its parent is gone, keeps one instance per channel, and is started by the watcher.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {claimSidecarLock, releaseSidecarLock, runPulseSidecar, PULSE_SIDECAR_LOCK} from "./engine_pulse_sidecar.mjs";
import {loadEnginePulsePolicy} from "./lib/engine_pulse.mjs";
import {startEnginePulseSidecar} from "./autopilot.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const policy = loadEnginePulsePolicy();
assert.ok(policy.probes.tick.intervalSeconds > 0, "the pulse policy declares the sidecar tick interval");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "w765-sidecar-"));
try {
  // Ticks until the parent is gone, sleeping the policy interval between ticks.
  let parentAlive = 3; const sleeps = [], ticked = [];
  const count = await runPulseSidecar({root, parentPid: 4242, policy, isAlive: () => parentAlive-- > 0, tick: args => ticked.push(args.root), sleep: async ms => { sleeps.push(ms); }});
  assert.equal(count, 3, "the sidecar stops once the watcher process is gone");
  assert.deepEqual(ticked, [root, root, root]);
  assert.ok(sleeps.every(ms => ms === policy.probes.tick.intervalSeconds * 1000));

  // A failing tick does not stop the sidecar.
  const survived = await runPulseSidecar({root, ticks: 2, policy, tick: () => { throw new Error("boom"); }, sleep: async () => {}});
  assert.equal(survived, 2);

  // A missing interval fails closed.
  await assert.rejects(runPulseSidecar({root, ticks: 1, policy: {probes: {tick: {}}}, sleep: async () => {}}), /intervalSeconds/);

  // One instance per channel: a live owner keeps the lock; a dead owner is replaced.
  assert.equal(claimSidecarLock(root, {pid: 100, parentPid: 1, isAlive: () => false}), true);
  assert.equal(claimSidecarLock(root, {pid: 200, parentPid: 1, isAlive: pid => pid === 100}), false, "a live sidecar keeps the channel lock");
  assert.equal(claimSidecarLock(root, {pid: 300, parentPid: 1, isAlive: () => false}), true, "a dead owner's lock is replaced");
  releaseSidecarLock(root, 300);
  assert.equal(fs.existsSync(path.join(root, PULSE_SIDECAR_LOCK)), false);

  // The watcher starts the sidecar with its own pid as the parent.
  const calls = [];
  const child = startEnginePulseSidecar(root, {spawnChild: (exe, args, options) => { calls.push({exe, args, options}); return {on() {}, unref() {}}; }});
  assert.ok(child);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].args[0], path.join(root, "build", "tools", "engine_pulse_sidecar.mjs"));
  assert.deepEqual(calls[0].args.slice(1), ["--root", root, "--parent-pid", String(process.pid)]);
  assert.equal(calls[0].options.shell, false);
  const source = fs.readFileSync(path.join(here, "autopilot.mjs"), "utf8");
  assert.match(source, /if\(watch&&!dryRun\)startEnginePulseSidecar\(root\);/, "the watch startup launches the pulse sidecar");
} finally {
  fs.rmSync(root, {recursive: true, force: true});
}
console.log("test_w765_pulse_sidecar: PASS (policy interval, parent exit, failing tick survives, single instance, watcher launch)");
