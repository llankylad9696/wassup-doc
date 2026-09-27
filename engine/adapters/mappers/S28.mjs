import { createHash } from "node:crypto";
import path from "node:path";

import { EvidenceError, secToMs } from "../evidence_context.mjs";

const ROUTE = "build/run_summary_route.json";
const MEDIA_PASS = "build/final_media_pass.json";
const SEMANTIC_PASS = "build/semantic_qa_pass.json";
const REVIEW_SHEET = "build/semantic_qa/EP###/review_sheet.json";
const VISUAL_PASS = "build/visual_qa_pass.json";
const METADATA_PASS = "build/youtube_meta_pass.json";
const EXECUTION_MAP = "production/EXECUTION_MAP.json";
const SHA256 = /^[a-f0-9]{64}$/i;

function prior(ctx, stageId) {
  const value = ctx.prior?.[stageId];
  if (!value || typeof value !== "object") {
    throw new EvidenceError("prior_stage_missing", [`ctx.prior.${stageId} is required for S28`]);
  }
  if (value.status !== "succeeded") {
    throw new EvidenceError("prior_stage_blocked", [`ctx.prior.${stageId} has status ${value.status ?? "missing"}`]);
  }
  return value;
}

function readJsonText(ctx, relative) {
  const text = ctx.readText(relative);
  try {
    return { text, value: JSON.parse(text) };
  } catch (error) {
    throw new EvidenceError("evidence_malformed", [`${relative}: ${error.message}`]);
  }
}

function safePath(value, label) {
  if (typeof value !== "string" || !value.trim() || path.isAbsolute(value) || value.includes("..")) {
    throw new EvidenceError("evidence_malformed", [`${label} must be a project-relative path`]);
  }
  return value.replaceAll("\\", "/");
}

function requireHash(value, label) {
  if (!SHA256.test(value ?? "")) throw new EvidenceError("evidence_malformed", [`${label} must be a SHA-256 hash`]);
}

export function mapInput(ctx) {
  const route = prior(ctx, "S26");
  const assembly = prior(ctx, "S25");
  const qa = prior(ctx, "S27");
  if (route.route !== "fresh-final-verification" || route.nextStage !== "S28") {
    throw new EvidenceError("producer_route_mismatch", ["S28 requires the current S26 fresh-final-verification route"]);
  }

  const routeEvidence = ctx.readJson(ROUTE);
  ctx.requireEpisode(routeEvidence.episode, ROUTE);
  if (routeEvidence.classification !== "fresh-final-pass" || routeEvidence.next !== "S28" || routeEvidence.assemblyRunId !== assembly.runSummary?.assemblyId) {
    throw new EvidenceError("evidence_inconsistent", [`${ROUTE} is not the current fresh-final S25 route`]);
  }

  const media = ctx.readJson(MEDIA_PASS);
  ctx.requireEpisode(media.episode, MEDIA_PASS);
  const finalPath = safePath(media.final, `${MEDIA_PASS} final`);
  requireHash(media.finalSha256, `${MEDIA_PASS} finalSha256`);
  if (!Number.isInteger(media.bytes) || media.bytes <= 0 || !Number.isFinite(Number(media.durationSeconds)) || Number(media.durationSeconds) <= 0) {
    throw new EvidenceError("evidence_malformed", [`${MEDIA_PASS} must contain positive bytes and durationSeconds`]);
  }
  if (!ctx.exists(finalPath) || !media.video || typeof media.video.codec !== "string" || !Number.isInteger(media.video.width) || !Number.isInteger(media.video.height)) {
    throw new EvidenceError("evidence_missing", [`${MEDIA_PASS} does not bind an existing decoded final video`]);
  }

  const audio = media.audio;
  if (!audio || typeof audio !== "object") throw new EvidenceError("evidence_malformed", [`${MEDIA_PASS} audio evidence is required`]);
  const mixPath = safePath(audio.mixAttestation, `${MEDIA_PASS} audio.mixAttestation`);
  const mixRead = readJsonText(ctx, mixPath);
  const mix = mixRead.value;
  ctx.requireEpisode(mix.episode, mixPath);
  requireHash(audio.mixAttestationSha256, `${MEDIA_PASS} audio.mixAttestationSha256`);
  if (createHash("sha256").update(mixRead.text).digest("hex") !== audio.mixAttestationSha256 || mix.outputSha256 !== media.finalSha256) {
    throw new EvidenceError("evidence_inconsistent", [`${mixPath} is not the current final audio attestation`]);
  }
  const musicPath = safePath(audio.musicManifest, `${MEDIA_PASS} audio.musicManifest`);
  const sfxPath = safePath(audio.sfxManifest, `${MEDIA_PASS} audio.sfxManifest`);
  const music = readJsonText(ctx, musicPath).value;
  const sfx = readJsonText(ctx, sfxPath).value;
  ctx.requireEpisode(music.episode, musicPath);
  ctx.requireEpisode(sfx.episode, sfxPath);
  requireHash(audio.musicManifestSha256, `${MEDIA_PASS} audio.musicManifestSha256`);
  requireHash(audio.sfxManifestSha256, `${MEDIA_PASS} audio.sfxManifestSha256`);
  if (mix.musicManifest !== musicPath || mix.sfxManifest !== sfxPath || mix.musicManifestSha256 !== audio.musicManifestSha256 || mix.sfxManifestSha256 !== audio.sfxManifestSha256) {
    throw new EvidenceError("evidence_inconsistent", [`${mixPath} manifest bindings are stale`]);
  }

  const semanticRead = readJsonText(ctx, SEMANTIC_PASS);
  const semantic = semanticRead.value;
  ctx.requireEpisode(semantic.episode, SEMANTIC_PASS);
  const sheetPath = REVIEW_SHEET.replaceAll("EP###", ctx.episode);
  const sheetRead = readJsonText(ctx, sheetPath);
  ctx.requireEpisode(sheetRead.value.episode, sheetPath);
  if (semantic.reviewSheetSha256 !== createHash("sha256").update(sheetRead.text).digest("hex") || typeof semantic.reviewerRunId !== "string" || !semantic.reviewerRunId.trim()) {
    throw new EvidenceError("evidence_inconsistent", [`${SEMANTIC_PASS} is not bound to the current review sheet`]);
  }

  const visual = ctx.readJson(VISUAL_PASS);
  ctx.requireEpisode(visual.episode, VISUAL_PASS);
  if (visual.status !== "PASS" || visual.semanticEvidence?.passSha256 !== createHash("sha256").update(semanticRead.text).digest("hex") || !Array.isArray(visual.renderHashes) || visual.renderHashes.length === 0) {
    throw new EvidenceError("evidence_inconsistent", [`${VISUAL_PASS} is not a current PASS bound to semantic QA`]);
  }
  for (const [index, render] of visual.renderHashes.entries()) {
    const renderPath = safePath(render.file, `${VISUAL_PASS} renderHashes[${index}].file`);
    requireHash(render.sha256, `${VISUAL_PASS} renderHashes[${index}].sha256`);
    if (!ctx.exists(renderPath)) throw new EvidenceError("evidence_missing", [`${renderPath} from ${VISUAL_PASS} does not exist`]);
  }

  const metadata = ctx.readJson(METADATA_PASS);
  ctx.requireEpisode(metadata.episode, METADATA_PASS);
  if (metadata.finalSha256 !== media.finalSha256 || typeof metadata.transcriptSha256 !== "string" || typeof metadata.youtubeSha256 !== "string" || typeof metadata.srtSha256 !== "string") {
    throw new EvidenceError("evidence_inconsistent", [`${METADATA_PASS} is not bound to the current final media`]);
  }
  const executionMap = ctx.readJson(EXECUTION_MAP);
  if (!Array.isArray(executionMap.stages) || !executionMap.stages.some((stage) => stage.id === "S28")) {
    throw new EvidenceError("evidence_malformed", [`${EXECUTION_MAP} lacks the S28 stage entry`]);
  }

  return {
    route: { ...route, target: "fresh-final" },
    assembly,
    qa,
    finalMedia: {
      path: finalPath,
      sha256: media.finalSha256,
      bytes: media.bytes,
      durationMs: secToMs(media.durationSeconds),
      decode: true,
      audioMix: true,
      metadata: true
    },
    audioEvidence: { mixHash: audio.mixAttestationSha256, attestation: mix, musicManifest: music, sfxManifest: sfx, verified: true },
    metadataEvidence: { ...metadata, finalMediaSha256: metadata.finalSha256, verified: true },
    runMap: { executionMap, runIdentity: ctx.identity.runIdentity, projectIdentity: ctx.identity.projectIdentity, episodeIdentity: ctx.episode, verified: true }
  };
}
