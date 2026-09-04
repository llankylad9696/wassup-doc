// DETERMINISTIC CANDIDATE ELIGIBILITY (2026-08-08).
//
// The model-free reasons a candidate can never serve a beat, in one place. Anything needing
// judgement stays out: pre-judging semantics here would quietly become a second, unreviewed
// selection gate.
//
// WHY IT MOVED OUT OF author_media_shortlist.mjs. Two stages now ask this question -- the shortlist
// producer, choosing the initial review budget, and the adaptive review frontier, choosing which
// further candidates are worth paying to judge. A second copy of the rule would let the frontier
// spend a review call on a candidate the shortlister had already refused on rights or duration, and
// this repo's single most repeated failure is exactly that: two copies of a check drifting apart.
import { licenseAllowed, imageWidthShortfall } from "./review.mjs";
import { mediaTypeFallbackLadder } from "./sourcing_policy.mjs";

export function candidateMediaTypeCompatibilityError(record, candidate) {
  const required = String(record?.mediaType || "").trim();
  const actual = String(candidate?.mediaType || "").trim();
  if (required && actual === required) {
    // A same-type candidate never needs alternate-media authority.  Refuse an unexpected marker so
    // producer metadata cannot be repurposed as a generic bypass token later.
    return candidate?.mediaTypeFallback == null
      ? null
      : `media type ${actual} carries unexpected fallback provenance for a ${required} beat`;
  }
  const fallback = candidate?.mediaTypeFallback;
  const exactMarker = fallback && typeof fallback === "object" &&
    fallback.scope === "review-quality-gap" &&
    fallback.from === required &&
    fallback.to === actual &&
    mediaTypeFallbackLadder(required).includes(actual) &&
    String(candidate?.queryPass || "").includes(`-mediatype-fallback-${actual}`);
  if (required && actual && exactMarker) return null;
  return `media type ${actual || "unknown"} cannot serve a ${required || "unknown"} beat`;
}

export function disqualify(record, candidate) {
  const mediaTypeError = candidateMediaTypeCompatibilityError(record, candidate);
  if (mediaTypeError) return mediaTypeError;
  if (!licenseAllowed(candidate.license, candidate)) return `rights not usable: ${candidate.license || "none recorded"}`;
  if (!candidate.previewUrl && !candidate.downloadUrl) return "no retrievable media";
  // A video must be able to cover the slot it is being considered for. This is arithmetic, not
  // judgement: a 4s clip cannot fill a 9s allocation without looping.
  const required = Number(record.timelineEndSec) - Number(record.timelineStartSec);
  if (candidate.mediaType === "video" && Number.isFinite(candidate.duration) && candidate.duration > 0
      && Number.isFinite(required) && required > 0 && candidate.duration + 0.25 < required) {
    return `duration ${candidate.duration}s cannot cover the ${required.toFixed(2)}s allocation`;
  }
  // Found by the same parity audit (2026-08-08): apply hard-fails an Unsplash pick with no
  // download_location, because the API's attribution contract requires triggering that endpoint
  // before the file may be used. The field is captured at search time and sits in candidates.json,
  // so an Unsplash candidate missing it is knowably unusable long before anyone reviews it.
  if (candidate.provider === "unsplash" && !candidate.downloadLocation) return "unsplash candidate has no download_location, so its mandatory download trigger cannot be fired";
  // An image narrower than the beat's resolution floor can never be applied -- apply refuses it
  // after download, so reviewing or selecting it is spend on an outcome that cannot happen. Same
  // arithmetic character as the duration rule above: no judgement, one shared definition
  // (review.mjs requiredImageMinWidth), and apply keeps its own post-download measurement.
  const short = imageWidthShortfall(record, candidate);
  if (short) return `width ${short.width}px is below the ${short.minimum}px minimum for this beat`;
  return null;
}
