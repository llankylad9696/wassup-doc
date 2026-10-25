import fs from "node:fs";
import path from "node:path";
import {statusEntries} from "./lib/channel_runtime_state.mjs";
import {loadEngineTreePolicy} from "./lib/engine_tree.mjs";
import {requireActiveBuildDelegation} from "./lib/build_delegation.mjs";
import {inspectAutopilotStop} from "./lib/autopilot_drain.mjs";
import {fileURLToPath} from "node:url";
import crypto from "node:crypto";

export const SHIP_PREFLIGHT_MAX_JSON_BYTES = 400 * 1024 * 1024;
const ADOPT_READ_JSON = /^(?:build\/[^/]+\.json|build\/runtime\/[^/]+\.json|production\/jobs\/[^/]+\/job\.json)$/;

// Only the locations ADOPT_READ_JSON can match are listed (build/*.json, build/runtime/*.json, production/jobs/*/job.json).
// The full-tree walk stat'ed 1,074,205 channel JSON files (EP001 run and check caches) per ship to parse ~100 (ship f-1,
// 2026-10-25: preflight 485 s vs a 70 s baseline); nothing read the other rows.
function channelJsonFiles(root) {
  const files = [];
  // W586: the autopilot keeps rewriting run state while preflight walks it (ship 129 2026-10-15 failed on an
  // alignment_binding.json that an engine rebind archived mid-walk). A path that vanishes during the walk is skipped.
  const entries = directory => { try { return fs.readdirSync(directory, {withFileTypes: true}); } catch (error) { if (error?.code === "ENOENT" || error?.code === "ENOTDIR") return []; throw error; } };
  for (const directory of [path.join(root, "build"), path.join(root, "build", "runtime")]) {
    for (const entry of entries(directory)) if (entry.isFile() && entry.name.toLowerCase().endsWith(".json")) files.push(path.join(directory, entry.name));
  }
  const jobs = path.join(root, "production", "jobs");
  for (const entry of entries(jobs)) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    const job = path.join(jobs, entry.name, "job.json");
    try { if (fs.lstatSync(job).isFile()) files.push(job); } catch (error) { if (error?.code !== "ENOENT") throw error; }
  }
  return files.sort();
}

export function verifyChannelJsonWalk(channel, cacheFile, maxJsonBytes = SHIP_PREFLIGHT_MAX_JSON_BYTES) {
  const jsonFiles = channelJsonFiles(channel);
  let cached = {}, verified = {};
  try { const body = JSON.parse(fs.readFileSync(cacheFile, "utf8")); if (body.schemaVersion === 1 && body.channel === channel && body.maxJsonBytes === maxJsonBytes) cached = body.files || {}; } catch {}
  let parsed = 0, reused = 0;
  const identity = crypto.createHash("sha256");
  for (const file of jsonFiles) {
    const relative = path.relative(channel, file).replaceAll("\\", "/");
    let stat; try { stat = fs.statSync(file); } catch (error) { if (error?.code === "ENOENT") continue; throw error; }
    const {size, mtimeMs} = stat;
    identity.update(`${relative}\0${size}\0${mtimeMs}\n`);
    if (size >= maxJsonBytes) throw new Error(`channel JSON exceeds safe size limit (${size} bytes; limit ${maxJsonBytes}): ${relative}`);
    // Parse only the state sync/adopt/the supervisor load; episode media under build/runtime/episode-media
    // can carry provider bytes with a .json name (a JPEG blocked the 2026-10-02 ship).
    if (!ADOPT_READ_JSON.test(relative)) continue;
    verified[relative] = {size, mtimeMs};
    if (cached[relative]?.size === size && cached[relative]?.mtimeMs === mtimeMs) { reused++; continue; }
    try { JSON.parse(fs.readFileSync(file, "utf8")); parsed++; }
    catch (error) { if (error?.code === "ENOENT") { delete verified[relative]; continue; } throw new Error(`channel JSON is unreadable: ${relative}: ${error.message}`); }
  }

  return {jsonFilesChecked: jsonFiles.length, parsed, reused, identitySha256: identity.digest("hex"), commit() {
    fs.mkdirSync(path.dirname(cacheFile), {recursive: true});
    const temporary = `${cacheFile}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify({schemaVersion: 1, channel, maxJsonBytes, files: verified}));
    fs.renameSync(temporary, cacheFile);
  }};
}

export function runShipPreflight({engineRoot, channelRoot, episode = null, maxJsonBytes = SHIP_PREFLIGHT_MAX_JSON_BYTES}) {
  const engine = path.resolve(engineRoot), channel = path.resolve(channelRoot);
  if (!fs.statSync(channel).isDirectory()) throw new Error(`channel directory does not exist: ${channel}`);
  const incomingRuntimePatterns = loadEngineTreePolicy(engine).runtimeStatePaths;
  const dirty = statusEntries(channel, {incomingRuntimePatterns}).filter(item => !item.runtime).map(item => item.path);
  if (dirty.length)
    throw new Error(`channel tree has dirty channel-owned/engine files; commit or review before syncing: ${[...new Set(dirty)].join(", ")}`);
  const cacheFile = path.join(engine, ".tmp", `ship_preflight_walk-${crypto.createHash("sha256").update(channel).digest("hex").slice(0, 16)}.json`);
  const walk = verifyChannelJsonWalk(channel, cacheFile, maxJsonBytes);
  try { requireActiveBuildDelegation(channel, "agent", {capability: "protected-gate-repin", episode}); }
  catch (error) { throw new Error(`adopt-release authority unavailable: ${error.message}`); }

  const stop = inspectAutopilotStop(channel);
  if (!stop.feasible) throw new Error(stop.reason);
  walk.commit();
  return {status: "ready", channelRoot: channel, jsonFilesChecked: walk.jsonFilesChecked, parsed: walk.parsed, reused: walk.reused, identitySha256: walk.identitySha256, supervisorPid: stop.supervisorPid};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const value = flag => { const index = args.indexOf(flag); return index >= 0 ? args[index + 1] : null; };
  try {
    const result = runShipPreflight({engineRoot: value("--engine-root"), channelRoot: value("--channel-root"), episode: value("--episode")});
    console.log(`SHIP_PREFLIGHT_REUSE parsed=${result.parsed} reused=${result.reused}`);
    if (result.parsed === 0) console.log(`SHIP_PHASE_REUSED preflight ${result.identitySha256}`);
    console.log(`ship preflight: READY (${result.jsonFilesChecked} channel JSON files checked)`);
  } catch (error) {
    console.error(`ship preflight: FAILED: ${error.message}`);
    process.exitCode = 1;
  }
}
