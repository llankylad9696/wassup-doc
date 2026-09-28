#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {fileURLToPath} from "node:url";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {readJson, renameWithRetry} from "./lib/files.mjs";
import {runLlmTask} from "./lib/llm_client.mjs";
import {loadEnv} from "./lib/env.mjs";
import {configuredGeminiKeyCount, mediaReviewConcurrency, recentGeminiSharedScopeSignal, runWithConcurrency} from "./lib/llm_limits.mjs";
import {FINAL_WATCHTHROUGH_REVIEW, finalWatchthroughPrompt, finalWatchthroughSheetPath, safeProjectFile, sha256File} from "./lib/final_watchthrough.mjs";

verifyGateIntegrity("llm_review_final_watchthrough.mjs");
const root = process.cwd(), args = process.argv.slice(2), ep = String(args.find(value => /^EP\d{3}$/i.test(value)) || process.env.EPISODE_ID || "").toUpperCase();
if (!/^EP\d{3}$/.test(ep)) throw new Error("usage: npm run audit:semantic:final-watchthrough:llm -- EP###");
const reviewerRunId = String(process.env.STAGE_RUN_ID || "");
if (!reviewerRunId) throw new Error("final watch-through reviewer needs a stage_runner identity");
const sheetRelative = finalWatchthroughSheetPath(ep), sheetFile = safeProjectFile(root, sheetRelative, "final watch-through sheet");
if (!fs.existsSync(sheetFile)) throw new Error(`missing ${sheetRelative}; run final watch-through frame extraction first`);
const sheet = readJson(sheetFile);
if (sheet.episode !== ep || !sheet.producerRunId || sheet.producerRunId === reviewerRunId || !/^[a-f0-9]{64}$/i.test(String(sheet.finalSha256 || ""))) throw new Error("final watch-through sheet is stale or producer/reviewer stage identities are not independent");
const passFile = path.join(root, "build", "semantic_qa_pass.json"), routingFile = path.join(root, "build", "config", "llm_routing.json");
if (!fs.existsSync(passFile) || !fs.existsSync(routingFile)) throw new Error("final watch-through requires current per-beat semantic QA and model routing evidence");
const sourceHashes = sheet.sourceHashes || {};
for (const [relative, expected] of Object.entries(sourceHashes)) {
  const file = safeProjectFile(root, relative, "final watch-through source");
  if (!fs.existsSync(file) || sha256File(file) !== expected) throw new Error(`final watch-through source changed before review: ${relative}`);
}
const sourceFile = fileURLToPath(import.meta.url), verifierFile = path.join(root, "build", "tools", "audit_final_watchthrough.mjs");
const reviewerSourceSha256 = sha256File(sourceFile), verifierSourceSha256 = sha256File(verifierFile), routingSha256 = sha256File(routingFile), sheetSha256 = sha256File(sheetFile);
const promptFor = sample => finalWatchthroughPrompt(sample);
const inputHashFor = sample => crypto.createHash("sha256").update(JSON.stringify({
  schemaVersion: 1, task: "final-watchthrough-semantic-review", episode: ep, finalSha256: sheet.finalSha256,
  reviewerSourceSha256, verifierSourceSha256, routingSha256, sheetSha256, sample: sample.beat,
  frames: sample.frames.map(frame => frame.sha256), prompt: promptFor(sample),
})).digest("hex");
const lanes = mediaReviewConcurrency({keyCount: configuredGeminiKeyCount(loadEnv(root)), sharedScope: recentGeminiSharedScopeSignal(root)});
const outputFile = safeProjectFile(root, FINAL_WATCHTHROUGH_REVIEW, "final watch-through review output");
let prior = null;
try { prior = readJson(outputFile); } catch { /* no reusable final-file judgments */ }
const counts = new Map();
for (const row of prior?.verdicts || []) counts.set(row.beat, (counts.get(row.beat) || 0) + 1);
const priorByBeat = new Map((prior?.verdicts || []).filter(row => counts.get(row.beat) === 1).map(row => [row.beat, row]));
const verdicts = new Array(sheet.samples.length), samples = sheet.samples;
for (let index = 0; index < samples.length; index += 1) {
  const sample = samples[index], cached = priorByBeat.get(sample.beat), inputHash = inputHashFor(sample);
  if (cached?.reviewInputSha256 === inputHash && cached?.reviewerRunId !== sheet.producerRunId && ["PASS", "FAIL"].includes(cached.verdict) && cached.authoredBy?.model) verdicts[index] = {...cached, reusedFromReviewerRunId: prior.reviewerRunId};
}
const flush = () => {
  const temp = `${outputFile}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify({schemaVersion: 1, episode: ep, reviewedAt: new Date().toISOString(), reviewerRunId,
    producerRunId: sheet.producerRunId, finalSha256: sheet.finalSha256, reviewSheetSha256: sheetSha256, sourceHashes,
    reviewerSourceSha256, verifierSourceSha256, routingSha256,
    inputHashes: Object.fromEntries(samples.map(sample => [sample.beat, inputHashFor(sample)])), verdicts: verdicts.filter(Boolean)}, null, 2)}\n`, {flag: "wx"});
  renameWithRetry(temp, outputFile, {removeSourceOnFailure: true});
};
const pending = samples.map((sample, index) => ({sample, index})).filter(row => !verdicts[row.index]);
await runWithConcurrency(pending, async ({sample, index}) => {
  const media = sample.frames.map(frame => {
    const file = safeProjectFile(root, frame.path, "final watch-through sampled frame");
    if (!fs.existsSync(file) || sha256File(file) !== frame.sha256) throw new Error(`sample frame changed before review: ${frame.path}`);
    return {mimeType: "image/png", base64: fs.readFileSync(file).toString("base64")};
  });
  const result = await runLlmTask(root, "semantic-frame-review", {
    userText: promptFor(sample), media, jsonMode: true, episode: ep, transmissionPurpose: "semantic-frame-review",
  });
  if (result.fallback) throw new Error(`final watch-through reviewer route unavailable for ${sample.beat}: ${result.reason}`);
  let parsed;
  try { parsed = JSON.parse(result.text); }
  catch (error) { throw new Error(`final watch-through review for ${sample.beat} was not JSON: ${error.message}`); }
  verdicts[index] = {
    beat: sample.beat, frames: sample.frames.map(frame => ({path: frame.path, sha256: frame.sha256, timestampSeconds: frame.timestampSeconds})),
    verdict: parsed.verdict, narrationVisualMatch: parsed.narrationVisualMatch, textOverflow: parsed.textOverflow,
    observedNarration: parsed.observedNarration, note: parsed.note, reviewInputSha256: inputHashFor(sample), authoredBy: result.authoredBy,
  };
  flush();
}, lanes);
flush();
console.log(`final watch-through review draft written: ${FINAL_WATCHTHROUGH_REVIEW}; run audit_final_watchthrough.mjs ${ep} --verify as a separate stage`);
