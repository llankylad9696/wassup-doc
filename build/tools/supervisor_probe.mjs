#!/usr/bin/env node
// Read-only probe: candidate code/config comes from this release checkout; job state and channel adoption facts come from cwd.
// Usage (from the channel root): node <candidate-engine>/build/tools/supervisor_probe.mjs [--json] [--candidate-engine-tree-hash <sha256>]
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {AutopilotSupervisor, readPolicy} from "./lib/autopilot_supervisor.mjs";
import {computeEngineTreeHash} from "./lib/engine_tree.mjs";
import {readQualificationLineage, VALIDATE_ONCE_CEILING_MS} from "./lib/provider_qualification_release.mjs";
import {providerPreflightReuseIdentity,recordProviderReuse} from "./lib/provider_preflight_scope.mjs";

const args = process.argv.slice(2);
const value = name => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : null; };
const moduleRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

export function probeLineageState(channelRoot) {
  let project;
  try { project = JSON.parse(fs.readFileSync(path.join(channelRoot, "build/channel_project.json"), "utf8")); }
  catch { return {state: "unavailable", reason: "channel project identity is unreadable"}; }
  if (typeof project?.slug !== "string" || !project.slug) return {state: "unavailable", reason: "channel project has no slug"};
  try {
    const lineage = readQualificationLineage({root: path.resolve(channelRoot), target: {slug: project.slug, episodeId: null}});
    return lineage.tail.kind === "MigrationRootV1" ? {state: "migration-root", rootEpisodeId: lineage.lineageTarget.episodeId} : {state: "accepted", rootEpisodeId: lineage.lineageTarget.episodeId, generation: lineage.tail.generation};
  } catch (error) {
    return error?.code === "QUALIFICATION_LINEAGE_MIGRATION_REQUIRED" ? {state: "absent"} : {state: "error", reason: `${error?.code || "ERROR"}: ${String(error?.message || "").slice(0, 200)}`};
  }
}

export function classifyProbeRow({row, job, now = Date.now()} = {}) {
  if (row.status === "completed") return {readiness: "completed", nextEligibleAt: null};
  if (row.claimable === true) return {readiness: "claimable", nextEligibleAt: null};
  const candidates = [job?.state?.deferredWorker?.nextEligibleAt, job?.state?.failureDisposition?.nextEligibleAt, job?.state?.blockedExternal?.nextProbeAt];
  const nextEligibleAt = candidates.find(value => {const time = Date.parse(value); return Number.isFinite(time) && time > now && time - now <= VALIDATE_ONCE_CEILING_MS;});
  return nextEligibleAt ? {readiness: "waiting", nextEligibleAt} : {readiness: "idle", nextEligibleAt: null};
}

export function probeSupervisor({channelRoot = process.cwd(), candidateEngineRoot = moduleRoot, candidateEngineTreeHash = null} = {}) {
  const channel = path.resolve(channelRoot), candidate = path.resolve(candidateEngineRoot);
  const treeHash = candidateEngineTreeHash || computeEngineTreeHash(candidate).hash;
  if (!/^[a-f0-9]{64}$/i.test(String(treeHash || ""))) throw new Error("candidate engine tree hash is missing or malformed");
  const policy = readPolicy(candidate);
  const supervisor = new AutopilotSupervisor({root: channel, executor: {}, reasoningAdapter: {}, candidateEngineRoot: candidate, candidateEngineTreeHash: treeHash});
  const activeRoot = path.join(channel, policy.activeRoot || "production/jobs"), rows = [];
  const now = Date.now();
  for (const entry of fs.existsSync(activeRoot) ? fs.readdirSync(activeRoot, {withFileTypes: true}) : []) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    const dir = path.join(activeRoot, entry.name);
    let job = null;
    try { job = JSON.parse(fs.readFileSync(path.join(dir, "job.json"), "utf8")); } catch {}
    const status = job?.state?.status || "unreadable";
    let claimable;
    try { claimable = supervisor.isClaimable(dir, policy); } catch (error) { claimable = `error: ${error.message}`; }
    const row = {folder: entry.name, jobId: job?.jobId || null, episode: job?.episode || null, status, stage: job?.state?.lastProgressStage || null, claimable};
    rows.push({...row, ...classifyProbeRow({row, job, now})});
  }
  const idle = rows.filter(row => row.readiness === "idle"), waiting = rows.filter(row => row.readiness === "waiting");
  let channelSlug="unknown";try{channelSlug=JSON.parse(fs.readFileSync(path.join(channel,"build/channel_project.json"),"utf8")).slug||channelSlug;}catch{}
  const probeIdentity=providerPreflightReuseIdentity({root:candidate,step:"supervisor-probe",providerId:channelSlug,route:"candidate-release",adapter:"supervisor-probe-v1",validatorFiles:["build/tools/supervisor_probe.mjs","build/tools/lib/autopilot_supervisor.mjs","build/tools/lib/provider_qualification_release.mjs"],inputs:{candidateEngineTreeHash:treeHash,lineage:probeLineageState(channel),jobs:[...rows].sort((a,b)=>String(a.folder).localeCompare(String(b.folder)))}});
  recordProviderReuse({root:candidate,identity:probeIdentity,outcome:"ran"});
  return {candidateEngineRoot: candidate, candidateEngineTreeHash: treeHash, lineage: probeLineageState(channel), rows, idle, waiting};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const report = probeSupervisor({candidateEngineRoot: value("--candidate-engine-root") || moduleRoot, candidateEngineTreeHash: value("--candidate-engine-tree-hash")});
  if (args.includes("--json")) console.log(JSON.stringify(report, null, 2));
  else {
    for (const row of report.rows) console.log(`probe: ${row.folder} ${row.status} ${row.stage || "-"} claimable=${row.claimable}${row.readiness === "idle" ? "  <-- would stay idle" : row.readiness === "waiting" ? `  (waiting until ${row.nextEligibleAt})` : ""}`);
    console.log(`probe-summary: idle=${report.idle.length} waiting=${report.waiting.length} lineage=${report.lineage.state}${report.lineage.state === "migration-root" ? " (fresh lineage: migration root only; this release adopts generation 1)" : ""}`);
  }
}
