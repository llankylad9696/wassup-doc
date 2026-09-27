#!/usr/bin/env node
// Read-only probe: candidate code/config comes from this release checkout; job state and channel adoption facts come from cwd.
// Usage (from the channel root): node <candidate-engine>/build/tools/supervisor_probe.mjs [--json] [--candidate-engine-tree-hash <sha256>]
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {AutopilotSupervisor, readPolicy} from "./lib/autopilot_supervisor.mjs";
import {computeEngineTreeHash} from "./lib/engine_tree.mjs";

const args = process.argv.slice(2);
const value = name => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : null; };
const moduleRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

export function probeSupervisor({channelRoot = process.cwd(), candidateEngineRoot = moduleRoot, candidateEngineTreeHash = null} = {}) {
  const channel = path.resolve(channelRoot), candidate = path.resolve(candidateEngineRoot);
  const treeHash = candidateEngineTreeHash || computeEngineTreeHash(candidate).hash;
  if (!/^[a-f0-9]{64}$/i.test(String(treeHash || ""))) throw new Error("candidate engine tree hash is missing or malformed");
  const policy = readPolicy(candidate);
  const supervisor = new AutopilotSupervisor({root: channel, executor: {}, reasoningAdapter: {}, candidateEngineRoot: candidate, candidateEngineTreeHash: treeHash});
  const activeRoot = path.join(channel, policy.activeRoot || "production/jobs"), rows = [];
  for (const entry of fs.existsSync(activeRoot) ? fs.readdirSync(activeRoot, {withFileTypes: true}) : []) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    const dir = path.join(activeRoot, entry.name);
    let job = null;
    try { job = JSON.parse(fs.readFileSync(path.join(dir, "job.json"), "utf8")); } catch {}
    const status = job?.state?.status || "unreadable";
    let claimable;
    try { claimable = supervisor.isClaimable(dir, policy); } catch (error) { claimable = `error: ${error.message}`; }
    rows.push({folder: entry.name, jobId: job?.jobId || null, episode: job?.episode || null, status, stage: job?.state?.lastProgressStage || null, claimable});
  }
  const idle = rows.filter(row => row.status !== "completed" && row.claimable !== true);
  return {candidateEngineRoot: candidate, candidateEngineTreeHash: treeHash, rows, idle};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const report = probeSupervisor({candidateEngineRoot: value("--candidate-engine-root") || moduleRoot, candidateEngineTreeHash: value("--candidate-engine-tree-hash")});
  if (args.includes("--json")) console.log(JSON.stringify(report, null, 2));
  else for (const row of report.rows) console.log(`probe: ${row.folder} ${row.status} ${row.stage || "-"} claimable=${row.claimable}${report.idle.includes(row) ? "  <-- would stay idle" : ""}`);
}
