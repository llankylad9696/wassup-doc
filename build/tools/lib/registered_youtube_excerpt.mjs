import {hashCanonical} from "./media_flow_identity.mjs";

const SHA256 = /^[a-f0-9]{64}$/i;
const bodyOf = evidence => {
  const {evidenceSha256: ignoredEvidenceSha256, ...body} = evidence || {};
  return body;
};

export function computeRegisteredYoutubeExcerptSha256(evidence) {
  return hashCanonical(bodyOf(evidence));
}

export function validateRegisteredYoutubeExcerpt(evidence, {candidateId, contentSha256} = {}) {
  const errors = [];
  if (!evidence || evidence.schemaVersion !== "w186-registered-youtube-excerpt.v1") errors.push("W186 registered YouTube excerpt schema is missing");
  if (typeof evidence?.candidateId !== "string" || !evidence.candidateId.trim() || candidateId && evidence.candidateId !== candidateId) errors.push("W186 excerpt candidate identity is missing or mismatched");
  if (evidence?.providerId !== "youtube") errors.push("W186 excerpt provider must be youtube");
  if (typeof evidence?.sourceVideoId !== "string" || evidence.sourceVideoId.trim().length < 6 || String(evidence?.ytDlpMetadata?.id || "") !== evidence.sourceVideoId) errors.push("W186 yt-dlp source id is missing or mismatched");
  let sourceUrl = null;
  try { sourceUrl = new URL(String(evidence?.sourceUrl || "")); } catch {}
  if (!sourceUrl || sourceUrl.protocol !== "https:" || !/(^|\.)youtube\.com$|(^|\.)youtu\.be$/i.test(sourceUrl.hostname)) errors.push("W186 excerpt source URL must be an HTTPS YouTube watch URL");
  const metadata = evidence?.ytDlpMetadata;
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata) || !String(metadata.title || "").trim() || !String(metadata.channel || metadata.uploader || "").trim() || !String(metadata.uploadDate || "").trim() || !Number.isFinite(Number(metadata.durationSec)) || Number(metadata.durationSec) <= 0) errors.push("W186 yt-dlp metadata is incomplete");
  const segment = evidence?.trimmedSegment;
  const startSec = Number(segment?.startSec), endSec = Number(segment?.endSec), durationSec = Number(segment?.durationSec);
  if (!segment || segment.method !== "yt-dlp --download-sections" || !Number.isFinite(startSec) || startSec < 0 || !Number.isFinite(endSec) || endSec <= startSec || !Number.isFinite(durationSec) || durationSec <= 0 || durationSec > 9.25 || endSec - startSec > 9.25) errors.push("W186 trimmed segment window is missing or outside the nine-second cap");
  if (!SHA256.test(String(segment?.mediaSha256 || "")) || contentSha256 && String(segment?.mediaSha256).toLowerCase() !== String(contentSha256).toLowerCase()) errors.push("W186 trimmed segment media hash is missing or mismatched");
  const face = evidence?.faceCheck;
  const thumbnail = face?.thumbnail;
  if (thumbnail?.status !== "checked" || thumbnail?.presenterRejected !== false || !Number.isFinite(Number(thumbnail.checked)) || Number(thumbnail.checked) < 1 || !Number.isFinite(Number(thumbnail.maxFaceAreaFraction)) || !Number.isFinite(Number(thumbnail.threshold))) errors.push("W186 thumbnail face check is missing, unevaluable, or rejects this presenter");
  const clipWindow = face?.clipWindow;
  if (clipWindow?.status !== "passed" || !Number.isFinite(Number(clipWindow.checked)) || Number(clipWindow.checked) < 1 || !Number.isFinite(Number(clipWindow.maxFaceAreaFraction)) || !Number.isFinite(Number(clipWindow.threshold)) || Number(clipWindow.maxFaceAreaFraction) > Number(clipWindow.threshold) && clipWindow.allowedForPurpose !== true) errors.push("W186 clip-window face check is missing, unreviewed, or failed");
  const credit = evidence?.credit;
  if (!/^CREDIT:\s*\S.{0,120}$/i.test(String(credit?.text || "")) || credit?.position !== "bottom-left" || !Number.isFinite(Number(credit?.opacity)) || Number(credit.opacity) <= 0 || Number(credit.opacity) > 1) errors.push("W186 credit fields are missing or invalid");
  if (evidence?.mutedAudio !== true || evidence?.sourceAudioRetained !== false) errors.push("W186 source audio must be marked muted and not retained");
  if (!SHA256.test(String(evidence?.evidenceSha256 || "")) || computeRegisteredYoutubeExcerptSha256(evidence) !== evidence.evidenceSha256) errors.push("W186 excerpt evidence hash is stale or missing");
  return {valid: errors.length === 0, errors};
}

export function makeRegisteredYoutubeExcerpt({candidateId, sourceUrl, sourceVideoId, ytDlpMetadata, trimmedSegment, faceCheck, credit, mutedAudio = true, sourceAudioRetained = false} = {}) {
  const evidence = {
    schemaVersion: "w186-registered-youtube-excerpt.v1",
    candidateId,
    providerId: "youtube",
    sourceVideoId,
    sourceUrl,
    ytDlpMetadata,
    trimmedSegment,
    faceCheck,
    credit,
    mutedAudio,
    sourceAudioRetained,
  };
  evidence.evidenceSha256 = computeRegisteredYoutubeExcerptSha256(evidence);
  const check = validateRegisteredYoutubeExcerpt(evidence, {candidateId, contentSha256: trimmedSegment?.mediaSha256});
  if (!check.valid) throw new Error(`W186 YouTube excerpt registration is invalid: ${check.errors.join("; ")}`);
  return evidence;
}
