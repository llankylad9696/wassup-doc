import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { STAGE_STATUS } from "../contracts/stage_contract.mjs";
import { STAGE_REGISTRY } from "../registry/stage_registry.mjs";
import { baseStageInput, createEvidenceContext, EvidenceError } from "../adapters/evidence_context.mjs";
import { DagRunner } from "./dag_runner.mjs";
import { loadExecutionMap } from "../../build/tools/execution_map.mjs";
import { evaluatePStageEvidence } from "../adapters/p_pipeline_evidence.mjs";

export const PIPELINE_MODE = Object.freeze({
  /** Read existing producer evidence and evaluate engine contracts; never runs a producer. */
  VALIDATE: "validate",
  /** Run each stage's producer route, then evaluate its evidence. */
  PRODUCE: "produce"
});

const ENTRY_PREFERENCE = ["execute", "run"];

async function loadStageEntry(root, stage) {
  const moduleUrl = pathToFileURL(path.join(root, stage.ownerPath, "index.mjs")).href;
  const mod = await import(moduleUrl);
  for (const prefix of ENTRY_PREFERENCE) {
    const name = Object.keys(mod).find((key) => key.startsWith(prefix) && typeof mod[key] === "function" && !/Input|Output/.test(key));
    if (name) return { name, fn: mod[name] };
  }
  throw new Error(`${stage.id} exports no execute*/run* entry`);
}

async function loadMapper(root, stageId) {
  const file = path.join(root, "engine", "adapters", "mappers", `${stageId}.mjs`);
  if (!fs.existsSync(file)) return null;
  return import(pathToFileURL(file).href);
}

function producerScripts(root) {
  const map = JSON.parse(fs.readFileSync(path.join(root, "production", "EXECUTION_MAP.json"), "utf8"));
  return Object.fromEntries(map.stages.map((stage) => [stage.id, stage.script ?? null]));
}

/** Resolve the project identity from channel data when the caller does not supply one. */
export function resolveProjectIdentity(root) {
  const profileFile = path.join(root, "build", "intelligence", "channel_profile.json");
  try {
    const profile = JSON.parse(fs.readFileSync(profileFile, "utf8"));
    const value = profile.channel_id || profile.channelId || profile.domain_strategy || profile.niche_id;
    if (typeof value === "string" && value.trim()) return value.trim();
  } catch {
    // The engine can still validate a caller-supplied project identity in a minimal fixture root.
  }
  return "channel-config";
}

/** Default producer: the stage's existing npm route, scoped to the episode. */
export function npmProducer({ root, episode, script, args = [], env = {} }) {
  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  const result = spawnSync(npm, ["run", script, ...(args.length ? ["--", ...args] : [])], {
    cwd: root,
    env: { ...process.env, EPISODE_ID: episode, ...env },
    stdio: "inherit",
    shell: process.platform === "win32"
  });
  return { exitCode: result.status, signal: result.signal ?? null };
}

function stageWindow(order, from, to) {
  const start = from ? order.indexOf(from) : 0;
  const end = to ? order.indexOf(to) : order.length - 1;
  if (start < 0 || end < 0 || end < start) throw new RangeError(`invalid stage window ${from ?? "start"}..${to ?? "end"}`);
  return order.slice(start, end + 1);
}

/**
 * Drive stages in DAG order. Stages before `from` are still evaluated (validate
 * mode) so downstream stages receive real prior results rather than assumed ones.
 */
export async function runPipeline({
  root,
  episode,
  head,
  mode = PIPELINE_MODE.VALIDATE,
  from,
  to,
  runIdentity = `engine-${episode}-${Date.now()}`,
  projectIdentity,
  producer = npmProducer,
  producerArgs = {},
  log = () => {}
}) {
  if (!/^EP\d{3,}$/.test(episode ?? "")) throw new TypeError("episode must look like EP###");
  if (!/^[0-9a-f]{40}$/.test(head ?? "")) throw new TypeError("head must be a 40-character commit SHA");
  const productionMap = loadExecutionMap(root);
  if (productionMap.pipelineId === "p00-p13-v1") {
    if (mode === PIPELINE_MODE.PRODUCE) throw Object.assign(new Error("P production is supervisor-owned"), {code:"SUPERVISOR_REQUIRED"});
    if (mode !== PIPELINE_MODE.VALIDATE) throw new TypeError(`unsupported production mode: ${mode}`);
    const order = productionMap.stages.map(stage => stage.id), selected = stageWindow(order, from, to), stages = [];
    for (const stageId of selected) {
      const checked = await evaluatePStageEvidence({root,episode,head,stageId,phase:"resume"});
      stages.push({stageId,name:productionMap.stages.find(row=>row.id===stageId).name,produced:false,producer:null,entry:"evaluatePStageEvidence",status:checked.status==="succeeded"?STAGE_STATUS.SUCCEEDED:STAGE_STATUS.BLOCKED,reason:checked.reason,errors:checked.errors,evidence:[]});
      if (checked.status !== "succeeded") break;
    }
    const last=stages.at(-1);
    return {schemaVersion:1,recordType:"engine-pipeline-run",runIdentity,episode,exactHead:head,mode,window:{from:from??order[0],to:to??order.at(-1)},status:last?.stageId===(to??order.at(-1))&&last.status===STAGE_STATUS.SUCCEEDED?"succeeded":"stopped",stoppedAt:last&&last.status!==STAGE_STATUS.SUCCEEDED?last.stageId:null,stages,checkpoint:null};
  }
  const identity = { runIdentity, projectIdentity: projectIdentity || resolveProjectIdentity(root), episodeIdentity: episode };
  const runner = new DagRunner({ registry: STAGE_REGISTRY, ...identity });
  const scripts = producerScripts(root);
  const order = runner.graph.topologicalOrder;
  const window = new Set(stageWindow(order, from, to));
  const lastIndex = order.indexOf(to ?? order[order.length - 1]);
  const prior = {};
  const stages = [];

  for (const stageId of order.slice(0, lastIndex + 1)) {
    const stage = runner.stage(stageId);
    const produce = mode === PIPELINE_MODE.PRODUCE && window.has(stageId);
    const record = { stageId, name: stage.name, produced: false, producer: null, entry: null, status: null, reason: null, errors: [], evidence: [] };
    stages.push(record);

    const mapper = await loadMapper(root, stageId);
    if (!mapper) {
      record.status = STAGE_STATUS.BLOCKED;
      record.reason = "mapper_missing";
      record.errors = [`engine/adapters/mappers/${stageId}.mjs is not implemented`];
      log(`${stageId} BLOCKED mapper_missing`);
      break;
    }
    const entry = await loadStageEntry(root, stage);
    record.entry = entry.name;

    const outcome = await runner.runStage(stageId, async () => {
      if (produce) {
        const script = scripts[stageId];
        if (!script) return { status: STAGE_STATUS.BLOCKED, reason: "producer_route_missing", errors: [`no producer route for ${stageId}`] };
        record.producer = script;
        const run = producer({ root, episode, script, args: producerArgs[stageId] ?? [] });
        record.produced = true;
        if (run.exitCode !== 0) return { status: STAGE_STATUS.FAILED, reason: "producer_failed", errors: [`${script} exited ${run.exitCode}`] };
      }
      const ctx = createEvidenceContext({ root, episode, head, identity, prior });
      let mapped;
      try {
        mapped = await mapper.mapInput(ctx);
      } catch (error) {
        record.evidence = ctx.evidence();
        if (error instanceof EvidenceError) return { status: STAGE_STATUS.BLOCKED, reason: error.reason, errors: error.errors };
        throw error;
      }
      record.evidence = ctx.evidence();
      return entry.fn({ ...baseStageInput(stageId, ctx), ...mapped });
    });

    const state = outcome.state ?? runner.status(stageId);
    record.status = state.status;
    record.reason = state.reason ?? outcome.result?.reason ?? (outcome.error ? outcome.error.message : null);
    record.errors = outcome.result?.errors ?? (outcome.error ? [String(outcome.error.stack ?? outcome.error)] : []);
    log(`${stageId} ${record.status}${record.reason ? ` ${record.reason}` : ""}`);
    if (record.status !== STAGE_STATUS.SUCCEEDED && record.status !== STAGE_STATUS.SKIPPED) break;
    prior[stageId] = outcome.result;
  }

  const last = stages[stages.length - 1];
  return {
    schemaVersion: 1,
    recordType: "engine-pipeline-run",
    runIdentity,
    episode,
    exactHead: head,
    mode,
    window: { from: from ?? order[0], to: to ?? order[order.length - 1] },
    status: last && last.stageId === (to ?? order[order.length - 1]) && last.status === STAGE_STATUS.SUCCEEDED ? "succeeded" : "stopped",
    stoppedAt: last && last.status !== STAGE_STATUS.SUCCEEDED ? last.stageId : null,
    stages,
    checkpoint: runner.checkpoint({ recordedAt: new Date().toISOString() })
  };
}
