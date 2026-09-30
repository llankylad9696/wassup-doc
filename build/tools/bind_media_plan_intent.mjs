#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {flagValue, readJson as readSharedJson, writeJson} from "./lib/files.mjs";
import {COVERAGE_PROJECTION_VERSION, loadCoverageResearchLedger, projectCoverageEntities} from "./lib/entity_manifest.mjs";
const hash = value => crypto.createHash("sha256").update(value).digest("hex");

export const MEDIA_INTENT_MINIMUMS = Object.freeze({
  visualIntentChars: 30,
  mustShowItems: 1,
  mustShowItemChars: 8,
  mustAvoidItems: 1,
  mustAvoidItemChars: 8,
  evidenceIntentChars: 20,
  rationaleChars: 24,
});

export function mediaIntentRowConflicts(row) {
  const scriptBeatId = row?.scriptBeatId || null;
  const conflicts = [];
  if (typeof row?.visualIntent !== "string" || row.visualIntent.trim().length < MEDIA_INTENT_MINIMUMS.visualIntentChars) conflicts.push({type: "visual-intent-too-thin", scriptBeatId});
  if (!Array.isArray(row?.mustShow) || row.mustShow.length < MEDIA_INTENT_MINIMUMS.mustShowItems || row.mustShow.some(value => typeof value !== "string" || value.trim().length < MEDIA_INTENT_MINIMUMS.mustShowItemChars)) conflicts.push({type: "must-show-invalid", scriptBeatId});
  if (!Array.isArray(row?.mustAvoid) || row.mustAvoid.length < MEDIA_INTENT_MINIMUMS.mustAvoidItems || row.mustAvoid.some(value => typeof value !== "string" || value.trim().length < MEDIA_INTENT_MINIMUMS.mustAvoidItemChars)) conflicts.push({type: "must-avoid-invalid", scriptBeatId});
  if (typeof row?.evidenceIntent !== "string" || row.evidenceIntent.trim().length < MEDIA_INTENT_MINIMUMS.evidenceIntentChars) conflicts.push({type: "evidence-intent-too-thin", scriptBeatId});
  if (typeof row?.rationale !== "string" || row.rationale.trim().length < MEDIA_INTENT_MINIMUMS.rationaleChars) conflicts.push({type: "rationale-too-thin", scriptBeatId});
  if (row?.queryContext !== undefined) {
    const context = row.queryContext;
    const fields = ["subject", "namedEntities", "placeType", "era", "activity", "action"];
    if (!context || typeof context !== "object" || Array.isArray(context) || Object.keys(context).some(key => !fields.includes(key)) || fields.some(key => !Object.hasOwn(context, key))) {
      conflicts.push({type: "query-context-shape-invalid", scriptBeatId});
    } else {
      if (["subject", "placeType", "era", "activity", "action"].some(key => typeof context[key] !== "string")) conflicts.push({type: "query-context-text-invalid", scriptBeatId});
      if (!Array.isArray(context.namedEntities) || context.namedEntities.some(value => typeof value !== "string" || !value.trim())) conflicts.push({type: "query-context-entities-invalid", scriptBeatId});
    }
  }
  return conflicts;
}
export function bindMediaPlanIntent({root = process.cwd(), episode, planFile = "build/media_plan.json", intentFile = "build/media_plan_creative_intent.json", beatsFile = null} = {}) {
  const ep = String(episode || "").toUpperCase();
  if (!/^EP\d{3}$/.test(ep)) throw new Error("CREATIVE_BINDING_CONFLICT: explicit EP### is required");
  const read = relative => readSharedJson(path.join(root, relative));
  const plan = read(planFile), intent = read(intentFile), scriptPath = beatsFile || `scripts/${ep}/beats.json`, source = read(scriptPath);
  const sourceBeats = Array.isArray(source) ? source : source.beats || [];
  const sourceIds = new Set(sourceBeats.map(row => row?.id).filter(Boolean));
  const intents = Array.isArray(intent.beats) ? intent.beats : [];
  const byId = new Map(intents.map(row => [row?.scriptBeatId, row]));
  const neededIds = new Set((plan.items || []).map(item => item.scriptBeatId));
  const conflicts = [];
  if (intent.schemaVersion !== 1 || String(intent.episode || "").toUpperCase() !== ep) conflicts.push({type: "intent-identity", expectedEpisode: ep});
  if (byId.size !== intents.length) conflicts.push({type: "intent-duplicate-script-beat"});
  for (const id of neededIds) {
    if (!sourceIds.has(id)) conflicts.push({type: "plan-lineage-unknown", scriptBeatId: id});
    if (!byId.has(id)) conflicts.push({type: "intent-missing", scriptBeatId: id});
  }
  for (const id of sourceIds) if (!byId.has(id)) conflicts.push({type: "canonical-beat-intent-missing", scriptBeatId: id});
  for (const row of intents) {
    if (!sourceIds.has(row?.scriptBeatId)) conflicts.push({type: "intent-unknown", scriptBeatId: row?.scriptBeatId || null});
    conflicts.push(...mediaIntentRowConflicts(row));
  }
  if (conflicts.length) throw new Error(`CREATIVE_BINDING_CONFLICT ${JSON.stringify({type: "media-plan-intent-unbindable", conflicts})}`);
  const inputHash = hash(`${fs.readFileSync(path.join(root, intentFile))}\n${fs.readFileSync(path.join(root, scriptPath))}`);
  for (const item of plan.items || []) {
    const row = byId.get(item.scriptBeatId);
    if (!row) continue;
    item.visualIntent = row.visualIntent;
    item.mustShow = [...row.mustShow];
    item.mustAvoid = [...row.mustAvoid];
    if (row.queryContext !== undefined) item.queryContext = structuredClone(row.queryContext);
    item.creativeIntent = {evidenceIntent: row.evidenceIntent, rationale: row.rationale, inputHash, authoredInputBindings: intent.inputBindings || {}};
  }
  const out = path.join(root, planFile);
  writeJson(out, plan);
  return {episode: ep, boundItems: (plan.items || []).length, scriptBeatIds: [...neededIds], intentSha256: hash(fs.readFileSync(path.join(root, intentFile)))};
}

/** Bind the pool-only deterministic coverage sidecar after the frozen selector authorizes it. */
export async function bindPoolFirstCoverageProjection({root = process.cwd(), episode, planFile = "build/media_plan.json", beatsFile = null, requestedFlowId} = {}) {
  const {createFlowIdentity, FLOW_IDS, hashCanonical, resolveMediaFlow} = await import("./lib/media_flow_identity.mjs");
  const selection = resolveMediaFlow({requestedFlowId, root});
  if (!selection.ok) {
    const error = new Error(selection.reason.message);
    error.code = selection.code;
    error.reason = selection.reason;
    throw error;
  }
  if (selection.flowId === FLOW_IDS.LEGACY) return {episode: String(episode || "").toUpperCase(), unchanged: true};
  if (selection.flowId !== FLOW_IDS.POOL_FIRST) throw new Error("coverage projection: unsupported flow selection");

  const ep = String(episode || "").toUpperCase();
  if (!/^EP\d{3}$/.test(ep)) throw new Error("coverage projection: explicit EP### is required");
  const plan = readSharedJson(path.join(root, planFile));
  if (plan.schemaVersion !== 3 || String(plan.episode || "").toUpperCase() !== ep || !Array.isArray(plan.items) || !plan.items.length) {
    throw new Error("coverage projection: current schema-v3 slot plan for the active episode is required");
  }
  const scriptPath = path.join(root, beatsFile || `scripts/${ep}/beats.json`);
  const script = readSharedJson(scriptPath);
  const beats = Array.isArray(script) ? script : script.beats;
  const {ledger, sourceLedger} = loadCoverageResearchLedger({root, episode: ep});
  const coverageEntities = projectCoverageEntities({beats, items: plan.items, ledger});
  const profilePath = path.join(root, "build", "intelligence", "channel_profile.json");
  if (!fs.existsSync(profilePath)) throw new Error("coverage projection: channel profile is required for a flow identity");
  const channelProfile = readSharedJson(profilePath);
  const channelId = channelProfile.channel_id || channelProfile.channelId;
  const strategyId = plan.domainStrategy || plan.strategyId;
  if (!channelId || !strategyId) throw new Error("coverage projection: channel and strategy identity are required");
  const profileSha256 = hashCanonical(channelProfile);

  const sourcePlan = structuredClone(plan);
  for (const field of ["flowIdentitySha256", "sourcePlanSha256", "sourceLedgerSha256", "coverageEntitiesSha256", "coverageProjectionVersion", "coverageEntities"]) delete sourcePlan[field];
  sourcePlan.flowId = FLOW_IDS.POOL_FIRST;
  const sourcePlanSha256 = hashCanonical(sourcePlan);
  const flowIdentity = createFlowIdentity({flowId: FLOW_IDS.POOL_FIRST, episode: ep, channelId, strategyId, profileSha256});
  plan.flowId = FLOW_IDS.POOL_FIRST;
  plan.flowIdentitySha256 = flowIdentity.flowIdentitySha256;
  plan.sourcePlanSha256 = sourcePlanSha256;
  plan.sourceLedgerSha256 = hashCanonical(sourceLedger);
  plan.coverageProjectionVersion = COVERAGE_PROJECTION_VERSION;
  plan.coverageEntities = coverageEntities;
  plan.coverageEntitiesSha256 = hashCanonical(coverageEntities);
  writeJson(path.join(root, planFile), plan);
  return {episode: ep, flowIdentitySha256: plan.flowIdentitySha256, sourcePlanSha256, coverageEntitiesSha256: plan.coverageEntitiesSha256, entityCount: coverageEntities.length};
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  verifyGateIntegrity("bind_media_plan_intent.mjs");
  const args = process.argv.slice(2);
  const episode = args.find(value => /^EP\d{3}$/i.test(value));
  const requestedFlowId = flagValue(args, "--flow-id");
  const {FLOW_IDS, resolveEpisodeMediaFlow} = await import("./lib/media_flow_identity.mjs");
  const selection = resolveEpisodeMediaFlow({root: process.cwd(), episode, ...(requestedFlowId ? {requestedFlowId} : {})});
  if (!selection.ok) throw Object.assign(new Error(selection.reason.message), {code: selection.code, reason: selection.reason});
  const result = bindMediaPlanIntent({root: process.cwd(), episode});
  if (selection.flowId === FLOW_IDS.POOL_FIRST) await bindPoolFirstCoverageProjection({root: process.cwd(), episode, requestedFlowId: selection.flowId});
  console.log(`MEDIA PLAN CREATIVE INTENT BOUND: ${result.boundItems} items, ${result.scriptBeatIds.length} beat(s)`);
}
