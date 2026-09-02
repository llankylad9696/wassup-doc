#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {channelPerformanceDecisionContext, ingestChannelPerformance, reduceChannelPerformance} from "./lib/channel_performance_learning.mjs";

export function runChannelPerformanceCli({root = process.cwd(), args = process.argv.slice(2)} = {}) {
  const [operation, supplied] = args;
  if (operation === "reduce") return reduceChannelPerformance({root});
  if (operation === "decision") return channelPerformanceDecisionContext({root});
  if (operation !== "ingest" || !supplied) throw new Error("usage: channel_performance_learning.mjs ingest <observation.json> | reduce | decision");
  const file = path.resolve(root, supplied), rootPath = path.resolve(root);
  if (file === rootPath || !file.startsWith(`${rootPath}${path.sep}`) || !fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error("performance observation path must be an existing file inside the workspace");
  return ingestChannelPerformance({root, observation: JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""))});
}

function main() {
  try { process.stdout.write(`${JSON.stringify(runChannelPerformanceCli(), null, 2)}\n`); }
  catch (error) { console.error(error.message); process.exitCode = 2; }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
