import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {ContractError, FIELD_STATES, contractHash, sha256, validateProviderContract} from "./provider_contracts.mjs";
import {validate as validateJsonSchema} from "./schema_check.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CANDIDATE_SCHEMA = JSON.parse(fs.readFileSync(path.resolve(HERE, "../../schemas/CandidateV2.schema.json"), "utf8"));
const SHA256 = /^[a-f0-9]{64}$/i;
const KNOWN_LICENSES = new Set(["public-domain", "cc0", "cc-by", "cc-by-sa", "free-to-use", "no-known-restrictions", "pd-usgov"]);

export class ProviderShapeError extends ContractError {
  constructor(providerId, message, details = {}) {
    super("PROVIDER_SHAPE_ERROR", message, {providerId, ...details});
    this.name = "ProviderShapeError";
    this.providerId = providerId;
  }
}

function getPath(object, pathName) {
  if (!pathName) return undefined;
  let value = object;
  for (const segment of String(pathName).replace(/\[(\d+)\]/g, ".$1").split(".")) {
    if (!segment) continue;
    value = value?.[segment];
    if (value === null || value === undefined) return undefined;
  }
  return value;
}

function firstPath(object, paths = []) {
  for (const pathName of paths) {
    const value = getPath(object, pathName);
    if (value !== undefined && value !== null && value !== "") return value;
  }
  return undefined;
}

function firstPathEntry(object, paths = []) {
  for (const pathName of paths) {
    const value = getPath(object, pathName);
    if (value !== undefined && value !== null && value !== "") return {path: pathName, value};
  }
  return {path: null, value: undefined};
}

function text(value) {
  return typeof value === "string" ? value.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim() : "";
}

function nullableText(value) {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" && typeof value !== "number") return null;
  const result = String(value).trim();
  return result || null;
}

function stateFor(value, {unknownWhenAbsent = false, notApplicable = false} = {}) {
  if (notApplicable) return "NOT_APPLICABLE";
  if (value === undefined || value === null || value === "") return unknownWhenAbsent ? "UNKNOWN" : "ABSENT";
  return "VALUE";
}

function validUrlOrFixturePath(value, fixture) {
  if (typeof value !== "string" || !value.trim()) return false;
  if (fixture && path.isAbsolute(value)) return true;
  try {
    const parsed = new URL(value);
    return ["http:", "https:"].includes(parsed.protocol) && !parsed.username && !parsed.password;
  } catch { return false; }
}

function normalizedUrl(value, providerId, field) {
  if (value === undefined || value === null || value === "") return null;
  const raw = String(value).trim();
  if (!validUrlOrFixturePath(raw, providerId === "fixture-local")) {
    throw new ProviderShapeError(providerId, `${field} is not a valid direct/source URL`, {field});
  }
  return raw;
}

function normalizedNumber(value, providerId, field, {integer = false, minimum = 0} = {}) {
  if (value === undefined || value === null || value === "") return null;
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(number) || number < minimum || (integer && !Number.isInteger(number))) {
    throw new ProviderShapeError(providerId, `${field} contains an invalid technical value`, {field});
  }
  return number;
}

function mimeValue(raw, contract) {
  return firstPath(raw, contract.response.mimePaths);
}

function makeRights(raw, contract, providerId) {
  const evidence = firstPath(raw, contract.response.rightsPaths);
  const licenseValue = firstPath(raw, contract.response.licensePaths);
  const evidenceText = typeof evidence === "string" ? text(evidence) : evidence && typeof evidence === "object"
    ? text(evidence.statement || evidence.rawRights || evidence.usageTerms || evidence.text || "")
    : "";
  const license = nullableText(licenseValue);
  const lower = String(license || "").toLowerCase();
  const unusable = lower === "review-required" || /restricted|unknown|no-rights|not-usable/.test(lower);
  const isKnown = Boolean(license && !unusable && KNOWN_LICENSES.has(lower) && evidenceText);
  const synthetic = providerId === "fixture-local";
  let status = "UNKNOWN";
  let fieldState = "UNKNOWN";
  if (synthetic) { status = "SYNTHETIC"; fieldState = license ? "VALUE" : "UNKNOWN"; }
  else if (unusable) { status = "INVALID"; fieldState = "INVALID"; }
  else if (isKnown) { status = "KNOWN"; fieldState = "VALUE"; }
  else if (evidenceText || license) { status = "UNKNOWN"; fieldState = "UNKNOWN"; }
  const evidenceUriValue = firstPath(raw, ["rightsUri", "rights.uri", "rights.url", "rightsUri"]);
  const evidenceUri = evidenceUriValue == null ? null : normalizedUrl(evidenceUriValue, providerId, "rights.evidenceUri");
  return {
    value: {
      status,
      license: synthetic && license ? license : (fieldState === "VALUE" ? license : null),
      statement: evidenceText || null,
      evidenceUri,
    },
    state: fieldState,
    licenseState: stateFor(licenseValue, {unknownWhenAbsent: true}),
  };
}

function assertKnownAdapterFields(raw, contract, providerId) {
  const allowed = new Set(contract.response.allowedFields || []);
  const unknown = Object.keys(raw).filter(key => !allowed.has(key));
  if (unknown.length) throw new ProviderShapeError(providerId, "record contains fields outside the declared adapter response contract", {unknownFields: unknown.sort()});
}

export function validateCandidateV2(candidate) {
  return validateJsonSchema(candidate, CANDIDATE_SCHEMA);
}

/** Normalize one adapter record to the strict CandidateV2 contract. */
export function normalizeProviderRecord({providerId, raw, contract, requestContext = {}} = {}) {
  if (typeof providerId !== "string" || !providerId.trim()) throw new ProviderShapeError(String(providerId || ""), "providerId is required");
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new ProviderShapeError(providerId, "provider record must be an object");
  if (!contract || contract.providerId !== providerId) throw new ContractError("SCHEMA_MISMATCH", "provider contract identity does not match the record", {providerId});
  const contractValidation = validateProviderContract(contract);
  if (!contractValidation.ok) throw new ContractError("SCHEMA_MISMATCH", contractValidation.errors.join("; "), {providerId});
  assertKnownAdapterFields(raw, contract, providerId);

  const providerItemIdValue = firstPath(raw, contract.response.recordIdPath);
  const providerItemId = nullableText(providerItemIdValue);
  if (!providerItemId) throw new ProviderShapeError(providerId, "record is missing its declared provider item id", {path: contract.response.recordIdPath});

  const sourceValue = firstPath(raw, contract.response.sourcePageUrlPath);
  const directValue = firstPath(raw, contract.response.directMediaUrlPaths);
  const thumbnailValue = firstPath(raw, contract.response.thumbnailUrlPaths);
  const sourceUrl = normalizedUrl(sourceValue, providerId, "sourceUrl");
  const directUrl = normalizedUrl(directValue, providerId, "directUrl");
  const thumbnailUrl = normalizedUrl(thumbnailValue, providerId, "thumbnailUrl");

  const mimeRaw = mimeValue(raw, contract);
  const mimeType = nullableText(mimeRaw);
  if (mimeType && !/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(mimeType)) {
    throw new ProviderShapeError(providerId, "record contains malformed MIME metadata", {field: "mimeType"});
  }
  const codecValue = firstPath(raw, contract.response.codecPaths);
  const codec = nullableText(codecValue);
  if (codecValue != null && !codec) throw new ProviderShapeError(providerId, "record contains malformed codec metadata", {field: "codec"});
  const bytes = normalizedNumber(firstPath(raw, contract.response.bytesPaths), providerId, "bytes", {integer: true});
  const width = normalizedNumber(firstPath(raw, contract.response.widthPaths), providerId, "width", {integer: true, minimum: 1});
  const height = normalizedNumber(firstPath(raw, contract.response.heightPaths), providerId, "height", {integer: true, minimum: 1});
  const durationEntry = firstPathEntry(raw, contract.response.durationPaths);
  let durationMs = normalizedNumber(durationEntry.value, providerId, "durationMs", {minimum: 0});
  if (durationMs !== null && /(?:^|\.)duration$/.test(durationEntry.path || "")) durationMs *= 1000;
  const frameRate = normalizedNumber(firstPath(raw, contract.response.frameRatePaths), providerId, "frameRate", {minimum: 0});
  const colorSpace = nullableText(firstPath(raw, contract.response.colorSpacePaths));
  const audioChannels = normalizedNumber(firstPath(raw, contract.response.audioChannelsPaths), providerId, "audioChannels", {integer: true, minimum: 1});
  const rights = makeRights(raw, contract, providerId);
  const mediaType = nullableText(firstPath(raw, ["mediaType"]) ?? requestContext.mediaType);
  const contentHashRaw = firstPath(raw, ["contentHash"]);
  const contentHash = contentHashRaw == null || contentHashRaw === "" ? null : String(contentHashRaw).toLowerCase();
  if (contentHash !== null && !SHA256.test(contentHash)) throw new ProviderShapeError(providerId, "contentHash is malformed", {field: "contentHash"});

  const queryVariantId = String(requestContext.queryVariantId || requestContext.queryVariant?.variantId || sha256({providerId, query: requestContext.query || raw.query || ""}).slice(0, 24));
  const hash = contractHash(contract);
  const requestHash = SHA256.test(String(requestContext.requestHash || ""))
    ? String(requestContext.requestHash).toLowerCase()
    : sha256({providerId, query: requestContext.query || raw.query || "", queryVariantId, contractHash: hash});
  const retrievedAt = requestContext.retrievedAt || raw.fetchedAt || new Date().toISOString();
  const relevance = {
    queryTerms: Array.isArray(raw.relevanceQueryTerms) ? raw.relevanceQueryTerms.filter(value => typeof value === "string") : [],
    matchedTerms: Array.isArray(raw.relevanceMatchedTerms) ? raw.relevanceMatchedTerms.filter(value => typeof value === "string") : [],
    coverage: Number.isFinite(Number(raw.relevanceCoverage)) ? Number(raw.relevanceCoverage) : null,
    score: Number.isFinite(Number(raw.relevanceScore)) ? Number(raw.relevanceScore) : null,
    warning: typeof raw.relevanceWarning === "boolean" ? raw.relevanceWarning : null,
  };
  const fieldStates = {
    mediaType: stateFor(mediaType, {unknownWhenAbsent: true}),
    sourceUrl: stateFor(sourceUrl),
    directUrl: stateFor(directUrl, {unknownWhenAbsent: true}),
    thumbnailUrl: stateFor(thumbnailUrl),
    rights: rights.state,
    mimeType: stateFor(mimeType, {unknownWhenAbsent: true}),
    codec: stateFor(codec, {unknownWhenAbsent: true, notApplicable: mediaType && !["video", "audio", "music", "sfx"].includes(mediaType)}),
    bytes: stateFor(bytes, {unknownWhenAbsent: true}),
    width: stateFor(width, {unknownWhenAbsent: true, notApplicable: ["audio", "music", "sfx"].includes(mediaType)}),
    height: stateFor(height, {unknownWhenAbsent: true, notApplicable: ["audio", "music", "sfx"].includes(mediaType)}),
    durationMs: stateFor(durationMs, {unknownWhenAbsent: true, notApplicable: ["image", "still", "map", "document"].includes(mediaType)}),
    frameRate: stateFor(frameRate, {unknownWhenAbsent: true, notApplicable: !["video"].includes(mediaType)}),
    colorSpace: stateFor(colorSpace, {unknownWhenAbsent: true, notApplicable: ["audio", "music", "sfx"].includes(mediaType)}),
    audioChannels: stateFor(audioChannels, {unknownWhenAbsent: true, notApplicable: !["audio", "music", "sfx", "video"].includes(mediaType)}),
    contentHash: stateFor(contentHash, {unknownWhenAbsent: true}),
  };
  const candidate = {
    schemaVersion: "2.0.0",
    candidateId: `${providerId}:${providerItemId}`,
    providerId,
    providerItemId,
    mediaType,
    sourceUrl,
    directUrl,
    thumbnailUrl,
    rights: rights.value,
    technical: {mimeType, codec, bytes, width, height, durationMs, frameRate, colorSpace, audioChannels},
    relevance,
    contentHash,
    requestHash,
    fieldStates,
    provenance: {contractHash: hash, requestHash, rawRecordHash: sha256(raw), queryVariantId, retrievedAt},
  };
  const errors = validateCandidateV2(candidate);
  if (errors.length) throw new ProviderShapeError(providerId, "normalized CandidateV2 failed its schema", {errors});
  return candidate;
}

export function isCandidateV2Publishable(candidate) {
  const errors = validateCandidateV2(candidate);
  if (errors.length || candidate.providerId === "fixture-local") return false;
  const states = candidate.fieldStates;
  const requiredTechnical = ["mimeType"];
  if (["video", "audio", "music", "sfx"].includes(candidate.mediaType)) requiredTechnical.push("codec", "durationMs");
  if (["video", "image", "still", "map", "document"].includes(candidate.mediaType)) requiredTechnical.push("width", "height");
  return candidate.rights.status === "KNOWN"
    && states.rights === "VALUE"
    && states.sourceUrl === "VALUE"
    && states.directUrl === "VALUE"
    && requiredTechnical.every(field => states[field] === "VALUE");
}

export const FIELD_STATE_VALUES = FIELD_STATES;
