#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {readJson as readSharedJson, writeJson} from "./lib/files.mjs";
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
    item.creativeIntent = {evidenceIntent: row.evidenceIntent, rationale: row.rationale, inputHash, authoredInputBindings: intent.inputBindings || {}};
  }
  const out = path.join(root, planFile);
  writeJson(out, plan);
  return {episode: ep, boundItems: (plan.items || []).length, scriptBeatIds: [...neededIds], intentSha256: hash(fs.readFileSync(path.join(root, intentFile)))};
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  verifyGateIntegrity("bind_media_plan_intent.mjs");
  const episode = process.argv.find(value => /^EP\d{3}$/i.test(value));
  const result = bindMediaPlanIntent({root: process.cwd(), episode});
  console.log(`MEDIA PLAN CREATIVE INTENT BOUND: ${result.boundItems} items, ${result.scriptBeatIds.length} beat(s)`);
}
