import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {removeTempDirSafe} from "./lib/test_temp.mjs";

const inside = (root, target) => {
  const relative = path.relative(root, target);
  return relative && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
};
const live = pid => {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === "EPERM"; }
};
function treeBytes(target) {
  const stat = fs.lstatSync(target);
  if (!stat.isDirectory() || stat.isSymbolicLink()) return stat.size;
  return fs.readdirSync(target).reduce((sum, name) => sum + treeBytes(path.join(target, name)), 0);
}
function ownerPid(dir) {
  for (const name of [".owner-pid", ".child-pid", "owner.pid"]) {
    try { const marker = path.join(dir, name); if (fs.lstatSync(marker).isSymbolicLink()) return -1; const pid = Number(fs.readFileSync(marker, "utf8").trim()); if (!Number.isSafeInteger(pid) || pid <= 0) return -1; if (live(pid)) return pid; }
    catch (error) { if (error.code !== "ENOENT") throw error; }
  }
  return null;
}
function hasLiveOwner(dir) {
  if (ownerPid(dir)) return true;
  for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
    if (entry.isDirectory() && !entry.isSymbolicLink() && hasLiveOwner(path.join(dir, entry.name))) return true;
  }
  return false;
}
export function sweepRepoTemp(root, {beforeMs = Date.now()} = {}) {
  const repo = fs.realpathSync(root), temp = path.join(repo, ".tmp");
  if (!fs.existsSync(temp)) return {removed: 0, bytes: 0};
  if (fs.lstatSync(temp).isSymbolicLink() || !inside(repo, fs.realpathSync(temp))) throw new Error("TEMP_CLEANUP_FAILED .tmp is a link or escapes repo");
  let removed = 0, bytes = 0;
  const removeOld = dir => {
    const stat = fs.lstatSync(dir);
    if (!stat.isDirectory() || stat.isSymbolicLink() || stat.mtimeMs >= beforeMs || hasLiveOwner(dir)) return;
    const size = treeBytes(dir);
    try { removeTempDirSafe(dir, {allowedRoot: repo}); }
    catch (error) { throw new Error(`TEMP_CLEANUP_FAILED ${dir} ${error.message}`); }
    removed++; bytes += size;
  };
  for (const name of fs.readdirSync(temp)) {
    if (name === "rehearsal") continue;
    const target = path.join(temp, name);
    if (name === "t" && fs.lstatSync(target).isDirectory() && !fs.lstatSync(target).isSymbolicLink()) {
      for (const run of fs.readdirSync(target)) removeOld(path.join(target, run));
    } else removeOld(target);
  }
  return {removed, bytes};
}
function largestDirectories(root, count = 5) {
  const candidates = [];
  for (const entry of fs.readdirSync(root, {withFileTypes: true})) {
    if (!entry.isDirectory() || entry.isSymbolicLink() || entry.name === ".git") continue;
    const absolute = path.join(root, entry.name);
    candidates.push({path: entry.name, bytes: treeBytes(absolute)});
    if (entry.name === ".worktrees" || entry.name === ".tmp") {
      for (const child of fs.readdirSync(absolute, {withFileTypes: true})) {
        if (child.isDirectory() && !child.isSymbolicLink()) candidates.push({path: `${entry.name}/${child.name}`, bytes: treeBytes(path.join(absolute, child.name))});
      }
    }
  }
  return candidates.sort((a, b) => b.bytes - a.bytes).slice(0, count);
}
export function preflightDiskBudget(root, {releaseRoot = null, floorBytes = null, freeSpace = null, beforeMs = Date.now(), closeLanes = true} = {}) {
  const repo = fs.realpathSync(root);
  const config = JSON.parse(fs.readFileSync(path.join(repo, "build/config/disk_budget.json"), "utf8"));
  // Ship/repo temp floor; the production media reserve (hardFloorBytes) is a separate policy.
  const floor = floorBytes ?? config.repoTempFloorBytes;
  if (!Number.isSafeInteger(floor) || floor < 0) throw new Error("disk budget floor is invalid");
  const available = () => freeSpace ? freeSpace() : fs.statfsSync(repo).bavail * fs.statfsSync(repo).bsize;
  let free = available(), sweep = {removed: 0, bytes: 0}, laneError = null;
  if (free < floor) {
    for (const target of [repo, releaseRoot].filter(Boolean)) {
      const real = fs.realpathSync(target);
      if (real !== repo && !inside(repo, real)) throw new Error(`TEMP_CLEANUP_FAILED release worktree outside repo: ${target}`);
      const result = sweepRepoTemp(real, {beforeMs});
      sweep.removed += result.removed; sweep.bytes += result.bytes;
    }
    if (closeLanes) {
      const result = spawnSync("bash", [path.join(repo, "plan/tools/lane_close.sh"), "--sweep"], {cwd: repo, encoding: "utf8", shell: false});
      if (result.status !== 0) laneError = `TEMP_CLEANUP_FAILED lane sweep: ${result.stderr || result.stdout || result.error?.message}`;
    }
    free = available();
  }
  if (free < floor) throw new Error(`DISK_BUDGET_LOW free=${free} floor=${floor} largest=${JSON.stringify(largestDirectories(repo))}${laneError ? ` cleanup=${laneError}` : ""}`);
  if (laneError) throw new Error(laneError);
  return {free, floor, ...sweep};
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2), value = flag => args[args.indexOf(flag) + 1];
  try {
    const root = value("--root");
    if (!root) throw new Error("--root required");
    if (args.includes("--sweep")) {
      const result = sweepRepoTemp(root, {beforeMs: Number(value("--before-ms")) || Date.now()});
      console.log(`PRESHIP_TEMP_SWEEP removed=${result.removed} bytes=${result.bytes}`);
    } else {
      const result = preflightDiskBudget(root, {releaseRoot: args.includes("--release-root") ? value("--release-root") : null});
      console.log(`SHIP_DISK_BUDGET free=${result.free} floor=${result.floor} removed=${result.removed} bytes=${result.bytes}`);
    }
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
