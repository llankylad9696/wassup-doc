import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {loadEngineTreePolicy, isRuntimeStatePath} from "./engine_tree.mjs";

function git(root, args, options = {}) {
  const result = spawnSync("git", args, {cwd: root, encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 32 * 1024 * 1024, ...options});
  if (result.error || result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.error?.message || String(result.stderr || result.stdout || result.status).trim()}`);
  return result;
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
  const lines = existing.split(/\r?\n/);
  const missing = runtimeIgnorePatterns(root).filter(pattern => !lines.includes(pattern));
  if (!missing.length) return file;
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const separator = existing && !existing.endsWith("\n") ? "\n" : "";
  fs.appendFileSync(file, `${separator}\n# Channel runtime state: local and hash-bound, never merged from the engine.\n${missing.join("\n")}\n`, "utf8");
  return file;
}

export function statusEntries(root = process.cwd()) {
  const raw = String(git(root, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]).stdout);
  const fields = raw.split("\0").filter(Boolean);
  const result = [];
  for (let index = 0; index < fields.length; index += 1) {
    const record = fields[index];
    if (record.length < 4) continue;
    const status = record.slice(0, 2);
    const relative = record.slice(3).replaceAll("\\", "/");
    result.push({status, path: relative, runtime: isRuntimeStatePath(relative, root)});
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

export function untrackRuntimeState(root = process.cwd()) {
  const tracked = String(git(root, ["ls-files", "-z"]).stdout).split("\0").filter(Boolean)
    .map(relative => relative.replaceAll("\\", "/"))
    .filter(relative => isRuntimeStatePath(relative, root));
  for (const relative of tracked) git(root, ["update-index", "--force-remove", "--", relative]);
  ensureRuntimeIgnored(root);
  return tracked;
}

function copyEntry(root, backupRoot, relative) {
  const source = path.resolve(root, relative);
  const target = path.resolve(backupRoot, relative);
  if (!(source === root || source.startsWith(`${path.resolve(root)}${path.sep}`))) throw new Error(`runtime state path escaped worktree: ${relative}`);
  const present = fs.existsSync(source);
  if (present) {
    fs.mkdirSync(path.dirname(target), {recursive: true});
    fs.cpSync(source, target, {recursive: true, preserveTimestamps: true, dereference: false, force: true});
  }
  return {path: relative, present};
}

function restoreEntries(root, backupRoot, entries) {
  for (const entry of entries) {
    const target = path.resolve(root, entry.path);
    if (!(target === path.resolve(root) || target.startsWith(`${path.resolve(root)}${path.sep}`))) throw new Error(`runtime state restore path escaped worktree: ${entry.path}`);
    if (!entry.present) {
      fs.rmSync(target, {recursive: true, force: true});
      continue;
    }
    const source = path.resolve(backupRoot, entry.path);
    fs.rmSync(target, {recursive: true, force: true});
    fs.mkdirSync(path.dirname(target), {recursive: true});
    fs.cpSync(source, target, {recursive: true, preserveTimestamps: true, dereference: false, force: true});
  }
}

export function quiesceRuntimeState(root = process.cwd(), {incomingRef = null} = {}) {
  const initialStatus = statusEntries(root);
  const dirtyNonRuntime = initialStatus.filter(item => !item.runtime).map(item => item.path);
  if (dirtyNonRuntime.length) throw new Error(`channel tree has dirty channel-owned or engine files: ${[...new Set(dirtyNonRuntime)].join(", ")}`);
  const trackedInIndex = String(git(root, ["ls-files", "-z"]).stdout).split("\0").filter(Boolean)
    .map(relative => relative.replaceAll("\\", "/"))
    .filter(relative => isRuntimeStatePath(relative, root));
  const trackedAtHead = String(git(root, ["ls-tree", "-r", "-z", "--name-only", "HEAD"]).stdout).split("\0").filter(Boolean)
    .map(relative => relative.replaceAll("\\", "/"))
    .filter(relative => isRuntimeStatePath(relative, root));
  const tracked = [...new Set([...trackedInIndex, ...trackedAtHead])];
  const runtimeRoots = loadEngineTreePolicy(root).runtimeStatePaths.map(pattern => String(pattern).replaceAll("\\", "/").replace(/\/\*\*$/, "").replace(/\/\*$/, ""));
  const ignoredUntracked = String(git(root, ["ls-files", "--others", "--ignored", "--exclude-standard", "-z", "--", ...runtimeRoots]).stdout).split("\0").filter(Boolean)
    .map(relative => relative.replaceAll("\\", "/"))
    .filter(relative => isRuntimeStatePath(relative, root));
  const incomingRuntime = incomingRef
    ? String(git(root, ["ls-tree", "-r", "-z", "--name-only", incomingRef]).stdout).split("\0").filter(Boolean)
      .map(relative => relative.replaceAll("\\", "/")).filter(relative => isRuntimeStatePath(relative, root))
    : null;
  const overlapsIncoming = relative => !incomingRuntime || incomingRuntime.some(candidate => pathTreesOverlap(relative, candidate));
  const changedUntracked = [...new Set([
    ...initialStatus.filter(item => item.runtime).map(item => item.path),
    ...ignoredUntracked,
  ].filter(relative => !tracked.includes(relative) && overlapsIncoming(relative)))];
  const all = [...new Set([...tracked, ...changedUntracked])].sort((a, b) => a.localeCompare(b));
  const backupRoot = fs.mkdtempSync(path.join(os.tmpdir(), "channel-runtime-state-"));
  const entries = all.map(relative => copyEntry(root, backupRoot, relative));
  try {
    for (const relative of tracked) git(root, ["restore", "--source=HEAD", "--staged", "--worktree", "--", relative]);
    for (const relative of changedUntracked) fs.rmSync(path.resolve(root, relative), {recursive: true, force: true});
  } catch (error) {
    restoreEntries(root, backupRoot, entries);
    fs.rmSync(backupRoot, {recursive: true, force: true});
    throw error;
  }
  return {
    backupRoot,
    entries,
    tracked,
    changedUntracked,
    restore() {
      restoreEntries(root, backupRoot, entries);
      fs.rmSync(backupRoot, {recursive: true, force: true});
    },
    finish() {
      restoreEntries(root, backupRoot, entries);
      const untracked = untrackRuntimeState(root);
      const preserved = new Set(entries.map(entry => entry.path));
      for (const relative of untracked) {
        if (!preserved.has(relative)) fs.rmSync(path.resolve(root, relative), {recursive: true, force: true});
      }
      fs.rmSync(backupRoot, {recursive: true, force: true});
      return untracked;
    },
  };
}
