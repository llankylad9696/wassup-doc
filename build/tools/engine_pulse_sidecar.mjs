#!/usr/bin/env node
// W765 collection (director 2026-10-26): the autopilot launches stages with spawnSync, so the watch loop is blocked for a whole
// stage (P05 runs up to 4 h) and a pulse tick after each watch pass would only see between-stage state, missing the mid-stage
// faults W727 exists to catch. The watcher therefore starts this sidecar detached: it ticks the engine pulse on its own clock,
// exits when the watcher process is gone, and one instance runs per channel (a lock whose owner is dead is replaced).
import fs from "node:fs";
import path from "node:path";
import {pathToFileURL} from "node:url";
import {loadEnginePulsePolicy, runEnginePulseTick} from "./lib/engine_pulse.mjs";

export const PULSE_SIDECAR_LOCK = "build/runtime/pulse/sidecar.json";
const alive = pid => { try { process.kill(Number(pid), 0); return true; } catch (error) { return error?.code === "EPERM"; } };

/** Claim the per-channel sidecar lock; false when a live sidecar already owns it. */
export function claimSidecarLock(root, {pid = process.pid, parentPid, isAlive = alive, now = new Date()} = {}) {
  const file = path.join(root, PULSE_SIDECAR_LOCK);
  try { const owner = JSON.parse(fs.readFileSync(file, "utf8")); if (owner?.pid && owner.pid !== pid && isAlive(owner.pid)) return false; } catch {}
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temporary = `${file}.${pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify({schemaVersion: 1, pid, parentPid: Number(parentPid) || null, startedAt: now.toISOString()}));
  fs.renameSync(temporary, file);
  return true;
}

export function releaseSidecarLock(root, pid = process.pid) {
  const file = path.join(root, PULSE_SIDECAR_LOCK);
  try { if (JSON.parse(fs.readFileSync(file, "utf8"))?.pid === pid) fs.rmSync(file, {force: true}); } catch {}
}

/** Tick until the parent is gone (or `ticks` is reached). The interval comes from the pulse policy (probes.tick.intervalSeconds). */
export async function runPulseSidecar({root, parentPid, ticks = Infinity, isAlive = alive, tick = runEnginePulseTick,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), policy = loadEnginePulsePolicy()} = {}) {
  const intervalMs = Number(policy?.probes?.tick?.intervalSeconds) * 1000;
  if (!(intervalMs > 0)) throw Object.assign(new Error("engine pulse policy probes.tick.intervalSeconds is missing"), {code: "PULSE_POLICY_INVALID"});
  let count = 0;
  while (count < ticks && (!parentPid || isAlive(parentPid))) {
    try { tick({root, policy}); } catch (error) { console.warn(`ENGINE_PULSE sidecar tick failed: ${String(error?.message || error).slice(0, 300)}`); }
    count++;
    if (count < ticks) await sleep(intervalMs);
  }
  return count;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const value = name => { const index = process.argv.indexOf(name); return index > 0 ? process.argv[index + 1] : null; };
  const root = path.resolve(value("--root") || process.cwd()), parentPid = value("--parent-pid");
  if (!claimSidecarLock(root, {parentPid})) process.exit(0);
  process.on("exit", () => releaseSidecarLock(root));
  await runPulseSidecar({root, parentPid});
}
