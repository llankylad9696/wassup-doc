#!/usr/bin/env node
// Cursor is deliberately a projection of recovery_resolver, never a second pipeline inference.
import { createHash } from "node:crypto";
import {renameWithRetry} from "./lib/files.mjs";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { episodeFrom, readStageJournal } from "./lib/stage_journal.mjs";
import { inspectGateIntegrity } from "./lib/gate_integrity.mjs";
import { commandFor, phasePosition, resolveRecovery } from "./lib/recovery_resolver.mjs";
import {activeStageProjection} from "./lib/resume_cursor_projection.mjs";

if (process.argv.includes("--resume")) {
  await import("./resume_episode.mjs");
  process.exit(0);
}

const root = resolve(import.meta.dirname, "../..");
const requested = process.argv.find(value => /^EP\d{3}$/i.test(value));
const episode = episodeFrom(root, requested || "", process.env.EPISODE_ID || "");
if (!episode) {
  const idle = {
    schemaVersion: 2, generatedAt: new Date().toISOString(), episode: null,
    stage: {id: null, name: null, status: "IDLE", exactCommand: null, nextStageId: null},
    phase: null,
    recovery: {lastValidCompleted: null, firstRequired: null, episodeEvidenceValid: false, engineGateReady: null},
    activeStages: [],
    itemCursor: {completedItems: 0, totalItems: 0, remainingItems: 0, lastCompletedItem: null, failuresSoFar: 0, remainingAllocationIds: []},
    acquisitionBudget: {planIsGapFree: false, autonomousRecovery: {}},
    contextFiles: {startup: [], requiredNow: []},
    nextAction: "awaiting first episode intake",
  };
  if (!process.argv.includes("--dry-run")) {
    const out = resolve(root, "build/episode_cursor.json"), tmp = `${out}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(idle, null, 2)}\n`);
    renameWithRetry(tmp, out, {removeSourceOnFailure: true});
  }
  console.log("cursor idle: no active job, reservation, or authoritative episode");
  if (process.argv.includes("--json")) console.log(JSON.stringify(idle, null, 2));
  process.exit(0);
}
const mapText = readFileSync(resolve(root, "production/EXECUTION_MAP.json"), "utf8");
const map = JSON.parse(mapText);
const gateState = inspectGateIntegrity(root);
const recovery = resolveRecovery({ root, episode, map, journal: readStageJournal(root), gateState });
const current = recovery.firstRequired;
const prior = recovery.lastValidCompleted;
const stage = map.stages.find(value => value.id === current?.id);
// The cursor is a small projection. The gate manifest (every delegated approval with its full
// validation evidence) grew to ~500 MB and broke JSON.stringify; keep only its identity and counts.
function cursorGateState(state) {
  if (!state || typeof state !== "object") return state;
  const {manifest, ...rest} = state;
  if (!manifest || typeof manifest !== "object") return rest;
  return {...rest, manifestSummary: {
    delegatedApprovals: Array.isArray(manifest.delegatedApprovals) ? manifest.delegatedApprovals.length : 0,
    autoApprovals: Array.isArray(manifest.autoApprovals) ? manifest.autoApprovals.length : 0,
    pinnedAt: manifest.pinnedAt || manifest.updatedAt || null,
  }};
}
const doc = {
  schemaVersion: 2, generatedAt: new Date().toISOString(), episode,
  executionMapSha256: createHash("sha256").update(mapText).digest("hex"),
  planSha256: existsSync(resolve(root, "build/media_plan.json")) ? createHash("sha256").update(readFileSync(resolve(root, "build/media_plan.json"))).digest("hex") : null,
  stage: { id: current?.id || null, name: stage?.name || null, status: current?.state || "COMPLETED", exactCommand: commandFor(stage, episode), nextStageId: stage?.next || null },
  phase: recovery.phase || null,
  phaseStep: recovery.phaseStep || null,
  recovery: { lastValidCompleted: prior ? { id: prior.id, name: prior.name, reason: prior.reason } : null, firstRequired: current ? { id: current.id, name: current.name, state: current.state, reason: current.reason } : null, episodeEvidenceValid: recovery.episodeEvidenceValid, engineGateReady: recovery.engineGateReady, gateState: cursorGateState(gateState) },
  activeStages: activeStageProjection(map, recovery, {root, episode}),
  itemCursor: { completedItems: 0, totalItems: 0, remainingItems: 0, lastCompletedItem: null, failuresSoFar: 0, remainingAllocationIds: [] },
  acquisitionBudget: { planIsGapFree: recovery.stages?.find(row => row.id === "S18")?.state === "COMPLETED_VALID", autonomousRecovery: map.recovery || {} },
  contextFiles: { startup: map.resumeReadOrder || [], requiredNow: stage?.evidence || [] },
  nextAction: current ? `${current.id}: ${current.reason}` : "Episode has no incomplete canonical stage.",
};
if (!process.argv.includes("--dry-run")) { const out=resolve(root,"build/episode_cursor.json"), tmp=`${out}.${process.pid}.${Date.now()}.tmp`;writeFileSync(tmp,`${JSON.stringify(doc,null,2)}\n`);renameWithRetry(tmp,out,{removeSourceOnFailure:true}); }
console.log(`cursor ${episode}: last=${prior?.id || "none"}; next=${current?.id || "none"} (${current?.state || "COMPLETE"})`);
if (process.argv.includes("--json")) console.log(JSON.stringify(doc,null,2));
