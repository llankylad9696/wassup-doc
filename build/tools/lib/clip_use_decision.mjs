const RIGHTS_BASES = new Set([
  "public-domain",
  "federal-work",
  "licensed",
  "open-license",
  "creator-permission",
  "fair-use-assessed",
]);

const LEGACY_BASES = new Map([
  ["transformative-commentary-use", "fair-use-assessed"],
  ["legal-reviewed-editorial-excerpt", "fair-use-assessed"],
]);

const text = value => typeof value === "string" ? value.trim() : "";
const number = value => Number.isFinite(Number(value)) ? Number(value) : NaN;

function normalizedBasis(value) {
  const basis = text(value).toLowerCase();
  return LEGACY_BASES.get(basis) || basis;
}

function hardRejectReasons(clip = {}) {
  const flags = clip.flags || {};
  const reasons = [];
  if (flags.musicOrPerformanceIsPoint === true || clip.musicOrPerformanceIsPoint === true) reasons.push("music-or-performance-is-the-point");
  if (flags.sportsEntertainment === true || clip.sportsEntertainment === true) reasons.push("sports-entertainment-source");
  if (flags.filmEntertainment === true || clip.filmEntertainment === true) reasons.push("film-entertainment-source");
  if (flags.televisionEntertainment === true || clip.televisionEntertainment === true) reasons.push("television-entertainment-source");
  if (flags.isFullSegment === true || clip.isFullSegment === true) reasons.push("full-segment-used");
  if (flags.looped === true || clip.looped === true) reasons.push("clip-is-looped");
  if (flags.sourceThumbnailOrHook === true || clip.sourceThumbnailOrHook === true) reasons.push("source-thumbnail-or-hook-used");
  if (flags.contentIdMusicResidual === true || clip.contentIdMusicResidual === true) reasons.push("content-id-music-residual");
  if (flags.privateIndividual === true || clip.privateIndividual === true) reasons.push("private-individual-source");
  if (clip.sotSafety?.decision === "reject" || clip.sotSafety?.decision === "SOT_REJECTED") {
    reasons.push(...(clip.sotSafety.reasons || ["sot-policy-rejected"]));
  }

  const sourceLength = number(clip.sourceLengthSec);
  const sourceStart = number(clip.sourceStartSec ?? 0);
  const sourceEnd = number(clip.sourceEndSec);
  const usedStart = number(clip.usedStartSec);
  const usedEnd = number(clip.usedEndSec);
  if (Number.isFinite(sourceLength) && sourceLength > 0 && Number.isFinite(sourceStart) && Number.isFinite(sourceEnd) && sourceEnd > sourceStart && sourceStart <= 0.01 && sourceEnd >= sourceLength - 0.01) {
    reasons.push("full-source-interval-used");
  }
  if (Number.isFinite(sourceLength) && sourceLength > 0 && Number.isFinite(usedStart) && Number.isFinite(usedEnd) && usedEnd > usedStart && usedEnd - usedStart >= sourceLength - 0.01) {
    reasons.push("entire-source-duration-used");
  }
  return [...new Set(reasons)];
}

function fairUseFactors(clip, usedDurationSec, sourceLengthSec) {
  const supplied = clip.fourFactors || {};
  const narrationQuote = text(clip.narrationQuote || clip.transcriptQuote);
  const commentary = text(supplied.purpose || clip.commentaryPurpose);
  const natureKind = text(supplied.natureKind || clip.natureKind).toLowerCase();
  const natureNote = text(supplied.nature || clip.natureNote);
  const amountNote = text(supplied.amount || clip.amountAssessment);
  const marketEffect = text(supplied.marketEffect || clip.marketEffect);
  const heartOfWorkUsed = supplied.heartOfWorkUsed ?? clip.heartOfWorkUsed;
  const substitutesForSource = supplied.substitutesForSource ?? clip.substitutesForSource;
  const errors = [];
  if (narrationQuote.length < 8) errors.push("fair-use assessment requires the actual narration quote around this clip");
  if (commentary.length < 20) errors.push("fair-use assessment requires clip-specific commentary purpose");
  if (!new Set(["factual", "news", "creative"]).has(natureKind)) errors.push("fair-use assessment natureKind must be factual, news, or creative");
  if (natureNote.length < 20) errors.push("fair-use assessment requires a source-specific nature explanation");
  if (amountNote.length < 15 || typeof heartOfWorkUsed !== "boolean") errors.push("fair-use assessment requires an amount rationale and explicit statement about whether the source's heart is used");
  if (marketEffect.length < 20 || typeof substitutesForSource !== "boolean") errors.push("fair-use assessment requires a market-effect statement and explicit source-substitution finding");
  else if (substitutesForSource) errors.push("market-effect assessment says the edit substitutes for the source");
  if (errors.length) return { errors, factors: null };
  const pct = Number(((usedDurationSec / sourceLengthSec) * 100).toFixed(2));
  return {
    errors,
    factors: {
      purpose: `Narration quote: “${narrationQuote}” Purpose: ${commentary}`,
      nature: `${natureKind}: ${natureNote}`,
      amount: `The edit uses ${Number(usedDurationSec.toFixed(3))} seconds of a ${Number(sourceLengthSec.toFixed(3))}-second source (${pct}%). Source's qualitative heart used: ${heartOfWorkUsed ? "yes" : "no"}. ${amountNote}`,
      marketEffect: `Substitutes for the source: no. ${marketEffect}`,
    },
  };
}

/** Build a deterministic per-clip editorial use record. This records an assessment; it is not legal advice or permission. */
export function createClipUseDecision(clip = {}) {
  const id = text(clip.id);
  const sourceUrl = text(clip.sourceUrl || clip.url);
  const sourceTitle = text(clip.sourceTitle || clip.title);
  const sourceOwner = text(clip.sourceOwner || clip.owner || clip.sourceChannel);
  const basis = normalizedBasis(clip.rightsBasis);
  const mediaType = text(clip.mediaType || (clip.audioOnly ? "audio" : "video")).toLowerCase();
  const sourceLengthSec = number(clip.sourceLengthSec);
  const sourceStartSec = number(clip.sourceStartSec ?? 0);
  const sourceEndSec = number(clip.sourceEndSec);
  const usedStartSec = number(clip.usedStartSec);
  const usedEndSec = number(clip.usedEndSec);
  const errors = [];
  if (!/^[a-z0-9][a-z0-9._-]{1,79}$/i.test(id)) errors.push("clip id is missing or invalid");
  if (!/^https:\/\//i.test(sourceUrl)) errors.push("absolute HTTPS source URL is required");
  if (sourceTitle.length < 2) errors.push("source title is required");
  if (sourceOwner.length < 2) errors.push("source owner or channel is required");
  if (/^(?:unknown source|youtube|stock|history|openmedia)$/i.test(sourceOwner)) errors.push("actual source owner or channel is required; a media category is not attribution");
  if (!RIGHTS_BASES.has(basis)) errors.push("rights basis is missing or unsupported");
  if (!Number.isFinite(sourceLengthSec) || sourceLengthSec <= 0) errors.push("sourceLengthSec must be a positive number");
  if (!Number.isFinite(sourceStartSec) || !Number.isFinite(sourceEndSec) || sourceStartSec < 0 || sourceEndSec <= sourceStartSec || sourceEndSec > sourceLengthSec + 0.01) errors.push("source in/out must be a valid interval within sourceLengthSec");
  if (!Number.isFinite(usedStartSec) || !Number.isFinite(usedEndSec) || usedStartSec < 0 || usedEndSec <= usedStartSec) errors.push("usedStartSec/usedEndSec must bind the actual edit interval");
  const usedDurationSec = usedEndSec - usedStartSec;
  if (Number.isFinite(sourceEndSec - sourceStartSec) && usedDurationSec > sourceEndSec - sourceStartSec + 0.05) errors.push("actual edit duration exceeds the selected source interval");
  if (!new Set(["video", "audio", "image"]).has(mediaType)) errors.push("mediaType must be video, audio, or image");
  if (basis !== "fair-use-assessed" && text(clip.rightsEvidence).length < 10) errors.push("rights evidence is required for non-fair-use rights bases");
  const useFactors = basis === "fair-use-assessed" ? fairUseFactors(clip, usedDurationSec, sourceLengthSec) : { errors: [], factors: null };
  errors.push(...useFactors.errors);

  const hardRejects = hardRejectReasons(clip);
  if (mediaType === "audio" && clip.audioRights === "excluded") hardRejects.push("audio-rights-explicitly-excluded");
  let decision = "reject";
  const owner = sourceOwner.replace(/[\r\n]+/g, " ").trim();
  const requestedCredit = text(clip.creditText || clip.attributionLine).replace(/[\r\n]+/g, " ").trim();
  const creditText = /^CREDIT:\s*\S.{0,120}$/i.test(requestedCredit) ? requestedCredit : `CREDIT: ${owner}`;
  if (!/^CREDIT:\s*\S.{0,120}$/i.test(creditText)) errors.push("credit must be a one-line CREDIT: annotation");
  const creditPosition = text(clip.creditPosition || "bottom-left");
  if (creditPosition !== "bottom-left") errors.push("credit position must be lower-left");
  const reasons = [...errors, ...hardRejects];
  if (!reasons.length) {
    const sourceAudioRetained = mediaType === "audio" || clip.sourceAudioRetained === true || clip.audioMode === "separate-source" || clip.audioMode === "baked-in-narration";
    const audioPermitted = ["public-domain", "federal-work", "licensed", "open-license", "creator-permission", "fair-use-assessed"].includes(basis) && clip.audioRights !== "excluded";
    if (mediaType === "audio" && sourceAudioRetained && basis !== "fair-use-assessed" && !audioPermitted) {
      decision = "reject";
      reasons.push("audio-only-source-has-no-audio-rights");
    } else if (sourceAudioRetained && mediaType === "video") {
      decision = "use-muted";
      reasons.push("source-audio-must-always-be-stripped");
    } else {
      decision = "use";
      reasons.push(basis === "fair-use-assessed" ? "human-authored-four-factor-assessment-recorded" : "rights-basis-and-evidence-recorded");
    }
  }
  const record = {
    schemaVersion: 1,
    id,
    mediaType,
    source: { provider: text(clip.sourceProvider || clip.provider || "unknown"), title: sourceTitle, owner: sourceOwner, url: sourceUrl, startSec: sourceStartSec, endSec: sourceEndSec, lengthSec: sourceLengthSec },
    used: { startSec: usedStartSec, endSec: usedEndSec, durationSec: Number(usedDurationSec.toFixed(3)) },
    rightsBasis: basis,
    rightsEvidence: text(clip.rightsEvidence) || null,
    decision,
    reasons: [...new Set(reasons)],
    fourFactors: useFactors.factors,
    narrationQuote: text(clip.narrationQuote || clip.transcriptQuote) || null,
    credit: { text: creditText, position: creditPosition, attributionIsPermission: false },
    sourceAudioRetained: decision === "use" && mediaType === "audio",
    notice: "Attribution identifies the source; it does not grant permission or establish fair use. This record supports review and a possible dispute; it is not a legal opinion.",
  };
  return record;
}

export function validateClipUseDecision(record) {
  if (!record || record.schemaVersion !== 1 || !record.id || !RIGHTS_BASES.has(record.rightsBasis) || !["use", "use-muted", "reject"].includes(record.decision) || !Array.isArray(record.reasons) || !record.credit?.text || record.credit.attributionIsPermission !== false) {
    throw new Error("clip use decision record is malformed");
  }
  if (record.rightsBasis === "fair-use-assessed" && (!record.fourFactors || ["purpose", "nature", "amount", "marketEffect"].some(key => !text(record.fourFactors[key])))) {
    if (record.decision !== "reject") throw new Error("fair-use-assessed record must include all four factors");
  }
  if (record.mediaType === "video" && (record.sourceAudioRetained !== false || record.credit.position !== "bottom-left" || !/^CREDIT:\s*\S/i.test(record.credit.text))) {
    throw new Error("third-party video must have lower-left CREDIT attribution and stripped source audio");
  }
  return record;
}

export const CLIP_USE_RIGHTS_BASES = Object.freeze([...RIGHTS_BASES]);
