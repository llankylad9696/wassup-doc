#!/usr/bin/env node
// W590: the autopilot watcher appends to build/runtime/autopilot_watch.{stdout,stderr}.log forever (EP001 stdout reached 189 MB
// by 2026-10-15). Every starter (ship_release.sh start_autopilot, autopilot_autostart.ps1) rotates before it opens the logs:
// a log over --max-mb is renamed with a timestamp and only the newest --keep rotated copies per stream are kept. Only this
// tool's own rotated file names in that one directory are ever removed; links are never followed. A log held open by a live
// watcher cannot be renamed on Windows; that is reported and left alone (the next start rotates it).
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";

const STREAMS = ["stdout", "stderr"];
const ROTATED = /^autopilot_watch\.(stdout|stderr)\.(\d{8}T\d{6}Z)\.log$/;
const stamp = now => new Date(now).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");

export function rotateAutopilotLogs({channel, maxBytes = 64 * 1024 * 1024, keep = 3, now = Date.now()} = {}) {
  if (typeof channel !== "string" || !channel) throw new Error("rotateAutopilotLogs needs --channel");
  const dir = path.join(path.resolve(channel), "build", "runtime");
  const result = {rotated: [], kept: [], removed: [], busy: []};
  if (!fs.existsSync(dir) || !fs.lstatSync(dir).isDirectory()) return result;
  for (const stream of STREAMS) {
    const live = path.join(dir, `autopilot_watch.${stream}.log`);
    let stat = null;
    try { stat = fs.lstatSync(live); } catch (error) { if (error.code !== "ENOENT") throw error; }
    if (stat?.isFile() && stat.size > maxBytes) {
      const target = path.join(dir, `autopilot_watch.${stream}.${stamp(now)}.log`);
      try { fs.renameSync(live, target); result.rotated.push(path.basename(target)); }
      catch (error) { if (["EBUSY", "EPERM", "EACCES"].includes(error.code)) result.busy.push(path.basename(live)); else throw error; }
    }
    const copies = fs.readdirSync(dir).filter(name => ROTATED.exec(name)?.[1] === stream).sort().reverse();
    for (const [index, name] of copies.entries()) {
      const file = path.join(dir, name);
      if (index < keep) { result.kept.push(name); continue; }
      if (!fs.lstatSync(file).isFile()) continue;   // never follow or remove a link or directory
      fs.unlinkSync(file); result.removed.push(name);
    }
  }
  return result;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2), value = name => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : undefined; };
  const maxMb = Number(value("--max-mb") ?? 64), keep = Number(value("--keep") ?? 3);
  if (!Number.isFinite(maxMb) || maxMb <= 0 || !Number.isSafeInteger(keep) || keep < 0) { console.error("usage: rotate_autopilot_logs.mjs --channel <dir> [--max-mb 64] [--keep 3]"); process.exit(2); }
  const result = rotateAutopilotLogs({channel: value("--channel"), maxBytes: maxMb * 1024 * 1024, keep});
  console.log(`AUTOPILOT_LOG_ROTATION rotated=${result.rotated.length} removed=${result.removed.length} busy=${result.busy.join(",") || "none"}`);
}
