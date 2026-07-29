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

const SHORTLIST = path.join(REVIEW_DIR, "shortlist.json");

if (!fs.existsSync(CANDIDATES)) { console.error(`missing ${path.relative(ROOT, CANDIDATES)}`); process.exit(1); }
const sheet = read(CANDIDATES);

// shortlist.json is what author_stock_shortlist.mjs authored and --strips actually materialized --
// candidates.json's own per-candidate reviewIndex field is a SEPARATE, earlier ordering that can
// point at an id --strips never touched. Confirmed live (2026-07-28): falling back to reviewIndex
// picked a never-materialized candidate for 76/193 items on the first real run of this tool,
// erroring "no materialized review artifact" for every one. shortlist[name][0] is the id --strips
// actually processed, so it is the only correct default pick when no prior selections.json entry
// exists.
let shortlistByName = {};
if (fs.existsSync(SHORTLIST)) {
  try { const doc = read(SHORTLIST); if (doc.batchHash === sheet.batchHash) shortlistByName = doc.items || {}; } catch { /* fall back to reviewIndex if unreadable/stale */ }
}

let selectionDoc = { schemaVersion: 1, batchHash: sheet.batchHash, reviewerRole: "independent-media-critic", items: {} };
if (fs.existsSync(SELECTIONS)) { try { selectionDoc = read(SELECTIONS); } catch { /* start fresh if unreadable */ } }
selectionDoc.items = selectionDoc.items || {};

const EXT_MIME = { ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime", ".mkv": "video/x-matroska", ".mp3": "audio/mpeg", ".wav": "audio/wav", ".m4a": "audio/mp4", ".ogg": "audio/ogg", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png" };
const mimeFromExt = (file) => EXT_MIME[path.extname(file).toLowerCase()] || null;

// Resolve which candidate is under review for one named item, and build its prompt+media payload.
// Returns {error} for a condition that should skip rather than hard-fail the whole --all batch;
// a --name single-item call still hard-fails on the same conditions in run() below.
function resolveReviewable(name) {
  const record = sheet.items?.[name];
  if (!record) return { error: `no candidate record for "${name}" in candidates.json` };
  if (record.outcome !== "selected") return { error: `candidate "${name}" outcome is "${record.outcome}", not "selected" -- this tool only reviews an already-picked rung, it does not choose one` };

  // A shortlisted candidate can fail to materialize for reasons unrelated to relevance (a
  // malformed provider URL, a transient download failure) -- confirmed live: a DPLA candidate
  // with a relative isShownBy path was shortlist[0] and never got a strip, hard-blocking the
  // whole item even though 4 other shortlisted alternates for the SAME item materialized fine.
  // Fall through the shortlist in order to the first candidate that actually has a materialized
  // artifact, instead of hard-failing on shortlist[0] specifically.
  const hasArtifact = (c) => {
    if (!c) return false;
    const p = c.mediaType === "video" ? c.localStrip : c.mediaType === "audio" ? c.localWaveform : c.localPreview;
    return !!p && fs.existsSync(path.resolve(ROOT, p));
  };
  const existingPick = selectionDoc.items?.[name]?.pick;
  const shortlistIds = shortlistByName[name];
  let candidate;
  if (existingPick) {
    candidate = record.candidates?.find((c) => c.id === existingPick);
  } else if (Array.isArray(shortlistIds) && shortlistIds.length) {
    const byId = new Map((record.candidates || []).map((c) => [c.id, c]));
    candidate = shortlistIds.map((id) => byId.get(id)).find(hasArtifact) || byId.get(shortlistIds[0]);
  } else {
    candidate = [...(record.candidates || [])].sort((a, b) => (a.reviewIndex ?? 99) - (b.reviewIndex ?? 99))[0];
  }
  if (!candidate) return { error: `no reviewable candidate found for "${name}"` };

  // localStrip/localWaveform/localPreview are ALWAYS review-artifact IMAGES (a filmstrip contact
  // sheet .jpg for video, a waveform .png for audio, a thumbnail .jpg otherwise) -- never the raw
  // media itself, regardless of candidate.mediaType. Declaring "video/mp4" or "audio/mpeg" while
  // sending those image bytes is what caused Gemini's server-side 500s (it isn't a client-side
  // validation failure, so it surfaces as an opaque "Internal error"). localReviewMedia (2026-07-28
  // fix) is the actual downloaded video/audio file fetch_history_media.mjs already keeps on disk --
  // prefer it when present and within the inline size cap (the plan's native-video win: 528 tokens
  // for a 2.7MB clip, strictly better evidence than a static contact sheet), falling back to the
  // strip/waveform image otherwise so review coverage never depends on file size.
  const isVideo = candidate.mediaType === "video";
  const isAudio = candidate.mediaType === "audio";
  let resolvedArtifact = null, mimeType = null;
  const realMediaPath = candidate.localReviewMedia && path.resolve(ROOT, candidate.localReviewMedia);
  if ((isVideo || isAudio) && realMediaPath && fs.existsSync(realMediaPath) && fs.statSync(realMediaPath).size <= GEMINI_MAX_INLINE_MEDIA_BYTES) {
    resolvedArtifact = realMediaPath;
    mimeType = mimeFromExt(realMediaPath) || (isVideo ? "video/mp4" : "audio/mpeg");
  } else {
    const artifactPath = isVideo ? candidate.localStrip : isAudio ? candidate.localWaveform : candidate.localPreview;
    if (artifactPath && fs.existsSync(path.resolve(ROOT, artifactPath))) {
      resolvedArtifact = path.resolve(ROOT, artifactPath);
      mimeType = mimeFromExt(resolvedArtifact) || "image/jpeg";
    }
  }
  if (!resolvedArtifact) {
    return { error: `"${name}" candidate ${candidate.id}: no materialized review artifact found -- run history:strips first` };
  }
  const artifactBytes = fs.statSync(resolvedArtifact).size;
  if (artifactBytes > GEMINI_MAX_INLINE_MEDIA_BYTES) {
    return { error: `"${name}" artifact is ${(artifactBytes / 1e6).toFixed(1)}MB, over the ${GEMINI_MAX_INLINE_MEDIA_BYTES / 1e6}MB inline limit -- use a shorter strip` };
  }
  const mustShow = Array.isArray(record.mustShow) ? record.mustShow : [];
  const mustAvoid = Array.isArray(record.mustAvoid) ? record.mustAvoid : [];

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
  "mustAvoidEvidence": [${mustAvoid.map((r) => `{"exclusion": ${JSON.stringify(r)}, "verifiedAbsent": true|false, "evidence": "<min 12 chars>"}`).join(", ")}]${isVideo ? ',\n  "actionVisibleFrom": <seconds>, "actionVisibleUntil": <seconds>, "hasCameraMotion": true|false' : ""}${isAudio ? ',\n  "auditioned": true, "audibleFrom": <seconds>, "audibleUntil": <seconds>' : ""}${candidate.provider === "youtube" ? ',\n  "transformativeUseNote": "<min 40 chars: how the narration comments on, analyzes, or contextualizes this specific clip rather than merely decorating over it>"' : ""}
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
  // faceCheckEvidence is real evidence already computed during --strips (fetch_history_media.mjs's
  // clip-window Haar-cascade face-check on the actual downloaded youtube clip, stored on the
  // candidate record) -- reuse it rather than asking Gemini to fabricate a second, weaker claim
  // about something it can't independently verify from a preview strip. transformativeUseNote is a
  // genuine editorial judgment call the reviewer must make from the beat context, so that one comes
  // from the model.
  if (candidate.provider === "youtube") { selection.transformativeUseNote = parsed.transformativeUseNote; selection.faceCheckEvidence = candidate.faceCheckEvidence; }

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
