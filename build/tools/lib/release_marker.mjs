import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";

export const RELEASE_MARKER_PATH = "engine-release-in-progress.json";

export function releaseMarkerPath(root = process.cwd()) {
  const result = spawnSync("git", ["rev-parse", "--git-common-dir"], {cwd: root, encoding: "utf8", windowsHide: true, shell: false});
  if (result.error) throw new Error(`cannot resolve shared Git directory for release coordination: ${result.error.message}`);
  if (result.status !== 0) return path.join(root, "build/runtime", RELEASE_MARKER_PATH);
  return path.join(path.resolve(root, String(result.stdout || "").trim()), RELEASE_MARKER_PATH);
}

function pidIsAlive(pid) {
  try { process.kill(pid, 0); return true; }
  catch (error) { return error?.code === "EPERM"; }
}

// A ship that is stopped (TaskStop / Ctrl-C) can leave its engine_release child alive, holding the marker and
// running against a checkout the next ship rewrites (2026-09-28: a stopped ship's orphan refused the next release).
// ship_release.sh exports its own PID; a release whose ship parent is dead is an orphan and is stopped after
// its command line is verified to be engine_release.mjs (never a PID-reused stranger).
export const RELEASE_PARENT_ENV = "TQP_SHIP_PARENT_PID";
function commandLineOf(pid) {
  if (process.platform === "win32") {
    const result = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `(Get-CimInstance Win32_Process -Filter "ProcessId=${Number(pid)}").CommandLine`], {encoding: "utf8", windowsHide: true, shell: false});
    return result.status === 0 ? String(result.stdout || "").trim() : "";
  }
  try { return fs.readFileSync(`/proc/${Number(pid)}/cmdline`, "utf8").replaceAll(String.fromCharCode(0), " "); } catch { return ""; }
}
export function stopOrphanedRelease(pid, {commandLine = commandLineOf} = {}) {
  if (!/engine_release\.mjs/.test(commandLine(pid))) return false;
  if (process.platform === "win32") return spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], {windowsHide: true, shell: false}).status === 0;
  try { process.kill(pid, "SIGTERM"); return true; } catch { return false; }
}

export function releaseMarkerStatus(root = process.cwd(), {stopOrphan = stopOrphanedRelease} = {}) {
  const file = releaseMarkerPath(root);
  let raw;
  try { raw = fs.readFileSync(file, "utf8"); }
  catch (error) { if (error?.code === "ENOENT") return {active: false, file}; throw error; }

  let marker;
  try { marker = JSON.parse(raw); }
  catch { return {active: true, malformed: true, file}; }
  if (marker?.schemaVersion !== 1 || !Number.isSafeInteger(marker.pid) || marker.pid < 1 || typeof marker.markerId !== "string") {
    return {active: true, malformed: true, file};
  }
  if (pidIsAlive(marker.pid)) {
    const orphaned = Number.isSafeInteger(marker.parentPid) && marker.parentPid > 0 && !pidIsAlive(marker.parentPid);
    if (!orphaned || !stopOrphan(marker.pid)) return {active: true, marker, file};
    try { if (fs.readFileSync(file, "utf8") === raw) fs.rmSync(file, {force: true}); } catch (error) { if (error?.code !== "ENOENT") throw error; }
    return {active: false, stale: true, orphaned: true, marker, file};
  }

  try {
    if (fs.readFileSync(file, "utf8") === raw) fs.rmSync(file, {force: true});
  } catch (error) { if (error?.code !== "ENOENT") throw error; }
  return {active: false, stale: true, marker, file};
}

export function beginReleaseMarker(root = process.cwd(), now = new Date()) {
  const file = releaseMarkerPath(root);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const status = releaseMarkerStatus(root);
    if (status.active) throw new Error(`engine release already in progress${status.malformed ? " (marker is malformed)" : ` (pid ${status.marker.pid})`}`);
    const parentPid = Number(process.env[RELEASE_PARENT_ENV]) || null;
    const marker = {schemaVersion: 1, pid: process.pid, markerId: crypto.randomUUID(), startedAt: now.toISOString(), ...(parentPid ? {parentPid} : {})};
    let descriptor;
    try { descriptor = fs.openSync(file, "wx"); }
    catch (error) { if (error?.code === "EEXIST") continue; throw error; }
    try {
      fs.writeFileSync(descriptor, `${JSON.stringify(marker, null, 2)}\n`, "utf8");
      fs.fsyncSync(descriptor);
      return marker;
    } finally { fs.closeSync(descriptor); }
  }
  throw new Error("could not acquire engine release marker after stale-marker reconciliation");
}

export function endReleaseMarker(root = process.cwd(), marker) {
  if (!marker?.markerId) return false;
  const file = releaseMarkerPath(root);
  try {
    const current = JSON.parse(fs.readFileSync(file, "utf8"));
    if (current?.markerId !== marker.markerId || current?.pid !== process.pid) return false;
    fs.rmSync(file, {force: true});
    return true;
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    throw error;
  }
}

// The owning release exports its marker id to its own child suites (RELEASE_OWNER_ENV). Those children are
// the release's work and keep full concurrency; only OTHER test runs (lanes) are throttled. Without this the
// release throttled its own all-suite to serial and hit the 60-minute suite cap (2026-09-28).
export const RELEASE_OWNER_ENV = "TQP_RELEASE_MARKER_ID";
export function releaseAwareConcurrency(root, requested, env = process.env) {
  const concurrency = Math.max(1, Math.floor(Number(requested) || 1));
  const status = releaseMarkerStatus(root);
  if (!status.active) return concurrency;
  if (status.marker?.markerId && env?.[RELEASE_OWNER_ENV] === status.marker.markerId) return concurrency;
  return 1;
}
