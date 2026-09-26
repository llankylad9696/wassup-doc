#!/usr/bin/env node
// Read-only supervisor probe: run from a channel project with a CANDIDATE engine's code to see what that engine's
// supervisor would do with each active job (claimable or left idle) before the release ships. Writes nothing.
// Usage (from the channel root): node <engine>/build/tools/supervisor_probe.mjs [--json]
import fs from "node:fs";
import path from "node:path";
import {AutopilotSupervisor, readPolicy} from "./lib/autopilot_supervisor.mjs";

const root = process.cwd();
const policy = readPolicy(root);
const supervisor = new AutopilotSupervisor({root, executor: {}, reasoningAdapter: {}});
const activeRoot = path.join(root, policy.activeRoot || "production/jobs");
const rows = [];
for (const entry of fs.existsSync(activeRoot) ? fs.readdirSync(activeRoot, {withFileTypes: true}) : []) {
  if (!entry.isDirectory()) continue;
  const dir = path.join(activeRoot, entry.name);
  let job = null;
  try { job = JSON.parse(fs.readFileSync(path.join(dir, "job.json"), "utf8")); } catch {}
  const status = job?.state?.status || "unreadable";
  let claimable;
  try { claimable = supervisor.isClaimable(dir, policy); } catch (error) { claimable = `error: ${error.message}`; }
  rows.push({folder: entry.name, jobId: job?.jobId || null, episode: job?.episode || null, status, stage: job?.state?.lastProgressStage || null, claimable});
}
// A job that is neither completed nor claimable will sit idle under this engine: that is what preship warns about.
const idle = rows.filter(row => row.status !== "completed" && row.claimable !== true);
if (process.argv.includes("--json")) console.log(JSON.stringify({rows, idle}, null, 2));
else for (const row of rows) console.log(`probe: ${row.folder} ${row.status} ${row.stage || "-"} claimable=${row.claimable}${idle.includes(row) ? "  <-- would stay idle" : ""}`);
