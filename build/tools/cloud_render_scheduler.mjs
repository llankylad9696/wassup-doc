#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createModalProviders } from "./lib/render_providers/modal.mjs";
import { collectChapterInputs } from "./lib/render_providers/provider.mjs";
import { verifyShardProvenance } from "./lib/render_providers/provenance.mjs";

export const STARTER_RATE = Object.freeze({ coreSecond: 0.0000131, gibSecond: 0.00000222 });
const LEDGER_PATH = "build/runtime/render_workspace_ledger.json";
const cycleNow = date => `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;

export function estimatedCost({ cpu, memoryGiB, estimatedSeconds }) {
  return cpu * estimatedSeconds * STARTER_RATE.coreSecond + memoryGiB * estimatedSeconds * STARTER_RATE.gibSecond;
}

export function chapterRenderShards({ videoId, renderRunId, chapters, rendererGitSha, renderContractSha, assetManifestSha }) {
  if (!Array.isArray(chapters) || !chapters.length) throw new Error("chapter shard plan is empty");
  return chapters.map(chapter => {
    if (!chapter?.id || !chapter.inputFingerprint || !Number.isInteger(chapter.frameStart) || !Number.isInteger(chapter.frameEnd) || chapter.frameStart < 0 || chapter.frameEnd < chapter.frameStart) throw new Error("each chapter shard requires an id, fingerprint, and valid frame bounds");
    return {
      videoId, renderRunId, shardId: chapter.id, chapterId: chapter.id,
      chapterInputFingerprint: chapter.inputFingerprint,
      frameRange: [chapter.frameStart, chapter.frameEnd],
      frameCount: chapter.frameEnd - chapter.frameStart + 1,
      expectedFrameCount: chapter.totalFrameCount,
      expectedDurationSeconds: chapter.durationSeconds,
      estimatedSeconds: chapter.estimatedSeconds,
      localInputRoot: chapter.localInputRoot,
      chapterPath: chapter.path,
      inputFiles: chapter.inputFiles || (chapter.localInputRoot && chapter.path
        ? collectChapterInputs(chapter.localInputRoot, chapter.path) : undefined),
      rendererGitSha, renderContractSha, assetManifestSha,
    };
  });
}

export function assertLedgerBudget(ledger, workspaceId, cycle, cost, ceiling) {
  const used = ledger.workspaces?.[workspaceId]?.cycles?.[cycle]?.estimatedUsd || 0;
  if (used + cost > ceiling) throw new Error(`workspace ${workspaceId} ceiling would be exceeded`);
}

export function recordLedgerCharge(ledger, workspaceId, cycle, cost) {
  ledger.workspaces ||= {};
  ledger.workspaces[workspaceId] ||= { cycles: {} };
  const entry = ledger.workspaces[workspaceId].cycles[cycle] ||= { estimatedUsd: 0, renders: 0 };
  entry.estimatedUsd += cost;
  entry.renders += 1;
}

export function weightedLeastUsed(providers, ledger, cycle) {
  return [...providers].sort((a, b) => {
    const used = id => ledger.workspaces?.[id]?.cycles?.[cycle]?.estimatedUsd || 0;
    return used(a.workspaceId) - used(b.workspaceId) || a.workspaceId.localeCompare(b.workspaceId);
  });
}

export function classifyRenderError(error) {
  const value = String(error?.classification || error?.code || error?.name || "").toLowerCase();
  if (/timeout|unavailable|resource|preempt|internal|network|temporar/.test(value)) return "transient";
  if (/invalid|manifest|provenance|permission|unauthor/.test(value)) return "permanent";
  return error?.retryable === true ? "transient" : "permanent";
}

function readLedger(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return { schemaVersion: 1, workspaces: {} }; }
}
function writeLedger(file, ledger) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(ledger, null, 2)}\n`, { flag: "wx" });
  fs.renameSync(temp, file);
}

function adjustLedgerCharge(ledger, workspaceId, cycle, delta) {
  const entry = ledger.workspaces[workspaceId].cycles[cycle];
  entry.estimatedUsd = Math.max(0, entry.estimatedUsd + delta);
}

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      results[index] = await fn(items[index], index);
    }
  }));
  return results;
}

export async function renderShards(shards, {
  config = JSON.parse(fs.readFileSync("build/config/render_backends.json", "utf8")),
  providers,
  localProvider,
  ledgerFile = LEDGER_PATH,
  now = new Date(),
} = {}) {
  if (!Array.isArray(shards) || !shards.length) throw new Error("renderShards requires at least one shard");
  if (!config || typeof config.enabled !== "boolean" || !["local", "modal"].includes(config.backend) && !/^modal:[A-Za-z0-9_-]+$/.test(config.backend || "")) throw new Error("invalid render backend configuration");
  if (!config.resources || ![1, 2].includes(config.resources.cpu) || ![2, 4].includes(config.resources.memoryGiB)) throw new Error("render CPU and memory must use configured benchmark sizes");
  if (!["NORMAL", "FAST", "TURBO"].includes(config.mode)) throw new Error("invalid render mode");
  if (config.frameRangeSharding !== false) throw new Error("frame-range sharding is disabled until pixel-equivalence is proven");
  const configuredCeiling = config.ceilingUsdPerWorkspaceCycle ?? 25;
  if (!Number.isFinite(configuredCeiling) || configuredCeiling < 0 || configuredCeiling > 30) throw new Error("workspace cycle ceiling must be between zero and thirty dollars");
  for (const shard of shards) if (!Number.isFinite(Number(shard.estimatedSeconds)) || Number(shard.estimatedSeconds) <= 0) throw new Error(`shard ${shard.shardId || "unknown"} requires a positive estimatedSeconds`);
  if (config.enabled && config.backend !== "local") {
    const chapters = new Set();
    for (const shard of shards) {
      if (!shard.chapterId || !shard.chapterInputFingerprint || chapters.has(shard.chapterId)) throw new Error("cloud sharding requires one fingerprinted shard per chapter");
      chapters.add(shard.chapterId);
    }
  }
  if (!config.enabled || config.backend === "local") return Promise.all(shards.map(shard => localProvider.renderShard(shard)));
  const modalProviders = providers || await createModalProviders();
  let eligible = modalProviders;
  if (config.backend?.startsWith("modal:")) {
    const selected = config.backend.slice("modal:".length);
    eligible = modalProviders.filter(provider => provider.workspaceId === selected);
  }
  if (!eligible.length) throw new Error("Modal backend enabled but no matching complete workspace credentials were found");
  const cycle = cycleNow(now), ceiling = configuredCeiling;
  const ledger = readLedger(ledgerFile);
  if (config.mode !== "TURBO") eligible = [weightedLeastUsed(eligible, ledger, cycle)[0]];
  const attemptsPerWorkspace = 2;
  const workers = config.mode === "TURBO" ? eligible.length * (config.maxContainers?.TURBO || 100)
    : config.mode === "FAST" ? (config.maxContainers?.FAST || 100) : (config.maxContainers?.NORMAL || 48);
  let results, passedVerification = false;
  try {
  await Promise.all(eligible.map(provider => provider.prepareRun?.(shards)));
  results = await mapLimit(shards, workers, async shard => {
    const estimatedSeconds = Number(shard.estimatedSeconds || 60);
    const estimated = estimatedCost({ cpu: config.resources.cpu, memoryGiB: config.resources.memoryGiB, estimatedSeconds });
    const failures = [];
    const ordered = weightedLeastUsed(eligible, ledger, cycle);
    for (const provider of ordered) {
      try {
        assertLedgerBudget(ledger, provider.workspaceId, cycle, estimated, ceiling);
        recordLedgerCharge(ledger, provider.workspaceId, cycle, estimated);
        writeLedger(ledgerFile, ledger); // reserve before dispatch so concurrent shards cannot cross the ceiling
      } catch { failures.push("ceiling"); continue; }
      let result;
      for (let attempt = 0; attempt < attemptsPerWorkspace; attempt++) {
        if (attempt > 0) {
          try {
            assertLedgerBudget(ledger, provider.workspaceId, cycle, estimated, ceiling);
            recordLedgerCharge(ledger, provider.workspaceId, cycle, estimated);
            writeLedger(ledgerFile, ledger);
          } catch { failures.push("ceiling"); break; }
        }
        try {
          const maxContainers = config.maxContainers?.[config.mode] || (config.mode === "FAST" ? 100 : 48);
          result = await provider.renderShard({ ...shard, workspaceId: provider.workspaceId, resources: config.resources, maxContainers });
          if (result.workspaceId !== provider.workspaceId) throw new Error("provider workspace provenance mismatch");
          const seconds = (Number(result.totalWorkerMs ?? result.renderMs) + Number(result.startupMs || 0)) / 1000 || estimatedSeconds;
          adjustLedgerCharge(ledger, provider.workspaceId, cycle,
            estimatedCost({ cpu: config.resources.cpu, memoryGiB: config.resources.memoryGiB, estimatedSeconds: seconds }) - estimated);
          writeLedger(ledgerFile, ledger);
          return result;
        } catch (error) {
          const classification = classifyRenderError(error);
          failures.push(classification);
          if (classification !== "transient") break;
        }
      }
    }
    if (failures.includes("permanent") && !failures.includes("transient")) throw new Error(`shard ${shard.shardId} rejected after permanent provider failure`);
    return localProvider.renderShard(shard);
  });
  verifyShardProvenance(results, {
    videoId: shards[0].videoId, renderRunId: shards[0].renderRunId,
    expectedFrameCount: shards[0].expectedFrameCount,
    expectedShardIds: shards.map(shard => shard.shardId),
  });
  passedVerification = true;
  return results;
  } finally {
    const cleanup = await Promise.allSettled(eligible.map(provider => provider.cleanupRuns?.()));
    await Promise.allSettled(eligible.map(provider => provider.close?.()));
    if (passedVerification && cleanup.some(item => item.status === "rejected")) throw new Error("Modal run Volume cleanup failed after provenance verification");
  }
}

export function verifyAssembly(shards, identity) { return verifyShardProvenance(shards, identity); }
