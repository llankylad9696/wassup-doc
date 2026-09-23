#!/usr/bin/env node
import path from "node:path";
import { fileURLToPath } from "node:url";
import { branchDivergence, channelStatus, gitBranch, gitHead, readRegistry } from "./lib/channel_projects.mjs";

const args = process.argv.slice(2);
const value = flag => { const index = args.indexOf(flag); return index >= 0 ? args[index + 1] : null; };
const moduleRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const engineRoot = path.resolve(value("--engine-root") || moduleRoot);
const filter = value("--channel");
const asJson = args.includes("--json");

try {
  const registry = readRegistry(engineRoot);
  const engineBranch = value("--engine-branch") || registry.engine?.branch || gitBranch(engineRoot);
  const engineHead = gitHead(engineRoot);
  const rows = Object.values(registry.channels)
    .filter(row => !filter || row.slug === filter)
    .sort((a, b) => String(a.slug).localeCompare(String(b.slug)))
    .map(row => channelStatus({ engineRoot, row, engineBranch }));
  const report = { schemaVersion: 1, engineRoot, engineBranch, engineHead, channels: rows };
  if (asJson) console.log(JSON.stringify(report, null, 2));
  else {
    console.log(`engine ${engineBranch} ${engineHead}`);
    if (!rows.length) console.log("no registered channel projects");
    for (const row of rows) {
      const pending = row.pendingEngineUpdates == null ? "unknown" : String(row.pendingEngineUpdates);
      const episode = row.episode?.lastEpisode || "idle";
      console.log(`${row.slug}\t${row.branch || "unknown"}\t${row.channelHead || "missing"}\tengine-updates=${pending}\tlast-episode=${episode}\t${row.clean === false ? "DIRTY" : row.clean === true ? "clean" : "UNAVAILABLE"}`);
      if (row.error) console.log(`  error: ${row.error}`);
    }
  }
} catch (error) {
  console.error(`channel_status: ${error.message}`);
  process.exitCode = 1;
}

