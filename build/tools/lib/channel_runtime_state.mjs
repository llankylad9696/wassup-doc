import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {loadEngineTreePolicy, isRuntimeStatePath, globPathMatches} from "./engine_tree.mjs";
import {openStageJournalLock} from "./stage_journal.mjs";

function git(root, args, options = {}) {
  const result = spawnSync("git", args, {cwd: root, encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 256 * 1024 * 1024, ...options});
  if (result.error || result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.error?.message || String(result.stderr || result.stdout || result.status).trim()}`);
  return result;
}

export function ownerProcessAlive(pid) {
  const id = Number(pid);
  if (!Number.isInteger(id) || id <= 0) return true; // unknown owner: stay fail-closed
  try { process.kill(id, 0); return true; } catch (error) { return error?.code === "EPERM"; }
}

export function supervisorLeaseLive(ownerFile) {
  let owner;
  try { owner = JSON.parse(fs.readFileSync(ownerFile, "utf8")); } catch { return true; } // unreadable lease: fail closed
  if (owner?.released) return false;
  return ownerProcessAlive(owner?.pid);
}

export function runtimeIgnorePatterns(root = process.cwd()) {
  return loadEngineTreePolicy(root).runtimeStatePaths.map(pattern => {
    const value = String(pattern).replaceAll("\\", "/");
    if (value.endsWith("/**")) return `/${value.slice(0, -3)}/`;
    return `/${value}`;
  });
}

export function ensureRuntimeIgnored(root = process.cwd()) {
  const relativeFile = String(git(root, ["rev-parse", "--git-path", "info/exclude"]).stdout).trim();
  const file = path.isAbsolute(relativeFile) ? relativeFile : path.resolve(root, relativeFile);
  const existing = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  // The managed block is REWRITTEN from the current policy, never only appended: a pattern the policy dropped
  // (provider_specs became engine-owned again, 2026-09-26) kept ignoring files the engine now tracks.
  const header = "# Channel runtime state: local and hash-bound, never merged from the engine.";
  const lines = existing.split(/\r?\n/), kept = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (lines[index] !== header) { kept.push(lines[index]); continue; }
    while (index + 1 < lines.length && lines[index + 1].startsWith("/")) index += 1;
  }
  while (kept.length && kept.at(-1) === "") kept.pop();
  const next = `${kept.length ? `${kept.join("\n")}\n\n` : ""}${header}\n${runtimeIgnorePatterns(root).join("\n")}\n`;
  if (next === existing) return file;
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, next, "utf8");
  return file;
}

// incomingRuntimePatterns: runtime-state globs from the release being synced, so a path the new policy
// classifies as runtime (e.g. a pending inbox revision) never blocks the sync that delivers that policy.
export function statusEntries(root = process.cwd(), {incomingRuntimePatterns = []} = {}) {
  const raw = String(git(root, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]).stdout);
  const fields = raw.split("\0").filter(Boolean);
  const result = [];
  for (let index = 0; index < fields.length; index += 1) {
    const record = fields[index];
    if (record.length < 4) continue;
    const status = record.slice(0, 2);
    const relative = record.slice(3).replaceAll("\\", "/");
    result.push({status, path: relative, runtime: isRuntimeStatePath(relative, root) || incomingRuntimePatterns.some(pattern => globPathMatches(pattern, relative))});
    if (/R|C/.test(status)) index += 1;
  }
  return result;
}

function pathTreesOverlap(left, right) {
  const normalize = value => String(value).replaceAll("\\", "/").replace(/\/$/, "");
  const a = normalize(left), b = normalize(right);
  const leftPath = process.platform === "win32" ? a.toLowerCase() : a;
  const rightPath = process.platform === "win32" ? b.toLowerCase() : b;
  return leftPath === rightPath || leftPath.startsWith(`${rightPath}/`) || rightPath.startsWith(`${leftPath}/`);
}

function safeRuntimePath(root, relative) {
  const value = String(relative).replaceAll("\\", "/");
  const parts = value.split("/");
  if (!value || path.isAbsolute(value) || parts.some(part => !part || part === "." || part === ".." || part.includes(":")) || value.includes("\0")) {
    throw new Error(`unsafe runtime state path: ${relative}`);
  }
  const rootPath = fs.realpathSync(root);
  let cursor = rootPath;
  for (const part of parts) {
    cursor = path.join(cursor, part);
    try {
      const stat = fs.lstatSync(cursor);
      if (stat.isSymbolicLink()) throw new Error(`runtime state path contains a junction or symlink: ${relative}`);
      const resolved = fs.realpathSync(cursor);
      const base = process.platform === "win32" ? rootPath.toLowerCase() : rootPath;
      const real = process.platform === "win32" ? resolved.toLowerCase() : resolved;
      if (!(real === base || real.startsWith(`${base}${path.sep}`))) throw new Error(`runtime state path resolves outside the worktree: ${relative}`);
      cursor = resolved;
    } catch (error) {
      if (error?.code === "ENOENT") break;
      throw error;
    }
  }
  const target = path.resolve(rootPath, ...parts);
  const base = process.platform === "win32" ? rootPath.toLowerCase() : rootPath;
  const absolute = process.platform === "win32" ? target.toLowerCase() : target;
  if (!(absolute.startsWith(`${base}${path.sep}`))) throw new Error(`runtime state path escaped worktree: ${relative}`);
  return target;
}

function acquireRuntimeSyncLock(root) {
  const build = safeRuntimePath(root, "build");
  fs.mkdirSync(build, {recursive: true});
  const lock = safeRuntimePath(root, "build/stage_journal.json.lock");
  // Bounded wait with dead-owner recovery, shared with journal writers: a millisecond journal write (e.g. the
  // post-stop stale-state sweep) no longer refuses the whole release sync.
  const fd = openStageJournalLock(lock, {timeoutMs: 120000, timeoutMessage: "runtime sync lock or stage journal owner already exists; refusing to overlap live state"});
  try {
    fs.writeFileSync(fd, `${JSON.stringify({kind: "channel-runtime-sync", pid: process.pid, acquiredAt: new Date().toISOString()})}\n`);
    fs.fsyncSync(fd);
  } catch (error) {
    try { fs.closeSync(fd); } catch {}
    try { fs.rmSync(lock, {force: true}); } catch {}
    throw error;
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    try { fs.closeSync(fd); } catch {}
    try { fs.rmSync(lock, {force: true}); } catch {}
  };
}

// A supervisor applying a queued adoption at a stage boundary runs channel_sync from inside its own production-autopilot
// stage. Exempt exactly that stage (named by run id through TQP_SYNC_EXEMPT_RUN_ID); every other live owner still blocks.
// Without this every boundary adoption failed (2026-10-13, first live W527 apply).
export const SYNC_EXEMPT_RUN_ID_ENV = "TQP_SYNC_EXEMPT_RUN_ID";
export function exemptCallingSupervisor(active, env = process.env) {
  const id = env[SYNC_EXEMPT_RUN_ID_ENV];
  if (id && active.get(id)?.stage === "production-autopilot") active.delete(id);
  return active;
}
// The supervisor applying a pending adoption at a stage boundary can still hold its own job lease (2026-10-13: a stopped
// P04 left the claiming supervisor's lease live and the boundary sync refused it). Exempt exactly that owner pid, named by
// TQP_SYNC_EXEMPT_LEASE_PID; any other live lease still blocks.
export const SYNC_EXEMPT_LEASE_PID_ENV = "TQP_SYNC_EXEMPT_LEASE_PID";
export function supervisorLeaseBlocksSync(ownerFile, env = process.env) {
  if (!supervisorLeaseLive(ownerFile)) return false;
  const exempt = Number(env[SYNC_EXEMPT_LEASE_PID_ENV]);
  if (!Number.isInteger(exempt) || exempt <= 0) return true;
  try { return JSON.parse(fs.readFileSync(ownerFile, "utf8"))?.pid !== exempt; } catch { return true; }
}
function readLiveStageOwners(journalFile) {
  let journal;
  try { journal = JSON.parse(fs.readFileSync(journalFile, "utf8")); }
  catch (error) { throw new Error(`runtime sync refuses an unreadable stage journal: ${error.message}`); }
  if (!journal || typeof journal !== "object" || Array.isArray(journal) || !Array.isArray(journal.history) || journal.active != null && (typeof journal.active !== "object" || Array.isArray(journal.active))) throw new Error("runtime sync refuses a malformed stage journal ownership record");
  const active = new Map(Object.entries(journal.active || {}));
  if (!journal.active) {
    for (const row of journal.history) {
      const event = String(row?.event || "").toLowerCase();
      const key = row?.runId || `${row?.episode || ""}:${row?.stage || ""}`;
      if (!key) continue;
      if (["started", "running"].includes(event)) active.set(key, row);
      else if (["completed", "failed", "interrupted", "parked", "aborted"].includes(event)) active.delete(key);
    }
  }
  // Ownership is live only while its process is alive: a killed autopilot must not block sync forever.
  for (const [key, row] of active) if (!ownerProcessAlive(row?.pid)) active.delete(key);
  return active;
}

export function untrackRuntimeState(root = process.cwd()) {
  const tracked = String(git(root, ["ls-files", "-z"]).stdout).split("\0").filter(Boolean)
    .map(relative => relative.replaceAll("\\", "/"))
    .filter(relative => isRuntimeStatePath(relative, root));
  for (const relative of tracked) git(root, ["update-index", "--force-remove", "--", relative]);
  ensureRuntimeIgnored(root);
  return tracked;
}

function copyEntry(root, backupRoot, relative) {
  const source = safeRuntimePath(root, relative);
  const target = safeRuntimePath(backupRoot, relative);
  const present = fs.existsSync(source);
  if (present) {
    fs.mkdirSync(path.dirname(target), {recursive: true});
    fs.cpSync(source, target, {recursive: true, preserveTimestamps: true, dereference: false, force: true});
  }
  return {path: relative, present};
}

function restoreEntries(root, backupRoot, entries) {
  for (const entry of entries) {
    const target = safeRuntimePath(root, entry.path);
    if (!entry.present) {
      fs.rmSync(target, {recursive: true, force: true});
      continue;
    }
    const source = safeRuntimePath(backupRoot, entry.path);
    fs.rmSync(target, {recursive: true, force: true});
    fs.mkdirSync(path.dirname(target), {recursive: true});
    fs.cpSync(source, target, {recursive: true, preserveTimestamps: true, dereference: false, force: true});
  }
}

export function quiesceRuntimeState(root = process.cwd(), {incomingRef = null} = {}) {
  const journalFile = safeRuntimePath(root, "build/stage_journal.json");
  if (fs.existsSync(journalFile)) {
    const active = readLiveStageOwners(journalFile);
    exemptCallingSupervisor(active);
    if (active.size) throw new Error(`runtime sync refuses active stage ownership: ${[...active.keys()].join(", ")}`);
  }
  const releaseLock = acquireRuntimeSyncLock(root);
  let backupRoot = null;
  let entries = [];
  let restored = false;
  const releaseOnce = () => { if (!restored) { restored = true; releaseLock(); } };
  try {
  // Runtime = the channel's current policy OR the incoming release's policy (a release may reclassify paths).
  const incomingRuntimePatterns = incomingRef ? loadEngineTreePolicy(root, incomingRef).runtimeStatePaths : [];
  const isRuntime = relative => isRuntimeStatePath(relative, root) || incomingRuntimePatterns.some(pattern => globPathMatches(pattern, relative));
  const initialStatus = statusEntries(root, {incomingRuntimePatterns}).filter(item => item.path !== "build/stage_journal.json.lock");
  const dirtyNonRuntime = initialStatus.filter(item => !item.runtime).map(item => item.path);
  if (dirtyNonRuntime.length) throw new Error(`channel tree has dirty channel-owned or engine files: ${[...new Set(dirtyNonRuntime)].join(", ")}`);
  const trackedInIndex = String(git(root, ["ls-files", "-z"]).stdout).split("\0").filter(Boolean)
    .map(relative => relative.replaceAll("\\", "/"))
    .filter(relative => isRuntime(relative));
  const trackedAtHead = String(git(root, ["ls-tree", "-r", "-z", "--name-only", "HEAD"]).stdout).split("\0").filter(Boolean)
    .map(relative => relative.replaceAll("\\", "/"))
    .filter(relative => isRuntime(relative));
  const tracked = [...new Set([...trackedInIndex, ...trackedAtHead])];
  // Recheck after acquiring the lock. A stage may have started between the initial inspection and lock acquisition;
  // fail immediately so its completion writer can still acquire the lock and record its terminal event.
  if (fs.existsSync(journalFile)) {
    const active = readLiveStageOwners(journalFile);
    exemptCallingSupervisor(active);
    if (active.size) throw new Error(`runtime sync refuses active stage ownership: ${[...active.keys()].join(", ")}`);
  }
  const jobsRoot = safeRuntimePath(root, "production/jobs");
  if (fs.existsSync(jobsRoot)) {
    for (const entry of fs.readdirSync(jobsRoot, {withFileTypes: true})) {
      if (!entry.isDirectory()) continue;
      const lease = safeRuntimePath(root, `production/jobs/${entry.name}/.supervisor-lease`);
      if (fs.existsSync(lease) && supervisorLeaseBlocksSync(path.join(lease, "owner.json"))) throw new Error(`runtime sync refuses active supervisor lease: ${entry.name}`);
    }
  }
  const runtimeRoots = [...new Set([...loadEngineTreePolicy(root).runtimeStatePaths, ...incomingRuntimePatterns])].map(pattern => String(pattern).replaceAll("\\", "/").replace(/\/\*\*$/, "").replace(/\/\*$/, ""));
  const incomingRuntime = incomingRef
    ? String(git(root, ["ls-tree", "-r", "-z", "--name-only", incomingRef]).stdout).split("\0").filter(Boolean)
      .map(relative => relative.replaceAll("\\", "/")).filter(relative => isRuntime(relative))
    : null;
  const overlapsIncoming = relative => !incomingRuntime || incomingRuntime.some(candidate => pathTreesOverlap(relative, candidate));
  const listIgnored = pathspecs => String(git(root, ["--literal-pathspecs", "ls-files", "--others", "--ignored", "--exclude-standard", "-z", "--", ...pathspecs]).stdout).split("\0").filter(Boolean);
  // With an incoming release only runtime paths overlapping its tree can collide, so list exactly those (and any
  // untracked file standing where the release puts a directory) instead of every runtime file: enumerating a
  // channel's provider page cache overflowed spawnSync (ship 110 adoption, ENOBUFS) and cost minutes.
  const ignoredRaw = [];
  if (incomingRuntime === null) ignoredRaw.push(...String(git(root, ["ls-files", "--others", "--ignored", "--exclude-standard", "-z", "--", ...runtimeRoots]).stdout).split("\0").filter(Boolean));
  else {
    for (let index = 0; index < incomingRuntime.length; index += 200) ignoredRaw.push(...listIgnored(incomingRuntime.slice(index, index + 200)));
    const ancestors = new Set(incomingRuntime.flatMap(relative => relative.split("/").slice(0, -1).map((_, depth, parts) => parts.slice(0, depth + 1).join("/"))));
    const fileAncestors = [...ancestors].filter(relative => { try { return !fs.lstatSync(safeRuntimePath(root, relative)).isDirectory(); } catch { return false; } });
    if (fileAncestors.length) ignoredRaw.push(...listIgnored(fileAncestors));
  }
  const ignoredUntracked = ignoredRaw.map(relative => relative.replaceAll("\\", "/")).filter(relative => isRuntime(relative));
  const changedUntracked = [...new Set([
    ...initialStatus.filter(item => item.runtime).map(item => item.path),
    ...ignoredUntracked,
  ].filter(relative => !tracked.includes(relative) && overlapsIncoming(relative)))];
  const all = [...new Set([...tracked, ...changedUntracked])].sort((a, b) => a.localeCompare(b));
  for (const relative of all) safeRuntimePath(root, relative);
  backupRoot = fs.mkdtempSync(path.join(os.tmpdir(), "channel-runtime-state-"));
  entries = all.map(relative => copyEntry(root, backupRoot, relative));
  try {
    for (const relative of tracked) git(root, ["restore", "--source=HEAD", "--staged", "--worktree", "--", relative]);
    for (const relative of changedUntracked) fs.rmSync(safeRuntimePath(root, relative), {recursive: true, force: true});
  } catch (error) {
    restoreEntries(root, backupRoot, entries);
    fs.rmSync(backupRoot, {recursive: true, force: true});
    releaseOnce();
    throw error;
  }
  return {
    backupRoot,
    entries,
    tracked,
    changedUntracked,
    restore() {
      try { restoreEntries(root, backupRoot, entries); }
      finally { fs.rmSync(backupRoot, {recursive: true, force: true}); releaseOnce(); }
    },
    finish() {
      try {
        restoreEntries(root, backupRoot, entries);
        const untracked = untrackRuntimeState(root);
        const preserved = new Set(entries.map(entry => entry.path));
        for (const relative of untracked) {
          if (!preserved.has(relative)) fs.rmSync(safeRuntimePath(root, relative), {recursive: true, force: true});
        }
        return untracked;
      } finally {
        fs.rmSync(backupRoot, {recursive: true, force: true});
        releaseOnce();
      }
    },
  };
  } catch (error) {
    if (backupRoot && fs.existsSync(backupRoot)) {
      try { restoreEntries(root, backupRoot, entries); } catch {}
      try { fs.rmSync(backupRoot, {recursive: true, force: true}); } catch {}
    }
    releaseOnce();
    throw error;
  }
}
