import crypto from "node:crypto";

// One rights basis allow-list for provider normalization, candidate checks and materialization.
// "owned" is valid only for the user's declared owned library; fallback bases never become licences.
// The stock licences are approved in build/config/provider_registry.json; dropping them here (8a29e75) normalized every Pexels and
// Unsplash candidate as a fair-use excerpt (EP001 P04, 2026-10-14: 3,611 + 59 candidates), i.e. short credited excerpts reviewed last.
export const SUPPORTED_LICENSES = Object.freeze(["public-domain", "cc0", "cc-by", "cc-by-sa", "free-to-use", "no-known-restrictions", "pd-usgov", "pexels-license", "pixabay-content-license", "unsplash-license"]);
const supported = new Set(SUPPORTED_LICENSES);
export const FAIR_USE_RIGHTS_BASIS = "fair-use-transformative-excerpt";
export const FALLBACK_RIGHTS_BASES = Object.freeze([FAIR_USE_RIGHTS_BASIS]);
export const KNOWN_RIGHTS_BASES = Object.freeze([...SUPPORTED_LICENSES, ...FALLBACK_RIGHTS_BASES]);
// A record that forbids reproduction outright is never usable, not even as a fair-use excerpt (user ruling 2026-10-23 keeps it).
// One copy, read by the candidate normalizer and the archival adapters.
export const RIGHTS_REPRODUCTION_PROHIBITED_RE = /\bno[\s-]+(?:reuse|reproduction|copying|distribution)\b|\b(?:reuse|reproduction|copying|distribution)\s+(?:is\s+)?(?:prohibited|forbidden)\b|\b(?:not for|do not)\s+(?:reuse|reproduction|reproduce|copy|distribute)\b|\bnot-usable\b/i;
const fallback = new Set(FALLBACK_RIGHTS_BASES);
const HASH = /^[a-f0-9]{64}$/;

const canonical = value => Array.isArray(value) ? value.map(canonical)
  : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
const hash = value => crypto.createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");

export function isOpenLicense(license) { return supported.has(String(license || "").toLowerCase()); }
export function isFallbackRightsBasis(license) { return fallback.has(String(license || "").toLowerCase()); }

export function fairUseAdmissionHash(admission) {
  if (!admission || typeof admission !== "object" || Array.isArray(admission)) return null;
  const {admissionHash, ...value} = admission;
  return hash(value);
}

export function validateFairUseAdmission(admission, {candidateId, requirementId = null, candidateRights = null, policySha256 = null} = {}) {
  const errors = [];
  if (!admission || typeof admission !== "object" || Array.isArray(admission)) return {ok: false, errors: ["admission must be an object"]};
  if (admission.schemaVersion !== "FairUseAdmissionV1") errors.push("schemaVersion must be FairUseAdmissionV1");
  if (!isFallbackRightsBasis(admission.rightsBasis)) errors.push("rightsBasis is not a fallback basis");
  if (!admission.candidateId || candidateId != null && admission.candidateId !== candidateId) errors.push("candidateId differs from admission");
  if (requirementId != null && admission.requirementId !== requirementId) errors.push("requirementId differs from admission");
  if (!Array.isArray(admission.openLicenceCandidateIds) || admission.openLicenceCandidateIds.length !== 0) errors.push("openLicenceCandidateIds must be empty");
  if (!Number.isSafeInteger(admission.requirementSpanMs) || admission.requirementSpanMs <= 0) errors.push("requirementSpanMs must be a positive safe integer");
  if (!HASH.test(String(admission.policySha256 || "")) || policySha256 != null && admission.policySha256 !== policySha256) errors.push("policySha256 is invalid or stale");
  if (candidateRights != null && (!HASH.test(String(admission.candidateRightsHash || "")) || hash(candidateRights) !== admission.candidateRightsHash)) errors.push("candidateRightsHash differs from candidate rights");
  if (admission.admissionHash !== fairUseAdmissionHash(admission)) errors.push("admissionHash is stale");
  return {ok: errors.length === 0, errors};
}

export function isSupportedLicense(license, {providerId = null, fairUseAdmission = null, candidateId = null} = {}) {
  const value = String(license || "").toLowerCase();
  return supported.has(value) || (providerId === "owned-library" && value === "owned")
    || (providerId === "ai33" && value === "generated-user-authorized")
    || (isFallbackRightsBasis(value) && validateFairUseAdmission(fairUseAdmission, {candidateId}).ok);
}

const clean = (value, fallbackValue, max = 120) => String(value || fallbackValue).trim().replaceAll(";", ",").slice(0, max) || fallbackValue;
export function youtubeRightsFor({license, channel, uploader, uploaderId, channelId, webpageUrl} = {}) {
  const observed = String(typeof license === "string" && license.trim() ? license.trim() : "standard YouTube licence").replaceAll(";", ",");
  const basis = /creative commons attribution/i.test(observed) ? "cc-by" : FAIR_USE_RIGHTS_BASIS;
  const sourceName = clean(channel || uploader, "Unknown channel"), handle = clean(uploaderId || channelId, "unknown");
  return {license: basis, rawRights: `${basis}; source: ${sourceName}; handle: ${handle}; observed licence: ${observed}; YouTube Terms of Service apply`, rightsStatus: "machine-recognized", rights: {uri: webpageUrl}};
}

export function parseYoutubeRightsStatement(statement) {
  if (typeof statement !== "string") return null;
  const match = /^([a-z0-9-]+); source: ([^;]+); handle: ([^;]+); observed licence: ([^;]+); YouTube Terms of Service apply$/.exec(statement);
  return match ? {basis: match[1], sourceName: match[2], handle: match[3], observedLicence: match[4]} : null;
}
