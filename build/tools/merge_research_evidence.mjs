#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {flagValue} from "./lib/files.mjs";
import {readChannelProfile, resolveResearchPlaceholder} from "./lib/channel_research.mjs";
import {verifyAndMergeResearchDelta, serializeResearchMerge, recoverPendingResearchMerge, writeResearchMergeTransaction, ResearchTransportError} from "./lib/research_evidence.mjs";
import {requireStageContext} from "./lib/stage_context.mjs";
import {spawnSync} from "node:child_process";

// The claim/source ledgers are tracked, channel-owned research: an uncommitted merge left the channel dirty and
// blocked the next engine sync (Video 1, 2026-09-27). Commit exactly the ledger paths this merge changed.
function commitLedgerChanges(root, episode, relatives) {
  const git = args => spawnSync("git", args, {cwd: root, encoding: "utf8", windowsHide: true, shell: false});
  if (git(["rev-parse", "--is-inside-work-tree"]).status !== 0) return;
  const changed = relatives.filter(relative => String(git(["status", "--porcelain", "--", relative]).stdout || "").trim());
  if (!changed.length) return;
  const add = git(["add", "--", ...changed]);
  if (add.status !== 0) throw new Error(`research ledger add failed: ${add.stderr || add.stdout}`);
  const commit = git(["commit", "-q", "--no-verify", "-m", `research: ${episode} verified evidence merged into the claim ledger`, "--", ...changed]);
  if (commit.status !== 0) throw new Error(`research ledger commit failed: ${commit.stderr || commit.stdout}`);
}
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";

const ROOT = process.cwd();
const parseFile = file => JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
const sha256 = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
function assertNoSymlinkTraversal(root, relative) {
  let cursor = path.resolve(root);
  for (const part of String(relative).split(/[\\/]/)) {
    cursor = path.join(cursor, part);
    if (fs.existsSync(cursor) && fs.lstatSync(cursor).isSymbolicLink()) throw new Error(`refusing research evidence path through symlink/junction: ${relative}`);
  }
}
export async function mergeResearchEpisode({root = process.cwd(), inputPath, fetchImpl = globalThis.fetch, now = new Date()} = {}) {
  if (typeof inputPath !== "string" || !inputPath.trim()) throw new Error("usage: node build/tools/merge_research_evidence.mjs --input research/EP###/candidate_ledger_delta.json");
  const base = path.resolve(root), deltaFile = path.resolve(base, inputPath);
  if (path.isAbsolute(inputPath) || !deltaFile.startsWith(`${base}${path.sep}`) || !fs.existsSync(deltaFile)) throw new Error("candidate ledger delta must be a current project-relative file");
  assertNoSymlinkTraversal(base, inputPath);
  const deltaBytes = fs.readFileSync(deltaFile);
  const delta = JSON.parse(deltaBytes.toString("utf8").replace(/^\uFEFF/, ""));
  const episode = String(delta.episode || "").toUpperCase();
  if (!/^EP\d{3}$/.test(episode)) throw new Error("candidate ledger delta episode must match EP###");
  const researchRelative = `research/${episode}/evidence_research.json`;
  const queryPlanRelative = `research/${episode}/evidence_queries.json`;
  assertNoSymlinkTraversal(base, queryPlanRelative);
  assertNoSymlinkTraversal(base, researchRelative);
  const queryPlanFile = path.join(base, ...queryPlanRelative.split("/"));
  const researchFile = path.join(base, ...researchRelative.split("/"));
  await recoverPendingResearchMerge({root: base, episode});
  if (!fs.existsSync(queryPlanFile) || !fs.existsSync(researchFile)) throw new Error("current evidence query plan and research plan are required before candidate merge");
  const queryPlanBytes = fs.readFileSync(queryPlanFile);
  const expectedQueryPlanSha256 = sha256(queryPlanBytes);
  const queryPlan = JSON.parse(queryPlanBytes.toString("utf8").replace(/^\uFEFF/, ""));
  const evidenceResearch = parseFile(researchFile);
  if (evidenceResearch.queryPlanSha256 !== expectedQueryPlanSha256) throw new Error("evidence research plan hash does not match the current query plan");

  const profile = readChannelProfile(base);
  const claimsRelative = resolveResearchPlaceholder(base, "{channelProfile.research.claimsFile}", episode, profile);
  const sourcesRelative = resolveResearchPlaceholder(base, "{channelProfile.research.sourcesFile}", episode, profile);
  if (!claimsRelative || !sourcesRelative) throw new Error("channel profile must declare both research.claimsFile and research.sourcesFile for live evidence merge");
  const claimsFile = path.join(base, ...claimsRelative.split("/"));
  const sourcesFile = path.join(base, ...sourcesRelative.split("/"));
  assertNoSymlinkTraversal(base, claimsRelative);
  assertNoSymlinkTraversal(base, sourcesRelative);
  if (!fs.existsSync(claimsFile) || !fs.existsSync(sourcesFile)) throw new Error("configured channel claim/source ledgers must exist before live evidence merge");
  const claimsOriginal = fs.readFileSync(claimsFile, "utf8");
  const sourcesOriginal = fs.readFileSync(sourcesFile, "utf8");
  const researchOriginal = fs.readFileSync(researchFile, "utf8");
  const result = await verifyAndMergeResearchDelta({
    root: base,
    episode,
    queryPlan,
    expectedQueryPlanSha256,
    delta,
    candidateLedgerDeltaSha256: sha256(deltaBytes),
    claimsLedger: JSON.parse(claimsOriginal.replace(/^\uFEFF/, "")),
    sourcesLedger: JSON.parse(sourcesOriginal.replace(/^\uFEFF/, "")),
    fetchImpl,
    now,
  });
  const serialized = serializeResearchMerge({claimsOriginal, sourcesOriginal, researchOriginal, result});
  writeResearchMergeTransaction({
    root: base,
    episode,
    outputs: [[claimsRelative, serialized.claims], [sourcesRelative, serialized.sources], [researchRelative, serialized.research]],
  });
  commitLedgerChanges(base, episode, [claimsRelative, sourcesRelative]);
  return { ...result, claimsRelative, sourcesRelative };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const inputPath = flagValue(args, "--input");
  verifyGateIntegrity("merge_research_evidence.mjs");
  requireStageContext("merge_research_evidence");
  try {
    if (!inputPath) throw new Error("usage: node build/tools/merge_research_evidence.mjs --input research/EP###/candidate_ledger_delta.json");
    const result = await mergeResearchEpisode({root: ROOT, inputPath});
    console.log(`LIVE EVIDENCE MERGED: ${result.statusCounts.verified} verified, ${result.unresolvedCount} unresolved query(s); claims=${result.claimsRelative}; sources=${result.sourcesRelative}`);
  } catch (error) {
    if (error instanceof ResearchTransportError) {
      console.error("FAILURE_CLASSIFICATION=provider-retryable");
      console.error("PROVIDER=web-research-source-fetch");
      console.error(error.message);
      process.exitCode = 75;
    } else throw error;
  }
}
