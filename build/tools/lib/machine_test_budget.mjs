import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {randomUUID} from "node:crypto";

const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
const GIB = 1024 ** 3;
const MIB = 1024 ** 2;
const MEMORY_RESERVE_BYTES = 2 * GIB;
const MEMORY_PER_WORKER_BYTES = 600 * MIB;

function validLease(value) {
  return value && Number.isSafeInteger(value.pid) && value.pid > 0
    && Number.isInteger(value.workers) && value.workers > 0
    && typeof value.root === "string" && value.root.length > 0
    && typeof value.startedAt === "string" && Number.isFinite(Date.parse(value.startedAt));
}

function sameFile(left, right) {
  return left && right && left.dev === right.dev && left.ino === right.ino;
}

function ensureLeaseDirectory(directory, fileSystem) {
  try { fileSystem.mkdirSync(directory, {recursive: true}); }
  catch (error) { if (error.code !== "EEXIST") throw error; }
  const stat = fileSystem.lstatSync(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("machine test budget path must be a real directory");
}

function readLease(file, fileSystem) {
  let before;
  try { before = fileSystem.lstatSync(file); }
  catch (error) { if (error.code === "ENOENT") return null; throw error; }
  if (!before.isFile() || before.isSymbolicLink()) return null;
  const noFollow = fileSystem.constants?.O_NOFOLLOW || 0;
  let descriptor;
  try {
    descriptor = fileSystem.openSync(file, (fileSystem.constants?.O_RDONLY ?? 0) | noFollow);
    const opened = fileSystem.fstatSync(descriptor);
    if (!opened.isFile() || !sameFile(before, opened)) return null;
    let value;
    try { value = JSON.parse(fileSystem.readFileSync(descriptor, "utf8")); }
    catch (error) {
      if (error instanceof SyntaxError) return null;
      throw error;
    }
    return validLease(value) ? {value, identity: opened} : null;
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ELOOP") return null;
    throw error;
  } finally {
    if (descriptor !== undefined) fileSystem.closeSync(descriptor);
  }
}

function isAlive(pid, processObject) {
  try {
    processObject.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code !== "ESRCH";
  }
}

function removeLeaseIfSame(file, identity, fileSystem) {
  try {
    const current = fileSystem.lstatSync(file);
    if (current.isFile() && !current.isSymbolicLink() && sameFile(identity, current)) fileSystem.unlinkSync(file);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

function readOtherLeases(directory, ownPath, {fileSystem, processObject, now}) {
  let workers = 0;
  for (const name of fileSystem.readdirSync(directory)) {
    const file = path.join(directory, name);
    if (file === ownPath) continue;
    const row = readLease(file, fileSystem);
    if (!row) continue;
    const stale = now - Date.parse(row.value.startedAt) > SIX_HOURS_MS;
    if (stale || !isAlive(row.value.pid, processObject)) {
      removeLeaseIfSame(file, row.identity, fileSystem);
      continue;
    }
    workers += row.value.workers;
  }
  return workers;
}

function installCleanupHandlers(processObject, release) {
  if (typeof processObject.on !== "function") return () => {};
  const handlers = [];
  const add = (event, handler) => {
    processObject.on(event, handler);
    handlers.push([event, handler]);
  };
  const cleanup = () => {
    for (const [event, handler] of handlers) processObject.removeListener?.(event, handler);
    handlers.length = 0;
  };
  add("exit", release);
  for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]]) {
    add(signal, () => {
      release();
      if (typeof processObject.exit === "function") processObject.exit(code);
    });
  }
  return cleanup;
}

/**
 * Reserve a machine-wide test worker allowance for this suite process.
 * os/fs/process are injectable so the lease policy can be tested in isolation.
 */
export function acquireMachineTestBudget({requested, root, osImpl = os, fsImpl = fs, processImpl = process, now = Date.now()} = {}) {
  if (!Number.isInteger(requested) || requested < 1) throw new TypeError("requested test workers must be a positive integer");
  if (typeof root !== "string" || !root.trim()) throw new TypeError("test budget root must be a nonempty string");

  const cpuCount = osImpl.cpus().length;
  if (!Number.isInteger(cpuCount) || cpuCount < 1) throw new Error("machine CPU count is unavailable");
  const machineTotal = Math.max(2, cpuCount - 1);
  const directory = path.join(osImpl.tmpdir(), "wassupdoc-test-budget");
  ensureLeaseDirectory(directory, fsImpl);

  const pid = processImpl.pid;
  if (!Number.isSafeInteger(pid) || pid < 1) throw new Error("suite process id is unavailable");
  const startedAt = new Date(now).toISOString();
  const leasePath = path.join(directory, `${pid}-${randomUUID()}.json`);
  const initial = {pid, workers: requested, root: path.resolve(root), startedAt};
  const descriptor = fsImpl.openSync(leasePath, "wx", 0o600);
  let identity;
  let handlersCleanup = () => {};
  let released = false;

  const release = () => {
    if (released) return;
    released = true;
    handlersCleanup();
    try { fsImpl.closeSync(descriptor); } catch (error) { if (error.code !== "EBADF") throw error; }
    removeLeaseIfSame(leasePath, identity, fsImpl);
  };

  try {
    fsImpl.writeFileSync(descriptor, JSON.stringify(initial), "utf8");
    identity = fsImpl.fstatSync(descriptor);
    const others = readOtherLeases(directory, leasePath, {fileSystem: fsImpl, processObject: processImpl, now});
    const memCap = Math.max(1, Math.floor((osImpl.freemem() - MEMORY_RESERVE_BYTES) / MEMORY_PER_WORKER_BYTES));
    const cpuAllowance = Math.max(1, machineTotal - others);
    const granted = Math.max(1, Math.min(requested, machineTotal, cpuAllowance, memCap));
    const finalLease = {...initial, workers: granted};
    fsImpl.ftruncateSync(descriptor, 0);
    fsImpl.writeSync(descriptor, JSON.stringify(finalLease), 0, "utf8");
    handlersCleanup = installCleanupHandlers(processImpl, release);
    return {
      requested,
      granted,
      others,
      memCap,
      machineTotal,
      root: finalLease.root,
      leasePath,
      release,
    };
  } catch (error) {
    try { release(); } catch { /* retain the original allocation error */ }
    throw error;
  }
}
