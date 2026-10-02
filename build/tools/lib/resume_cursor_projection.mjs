import fs from "node:fs";
import path from "node:path";
import {readSupervisorSideLaneConfig} from "./supervisor_side_lane.mjs";
import {readSupervisorSideLaneLease} from "./supervisor_side_lane_lease.mjs";

function isAlive(pid) {
  if (!Number.isInteger(Number(pid)) || Number(pid) <= 0) return false;
  try { process.kill(Number(pid), 0); return true; }
  catch (error) { return error?.code !== "ESRCH"; }
}

function sideLaneLeases(root, episode, map) {
  const active = new Map();
  if (!root || !episode) return active;
  const config = readSupervisorSideLaneConfig(root);
  for (const stage of config.stages) {
    const candidates = [];
    for (const base of ["production/jobs", "production/inbox"]) {
      const directory = path.join(root, base);
      let entries = [];
      try { entries = fs.readdirSync(directory, {withFileTypes: true}); } catch { continue; }
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const jobFile = path.join(directory, entry.name, "job.json");
        try {
          const job = JSON.parse(fs.readFileSync(jobFile, "utf8").replace(/^\uFEFF/, ""));
          if (String(job.episode || "").toUpperCase() === String(episode).toUpperCase()) candidates.push(path.dirname(jobFile));
        } catch {}
      }
    }
    if (candidates.length !== 1) continue;
    const current = readSupervisorSideLaneLease(candidates[0], stage);
    if (!current || !["running", "starting"].includes(current.lease.status)) continue;
    const ownerAlive = isAlive(Number(current.lease.ownerPid)), runnerAlive = isAlive(Number(current.lease.activeStageRunnerPid));
    if (!ownerAlive && !runnerAlive) continue;
    const declared = (map?.stages || []).find(row => row.id === stage);
    active.set(stage, {id: stage, name: declared?.name || stage, status: "RUNNING", reason: "side-lane lease active", slot: "side"});
  }
  return active;
}

export function activeStageProjection(map, recovery, {root = null, episode = null} = {}) {
  const names = new Map((map?.stages || []).map(stage => [stage.id, stage.name || stage.id]));
  const side = sideLaneLeases(root, episode, map), active = new Map();
  for (const row of recovery?.stages || []) if (row.state === "RUNNING") active.set(row.id, {id: row.id, name: names.get(row.id) || row.id, status: row.state, reason: row.reason || "active journal run", slot: "main"});
  for (const [id, row] of side) active.set(id, row);
  return (map?.stages || []).filter(stage => active.has(stage.id)).map(stage => active.get(stage.id));
}
