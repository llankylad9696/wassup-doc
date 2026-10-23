import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {ContractError, FIELD_STATES} from "./provider_contract_primitives.mjs";
import {contractHash, sha256, validateProviderContract} from "./provider_contracts.mjs";
import {validate as validateJsonSchema} from "./schema_check.mjs";
import {providerAdapterFingerprint} from "./provider_clients.mjs";
import {redactSensitiveText} from "./http.mjs";
import {FAIR_USE_RIGHTS_BASIS, KNOWN_RIGHTS_BASES} from "./rights_licenses.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CANDIDATE_SCHEMA = JSON.parse(fs.readFileSync(path.resolve(HERE, "../../schemas/CandidateV2.schema.json"), "utf8"));
const SHA256 = /^[a-f0-9]{64}$/i;
const KNOWN_LICENSES = new Set(KNOWN_RIGHTS_BASES);
const MEDIA_TYPES_WITH_DURATION = new Set(["video", "open-video", "audio", "music", "sfx"]);
const MEDIA_TYPES_WITH_DIMENSIONS = new Set(["video", "image", "still", "map", "document", "diagram", "open-photo", "open-video"]);
const MEDIA_TYPES_WITH_CODEC = new Set(["video", "open-video", "audio", "music", "sfx"]);
const AUDIO_MEDIA_TYPES = new Set(["audio", "music", "sfx"]);

export class CandidateNormalizationError extends ContractError {
  constructor(providerId, message, details = {}) {
    super("PROVIDER_SHAPE_ERROR", message, {providerId, ...details});
    this.name = "CandidateNormalizationError";
    this.providerId = providerId;
  }
}

function getPath(object, pathName) {
  if (!pathName) return undefined;
  let value = object;
  for (const segment of String(pathName).replace(/\[(\d+)\]/g, ".$1").split(".")) {
    if (!segment) continue;
    value = value?.[segment];
    if (value === null || value === undefined) return value;
  }
  return value;
}

function hasPath(object, pathName) {
  if (!pathName) return false;
  let value = object;
  for (const segment of String(pathName).replace(/\[(\d+)\]/g, ".$1").split(".")) {
    if (!segment) continue;
    if (value === null || value === undefined || !Object.hasOwn(Object(value), segment)) return false;
    value = value[segment];
  }
  return true;
}

function pathList(paths) {
  return Array.isArray(paths) ? paths : paths ? [paths] : [];
}

function firstPresentPath(raw, paths) {
  for (const pathName of pathList(paths)) {
    if (hasPath(raw, pathName)) return {path: pathName, present: true, value: getPath(raw, pathName)};
  }
  return {path: null, present: false, value: undefined};
}

function firstUsablePath(raw, paths) {
  const entries = pathList(paths).filter(pathName => hasPath(raw, pathName)).map(pathName => ({path: pathName, value: getPath(raw, pathName)}));
  const entry = entries.find(({value}) => value !== undefined && value !== null && value !== "") || entries[0];
  return entry ? {...entry, present: true} : {path: null, present: false, value: undefined};
}

function asString(value) {
  if (typeof value === "string") return value.trim() || null;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function rawFieldState(entry, {unknownOnEmpty = true} = {}) {
  if (!entry.present) return "ABSENT";
  if (entry.value === null || entry.value === undefined || entry.value === "") return unknownOnEmpty ? "UNKNOWN" : "ABSENT";
  return "VALUE";
}

function unknownRawFields(raw, contract) {
  const allowed = new Set(contract.response.allowedFields || []);
  return Object.keys(raw).filter(key => !allowed.has(key)).sort();
}

function validateUrl(value, providerId) {
  if (typeof value !== "string" || !value.trim()) return false;
  if (providerId === "fixture-local" && path.isAbsolute(value)) return true;
  try {
    const parsed = new URL(value);
    return ["http:", "https:"].includes(parsed.protocol) && !parsed.username && !parsed.password;
  } catch { return false; }
}

function normalizeTextField(entry, normalize = value => typeof value === "string" && value.trim() ? value.trim() : null) {
  const state = rawFieldState(entry);
  if (state !== "VALUE") return {value: null, state};
  const value = normalize(entry.value);
  return value === null ? {value: null, state: "INVALID"} : {value, state: "VALUE"};
}

function normalizeUrlField(entry, providerId) {
  return normalizeTextField(entry, value => {
    if (typeof value !== "string") return null;
    const normalized = value.trim();
    if (!validateUrl(normalized, providerId)) return null;
    if (providerId === "fixture-local") return normalized;
    try {
      const parsed = new URL(normalized);
      for (const key of [...parsed.searchParams.keys()]) if (/(?:api[_-]?key|access[_-]?token|client[_-]?secret|password|authorization|signature|credential)/i.test(key)) parsed.searchParams.delete(key);
      return parsed.toString();
    } catch { return null; }
  });
}

function normalizeMimeField(entry) {
  return normalizeTextField(entry, value => {
    if (typeof value !== "string") return null;
    const normalized = value.trim().toLowerCase();
    return /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(normalized) ? normalized : null;
  });
}

function normalizeNumberField(entry, {integer = false, minimum = 0, multiplier = 1} = {}) {
  const state = rawFieldState(entry);
  if (state !== "VALUE") return {value: null, state};
  const number = typeof entry.value === "number" ? entry.value : typeof entry.value === "string" && entry.value.trim() ? Number(entry.value) : NaN;
  if (!Number.isFinite(number) || number < minimum || (integer && !Number.isInteger(number))) return {value: null, state: "INVALID"};
  const result = number * multiplier;
  return Number.isFinite(result) ? {value: result, state: "VALUE"} : {value: null, state: "INVALID"};
}

function fieldFromPaths(raw, paths, normalize, options = {}) {
  const entry = firstUsablePath(raw, paths);
  return normalize(entry, options);
}

function hasUsableMediaType(mediaType) {
  return typeof mediaType === "string" && mediaType.trim().length > 0;
}

function makeTechnicalField(raw, paths, normalize, applicable, mediaType) {
  const entry = firstUsablePath(raw, paths);
  if (hasUsableMediaType(mediaType) && !applicable(mediaType)) {
    if (!entry.present || entry.value === null || entry.value === undefined || entry.value === "") return {value: null, state: "NOT_APPLICABLE"};
    return {value: null, state: "INVALID"};
  }
  return normalize(entry);
}

function redactRightsValue(value) {
  if (typeof value === "string") return redactSensitiveText(value);
  if (Array.isArray(value)) return value.map(redactRightsValue);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, /(?:api[_-]?key|access[_-]?token|client[_-]?secret|password|authorization|signature|credential)/i.test(key) ? "[REDACTED]" : redactRightsValue(item)]));
  return value;
}

function rightsData(raw, contract, providerId, sourceUrl) {
  const evidenceEntry = firstUsablePath(raw, contract.response.rightsPaths);
  const licenseEntry = firstUsablePath(raw, contract.response.licensePaths);
  const evidenceValue = evidenceEntry.value;
  const evidenceText = typeof evidenceValue === "string"
    ? redactSensitiveText(evidenceValue.trim()) || null
    : evidenceValue && typeof evidenceValue === "object"
      ? (() => { const value = asString(evidenceValue.statement ?? evidenceValue.rawRights ?? evidenceValue.usageTerms ?? evidenceValue.text); return value ? redactSensitiveText(value) : null; })()
      : null;
  const licenseValue = asString(licenseEntry.value);
  const licenseRaw = licenseValue ? redactSensitiveText(licenseValue) : null;
  const license = licenseRaw?.toLowerCase() || null;
  const rightsUriEntry = firstUsablePath(raw, ["rightsUri", "rights.uri", "rights.url", "rightsUrl"]);
  const evidenceUri = normalizeUrlField(rightsUriEntry, providerId);
  const noRightsInputs = !evidenceEntry.present && !licenseEntry.present && !rightsUriEntry.present;
  const prohibited=/\bno[\s-]+(?:reuse|reproduction|copying|distribution)\b|\b(?:reuse|reproduction|copying|distribution)\s+(?:is\s+)?(?:prohibited|forbidden)\b|\b(?:not for|do not)\s+(?:reuse|reproduction|reproduce|copy|distribute)\b|\bnot-usable\b/i;
  const licenseIsExplicitlyInvalid = prohibited.test([licenseRaw,evidenceText,raw.rightsStatus].filter(Boolean).join(" "));
  const evidenceState = !evidenceEntry.present ? "ABSENT"
    : evidenceText ? "VALUE"
      : evidenceValue === null || evidenceValue === "" || (evidenceValue && typeof evidenceValue === "object") ? "UNKNOWN"
        : "INVALID";
  const licenseState = !licenseEntry.present ? "ABSENT" : licenseEntry.value === null || licenseEntry.value === "" ? "UNKNOWN" : license ? "VALUE" : "INVALID";
  const fallback = !KNOWN_LICENSES.has(license) && !licenseIsExplicitlyInvalid && providerId !== "fixture-local" && sourceUrl?.state === "VALUE";
  const state = evidenceUri.state === "INVALID" ? "INVALID"
    : licenseIsExplicitlyInvalid ? "INVALID"
    : fallback ? "VALUE"
    : noRightsInputs ? "ABSENT"
      : license && KNOWN_LICENSES.has(license) && evidenceText ? "VALUE"
        : !evidenceText && !license ? (evidenceState === "INVALID" || licenseState === "INVALID" ? "INVALID" : "UNKNOWN")
          : "UNKNOWN";
  const synthetic = providerId === "fixture-local";
  const status = synthetic ? "SYNTHETIC" : state === "VALUE" ? "KNOWN" : state === "INVALID" ? "INVALID" : "UNKNOWN";
  const evidenceUriState = evidenceUri.state;
  return {
    value: {
      status,
      license: fallback && state === "VALUE" ? FAIR_USE_RIGHTS_BASIS : state === "VALUE" || (synthetic && license) ? license : null,
      statement: fallback && state === "VALUE" ? evidenceText && !/^review-required$/i.test(evidenceText) ? evidenceText : `rights not stated by ${providerId}` : evidenceText,
      // A known licence without an explicit rights URL is evidenced by the provider record page that states it (the Commons file
      // page, the Smithsonian object page); media transfer and credits require a rights evidence URL.
      evidenceUri: fallback && state === "VALUE" ? sourceUrl.value : evidenceUri.value ?? (state === "VALUE" && sourceUrl?.state === "VALUE" ? sourceUrl.value : null),
      ...(fallback && state === "VALUE" ? {originalRights: Object.fromEntries(["license","rawRights","rightsEvidence","rightsStatement","rightsStatus","rights","creator","institution","originatingAgency"].filter(key=>raw[key]!=null).map(key=>[key,redactRightsValue(raw[key])]))} : {}),
    },
    state: synthetic && state === "ABSENT" ? "UNKNOWN" : state,
    detailStates: {evidence: evidenceState, license: licenseState, evidenceUri: evidenceUriState},
  };
}

function normalizeMediaType(raw) {
  const entry = firstPresentPath(raw, ["mediaType"]);
  return normalizeTextField(entry, value => typeof value === "string" ? value.trim() || null : null);
}

function pathForDuration(contract, raw) {
  const entry = firstUsablePath(raw, contract.response.durationPaths);
  const seconds = /(?:^|\.)duration$/.test(entry.path || "");
  return {entry, multiplier: seconds ? 1000 : 1};
}

function relevanceFromRaw(raw) {
  const queryTerms = Array.isArray(raw.relevanceQueryTerms) ? [...new Set(raw.relevanceQueryTerms.filter(value => typeof value === "string"))] : [];
  const matchedTerms = Array.isArray(raw.relevanceMatchedTerms) ? [...new Set(raw.relevanceMatchedTerms.filter(value => typeof value === "string"))] : [];
  const coverageRaw = raw.relevanceCoverage;
  const scoreRaw = raw.relevanceScore;
  return {
    queryTerms,
    matchedTerms,
    coverage: typeof coverageRaw === "number" && Number.isFinite(coverageRaw) && coverageRaw >= 0 && coverageRaw <= 1 ? coverageRaw : null,
    score: typeof scoreRaw === "number" && Number.isFinite(scoreRaw) ? scoreRaw : null,
    warning: typeof raw.relevanceWarning === "boolean" ? raw.relevanceWarning : null,
  };
}

function identityFromRaw({providerId, raw, contract}) {
  const idEntry = firstUsablePath(raw, contract.response.recordIdPath);
  const providerItemId = asString(idEntry.value);
  if (!providerItemId) throw new CandidateNormalizationError(providerId, "record is missing its declared provider item id", {path: idEntry.path || contract.response.recordIdPath});
  return providerItemId;
}

export function validateCandidateV2(candidate) {
  const errors = validateJsonSchema(candidate, CANDIDATE_SCHEMA);
  if (errors.length || !candidate || typeof candidate !== "object") return errors;
  const recipe = candidate.transferRecipe;
  if (recipe && (recipe.providerId !== candidate.providerId || recipe.providerItemId !== candidate.providerItemId || recipe.contractHash !== candidate.provenance?.contractHash)) errors.push("transferRecipe must bind the CandidateV2 provider, item, and contract identity");
  if (recipe?.recordUri) {
    try { const parsed = new URL(recipe.recordUri); if (parsed.username || parsed.password || [...parsed.searchParams.keys()].some(key => /(?:api[_-]?key|access[_-]?token|client[_-]?secret|password|authorization|signature|credential)/i.test(key))) errors.push("transferRecipe.recordUri must not contain credentials"); }
    catch { errors.push("transferRecipe.recordUri must be a safe absolute URI"); }
  }
  const credentialQuery = /(?:api[_-]?key|key|token|access[_-]?token|client[_-]?secret|password|authorization|signature|credential)/i;
  for (const [label, value] of [["sourceUrl", candidate.sourceUrl], ["directUrl", candidate.directUrl], ["thumbnailUrl", candidate.thumbnailUrl], ["rights.evidenceUri", candidate.rights?.evidenceUri], ["transferRecipe.recordUri", recipe?.recordUri], ["transferRecipe.providerMetadata.downloadLocation", recipe?.providerMetadata?.downloadLocation], ["transferRecipe.providerMetadata.rightsMetadata.evidenceUri", recipe?.providerMetadata?.rightsMetadata?.evidenceUri]]) {
    if (value == null || candidate.providerId === "fixture-local") continue;
    try { const parsed = new URL(value); if (parsed.username || parsed.password || [...parsed.searchParams.keys()].some(key => credentialQuery.test(key))) errors.push(`${label} must not contain credentials`); }
    catch { errors.push(`${label} must be an absolute URL`); }
  }
  return errors;
}

/** Normalize one provider record without promoting undeclared fields or inferred metadata. */
// Pixabay's video API no longer returns picture_id; every rendition carries a sibling poster JPG at the same path
// (videos.<size>.thumbnail, probed 2026-10-23). Saved adapter rows fell back to the MP4 as their preview, which made
// every Pixabay video read as proxy-only and sent 1,094 EP001 P05 preview downloads over the size cap.
const PIXABAY_VIDEO_RENDITION = /^(https:\/\/cdn\.pixabay\.com\/video\/.+_(?:large|medium|small|tiny))\.mp4$/;
function derivedPreview(providerId, directUrl, thumbnailUrl) {
  if (providerId !== "pixabay" || directUrl.state !== "VALUE") return thumbnailUrl;
  const rendition = PIXABAY_VIDEO_RENDITION.exec(directUrl.value);
  if (!rendition || (thumbnailUrl.state === "VALUE" && thumbnailUrl.value !== directUrl.value)) return thumbnailUrl;
  return {value: `${rendition[1]}.jpg`, state: "VALUE"};
}

export function normalizeCandidateV2({providerId, raw, contract, requestContext = {}} = {}) {
  if (typeof providerId !== "string" || !providerId.trim()) throw new CandidateNormalizationError(String(providerId || ""), "providerId is required");
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new CandidateNormalizationError(providerId, "provider record must be an object");
  if (!contract || contract.providerId !== providerId) throw new ContractError("SCHEMA_MISMATCH", "provider contract identity does not match the record", {providerId});
  const contractValidation = validateProviderContract(contract);
  if (!contractValidation.ok) throw new ContractError("SCHEMA_MISMATCH", contractValidation.errors.join("; "), {providerId});
  const unknownFields = unknownRawFields(raw, contract);
  if (unknownFields.length) {
    const quarantine = quarantineCandidate({raw, reason: "undeclared-raw-fields", providerId});
    throw new CandidateNormalizationError(providerId, "record contains fields outside the declared adapter response contract", {unknownFields, quarantine});
  }

  const providerItemId = identityFromRaw({providerId, raw, contract});
  const mediaType = normalizeMediaType(raw);
  const sourceUrl = fieldFromPaths(raw, [...pathList(contract.response.sourcePageUrlPath), "sourceUrl"], (entry) => normalizeUrlField(entry, providerId));
  const directUrl = fieldFromPaths(raw, contract.response.directMediaUrlPaths, (entry) => normalizeUrlField(entry, providerId));
  const thumbnailUrl = derivedPreview(providerId, directUrl, fieldFromPaths(raw, contract.response.thumbnailUrlPaths, (entry) => normalizeUrlField(entry, providerId)));
  const mimeType = fieldFromPaths(raw, contract.response.mimePaths, normalizeMimeField);
  const codec = makeTechnicalField(raw, contract.response.codecPaths, normalizeTextField, type => MEDIA_TYPES_WITH_CODEC.has(type), mediaType.value);
  const bytes = fieldFromPaths(raw, contract.response.bytesPaths, normalizeNumberField, {integer: true, minimum: 0});
  const width = makeTechnicalField(raw, contract.response.widthPaths, value => normalizeNumberField(value, {integer: true, minimum: 1}), type => MEDIA_TYPES_WITH_DIMENSIONS.has(type), mediaType.value);
  const height = makeTechnicalField(raw, contract.response.heightPaths, value => normalizeNumberField(value, {integer: true, minimum: 1}), type => MEDIA_TYPES_WITH_DIMENSIONS.has(type), mediaType.value);
  const durationInfo = pathForDuration(contract, raw);
  const durationMs = makeTechnicalField(raw, [durationInfo.entry.path].filter(Boolean), value => normalizeNumberField(value, {minimum: 0, multiplier: durationInfo.multiplier}), type => MEDIA_TYPES_WITH_DURATION.has(type), mediaType.value);
  const frameRate = makeTechnicalField(raw, contract.response.frameRatePaths, value => normalizeNumberField(value, {minimum: 0}), type => ["video", "open-video"].includes(type), mediaType.value);
  const colorSpace = makeTechnicalField(raw, contract.response.colorSpacePaths, normalizeTextField, type => !AUDIO_MEDIA_TYPES.has(type), mediaType.value);
  const audioChannels = makeTechnicalField(raw, contract.response.audioChannelsPaths, value => normalizeNumberField(value, {integer: true, minimum: 1}), type => MEDIA_TYPES_WITH_DURATION.has(type) || type === "video", mediaType.value);
  const rights = rightsData(raw, contract, providerId, sourceUrl);
  const contentHashEntry = firstPresentPath(raw, ["contentHash"]);
  const contentHash = normalizeTextField(contentHashEntry, value => typeof value === "string" && SHA256.test(value.trim()) ? value.trim().toLowerCase() : null);

  const queryVariantId = String(requestContext.queryVariantId || requestContext.queryVariant?.variantId || sha256({providerId, query: requestContext.query || ""}).slice(0, 24));
  const contractDigest = contractHash(contract);
  const requestHash = SHA256.test(String(requestContext.requestHash || ""))
    ? String(requestContext.requestHash).toLowerCase()
    : sha256({providerId, query: requestContext.query || "", queryVariantId, contractHash: contractDigest});
  const retrievedAt = requestContext.retrievedAt || raw.fetchedAt || new Date().toISOString();
  const recordUri = [sourceUrl.value, raw.recordUrl, raw.sourcePageUrl, raw.url].map(value => {
    if (typeof value !== "string") return null;
    try { const parsed = new URL(value); if (!/^https?:$/.test(parsed.protocol) || parsed.username || parsed.password) return null; parsed.search = ""; parsed.hash = ""; return parsed.toString(); } catch { return null; }
  }).find(Boolean) || null;
  const sourceKind = ({video: "video", "open-video": "video", image: "image", still: "image", "open-photo": "image", audio: "audio", music: "audio", sfx: "audio", model3d: "model3d", terrain: "terrain", document: "document", map: "map", data: "data"})[mediaType.value] || "other";
  const safeHttp = value => { try { const parsed = new URL(value); if (!/^https?:$/.test(parsed.protocol) || parsed.username || parsed.password) return null; for (const key of [...parsed.searchParams.keys()]) if (/(?:api[_-]?key|access[_-]?token|client[_-]?secret|password|authorization|signature|credential)/i.test(key)) parsed.searchParams.delete(key); return parsed.toString(); } catch { return null; } };
  const providerMetadata = {};
  const downloadLocation = safeHttp(raw.downloadLocation || raw.links?.download_location);
  if (providerId === "unsplash" && downloadLocation) providerMetadata.downloadLocation = downloadLocation;
  if (providerId === "pixabay") providerMetadata.pixabayItemId = String(raw.id ?? providerItemId);
  if (providerId === "youtube") providerMetadata.youtubeVideoId = String(raw.id ?? providerItemId);
  if (raw.assetId) providerMetadata.assetId = String(raw.assetId);
  const selectedRenditionValue = raw.selectedRendition || raw.rendition || raw.mediaResolutionSource;
  const selectedRendition = typeof selectedRenditionValue === "string" && selectedRenditionValue.trim() ? selectedRenditionValue.trim() : null;
  if (selectedRendition) providerMetadata.selectedRendition = selectedRendition;
  if (raw.providerFileId) providerMetadata.providerFileId = String(raw.providerFileId);
  if (Array.isArray(raw.dependencyRefs)) providerMetadata.dependencyRefs = raw.dependencyRefs.filter(value => typeof value === "string");
  if (Array.isArray(raw.providerMetadata?.previewFrames)) providerMetadata.previewFrames = raw.providerMetadata.previewFrames
    .map(value => safeHttp(value)).filter(value => value?.startsWith("https://")).slice(0, 6);
  if (rights.value.status !== "UNKNOWN" && rights.value.status !== "INVALID") providerMetadata.rightsMetadata = {status: rights.value.status, license: rights.value.license, statement: rights.value.statement, evidenceUri: safeHttp(rights.value.evidenceUri) || null};
  let adapterHash = requestContext.adapterHash;
  if (!adapterHash) { try { adapterHash = providerAdapterFingerprint(providerId); } catch { adapterHash = sha256({providerId, adapter: "unregistered-fixture-adapter"}); } }
  const transferRecipe = {
    providerId, providerItemId, recordUri,
    adapterHash,
    contractHash: contractDigest,
    sourceKind,
    renditionPolicy: raw.renditionPolicy === "highest-eligible" ? "highest-eligible" : raw.renditionPolicy === "provider-default" ? "provider-default" : raw.renditionPolicy === "exact-item-rendition" ? "exact-item-rendition" : "selected",
    providerMetadata,
  };
  const candidate = {
    schemaVersion: "2.0.0",
    candidateId: `${providerId}:${providerItemId}`,
    providerId,
    providerItemId,
    mediaType: mediaType.value,
    sourceUrl: sourceUrl.value,
    directUrl: directUrl.value,
    thumbnailUrl: thumbnailUrl.value,
    rights: rights.value,
    technical: {
      mimeType: mimeType.value,
      codec: codec.value,
      bytes: bytes.value,
      width: width.value,
      height: height.value,
      durationMs: durationMs.value,
      frameRate: frameRate.value,
      colorSpace: colorSpace.value,
      audioChannels: audioChannels.value,
    },
    relevance: relevanceFromRaw(raw),
    contentHash: contentHash.value,
    requestHash,
    fieldStates: {
      mediaType: mediaType.state,
      sourceUrl: sourceUrl.state,
      directUrl: directUrl.state,
      thumbnailUrl: thumbnailUrl.state,
      rights: rights.state,
      mimeType: mimeType.state,
      codec: codec.state,
      bytes: bytes.state,
      width: width.state,
      height: height.state,
      durationMs: durationMs.state,
      frameRate: frameRate.state,
      colorSpace: colorSpace.state,
      audioChannels: audioChannels.state,
      contentHash: contentHash.state,
    },
    provenance: {contractHash: contractDigest, requestHash, rawRecordHash: sha256(raw), queryVariantId, retrievedAt},
    transferRecipe,
  };
  const errors = validateCandidateV2(candidate);
  if (errors.length) throw new CandidateNormalizationError(providerId, "normalized CandidateV2 failed its schema", {errors});
  return candidate;
}

/** Return a safe, hash-bound quarantine receipt. Raw values are never copied into it. */
export function quarantineCandidate({raw, reason, providerId} = {}) {
  if (typeof providerId !== "string" || !providerId.trim()) throw new CandidateNormalizationError(String(providerId || ""), "providerId is required to quarantine a candidate");
  const rawRecordHash = sha256(raw);
  const normalizedReason = typeof reason === "string" && reason.trim() ? reason.trim() : "unspecified-normalization-failure";
  return {
    providerId,
    quarantineId: `quarantine-v1-${sha256({providerId, rawRecordHash, reason: normalizedReason})}`,
    reason: normalizedReason,
    rawRecordHash,
    observedFields: raw && typeof raw === "object" && !Array.isArray(raw) ? Object.keys(raw).sort() : [],
  };
}

export function isCandidateV2Publishable(candidate) {
  const errors = validateCandidateV2(candidate);
  if (errors.length || candidate.providerId === "fixture-local") return false;
  const states = candidate.fieldStates;
  if (states.mediaType !== "VALUE" || Object.values(states).includes("INVALID")) return false;
  const requiredTechnical = ["mimeType"];
  if (MEDIA_TYPES_WITH_DURATION.has(candidate.mediaType)) requiredTechnical.push("codec", "durationMs");
  if (MEDIA_TYPES_WITH_DIMENSIONS.has(candidate.mediaType)) requiredTechnical.push("width", "height");
  return candidate.rights.status === "KNOWN"
    && states.rights === "VALUE"
    && (states.sourceUrl === "VALUE" || candidate.providerId === "owned-library" && states.sourceUrl === "NOT_APPLICABLE")
    && states.directUrl === "VALUE"
    && requiredTechnical.every(field => states[field] === "VALUE");
}

export const FIELD_STATE_VALUES = FIELD_STATES;

/**
 * Re-derive a stored candidate's rights with the current licence list, from the fields normalization preserved. Pages are
 * checkpointed as normalized candidates, so a licence-list or evidence fix must reach them without refetching (EP001 P04,
 * 2026-10-14). Only two corrections exist: a fallback whose original licence is now supported becomes that licence, and a
 * known licence without an evidence URL is evidenced by its provider record page. Anything else is returned unchanged.
 */
export function reprojectCandidateRights(candidate) {
  const rights = candidate?.rights, source = typeof candidate?.sourceUrl === "string" && /^https:\/\//i.test(candidate.sourceUrl) ? candidate.sourceUrl : null;
  if (!rights || rights.status !== "KNOWN") return candidate;
  const original = String(rights.originalRights?.license || "").trim().toLowerCase();
  if (rights.license === FAIR_USE_RIGHTS_BASIS && original && KNOWN_LICENSES.has(original) && original !== FAIR_USE_RIGHTS_BASIS) {
    const {originalRights, ...rest} = rights;
    return {...candidate, rights: {...rest, license: original, statement: originalRights.rawRights || rights.statement, evidenceUri: rights.evidenceUri || source}};
  }
  if (!rights.evidenceUri && source) return {...candidate, rights: {...rights, evidenceUri: source}};
  return candidate;
}
