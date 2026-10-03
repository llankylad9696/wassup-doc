import fs from "node:fs";
import path from "node:path";
import {statusEntries} from "./lib/channel_runtime_state.mjs";
import {loadEngineTreePolicy} from "./lib/engine_tree.mjs";
import {requireActiveBuildDelegation} from "./lib/build_delegation.mjs";
import {inspectAutopilotStop} from "./lib/autopilot_drain.mjs";
import {fileURLToPath} from "node:url";

export const SHIP_PREFLIGHT_MAX_JSON_BYTES = 400 * 1024 * 1024;
const ADOPT_READ_JSON = /^(?:build\/[^/]+\.json|build\/runtime\/[^/]+\.json|production\/jobs\/[^/]+\/job\.json)$/;

function channelJsonFiles(root) {
  const files = [];
  const visit = directory => {
    for (const entry of fs.readdirSync(directory, {withFileTypes: true})) {
      if (entry.isSymbolicLink() || entry.name === ".git" || entry.name === "node_modules") continue;
      // Sealed invocation-ledger segments are hash-chained archives; sync, adopt and the supervisor never load them.
      if (entry.isDirectory() && entry.name === "tool_invocation_log.segments") continue;
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(absolute);
      else if (entry.isFile() && entry.name.toLowerCase().endsWith(".json")) files.push(absolute);
    }
  };
  visit(root);
  return files.sort();
}

export function runShipPreflight({engineRoot, channelRoot, episode = null, maxJsonBytes = SHIP_PREFLIGHT_MAX_JSON_BYTES}) {
  const engine = path.resolve(engineRoot), channel = path.resolve(channelRoot);
  if (!fs.statSync(channel).isDirectory()) throw new Error(`channel directory does not exist: ${channel}`);

  const incomingRuntimePatterns = loadEngineTreePolicy(engine).runtimeStatePaths;
  const dirty = statusEntries(channel, {incomingRuntimePatterns}).filter(item => !item.runtime).map(item => item.path);
  if (dirty.length)
    throw new Error(`channel tree has dirty channel-owned/engine files; commit or review before syncing: ${[...new Set(dirty)].join(", ")}`);

  const jsonFiles = channelJsonFiles(channel);
  for (const file of jsonFiles) {
    const relative = path.relative(channel, file).replaceAll("\\", "/");
    const size = fs.statSync(file).size;
    if (size >= maxJsonBytes) throw new Error(`channel JSON exceeds safe size limit (${size} bytes; limit ${maxJsonBytes}): ${relative}`);
    // Parse only the state sync/adopt/the supervisor load; episode media under build/runtime/episode-media
    // can carry provider bytes with a .json name (a JPEG blocked the 2026-10-02 ship).
    if (!ADOPT_READ_JSON.test(relative)) continue;
    try { JSON.parse(fs.readFileSync(file, "utf8")); }
    catch (error) { throw new Error(`channel JSON is unreadable: ${relative}: ${error.message}`); }
  }

  try { requireActiveBuildDelegation(channel, "agent", {capability: "protected-gate-repin", episode}); }
  catch (error) { throw new Error(`adopt-release authority unavailable: ${error.message}`); }

  const stop = inspectAutopilotStop(channel);
  if (!stop.feasible) throw new Error(stop.reason);
  return {status: "ready", channelRoot: channel, jsonFilesChecked: jsonFiles.length, supervisorPid: stop.supervisorPid};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const value = flag => { const index = args.indexOf(flag); return index >= 0 ? args[index + 1] : null; };
  try {
    const result = runShipPreflight({engineRoot: value("--engine-root"), channelRoot: value("--channel-root"), episode: value("--episode")});
    console.log(`ship preflight: READY (${result.jsonFilesChecked} channel JSON files checked)`);
  } catch (error) {
    console.error(`ship preflight: FAILED: ${error.message}`);
    process.exitCode = 1;
  }
}
