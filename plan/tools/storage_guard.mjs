import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

export const CACHE_WINDOW_MS = 30 * 60 * 1000;
export const STORAGE_OVER_BUDGET_EXIT = 75;
const SCRIPT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const RECLAIM_HINTS = Object.freeze({
  "retire-worktrees": "Retire only worktrees proven integrated and clean by the lane close guard.",
  "lane-close-sweep": "Use the existing lane close sweep; it preserves dirty and unmerged worktrees.",
  "purge-episode-media": "Purge only declared episode intermediates through the authorized episode close or stale-state sweep.",
  "prune-archives": "Review archive retention and prune only files covered by its retention policy.",
  manual: "Review the largest entries and apply an explicitly authorized retention decision."
});

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function checkoutRootFromScript() {
  return SCRIPT_ROOT;
}

function workspaceRootFromCheckout(checkoutRoot) {
  try {
    const commonDir = execFileSync("git", ["-C", checkoutRoot, "rev-parse", "--git-common-dir"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"], windowsHide: true
    }).trim();
    const resolvedCommonDir = path.resolve(checkoutRoot, commonDir);
    if (path.basename(resolvedCommonDir).toLowerCase() === ".git") return path.dirname(resolvedCommonDir);
  } catch {
    // Fixture trees and source archives may not have Git metadata; their checkout is the root.
  }
  return checkoutRoot;
}

function validateBudget(budget) {
  const reclaimKinds = new Set(Object.keys(RECLAIM_HINTS));
  if (budget?.schemaVersion !== "StorageBudgetV1" || typeof budget.workspaceRoot !== "string" || !budget.workspaceRoot ||
      !Array.isArray(budget.areas) || !Number.isSafeInteger(budget.workspaceTotal) || budget.workspaceTotal < 0) {
    throw new TypeError("storage budget is malformed");
  }
  const ids = new Set();
  for (const area of budget.areas) {
    if (!area || typeof area.id !== "string" || !/^[a-z0-9][a-z0-9-]*$/u.test(area.id) || ids.has(area.id) ||
        typeof area.path !== "string" || !area.path || path.isAbsolute(area.path) ||
        !Number.isSafeInteger(area.budgetBytes) || area.budgetBytes < 0 || !reclaimKinds.has(area.reclaim)) {
      throw new TypeError("storage budget contains an invalid area");
    }
    ids.add(area.id);
  }
}

function permissionError(error) {
  return error?.code === "EACCES" || error?.code === "EPERM";
}

function readStat(target, displayPath, permissionErrors) {
  try {
    return fs.lstatSync(target);
  } catch (error) {
    if (error?.code === "ENOENT" || error?.code === "ENOTDIR") return null;
    if (permissionError(error)) {
      permissionErrors.push({ path: displayPath, code: error.code });
      return null;
    }
    throw error;
  }
}

function measurePath(target, displayPath, permissionErrors) {
  const stat = readStat(target, displayPath, permissionErrors);
  if (!stat || stat.isSymbolicLink()) return 0;
  if (stat.isFile()) return stat.size;
  if (!stat.isDirectory()) return 0;

  let entries;
  try {
    entries = fs.readdirSync(target).sort((left, right) => left.localeCompare(right));
  } catch (error) {
    if (permissionError(error)) {
      permissionErrors.push({ path: displayPath, code: error.code });
      return 0;
    }
    if (error?.code === "ENOENT" || error?.code === "ENOTDIR") return 0;
    throw error;
  }
  let total = 0;
  for (const name of entries) {
    const childPath = path.join(target, name);
    const childDisplayPath = displayPath ? `${displayPath}/${name}` : name;
    total += measurePath(childPath, childDisplayPath, permissionErrors);
  }
  return total;
}

function measureArea(displayPath, areaPath) {
  const permissionErrors = [];
  const stat = readStat(areaPath, displayPath, permissionErrors);
  if (!stat || stat.isSymbolicLink()) return { bytes: 0, topEntries: [], permissionErrors };
  if (stat.isFile()) return { bytes: stat.size, topEntries: [], permissionErrors };
  if (!stat.isDirectory()) return { bytes: 0, topEntries: [], permissionErrors };

  let names;
  try {
    names = fs.readdirSync(areaPath).sort((left, right) => left.localeCompare(right));
  } catch (error) {
    if (permissionError(error)) {
      permissionErrors.push({ path: displayPath, code: error.code });
      return { bytes: 0, topEntries: [], permissionErrors };
    }
    if (error?.code === "ENOENT" || error?.code === "ENOTDIR") return { bytes: 0, topEntries: [], permissionErrors };
    throw error;
  }
  const entries = names.map(name => ({
    path: name,
    bytes: measurePath(path.join(areaPath, name), `${displayPath}/${name}`, permissionErrors)
  }));
  const bytes = entries.reduce((sum, entry) => sum + entry.bytes, 0);
  const topEntries = entries.sort((left, right) => right.bytes - left.bytes || left.path.localeCompare(right.path)).slice(0, 10);
  return { bytes, topEntries, permissionErrors };
}

function freshCachedReport(cachePath, budgetHash, nowMs, maxAgeMs = CACHE_WINDOW_MS) {
  try {
    const stat = fs.lstatSync(cachePath);
    if (!stat.isFile() || stat.isSymbolicLink()) return null;
    const cached = JSON.parse(fs.readFileSync(cachePath, "utf8"));
    const cachedAt = Date.parse(cached.cachedAt);
    if (cached.schemaVersion !== "StorageGuardCacheV1" || cached.budgetSha256 !== budgetHash ||
        !Number.isFinite(cachedAt) || nowMs - cachedAt < 0 || nowMs - cachedAt > maxAgeMs ||
        !cached.report || !Array.isArray(cached.report.areas)) return null;
    return cached.report;
  } catch {
    return null;
  }
}

function writeCache(cachePath, budgetHash, report, nowMs) {
  const cacheDir = path.dirname(cachePath);
  try {
    const stat = fs.lstatSync(cacheDir);
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error("storage cache directory must be a real directory");
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
    fs.mkdirSync(cacheDir, { recursive: true });
  }
  const cache = {
    schemaVersion: "StorageGuardCacheV1",
    budgetSha256: budgetHash,
    cachedAt: new Date(nowMs).toISOString(),
    report
  };
  const temporary = `${cachePath}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(cache)}\n`, { encoding: "utf8", flag: "w" });
  fs.renameSync(temporary, cachePath);
}

// Lane check (2026-10-26): the full walk of the workspace (over a million files) takes longer than any lane may wait, and the
// 60 s cap added on 2026-10-21 killed it every time, so no cache was ever written and the guard silently never ran. A lane now
// reads the last measurement up to LANE_MAX_AGE_MS old and, when it is older than CACHE_WINDOW_MS (or missing), starts one
// detached refresh (single instance via the refresh lock) instead of waiting. A missing report is stated, never shown as PASS.
export const LANE_MAX_AGE_MS = 6 * 60 * 60 * 1000;
export const REFRESH_LOCK_MAX_MS = 2 * 60 * 60 * 1000;

function processAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (error) { return error?.code === "EPERM"; }
}

/** Claim the single refresh slot; a lock from a dead owner or older than REFRESH_LOCK_MAX_MS is replaced. */
export function claimRefreshLock(lockPath, { pid = process.pid, nowMs = Date.now(), isAlive = processAlive } = {}) {
  const body = `${JSON.stringify({ pid, startedAt: new Date(nowMs).toISOString() })}\n`;
  try {
    fs.writeFileSync(lockPath, body, { encoding: "utf8", flag: "wx" });
    return true;
  } catch (error) {
    if (error?.code !== "EEXIST") throw error;
  }
  let held = null;
  try { held = JSON.parse(fs.readFileSync(lockPath, "utf8")); } catch { held = null; }
  const startedAt = Date.parse(held?.startedAt);
  if (held && Number.isFinite(startedAt) && nowMs - startedAt <= REFRESH_LOCK_MAX_MS && isAlive(held.pid)) return false;
  fs.writeFileSync(lockPath, body, { encoding: "utf8", flag: "w" });
  return true;
}

export function releaseRefreshLock(lockPath, pid = process.pid) {
  try {
    if (JSON.parse(fs.readFileSync(lockPath, "utf8")).pid === pid) fs.rmSync(lockPath, { force: true });
  } catch { /* no lock or unreadable: nothing of ours to release */ }
}

/** Non-blocking lane check: last cached report (if young enough) plus at most one background refresh. */
export function laneStorageCheck({ budgetPath, cachePath, lockPath, nowMs = Date.now(), startRefresh, isAlive = processAlive } = {}) {
  if (typeof startRefresh !== "function") throw new TypeError("lane storage check requires startRefresh");
  const budgetHash = sha256(fs.readFileSync(budgetPath));
  const report = freshCachedReport(cachePath, budgetHash, nowMs, LANE_MAX_AGE_MS);
  const measuredAt = Date.parse(report?.measuredAt);
  let refreshStarted = false;
  if (!report || !Number.isFinite(measuredAt) || nowMs - measuredAt > CACHE_WINDOW_MS) {
    if (claimRefreshLock(lockPath, { nowMs, isAlive })) {
      const childPid = startRefresh();
      if (Number.isSafeInteger(childPid)) fs.writeFileSync(lockPath, `${JSON.stringify({ pid: childPid, startedAt: new Date(nowMs).toISOString() })}\n`);
      refreshStarted = true;
    }
  }
  return { report, refreshStarted, ageMs: report ? nowMs - measuredAt : null, exitCode: report?.over ? STORAGE_OVER_BUDGET_EXIT : 0 };
}

export function measureStorage({ root, budgetPath, cachePath, nowMs = Date.now(), reuseCache = true, force = false } = {}) {
  if (typeof root !== "string" || !root.trim() || typeof budgetPath !== "string" || !budgetPath.trim() ||
      typeof cachePath !== "string" || !cachePath.trim()) throw new TypeError("storage guard requires root, budgetPath, and cachePath");
  const absoluteRoot = path.resolve(root);
  const budgetBytes = fs.readFileSync(budgetPath);
  const budget = JSON.parse(budgetBytes.toString("utf8"));
  validateBudget(budget);
  const budgetHash = sha256(budgetBytes);
  if (reuseCache && !force) {
    const cached = freshCachedReport(cachePath, budgetHash, nowMs);
    if (cached) return cached;
  }

  const areas = [];
  const reclaimHints = [];
  let workspaceTotal = 0;
  for (const configured of budget.areas) {
    const areaPath = path.resolve(absoluteRoot, configured.path);
    const measured = measureArea(configured.path.replaceAll("\\", "/"), areaPath);
    const { bytes, topEntries, permissionErrors } = measured;
    const over = bytes > configured.budgetBytes;
    workspaceTotal += bytes;
    areas.push({
      id: configured.id,
      bytes,
      budgetBytes: configured.budgetBytes,
      over,
      topEntries,
      permissionErrors: { count: permissionErrors.length, paths: permissionErrors }
    });
    if (over) reclaimHints.push({ id: configured.id, reclaim: configured.reclaim, hint: RECLAIM_HINTS[configured.reclaim] });
  }
  const totalOver = workspaceTotal > budget.workspaceTotal;
  const report = {
    measuredAt: new Date(nowMs).toISOString(),
    areas,
    workspaceTotal,
    over: totalOver || areas.some(area => area.over),
    reclaimHints
  };
  if (totalOver) reclaimHints.push({
    id: "workspaceTotal",
    reclaim: "manual",
    hint: "Review the largest measured areas and follow each area's reclaim policy before changing stored files."
  });
  if (reuseCache) writeCache(cachePath, budgetHash, report, nowMs);
  return report;
}

export function runStorageGuard({ root, budgetPath, cachePath, check = false, nowMs = Date.now(), reuseCache = true } = {}) {
  const report = measureStorage({ root, budgetPath, cachePath, nowMs, reuseCache });
  return { report, exitCode: check && report.over ? STORAGE_OVER_BUDGET_EXIT : 0 };
}

function parseArgs(args) {
  const flags = new Set(args);
  for (const arg of flags) if (!["--check", "--json", "--lane", "--refresh"].includes(arg)) throw new Error(`unknown argument: ${arg}`);
  if (flags.size !== args.length) throw new Error("duplicate storage guard argument");
  if (flags.has("--lane") && flags.has("--refresh")) throw new Error("--lane and --refresh are exclusive");
  return { check: flags.has("--check"), json: flags.has("--json"), lane: flags.has("--lane"), refresh: flags.has("--refresh") };
}

function printReport(report, json, workspaceTotalBudget) {
  if (json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    const gib = value => (value / (1024 ** 3)).toFixed(2);
    process.stdout.write("area\tbytes\tbudgetBytes\tGiB\tbudgetGiB\tover\n");
    for (const area of report.areas) process.stdout.write(`${area.id}\t${area.bytes}\t${area.budgetBytes}\t${gib(area.bytes)}\t${gib(area.budgetBytes)}\t${area.over}\n`);
    process.stdout.write(`workspaceTotal\t${report.workspaceTotal}\t${workspaceTotalBudget}\t${gib(report.workspaceTotal)}\t${gib(workspaceTotalBudget)}\t${report.over}\n`);
  }
  for (const hint of report.reclaimHints) process.stderr.write(`storage reclaim hint [${hint.id}]: ${hint.hint}\n`);
}

function main() {
  try {
    const options = parseArgs(process.argv.slice(2));
    const checkoutRoot = checkoutRootFromScript();
    const budgetPath = path.join(checkoutRoot, "build", "config", "storage_budget.json");
    const cachePath = path.join(checkoutRoot, ".tmp", "storage_guard.json");
    const lockPath = path.join(checkoutRoot, ".tmp", "storage_guard.refresh.lock");
    const budget = JSON.parse(fs.readFileSync(budgetPath, "utf8"));
    if (options.lane) {
      const lane = laneStorageCheck({ budgetPath, cachePath, lockPath, startRefresh: () => {
        const child = spawn(process.execPath, [fileURLToPath(import.meta.url), "--refresh"], { detached: true, stdio: "ignore", windowsHide: true, shell: false });
        child.unref();
        return child.pid;
      } });
      if (lane.refreshStarted) process.stderr.write("storage guard: background refresh started\n");
      if (!lane.report) {
        process.stderr.write(`storage guard: NO MEASUREMENT younger than ${LANE_MAX_AGE_MS / 3600000} h; storage state unknown until the refresh finishes\n`);
        process.exitCode = 0;
        return;
      }
      process.stderr.write(`storage guard: measurement from ${lane.report.measuredAt} (${Math.round(lane.ageMs / 60000)} min old)\n`);
      printReport(lane.report, options.json, budget.workspaceTotal);
      process.exitCode = lane.exitCode;
      return;
    }
    if (options.refresh) {
      try {
        measureStorage({ root: workspaceRootFromCheckout(checkoutRoot), budgetPath, cachePath, force: true });
      } finally {
        releaseRefreshLock(lockPath);
      }
      return;
    }
    const result = runStorageGuard({
      root: workspaceRootFromCheckout(checkoutRoot),
      budgetPath,
      cachePath,
      check: options.check
    });
    printReport(result.report, options.json, budget.workspaceTotal);
    process.exitCode = result.exitCode;
  } catch (error) {
    process.stderr.write(`storage guard failed: ${error.message}\n`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
