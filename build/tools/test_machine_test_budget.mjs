#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
import {acquireMachineTestBudget} from "./lib/machine_test_budget.mjs";

class FakeProcess {
  constructor(pid, live) { this.pid = pid; this.live = live; this.handlers = new Map(); this.exitCode = null; }
  kill(pid, signal) {
    assert.equal(signal, 0);
    if (!this.live.has(pid)) { const error = new Error("process is gone"); error.code = "ESRCH"; throw error; }
    return true;
  }
  on(event, handler) { const handlers = this.handlers.get(event) || new Set(); handlers.add(handler); this.handlers.set(event, handlers); return this; }
  removeListener(event, handler) { this.handlers.get(event)?.delete(handler); return this; }
  emit(event, ...args) { for (const handler of [...(this.handlers.get(event) || [])]) handler(...args); }
  exit(code) { this.exitCode = code; this.emit("exit", code); }
}

const root = makeTestTempDir("machine-test-budget-");
const leaseDirectory = path.join(root, "wassupdoc-test-budget");
const live = new Set([101, 102, 103, 104]);
const makeOs = free => ({cpus: () => Array.from({length: 12}, () => ({})), freemem: () => free, tmpdir: () => root});
const makeProcess = pid => new FakeProcess(pid, live);
const largeMemory = 16 * 1024 ** 3;
try {
  const first = acquireMachineTestBudget({requested: 8, root, osImpl: makeOs(largeMemory), processImpl: makeProcess(101)});
  assert.equal(first.granted, 8);
  const firstLease = JSON.parse(fs.readFileSync(first.leasePath, "utf8"));
  assert.deepEqual(Object.keys(firstLease).sort(), ["pid", "root", "startedAt", "workers"]);
  assert.equal(firstLease.pid, 101);
  assert.equal(firstLease.workers, 8);
  assert.equal(firstLease.root, path.resolve(root));
  const second = acquireMachineTestBudget({requested: 8, root, osImpl: makeOs(largeMemory), processImpl: makeProcess(102)});
  assert.equal(second.others, 8);
  assert.equal(second.granted, 3, "concurrent suites split the CPU budget");
  assert.equal(first.granted + second.granted, first.machineTotal);
  second.release();
  first.release();

  fs.mkdirSync(leaseDirectory, {recursive: true});
  const deadLease = path.join(leaseDirectory, "999-dead.json");
  fs.writeFileSync(deadLease, JSON.stringify({pid: 999, workers: 4, root, startedAt: new Date().toISOString()}));
  const deadProbe = acquireMachineTestBudget({requested: 8, root, osImpl: makeOs(largeMemory), processImpl: makeProcess(103)});
  assert.equal(deadProbe.others, 0, "dead process leases are reclaimed before counting");
  assert.equal(fs.existsSync(deadLease), false);
  deadProbe.release();

  const oldLease = path.join(leaseDirectory, "104-old.json");
  fs.writeFileSync(oldLease, JSON.stringify({pid: 104, workers: 4, root, startedAt: new Date(Date.now() - 7 * 60 * 60 * 1000).toISOString()}));
  const oldProbe = acquireMachineTestBudget({requested: 8, root, osImpl: makeOs(largeMemory), processImpl: makeProcess(103)});
  assert.equal(oldProbe.others, 0, "leases older than six hours are reclaimed before counting");
  assert.equal(fs.existsSync(oldLease), false);
  oldProbe.release();

  const lowMemory = acquireMachineTestBudget({requested: 8, root, osImpl: makeOs(2 * 1024 ** 3 + 2 * 600 * 1024 ** 2), processImpl: makeProcess(104)});
  assert.equal(lowMemory.memCap, 2);
  assert.equal(lowMemory.granted, 2, "free memory caps the CPU request");
  lowMemory.release();

  const fullCpuLease = acquireMachineTestBudget({requested: 11, root, osImpl: makeOs(largeMemory), processImpl: makeProcess(101)});
  const minimumLease = acquireMachineTestBudget({requested: 8, root, osImpl: makeOs(largeMemory), processImpl: makeProcess(102)});
  assert.equal(minimumLease.granted, 1, "a suite always receives at least one worker");
  minimumLease.release();
  fullCpuLease.release();

  const normalExitProcess = makeProcess(103);
  const normalExit = acquireMachineTestBudget({requested: 2, root, osImpl: makeOs(largeMemory), processImpl: normalExitProcess});
  normalExitProcess.emit("exit", 0);
  assert.equal(fs.existsSync(normalExit.leasePath), false, "normal exit releases the lease");

  const errorExitProcess = makeProcess(104);
  const errorExit = acquireMachineTestBudget({requested: 2, root, osImpl: makeOs(largeMemory), processImpl: errorExitProcess});
  errorExitProcess.emit("exit", 1);
  assert.equal(fs.existsSync(errorExit.leasePath), false, "error exit releases the lease");

  const signalProcess = makeProcess(103);
  const signalLease = acquireMachineTestBudget({requested: 2, root, osImpl: makeOs(largeMemory), processImpl: signalProcess});
  signalProcess.emit("SIGTERM");
  assert.equal(signalProcess.exitCode, 143);
  assert.equal(fs.existsSync(signalLease.leasePath), false, "signal exit releases the lease");

  let linkPath = path.join(leaseDirectory, "777-link.json");
  const targetPath = path.join(root, "outside.json");
  fs.writeFileSync(targetPath, JSON.stringify({pid: 777, workers: 9, root, startedAt: new Date().toISOString()}));
  let realSymlink = false;
  try { fs.symlinkSync(targetPath, linkPath, "file"); realSymlink = true; }
  catch (error) { if (!new Set(["EPERM", "EACCES", "ENOSYS", "UNKNOWN"]).has(error.code)) throw error; }
  if (!realSymlink) {
    const fakeLinkStat = {isFile: () => false, isDirectory: () => false, isSymbolicLink: () => true};
    const baseFs = fs;
    const fsShim = new Proxy(baseFs, {get(target, key) {
      if (key === "readdirSync") return (directory, options) => [...baseFs.readdirSync(directory, options), path.basename(linkPath)];
      if (key === "lstatSync") return (file, ...args) => path.resolve(file) === path.resolve(linkPath) ? fakeLinkStat : baseFs.lstatSync(file, ...args);
      if (["openSync", "readFileSync", "unlinkSync"].includes(key)) return (file, ...args) => {
        if (typeof file === "string" && path.resolve(file) === path.resolve(linkPath)) throw new Error("symlink path was followed");
        return baseFs[key](file, ...args);
      };
      const value = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    }});
    const skipLink = acquireMachineTestBudget({requested: 1, root, osImpl: makeOs(largeMemory), processImpl: makeProcess(102), fsImpl: fsShim});
    assert.equal(skipLink.others, 0, "symlinks are not counted as leases");
    skipLink.release();
    assert.equal(fs.existsSync(targetPath), true, "the symlink target remains in place");
  } else {
    const skipLink = acquireMachineTestBudget({requested: 1, root, osImpl: makeOs(largeMemory), processImpl: makeProcess(102)});
    assert.equal(skipLink.others, 0, "symlinks are not counted as leases");
    skipLink.release();
    assert.equal(fs.lstatSync(linkPath).isSymbolicLink(), true, "the symlink is skipped and left in place");
  }
  console.log("test_machine_test_budget: PASS");
} finally {
  removeTempDirSafe(root);
}
