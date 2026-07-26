#!/usr/bin/env node
// LLM MEDIA REVIEW (2026-07-26). Gemini opens the REAL preview/strip/waveform for one selected
// candidate row and writes an evidence-carrying selection matching build/tools/lib/review.mjs's
// validateSelection() schema exactly. This does NOT bypass build/tools/verify_media_review.mjs --
// that gate still runs unchanged, still enforces producer!=reviewer via STAGE_RUN_ID, still enforces
// the cross-batch content-hash uniqueness check added 2026-07-26. This tool only changes WHO writes
// the evidence, not what evidence is required.
//
// Usage: node build/tools/llm_review_media.mjs --name <candidateName> [--episode EPxxx]
// Reads assets/history/_review/candidates.json, calls Gemini (llm_client.mjs task "media-review")
// on the picked candidate's local preview/strip/waveform, and MERGES the result into
// assets/history/_review/selections.json under selection.items[name] -- the exact file
// verify_media_review.mjs already reads. A human/Claude still runs verify_media_review.mjs
// separately (a different STAGE_RUN_ID) to accept or reject it -- this tool authors, it never
// self-approves.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { verifyGateIntegrity } from "./lib/gate_integrity.mjs";
verifyGateIntegrity("llm_review_media.mjs");
import { runLlmTask } from "./lib/llm_client.mjs";
import { GEMINI_MAX_INLINE_MEDIA_BYTES } from "./lib/llm_limits.mjs";

const ROOT = process.cwd();
const argv = process.argv.slice(2);
const arg = (flag) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : ""; };
const NAME = arg("--name");
const EP = (arg("--episode") || process.env.EPISODE_ID || "").toUpperCase();
if (!NAME) { console.error("usage: llm_review_media.mjs --name <candidateName> [--episode EPxxx]"); process.exit(2); }

const REVIEW_DIR = path.join(ROOT, "assets", "history", "_review");
const CANDIDATES = path.join(REVIEW_DIR, "candidates.json");
const SELECTIONS = path.join(REVIEW_DIR, "selections.json");
const read = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
const sha256File = (f) => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");

if (!fs.existsSync(CANDIDATES)) { console.error(`missing ${path.relative(ROOT, CANDIDATES)}`); process.exit(1); }
const sheet = read(CANDIDATES);
const record = sheet.items?.[NAME];
if (!record) { console.error(`no candidate record for "${NAME}" in candidates.json`); process.exit(1); }
if (record.outcome !== "selected") { console.error(`candidate "${NAME}" outcome is "${record.outcome}", not "selected" -- this tool only reviews a already-picked rung, it does not choose one`); process.exit(1); }

// Find the picked candidate. If selections.json already names a pick for this item, honor it;
// otherwise the highest-ranked candidate in this rung (reviewIndex 0) is the one under review.
let selectionDoc = { schemaVersion: 1, batchHash: sheet.batchHash, reviewerRole: "independent-media-critic", items: {} };
if (fs.existsSync(SELECTIONS)) { try { selectionDoc = read(SELECTIONS); } catch { /* start fresh if unreadable */ } }
const existingPick = selectionDoc.items?.[NAME]?.pick;
const candidate = existingPick
  ? record.candidates?.find((c) => c.id === existingPick)
  : [...(record.candidates || [])].sort((a, b) => (a.reviewIndex ?? 99) - (b.reviewIndex ?? 99))[0];
if (!candidate) { console.error(`no reviewable candidate found for "${NAME}"`); process.exit(1); }

const artifactPath = candidate.mediaType === "video" ? candidate.localStrip
  : candidate.mediaType === "audio" ? candidate.localWaveform
  : candidate.localPreview;
if (!artifactPath || !fs.existsSync(path.resolve(ROOT, artifactPath))) {
  console.error(`"${NAME}" candidate ${candidate.id}: no materialized review artifact at ${artifactPath || "(none)"} -- run history:strips first`);
  process.exit(1);
}
const resolvedArtifact = path.resolve(ROOT, artifactPath);
const artifactBytes = fs.statSync(resolvedArtifact).size;
const mimeMap = { image: "image/jpeg", video: "video/mp4", audio: "audio/mpeg" };
const mimeType = mimeMap[candidate.mediaType] || "application/octet-stream";
// Gemini's own request-size ceiling makes large video strips impractical inline; the plan's
// native-video win (528 tokens / 2.7MB) holds for small strips, but fail loud on an oversized one
// rather than silently truncating or sending garbage.
if (artifactBytes > GEMINI_MAX_INLINE_MEDIA_BYTES) { console.error(`"${NAME}" artifact is ${(artifactBytes / 1e6).toFixed(1)}MB, over the ${GEMINI_MAX_INLINE_MEDIA_BYTES / 1e6}MB inline limit -- use a shorter strip`); process.exit(1); }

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

const run = async () => {
  const b64 = fs.readFileSync(resolvedArtifact).toString("base64");
  const result = await runLlmTask(ROOT, "media-review", {
    userText: prompt,
    media: [{ mimeType, base64: b64 }],
    jsonMode: true,
    episode: EP,
  });
  if (result.fallback) {
    console.error(`llm_review_media: ${result.reason} -- falling back to Claude/manual review for "${NAME}"`);
    console.log(`FALLBACK: ${result.reason}`);
    process.exit(3); // distinct exit code: not a hard error, a deliberate handoff
  }
  let parsed;
  try { parsed = JSON.parse(result.text); }
  catch (error) { console.error(`llm_review_media: model did not return valid JSON: ${error.message}\n${result.text.slice(0, 400)}`); process.exit(1); }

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
      id: c.id, failedDimension: "semantic", note: `not the reviewed pick for ${NAME}; ${c.title || c.description || "no description"}`.slice(0, 200),
    })),
    // Provenance -- required by the anti-rubber-stamp control now enforced in every review gate.
    authoredBy: result.authoredBy,
  };
  if (isVideo) { selection.actionVisibleFrom = parsed.actionVisibleFrom; selection.actionVisibleUntil = parsed.actionVisibleUntil; selection.hasCameraMotion = parsed.hasCameraMotion; }
  if (isAudio) { selection.auditioned = parsed.auditioned; selection.audibleFrom = parsed.audibleFrom; selection.audibleUntil = parsed.audibleUntil; }

  selectionDoc.batchHash = sheet.batchHash;
  selectionDoc.reviewerRole = "independent-media-critic";
  selectionDoc.items = selectionDoc.items || {};
  selectionDoc.items[NAME] = selection;

  const temp = `${SELECTIONS}.${process.pid}.tmp`;
  fs.mkdirSync(path.dirname(SELECTIONS), { recursive: true });
  fs.writeFileSync(temp, `${JSON.stringify(selectionDoc, null, 2)}\n`);
  fs.renameSync(temp, SELECTIONS);
  console.log(`llm_review_media: wrote selections.items["${NAME}"] (pick ${candidate.id}, cost $${result.costUsd.toFixed(6)}, cache=${result.cacheHit}). Run npm run history:review separately to independently verify this evidence.`);
};

run().catch((error) => { console.error(`llm_review_media: ${error.message}`); process.exit(1); });
