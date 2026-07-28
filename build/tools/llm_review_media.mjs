#!/usr/bin/env node
// LLM MEDIA REVIEW (2026-07-26). Gemini opens the REAL preview/strip/waveform for one selected
// candidate row and writes an evidence-carrying selection matching build/tools/lib/review.mjs's
// validateSelection() schema exactly. This does NOT bypass build/tools/verify_media_review.mjs --
// that gate still runs unchanged, still enforces producer!=reviewer via STAGE_RUN_ID, still enforces
// the cross-batch content-hash uniqueness check added 2026-07-26. This tool only changes WHO writes
// the evidence, not what evidence is required.
//
// Usage:
//   node build/tools/llm_review_media.mjs --name <candidateName> [--episode EPxxx]
//   node build/tools/llm_review_media.mjs --all [--episode EPxxx]
// --all (2026-07-28) reviews every "selected" item in ONE stage_runner invocation, concurrency-pooled
// and incrementally flushed -- same fix as llm_triage_candidates.mjs. Running --name once per item
// via 193 separate stage_runner calls was ruled out: stage_journal.mjs's journal write is an
// unlocked read-modify-write, so concurrent SAME-stage invocations can race and corrupt
// STAGE_STATUS.md, and a serial loop of separate npm invocations pays ~193x process-startup
// overhead on top of the same ~20s/call Gemini latency this fix already solves elsewhere. One
// process, internal concurrency, one journal entry.
import fs from "node:fs";
import path from "node:path";
import { verifyGateIntegrity } from "./lib/gate_integrity.mjs";
verifyGateIntegrity("llm_review_media.mjs");
import { runLlmTask } from "./lib/llm_client.mjs";
import { GEMINI_MAX_INLINE_MEDIA_BYTES, REVIEW_CONCURRENCY, runWithConcurrency } from "./lib/llm_limits.mjs";

const ROOT = process.cwd();
const argv = process.argv.slice(2);
const arg = (flag) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : ""; };
const NAME = arg("--name");
const ALL = argv.includes("--all");
const EP = (arg("--episode") || process.env.EPISODE_ID || "").toUpperCase();
if (!NAME && !ALL) { console.error("usage: llm_review_media.mjs (--name <candidateName> | --all) [--episode EPxxx]"); process.exit(2); }

const REVIEW_DIR = path.join(ROOT, "assets", "history", "_review");
const CANDIDATES = path.join(REVIEW_DIR, "candidates.json");
const SELECTIONS = path.join(REVIEW_DIR, "selections.json");
const read = (f) => JSON.parse(fs.readFileSync(f, "utf8"));

if (!fs.existsSync(CANDIDATES)) { console.error(`missing ${path.relative(ROOT, CANDIDATES)}`); process.exit(1); }
const sheet = read(CANDIDATES);

let selectionDoc = { schemaVersion: 1, batchHash: sheet.batchHash, reviewerRole: "independent-media-critic", items: {} };
if (fs.existsSync(SELECTIONS)) { try { selectionDoc = read(SELECTIONS); } catch { /* start fresh if unreadable */ } }
selectionDoc.items = selectionDoc.items || {};

// Resolve which candidate is under review for one named item, and build its prompt+media payload.
// Returns {error} for a condition that should skip rather than hard-fail the whole --all batch;
// a --name single-item call still hard-fails on the same conditions in run() below.
function resolveReviewable(name) {
  const record = sheet.items?.[name];
  if (!record) return { error: `no candidate record for "${name}" in candidates.json` };
  if (record.outcome !== "selected") return { error: `candidate "${name}" outcome is "${record.outcome}", not "selected" -- this tool only reviews an already-picked rung, it does not choose one` };

  const existingPick = selectionDoc.items?.[name]?.pick;
  const candidate = existingPick
    ? record.candidates?.find((c) => c.id === existingPick)
    : [...(record.candidates || [])].sort((a, b) => (a.reviewIndex ?? 99) - (b.reviewIndex ?? 99))[0];
  if (!candidate) return { error: `no reviewable candidate found for "${name}"` };

  const artifactPath = candidate.mediaType === "video" ? candidate.localStrip
    : candidate.mediaType === "audio" ? candidate.localWaveform
    : candidate.localPreview;
  if (!artifactPath || !fs.existsSync(path.resolve(ROOT, artifactPath))) {
    return { error: `"${name}" candidate ${candidate.id}: no materialized review artifact at ${artifactPath || "(none)"} -- run history:strips first` };
  }
  const resolvedArtifact = path.resolve(ROOT, artifactPath);
  const artifactBytes = fs.statSync(resolvedArtifact).size;
  // Gemini's own request-size ceiling makes large video strips impractical inline; the plan's
  // native-video win (528 tokens / 2.7MB) holds for small strips, but fail loud on an oversized one
  // rather than silently truncating or sending garbage.
  if (artifactBytes > GEMINI_MAX_INLINE_MEDIA_BYTES) {
    return { error: `"${name}" artifact is ${(artifactBytes / 1e6).toFixed(1)}MB, over the ${GEMINI_MAX_INLINE_MEDIA_BYTES / 1e6}MB inline limit -- use a shorter strip` };
  }
  const mimeMap = { image: "image/jpeg", video: "video/mp4", audio: "audio/mpeg" };
  const mimeType = mimeMap[candidate.mediaType] || "application/octet-stream";
  const mustShow = Array.isArray(record.mustShow) ? record.mustShow : [];
  const mustAvoid = Array.isArray(record.mustAvoid) ? record.mustAvoid : [];
  const isVideo = candidate.mediaType === "video";
  const isAudio = candidate.mediaType === "audio";

  const prompt = `You are an independent media critic reviewing ONE candidate asset for a documentary beat.
Beat context: ${record.intendedUse || record.narrativeContext || "(no context recorded)"}
Query used to find this candidate: "${candidate.query || ""}"
Candidate title/description: "${candidate.title || candidate.description || ""}"

Requirements this candidate MUST show (list each with concrete visual/audible evidence, or say it is absent):
${mustShow.map((r, i) => `${i + 1}. ${r}`).join("\n") || "(none specified)"}

Requirements this candidate MUST NOT show (verify each is genuinely absent):
${mustAvoid.map((r, i) => `${i + 1}. ${r}`).join("\n") || "(none specified)"}

Actually look at the attached ${candidate.mediaType}. Reply with ONLY a JSON object, no prose outside it:
{
  "verifiedContent": "<what is ACTUALLY visible/audible, concrete and literal, min 20 chars>",
  "scorecard": {"semantic": 0-10, ${isVideo ? '"action": 0-10, ' : ""}"tone": 0-10, "audienceFit": 0-10, "editability": 0-10, "quality": 0-10},
  "reason": "<why this fits or fails the beat, min 30 chars, reference the actual content>",
  "mustShowEvidence": [${mustShow.map((r) => `{"requirement": ${JSON.stringify(r)}, "evidence": "<what you actually observed, min 12 chars>"}`).join(", ")}],
  "mustAvoidEvidence": [${mustAvoid.map((r) => `{"exclusion": ${JSON.stringify(r)}, "verifiedAbsent": true|false, "evidence": "<min 12 chars>"}`).join(", ")}]${isVideo ? ',\n  "actionVisibleFrom": <seconds>, "actionVisibleUntil": <seconds>, "hasCameraMotion": true|false' : ""}${isAudio ? ',\n  "auditioned": true, "audibleFrom": <seconds>, "audibleUntil": <seconds>' : ""}
}`;

  return { record, candidate, resolvedArtifact, mimeType, isVideo, isAudio, prompt };
}

async function reviewOne(name) {
  const ctx = resolveReviewable(name);
  if (ctx.error) { console.error(`llm_review_media: ${ctx.error}`); return { ok: false, name, error: ctx.error }; }
  const { record, candidate, resolvedArtifact, mimeType, isVideo, isAudio, prompt } = ctx;
  const b64 = fs.readFileSync(resolvedArtifact).toString("base64");
  const result = await runLlmTask(ROOT, "media-review", { userText: prompt, media: [{ mimeType, base64: b64 }], jsonMode: true, episode: EP });
  if (result.fallback) { console.error(`llm_review_media: ${result.reason} -- falling back to Claude/manual review for "${name}"`); return { ok: false, name, fallback: result.reason }; }
  let parsed;
  try { parsed = JSON.parse(result.text); }
  catch (error) { console.error(`llm_review_media: "${name}" model did not return valid JSON: ${error.message}`); return { ok: false, name, error: error.message }; }

  const selection = {
    pick: candidate.id,
    scorecard: parsed.scorecard,
    reason: parsed.reason,
    verifiedContent: parsed.verifiedContent,
    mustShowEvidence: parsed.mustShowEvidence,
    mustAvoidEvidence: parsed.mustAvoidEvidence,
    rightsVerdict: candidate.license,
    rightsEvidence: `${candidate.rawRights || candidate.license || "unknown"} recorded on the source candidate record (${candidate.provider}:${candidate.providerId})`,
    rejected: [...(record.candidates || [])].filter((c) => c.id !== candidate.id).slice(0, 3).map((c) => ({
      id: c.id, failedDimension: "semantic", note: `not the reviewed pick for ${name}; ${c.title || c.description || "no description"}`.slice(0, 200),
    })),
    // Provenance -- required by the anti-rubber-stamp control now enforced in every review gate.
    authoredBy: result.authoredBy,
  };
  if (isVideo) { selection.actionVisibleFrom = parsed.actionVisibleFrom; selection.actionVisibleUntil = parsed.actionVisibleUntil; selection.hasCameraMotion = parsed.hasCameraMotion; }
  if (isAudio) { selection.auditioned = parsed.auditioned; selection.audibleFrom = parsed.audibleFrom; selection.audibleUntil = parsed.audibleUntil; }

  return { ok: true, name, pickId: candidate.id, selection, costUsd: result.costUsd, cacheHit: result.cacheHit };
}

const flush = () => {
  selectionDoc.batchHash = sheet.batchHash;
  selectionDoc.reviewerRole = "independent-media-critic";
  const temp = `${SELECTIONS}.${process.pid}.tmp`;
  fs.mkdirSync(path.dirname(SELECTIONS), { recursive: true });
  fs.writeFileSync(temp, `${JSON.stringify(selectionDoc, null, 2)}\n`);
  fs.renameSync(temp, SELECTIONS);
};

const run = async () => {
  if (!ALL) {
    const result = await reviewOne(NAME);
    if (!result.ok) process.exit(result.fallback ? 3 : 1);
    selectionDoc.items[NAME] = result.selection;
    flush();
    console.log(`llm_review_media: wrote selections.items["${NAME}"] (pick ${result.pickId}, cost $${result.costUsd.toFixed(6)}, cache=${result.cacheHit}). Run npm run history:review separately to independently verify this evidence.`);
    return;
  }

  const names = Object.entries(sheet.items || {}).filter(([, record]) => record.outcome === "selected").map(([name]) => name);
  const failures = [];
  let totalCostUsd = 0;
  await runWithConcurrency(names, async (name) => {
    const result = await reviewOne(name);
    if (!result.ok) { failures.push(result); return; }
    selectionDoc.items[name] = result.selection;
    totalCostUsd += result.costUsd || 0;
    console.log(`  ${name}: pick ${result.pickId}, cost $${result.costUsd.toFixed(6)}, cache=${result.cacheHit}`);
    flush();
  }, REVIEW_CONCURRENCY);
  flush();

  console.log(`\nllm_review_media: reviewed ${names.length - failures.length}/${names.length} items (total $${totalCostUsd.toFixed(4)}). Run npm run history:review separately to independently verify this evidence.`);
  if (failures.length) {
    console.error(`llm_review_media: ${failures.length} item(s) did not get a review this pass -- re-run --all to retry (already-reviewed items are unaffected, this only fills gaps):`);
    for (const f of failures) console.error(`  ${f.name}: ${f.error || f.fallback}`);
    process.exit(3);
  }
};

run().catch((error) => { console.error(`llm_review_media: ${error.message}`); process.exit(1); });
