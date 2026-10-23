import crypto from "node:crypto";
import zlib from "node:zlib";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {validate as validateJsonSchema} from "./schema_check.mjs";
import {computeWorkUnitKey} from "./work_unit_key.mjs";
import {openCheckpointStore, CHECKPOINT_MAX_ATTEMPTS} from "./checkpoint_store.mjs";
import {computeS12ReuseIdentity} from "./s12_reuse_identity.mjs";
import {providerAdapterFingerprint, preW561ProviderAdapterFingerprint, providerNormalizerFingerprint, providerCorpusFingerprint, providerSearchIsCacheable, searchProviderPage, CORPUS_STATE_UNKNOWN} from "./provider_clients.mjs";
import {pProviderRequestKey} from "./p_provider_requests.mjs";
import {buildQueryVariant, contractHash as providerContractHash, loadProviderContract, sha256, validateQueryVariant} from "./provider_contracts.mjs";
import {normalizeCandidateV2, validateCandidateV2} from "./candidate_normalizer.mjs";
import {admitProtectedContext, PROTECTED_TEXT_QUERY_KINDS} from "./provider_protected_context.mjs";
import {readAdoptedProviderQualification} from "./provider_qualification_release.mjs";
import {credential, loadEnv} from "./env.mjs";
import {readSharedProviderPage, writeSharedProviderPage} from "./shared_provider_cache.mjs";
import {mediaSearchConcurrencyPolicy, mediaSearchProviderConcurrency, mediaProviderLimit, parseRetryAfter} from "./provider_rate_limits.mjs";
import {reserveMediaProviderToken, drainMediaProviderBucket} from "./host_rate_limiter.mjs";
import {faceBatchCount} from "./face_check.mjs";
import {redactPersistedSecrets, redactSecretText} from "./secret_redaction.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
function freezeSchema(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freezeSchema(child);
    Object.freeze(value);
  }
  return value;
}
const QUERY_SCHEMA = freezeSchema(JSON.parse(fs.readFileSync(path.resolve(HERE, "../../schemas/QueryLedgerV2.schema.json"), "utf8")));
const CANDIDATE_SCHEMA = freezeSchema(JSON.parse(fs.readFileSync(path.resolve(HERE, "../../schemas/CandidateLedgerV2.schema.json"), "utf8")));
const HASH = /^[a-f0-9]{64}$/i;
const PAGE_PREFIX = "page-v1-";
const CANDIDATE_PREFIX = "candidate-v1-";
const PRODUCER_VERSION = "provider-frontier-v1";
const TERMINAL_CODES = new Set(["SCHEMA_MISMATCH", "MISSING_FIELD", "PROVIDER_SHAPE_ERROR", "NO_COVERAGE", "CAPABILITY_UNAVAILABLE"]);
const RETRY_CODES = new Set(["AUTH_UNAVAILABLE", "RATE_LIMIT", "TRANSPORT_FAILURE", "QUOTA_EXHAUSTED"]);

function legacyWorkUnitKey(input, unitType, unitId, hashes = input?.inputHashes) {
  return computeWorkUnitKey({
    runId: input?.runId,
    stageId: input?.stageId || "provider-work",
    unitType,
    unitId,
    producerVersion: input?.producerVersion || PRODUCER_VERSION,
    inputHashes: hashes,
  });
}

/** Stable key for one page using its query variant, page cursor key, and declared input hashes. */
export function queryPageKey(input = {}) {
  if (typeof input.queryVariantId !== "string" || !input.queryVariantId.trim()) throw new TypeError("queryPageKey requires queryVariantId");
  if (typeof input.pageKey !== "string" || !input.pageKey.trim()) throw new TypeError("queryPageKey requires pageKey");
  return legacyWorkUnitKey(input, "query-page", `${input.queryVariantId}/${input.pageKey}`);
}

/** Stable key for checking one immutable candidate against one checker version. */
export function candidateCheckKey(input = {}) {
  if (typeof input.candidateId !== "string" || !input.candidateId.trim()) throw new TypeError("candidateCheckKey requires candidateId");
  if (typeof input.checkId !== "string" || !input.checkId.trim()) throw new TypeError("candidateCheckKey requires checkId");
  return legacyWorkUnitKey(input, "candidate-check", `${input.candidateId}/${input.checkId}`);
}

/** Stable key for one allocation decision over an exact set of hashed inputs. */
export function allocationKey(input = {}) {
  if (typeof input.allocationId !== "string" || !input.allocationId.trim()) throw new TypeError("allocationKey requires allocationId");
  return legacyWorkUnitKey(input, "allocation", input.allocationId);
}

function openLegacyProviderFrontier({root = process.cwd(), runId} = {}) {
  const store = openCheckpointStore({root, runId});
  function nextPages(pages) {
    if (!Array.isArray(pages)) throw new TypeError("provider pages must be an array");
    for (const page of pages) {
      const workUnitId = queryPageKey({...page, runId});
      const checkpoint = store.readCheckpoint(workUnitId);
      if (checkpoint?.status === "completed" || checkpoint?.status === "terminal") continue;
      return {...page, workUnitId, checkpoint};
    }
    return null;
  }
  function record(page, value) {
    const workUnitId = queryPageKey({...page, runId});
    return store.writeCheckpoint(workUnitId, {...value, runId, workUnitId});
  }
  function recordCandidateLegacy(candidate, value) {
    const workUnitId = candidateCheckKey({...candidate, runId});
    return store.writeCheckpoint(workUnitId, {...value, runId, workUnitId});
  }
  function resume(pages) {
    const next = nextPages(pages);
    return {next, completedCount: pages.filter(page => store.readCheckpoint(queryPageKey({...page, runId}))?.status === "completed").length};
  }
  return Object.freeze({
    store,
    nextPageWork: nextPages,
    recordPage: record,
    recordCandidate: recordCandidateLegacy,
    resumeFrontier: resume,
    deferFrontier: (page, value) => record(page, {...value, status: "deferred"}),
  });
}

function errorWithCode(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function assertHash(value, label) {
  if (typeof value !== "string" || !HASH.test(value)) throw new TypeError(`${label} must be a SHA-256 digest`);
  return value.toLowerCase();
}

function hashPrefixed(value) {
  return `sha256:${sha256(value)}`;
}

function cursorKey(cursor) {
  return cursor === null ? "null" : `${typeof cursor}:${String(cursor)}`;
}

function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}

function assertRecord(schema, value, label) {
  const errors = validateJsonSchema(value, schema);
  if (errors.length) throw new TypeError(`${label} failed schema validation: ${errors.join("; ")}`);
  return value;
}

function normalizeRequirementId(requirement) {
  // P03 VisualRequirementSetV1 rows carry opportunityId (same precedence as p04_discovery requirementId()); live P04 failed 2026-10-11.
  const id = requirement?.requirementId ?? requirement?.opportunityId ?? requirement?.id;
  if (typeof id !== "string" || !id.trim()) throw new TypeError("requirement must have a nonempty requirementId or id");
  return id.trim();
}

function providerMap(providers = {}) {
  if (providers instanceof Map) return new Map(providers);
  if (Array.isArray(providers)) return new Map(providers.map(provider => {
    const id = typeof provider === "string" ? provider : provider?.providerId ?? provider?.id;
    if (typeof id !== "string" || !id.trim()) throw new TypeError("provider entries must have a providerId");
    return [id, provider];
  }));
  if (!providers || typeof providers !== "object") throw new TypeError("providers must be an object, Map, or array");
  return new Map(Object.entries(providers));
}

function providerAdapter(providerId, providers) {
  const configured = providers.get(providerId);
  const adapterFingerprint = typeof configured?.adapterFingerprint === "string"
    ? configured.adapterFingerprint
    : typeof configured?.fingerprint === "string" ? configured.fingerprint : providerAdapterFingerprint(providerId);
  const corpusFingerprint = configured?.corpusFingerprint !== undefined
    ? configured.corpusFingerprint
    : providerCorpusFingerprint(providerId);
  const fn = typeof configured === "function" ? configured
    : configured?.searchPage || configured?.searchProvider || configured?.search || null;
  return {configured, fn, adapterFingerprint: assertHash(adapterFingerprint, `${providerId} adapterFingerprint`), corpusFingerprint};
}

function loadFrontierContract(frontier, providerId) {
  const file = path.join(frontier.root, "build", "config", "provider_contracts.json");
  const root = fs.existsSync(file) ? frontier.root : undefined;
  const signature = root ? fs.statSync(file) : null;
  const key = `${providerId}:${signature?.size ?? "default"}:${signature?.mtimeMs ?? "default"}:${signature?.ctimeMs ?? "default"}:${signature?.ino ?? "default"}`;
  const hit = frontier.contractMemo.get(key);
  if (hit) return hit;
  const contract = loadProviderContract(root, providerId);
  frontier.contractMemo.set(key, contract);
  return contract;
}
function frontierContractHash(frontier, contract) {
  let hash = frontier.contractHashes.get(contract);
  if (!hash) { hash = providerContractHash(contract); frontier.contractHashes.set(contract, hash); }
  return hash;
}

// Frontier rows carry resolvedRequest beside the strict QueryVariantV1 keys; admission and adapters get the variant alone.
function queryVariantOf(query){const {resolvedRequest,...variant}=query;return variant;}
// Protected (structured) context guards text searches. A requirement's structured context is inherited by all of its
// variants, including spatial (usgs-3dep) and domain (brandfetch) queries that carry no text to protect; admitting those
// threw CAPABILITY_UNAVAILABLE and paused the whole of P04 (2026-10-13). They are not protected-context queries.
export function protectedTextQuery(query){return query.protectedContext?.mode==="structured"&&PROTECTED_TEXT_QUERY_KINDS.has(query.queryKind);}

// A resolved requestKey also binds advisory positive/protected context. Those fields are
// admitted per requirement but do not alter the provider's search bytes. Keep the exact
// search query and native parameters in this transport key, and retain each requirement's
// full requestKey in its own ledger and checkpoint identity.
export function wireRequestKey(query) {
  const resolved = query?.resolvedRequest;
  if (!resolved || !/^request-v1-[a-f0-9]{64}$/.test(String(resolved.requestKey || "")) ||
      resolved.providerId !== query.providerId || !HASH.test(String(resolved.adapterHash || "")) ||
      !HASH.test(String(resolved.normalizerHash || "")) || !HASH.test(String(resolved.contractHash || "")) ||
      typeof resolved.query !== "string" || !resolved.query.trim() ||
      !resolved.nativeQuery || typeof resolved.nativeQuery !== "object" ||
      !resolved.nativeQuery.params || typeof resolved.nativeQuery.params !== "object" ||
      !Number.isSafeInteger(resolved.limit) || resolved.limit < 1 || typeof resolved.mediaType !== "string") return null;
  return `request-v1-${sha256({providerId: query.providerId, adapterHash: resolved.adapterHash,
    contractHash: resolved.contractHash, corpusHash: resolved.corpusHash ?? null,
    query: resolved.query, queryKind: resolved.queryKind, operation: resolved.operation, endpoint: resolved.endpoint,
    nativeQuery: {query: resolved.nativeQuery.query, endpoint: resolved.nativeQuery.endpoint, params: resolved.nativeQuery.params},
    filters: resolved.filters, mediaType: resolved.mediaType, limit: resolved.limit, cursor: resolved.cursor ?? null})}`;
}

// W576: page identity is recomputed on every scheduler lookup (thousands per P04 run), and each admission re-read the adopted
// qualification (about ten statSync calls). EP001 P04 2026-10-14 spent 22% of 446 s CPU there. The answer is deterministic for one
// query (and cursor) within a run, so it is memoized per frontier for FRONTIER_IDENTITY_MEMO_MS of the frontier clock: a
// qualification that changes or expires mid-run is still seen within that window. Errors are never memoized.
const FRONTIER_IDENTITY_MEMO_MS = 60000;
export function frontierMemo(frontier, name, query, key, compute) {
  const tables = frontier.identityMemo || (frontier.identityMemo = new Map());
  const table = tables.get(name) || tables.set(name, new WeakMap()).get(name);
  const rows = table.get(query) || table.set(query, new Map()).get(query);
  const now = Number(frontier.now()), hit = rows.get(key);
  if (hit && now >= hit.at && now - hit.at < FRONTIER_IDENTITY_MEMO_MS) return hit.value;
  const value = compute();
  rows.set(key, {at: now, value});
  return value;
}
// W589: the per-query memo above still re-read the adopted qualification (about twelve statSync calls) once per protected query
// per window; EP001 P04 2026-10-15 spent ~22% of 426 s CPU there across ~800 queries. One read per frontier per window, same
// FRONTIER_IDENTITY_MEMO_MS freshness as the per-query memo. Errors are never memoized.
export function frontierQualification(frontier,read=readAdoptedProviderQualification){
  const now=Number(frontier.now()),hit=frontier.qualificationMemo;
  if(hit&&now>=hit.at&&now-hit.at<FRONTIER_IDENTITY_MEMO_MS)return hit.value;
  const value=read({root:frontier.root,episodeId:frontier.episodeId,now});
  frontier.qualificationMemo={at:now,value};
  return value;
}
function protectedAdmissionIdentity(frontier,query){
  if(!protectedTextQuery(query))return null;
  return frontierMemo(frontier, "protectedAdmission", query, "", () =>
    admitProtectedContext({root:frontier.root,episodeId:frontier.episodeId,contract:loadFrontierContract(frontier,query.providerId),variant:queryVariantOf(query),now:frontier.now(),qualification:frontierQualification(frontier)}));
}

// Read-only P04 diagnosis uses the exact admission call made while constructing a page identity,
// without opening a checkpoint store or reaching a provider adapter.
export function checkProviderQueryAdmission({root=process.cwd(),episodeId,requirement,query,providers=null,now=Date.now(),qualification=null}={}){
  if(!query||!requirement)throw new TypeError("query and requirement are required for provider admission");
  if(providers&&typeof providers[query.providerId]?.search!=="function")throw new TypeError("offline admission preview requires a search sentinel for every provider");
  const frontier={root:path.resolve(root),episodeId,requirements:new Map([[query.requirementId,requirement]]),now:()=>now,contractMemo:new Map(),qualificationMemo:qualification?{at:now,value:qualification}:null};
  try{return {admitted:true,decision:protectedAdmissionIdentity(frontier,query)};}
  catch(error){if(!admissionFailure(error))throw error;return {admitted:false,error};}
}

function pageIdentity(frontier, query, cursor, adapter) {
  const requirement = frontier.requirements.get(query.requirementId);
  const contract = loadFrontierContract(frontier, query.providerId);
  const contractDigest = frontierContractHash(frontier, contract);
  const credentialFingerprint = providerCredentialIdentity(frontier, query.providerId, adapter.configured);
  const corpusIdentity = adapter.corpusFingerprint === CORPUS_STATE_UNKNOWN
    ? {state: CORPUS_STATE_UNKNOWN, retryIdentity: frontier.unknownCorpusNonce}
    : adapter.corpusFingerprint ?? "remote-corpus-unenumerable";
  const inputHashes = {
    requirement: hashPrefixed(requirement),
    query: hashPrefixed(query.canonicalKey),
    providerAdapter: `sha256:${adapter.adapterFingerprint}`,
    credential: `sha256:${credentialFingerprint}`,
    providerCorpus: hashPrefixed(corpusIdentity),
    s12Reuse: `sha256:${frontier.reuseIdentity}`,
    ...(frontier.wireKeys.get(query) ? {transportRequest: `sha256:${sha256(frontier.wireKeys.get(query))}`} : {}),
    providerContract: `sha256:${contractDigest}`,
    normalizer: `sha256:${frontier.normalizerFingerprint}`,
    cursor: hashPrefixed(cursor),
    filters: hashPrefixed(query.filters || {}),
    ...(protectedTextQuery(query)?{protectedAdmission:`sha256:${sha256(protectedAdmissionIdentity(frontier,query))}`}:{}) ,
  };
  const pageKey = providerPageReuseKey({requirementId:query.requirementId,providerId:query.providerId,query:query.canonicalKey,filters:query.filters||{},cursor,contractHash:contractDigest,credentialFingerprint,inputHashes});
  const workUnitId = computeWorkUnitKey({
    runId: frontier.runId,
    stageId: "P04",
    unitType: "provider-page",
    unitId: pageKey,
    producerVersion: PRODUCER_VERSION,
    inputHashes,
  });
  return {pageKey, workUnitId, inputHashes};
}

// Compatibility for pages written before W561. Retire only after pre-W561 checkpoints
// and provider_pages files have drained from every channel. Keep the old transport and
// adapter derivation together so a different normalizer cannot claim a legacy hit.
export function preW561PageIdentity(frontier, query, cursor, adapter) {
  if (frontier.normalizerFingerprint !== providerNormalizerFingerprint()) return null;
  const currentRequestNormalizer = sha256(normalizeCandidateV2.toString());
  const resolved = query.resolvedRequest;
  if (resolved && resolved.normalizerHash !== currentRequestNormalizer) return null;
  const legacyAdapter = adapter.configured?.adapterFingerprint || adapter.configured?.fingerprint ||
    preW561ProviderAdapterFingerprint(query.providerId);
  const legacyRequestKey = resolved ? pProviderRequestKey({...resolved, adapterHash: legacyAdapter,
    normalizerHash: currentRequestNormalizer}) : null;
  const contract = loadFrontierContract(frontier, query.providerId);
  const contractDigest = frontierContractHash(frontier, contract);
  const credentialFingerprint = providerCredentialIdentity(frontier, query.providerId, adapter.configured);
  const corpusIdentity = adapter.corpusFingerprint === CORPUS_STATE_UNKNOWN
    ? {state: CORPUS_STATE_UNKNOWN, retryIdentity: frontier.unknownCorpusNonce}
    : adapter.corpusFingerprint ?? "remote-corpus-unenumerable";
  const inputHashes = {
    requirement: hashPrefixed(frontier.requirements.get(query.requirementId)),
    query: hashPrefixed(query.canonicalKey),
    providerAdapter: `sha256:${legacyAdapter}`,
    credential: `sha256:${credentialFingerprint}`,
    providerCorpus: hashPrefixed(corpusIdentity),
    s12Reuse: `sha256:${frontier.reuseIdentity}`,
    ...(legacyRequestKey ? {transportRequest: `sha256:${sha256(legacyRequestKey)}`} : {}),
    providerContract: `sha256:${contractDigest}`,
    cursor: hashPrefixed(cursor),
    filters: hashPrefixed(query.filters || {}),
    ...(protectedTextQuery(query) ? {protectedAdmission: `sha256:${sha256(protectedAdmissionIdentity(frontier, query))}`} : {}),
  };
  const pageKey = providerPageReuseKey({requirementId: query.requirementId, providerId: query.providerId,
    query: query.canonicalKey, filters: query.filters || {}, cursor, contractHash: contractDigest,
    credentialFingerprint, inputHashes});
  const workUnitId = computeWorkUnitKey({runId: frontier.runId, stageId: "P04", unitType: "provider-page",
    unitId: pageKey, producerVersion: PRODUCER_VERSION, inputHashes});
  return {pageKey, workUnitId, inputHashes};
}

// Fetch evidence has no projection hash. A different normalizer opens a new page
// projection but finds the same durable provider metadata response.
function fetchIdentity(frontier, work) {
  const {normalizer, ...inputHashes} = work.inputHashes;
  const fetchKey = `fetch-v1-${sha256({runId: frontier.runId, providerId: work.query.providerId, inputHashes})}`;
  const workUnitId = computeWorkUnitKey({runId: frontier.runId, stageId: "P04", unitType: "provider-fetch", unitId: fetchKey, producerVersion: PRODUCER_VERSION, inputHashes});
  return {workUnitId, inputHashes};
}

function pageCachePolicy(frontier,work){
  if(!providerSearchIsCacheable(work.query.providerId,{requestJson:work.adapter.configured?.requestJson||work.query.resolvedRequest?.requestJson}))return null;
  if(work.adapter.corpusFingerprint===CORPUS_STATE_UNKNOWN)return null;
  try{
    const policy=readFrontierConfig(frontier,"maintenance_policy.json").domains?.providerSearchCache;
    const registry=readFrontierConfig(frontier,"provider_registry.json");
    if(!policy||policy.rightsVolatileProviders?.includes(work.query.providerId))return null;
    const provider=Array.isArray(registry.providers)?registry.providers.find(row=>row.id===work.query.providerId):registry.providers?.[work.query.providerId];
    const tier=String(provider?.tier||"");
    const group=/archive|historical/.test(tier)?"archive":tier==="stock-api"?"stock":"default";
    const ttlMs=Number(policy.classTtlSeconds?.[group]??policy.ttlSeconds)*1000;
    const maxBytes=Number(policy.maxEntryBytes);
    return Number.isFinite(ttlMs)&&ttlMs>0&&Number.isSafeInteger(maxBytes)&&maxBytes>0?{ttlMs,maxBytes,
      sharedEnabled:policy.sharedRepositoryCache?.metadataOnly===true&&policy.sharedRepositoryCache?.directory==="git-common-dir/tqp-cache/provider_search"}:null;
  }catch{return null;}
}
function readFrontierConfig(frontier, name) {
  const file = path.join(frontier.root, "build/config", name), stat = fs.statSync(file);
  const key = `${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
  const hit = frontier.configMemo.get(file);
  if (hit?.key === key) return hit.value;
  const value = JSON.parse(fs.readFileSync(file, "utf8"));
  frontier.configMemo.set(file, {key, value});
  return value;
}
function pageCacheIdentity(frontier, work) {
  const {normalizer, ...inputHashes} = work.inputHashes;
  const query = work.query;
  const contractHash = work.inputHashes.providerContract.slice(7);
  const credentialFingerprint = work.inputHashes.credential.slice(7);
  const pageKey = providerPageReuseKey({requirementId: query.requirementId, providerId: query.providerId,
    query: query.canonicalKey, filters: query.filters || {}, cursor: work.cursor,
    contractHash, credentialFingerprint, inputHashes});
  return {pageKey, inputHashes};
}
function pageCacheFile(frontier,work){return path.join(frontier.root,"build/runtime/provider_pages",`${pageCacheIdentity(frontier,work).pageKey}.json`);}
function sharedCacheOptions(frontier, work) {
  const policy = pageCachePolicy(frontier, work);
  const requestKey = frontier.wireKeys.get(work.query);
  if (!policy?.sharedEnabled || !requestKey) return null;
  const hashes = work.inputHashes;
  const identity = {
    providerId: work.query.providerId,
    contractHash: hashes.providerContract?.slice(7),
    requestKey,
    cursor: work.cursor,
    adapterHash: hashes.providerAdapter?.slice(7),
    credentialHash: hashes.credential?.slice(7),
    corpusHash: hashes.providerCorpus?.slice(7),
  };
  return {root: frontier.root, cacheDir: frontier.sharedCacheDir, identity, ttlMs: policy.ttlMs, maxBytes: policy.maxBytes, now: Number(frontier.now())};
}
function readSharedPage(frontier, work) {
  const options = sharedCacheOptions(frontier, work);
  const response = options ? readSharedProviderPage(options) : null;
  if (!response) return null;
  if (response.normalizerFingerprint === frontier.normalizerFingerprint)
    return {...response, projectionReuse: {result: "hit", reason: "shared-page-current"}};
  const projected = unpackInputs(response) ? projectInputs(frontier, work, response) : null;
  return projected ? {...projected, projectionReuse: {result: "hit", reason: "shared-saved-normalizer-input"}} : null;
}
function containsMediaBytes(value) {
  if (Buffer.isBuffer(value) || ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return true;
  if (typeof value === "string") return /^data:(?:image|video|audio|application\/octet-stream)[^,]*;base64,/i.test(value);
  if (Array.isArray(value)) return value.some(containsMediaBytes);
  if (value && typeof value === "object") return (value.type === "Buffer" && Array.isArray(value.data)) ||
    Object.entries(value).some(([key, item]) => /(?:image|video|audio|media|file)(?:Bytes|Base64|Data)$/i.test(key) || containsMediaBytes(item));
  return false;
}
function normalizerInputs(response, root) {
  if (!Array.isArray(response?.candidates)) return null;
  const inputs = response.candidates.map(source => {
    if (!source || typeof source !== "object" || source.schemaVersion === "2.0.0") return null;
    const {candidateV2, ...raw} = source;
    if (!Object.keys(raw).length) return null;
    return {raw, retrievedAt: candidateV2?.provenance?.retrievedAt || raw.fetchedAt || null};
  });
  // A replay input must remain byte exact. If it contains a secret, keep only
  // the existing normalized candidate and make this page a fetch miss later.
  return inputs.every(Boolean) && !containsMediaBytes(inputs) && stable(inputs) === stable(redactPersistedSecrets(inputs, {root})) ? inputs : null;
}
function packedInputs(inputs) {
  return zlib.gzipSync(Buffer.from(JSON.stringify(inputs)), {level: 1, mtime: 0}).toString("base64");
}
function unpackInputs(page) {
  if (Array.isArray(page?.normalizerInputs)) return page.normalizerInputs;
  if (typeof page?.normalizerInputsGzip !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(page.normalizerInputsGzip)) return null;
  try {
    const bytes = Buffer.from(page.normalizerInputsGzip, "base64");
    if (bytes.length > 8 * 1024 * 1024) return null;
    const value = JSON.parse(zlib.gunzipSync(bytes, {maxOutputLength: 32 * 1024 * 1024}).toString("utf8"));
    return Array.isArray(value) ? value : null;
  } catch { return null; }
}
const recordText = value => typeof value === "string" && value.trim() ? value.trim().slice(0, 300) : Number.isFinite(value) ? String(value) : null;
/** One record-evidence row per candidate whose raw adapter record (matched by provenance.rawRecordHash) carries a date or title. */
export function recordEvidenceRows(candidates, inputs) {
  if (!Array.isArray(inputs)) return [];
  const byHash = new Map(inputs.filter(row => row?.raw && typeof row.raw === "object").map(row => [sha256(row.raw), row.raw]));
  return candidates.flatMap(candidate => {
    const raw = byHash.get(candidate?.provenance?.rawRecordHash), date = recordText(raw?.date), title = recordText(raw?.title);
    return raw && (date || title) ? [{providerId: candidate.providerId, candidateId: candidate.candidateId, rawRecordHash: candidate.provenance.rawRecordHash, date, title}] : [];
  });
}
function projectInputs(frontier, work, page) {
  const inputs = unpackInputs(page);
  if (!inputs || inputs.some(row => !row?.raw || typeof row.raw !== "object") || containsMediaBytes(inputs)) return null;
  const contract = loadFrontierContract(frontier, work.query.providerId);
  const variantId = pageVariantId(frontier, work.query, work.cursor);
  const candidates = inputs.map(({raw, retrievedAt}) => ({...raw, candidateV2: normalizeCandidateV2({
    providerId: work.query.providerId, raw, contract,
    requestContext: {query: work.query.query, queryVariant: work.query, queryVariantId: variantId,
      mediaType: providerOptions(work.query, work.cursor, frontier).mediaType, retrievedAt: retrievedAt || undefined,
      adapterHash: work.adapter.adapterFingerprint},
  })}));
  return {rawResponseHash: page.rawResponseHash, page: {nextCursor: page.nextCursor ?? page.page?.nextCursor ?? null, rawResponseHash: page.rawResponseHash}, candidates,
    normalizerInputs: inputs};
}
function readFetchCheckpoint(frontier, work) {
  const identity = fetchIdentity(frontier, work);
  const saved = frontier.checkpointStore.readCheckpoint(identity.workUnitId);
  if (!saved) { frontier.projectionEvents.push({pageKey: work.pageKey, result: "miss", reason: "fetch-identity-miss"}); return null; }
  const page = saved.providerResponse;
  const inputs = unpackInputs(page);
  if (saved.status !== "completed" || stable(saved.inputHashes) !== stable(identity.inputHashes) ||
      !HASH.test(String(page?.rawResponseHash || "")) || !inputs ||
      inputs.some(row => !row?.raw || typeof row.raw !== "object") || containsMediaBytes(inputs) ||
      saved.outputManifestHash !== `sha256:${sha256(page)}`) {
    frontier.projectionEvents.push({pageKey: work.pageKey, result: "miss", reason: "stored-input-missing-or-invalid"});
    return null;
  }
  const projected = projectInputs(frontier, work, page);
  frontier.projectionEvents.push({pageKey: work.pageKey, result: "hit", reason: "saved-normalizer-input", fromNormalizer: page.normalizerFingerprint, toNormalizer: frontier.normalizerFingerprint});
  return {...projected, projectionReuse: {result: "hit", reason: "saved-normalizer-input"}};
}
function writeFetchCheckpoint(frontier, work, response, nextCursor) {
  const inputs = response.normalizerInputs || normalizerInputs(response, frontier.root);
  if (!inputs || containsMediaBytes(inputs) || stable(inputs) !== stable(redactPersistedSecrets(inputs, {root: frontier.root}))) return;
  const identity = fetchIdentity(frontier, work);
  const providerResponse = {rawResponseHash: response?.page?.rawResponseHash || response.rawResponseHash,
    nextCursor, normalizerFingerprint: frontier.normalizerFingerprint, normalizerInputsGzip: packedInputs(inputs)};
  frontier.checkpointStore.writeCheckpoint(identity.workUnitId, {runId: frontier.runId, workUnitId: identity.workUnitId,
    inputHashes: identity.inputHashes, status: "completed", attempt: 1, retryClass: "none",
    providerResponse, outputManifestHash: `sha256:${sha256(providerResponse)}`});
}
function writeSharedPage(frontier, work, response) {
  const options = sharedCacheOptions(frontier, work);
  const inputs = response.normalizerInputs || unpackInputs(response) || normalizerInputs(response, frontier.root);
  const {normalizerInputs: omitted, ...stored} = response;
  void omitted;
  if (options) writeSharedProviderPage({...options, response: {...stored,
    ...(inputs ? {normalizerInputsGzip: packedInputs(inputs)} : {}), normalizerFingerprint: frontier.normalizerFingerprint}});
}
function readPageCache(frontier,work){
  const policy=pageCachePolicy(frontier,work);if(!policy)return null;
  const current = pageCacheIdentity(frontier, work);
  const legacy = preW561PageIdentity(frontier, work.query, work.cursor, work.adapter);
  for (const [cacheIdentity, reason] of [[current, "page-cache-current"], [legacy, "legacy-identity"]]) {
  if (!cacheIdentity || reason === "legacy-identity" && cacheIdentity.pageKey === current.pageKey) continue;
  try{
    const file=path.join(frontier.root,"build/runtime/provider_pages",`${cacheIdentity.pageKey}.json`),stat=fs.lstatSync(file);
    if(!stat.isFile()||stat.isSymbolicLink()||stat.size>policy.maxBytes||stat.size<1)continue;
    const doc=JSON.parse(fs.readFileSync(file,"utf8")),now=Number(frontier.now());
    if(doc.schemaVersion!==1||doc.pageKey!==cacheIdentity.pageKey||stable(doc.inputHashes)!==stable(cacheIdentity.inputHashes)||!Number.isFinite(doc.savedAt)||now<doc.savedAt||now-doc.savedAt>policy.ttlMs||sha256(doc.response)!==doc.responseHash)continue;
    const response=reason === "legacy-identity" || doc.response?.normalizerFingerprint===frontier.normalizerFingerprint
      ? doc.response : unpackInputs(doc.response) ? projectInputs(frontier,work,doc.response) : null;
    if(!HASH.test(String(response?.rawResponseHash||""))||!Array.isArray(response.candidates)||response.candidates.some(row=>validateCandidateV2(row?.candidateV2 || row).length))continue;
    const reuseReason = reason === "legacy-identity" ? reason : doc.response.normalizerFingerprint===frontier.normalizerFingerprint ? "page-cache-current" : "page-cache-saved-normalizer-input";
    frontier.projectionEvents.push({pageKey: work.pageKey, result: "hit", reason: reuseReason});
    return {...response, projectionReuse: {result: "hit", reason: reuseReason}};
  }catch{/* A missing or invalid cache entry is a miss. */}
  }
  return null;
}
function writePageCache(frontier,work,checkpoint){
  const policy=pageCachePolicy(frontier,work);if(!policy||!checkpoint?.pageResponse)return;
  const response={rawResponseHash:checkpoint.pageResponse.rawResponseHash,candidates:checkpoint.pageResponse.candidates,
    ...(checkpoint.pageResponse.normalizerInputsGzip ? {normalizerInputsGzip:checkpoint.pageResponse.normalizerInputsGzip} : {}),normalizerFingerprint:frontier.normalizerFingerprint,
    page:{nextCursor:checkpoint.pageResponse.nextCursor,rawResponseHash:checkpoint.pageResponse.rawResponseHash}};
  const cacheIdentity=pageCacheIdentity(frontier,work);
  const doc={schemaVersion:1,pageKey:cacheIdentity.pageKey,inputHashes:cacheIdentity.inputHashes,savedAt:Number(frontier.now()),response,responseHash:sha256(response)};
  const bytes=`${JSON.stringify(doc)}\n`;if(Buffer.byteLength(bytes)>policy.maxBytes)return;
  const file=pageCacheFile(frontier,work);fs.mkdirSync(path.dirname(file),{recursive:true});
  const temp=`${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp,bytes,{flag:"wx"});fs.renameSync(temp,file);
}

export function providerPageReuseKey({requirementId,providerId,query,filters={},cursor=null,contractHash,credentialFingerprint,inputHashes}={}) {
  if (!requirementId || !providerId || typeof query !== "string" || !HASH.test(String(contractHash||"")) || !HASH.test(String(credentialFingerprint||"")) || !inputHashes || typeof inputHashes !== "object") throw new TypeError("provider page reuse identity is incomplete");
  return `${PAGE_PREFIX}${sha256({requirementId,providerId,query,filters,cursor,contractHash,credentialFingerprint,inputHashes})}`;
}

function providerCredentialIdentity(frontier, providerId, configured) {
  if (typeof configured?.credentialFingerprint === "string" && HASH.test(configured.credentialFingerprint)) return configured.credentialFingerprint.toLowerCase();
  const cached = frontier.credentialMemo.get(providerId);
  if (cached) return cached;
  let keys = [];
  try {
    const file = path.join(frontier.root, "build/config/provider_registry.json");
    const registry = JSON.parse(fs.readFileSync(file, "utf8"));
    const provider = registry.providers?.find?.(row => row?.id === providerId) || registry.providers?.[providerId];
    keys = Array.isArray(provider?.keys) ? provider.keys : [];
  } catch { /* missing registry fails closed through an empty credential identity */ }
  const env = frontierEnv(frontier);
  const values = Object.fromEntries(keys.map(key => [String(key), crypto.createHash("sha256").update(String(credential(env, String(key)) || "")).digest("hex")]));
  const identity = sha256({providerId, keys: [...keys].sort(), values});
  frontier.credentialMemo.set(providerId, identity);
  return identity;
}

// The credentials the page identity is bound to are the ones the adapter call receives (channel envFile, then process env).
const FRONTIER_ENV = new WeakMap();
function frontierEnv(frontier) {
  if (!FRONTIER_ENV.has(frontier)) { let fileEnv = {}; try { fileEnv = loadEnv(frontier.root); } catch {} FRONTIER_ENV.set(frontier, {...fileEnv, ...process.env}); }
  return FRONTIER_ENV.get(frontier);
}

function circuitWorkUnit(frontier, providerId) {
  const identityHash = sha256({runId: frontier.runId, providerId});
  return computeWorkUnitKey({runId: frontier.runId, stageId: "P04", unitType: "provider-circuit", unitId: providerId, producerVersion: PRODUCER_VERSION, inputHashes: {provider: `sha256:${identityHash}`}});
}
function readProviderCircuit(frontier, providerId) {
  return frontier.checkpointStore.readCheckpoint(circuitWorkUnit(frontier, providerId));
}

function candidateIdentity(frontier, query, candidateId, adapter) {
  const protectedAdmission=protectedTextQuery(query)?protectedAdmissionIdentity(frontier,query):null;
  const corpusIdentity = adapter.corpusFingerprint === CORPUS_STATE_UNKNOWN
    ? {state: CORPUS_STATE_UNKNOWN, retryIdentity: frontier.unknownCorpusNonce}
    : adapter.corpusFingerprint ?? "remote-corpus-unenumerable";
  const candidateKey = `${CANDIDATE_PREFIX}${sha256({
    runId: frontier.runId,
    providerId: query.providerId,
    candidateId,
    adapterFingerprint: adapter.adapterFingerprint,
    corpusFingerprint: corpusIdentity,
    s12ReuseIdentity: frontier.reuseIdentity,
    normalizerFingerprint: frontier.normalizerFingerprint,
    ...(protectedTextQuery(query)?{queryVariant:query.canonicalKey}:{}),
    ...(protectedAdmission?{protectedAdmission}:{}),
  })}`;
  const inputHashes = {
    candidate: hashPrefixed({providerId: query.providerId, candidateId}),
    providerAdapter: `sha256:${adapter.adapterFingerprint}`,
    providerCorpus: hashPrefixed(corpusIdentity),
    s12Reuse: `sha256:${frontier.reuseIdentity}`,
    normalizer: `sha256:${frontier.normalizerFingerprint}`,
    providerContract: `sha256:${providerContractHash(loadFrontierContract(frontier, query.providerId))}`,
    ...(protectedTextQuery(query)?{queryVariant:`sha256:${sha256(query.canonicalKey)}`}:{}) ,
    ...(protectedAdmission?{protectedAdmission:`sha256:${sha256(protectedAdmission)}`}:{}) ,
  };
  const workUnitId = computeWorkUnitKey({
    runId: frontier.runId,
    stageId: "P04",
    unitType: "candidate-normalization",
    unitId: candidateKey,
    producerVersion: PRODUCER_VERSION,
    inputHashes,
  });
  return {candidateKey, workUnitId, inputHashes};
}

function admissionIdentity(frontier, query, cursor, adapter) {
  // Admission can fail before pageIdentity exists. Bind the refusal to the exact query inputs and
  // qualification evidence so changing either opens only this query again.
  const optionalHash = file => {
    const cache = frontier.admissionFileHashes || (frontier.admissionFileHashes = new Map());
    if (!cache.has(file)) cache.set(file, fs.existsSync(file) ? sha256(fs.readFileSync(file)) : null);
    return cache.get(file);
  };
  const inputHashes = {
    requirement: hashPrefixed(frontier.requirements.get(query.requirementId)),
    query: hashPrefixed(query),
    cursor: hashPrefixed(cursor),
    reuse: `sha256:${frontier.reuseIdentity}`,
    adapter: `sha256:${adapter.adapterFingerprint}`,
    contractFile: hashPrefixed(optionalHash(path.join(frontier.root, "build/config/provider_contracts.json"))),
    qualification: hashPrefixed(optionalHash(path.join(frontier.root, "research/channel/provider-qualification", String(frontier.episodeId || ""), "lineage.jsonl"))),
    projection: hashPrefixed(optionalHash(path.join(frontier.root, "build/audit/provider_qualification_release.json"))),
  };
  const pageKey = `${PAGE_PREFIX}${sha256({admission: inputHashes, requirementId: query.requirementId, providerId: query.providerId})}`;
  const workUnitId = computeWorkUnitKey({runId: frontier.runId, stageId: "P04", unitType: "query-admission", unitId: pageKey, producerVersion: PRODUCER_VERSION, inputHashes});
  return {pageKey, workUnitId, inputHashes};
}

function admissionFailure(error) {
  if (!["CAPABILITY_UNAVAILABLE", "SCHEMA_MISMATCH", "MISSING_FIELD"].includes(error?.code)) return false;
  // A missing/unreadable contract file is a shared configuration failure, not a variant refusal.
  if (/provider contract config could not be read/i.test(String(error.message))) return false;
  return true;
}

function refusedPage(frontier, query, cursor, adapter, error) {
  const identity = admissionIdentity(frontier, query, cursor, adapter);
  const existing = frontier.checkpointStore.readCheckpoint(identity.workUnitId);
  if (existing) return {...identity, checkpoint: existing};
  const failure = makeFailure(error, Number(frontier.now()));
  const queryVariantId = `admission-${sha256({query: query.canonicalKey, cursor}).slice(0, 24)}`;
  const entry = recordEntry(frontier.runId, query, queryVariantId, identity.pageKey, cursor, {
    status: "terminal", attempt: 1, errors: [{code: failure.code, action: "QUARANTINE_UNIT", message: failure.message, retryAfterMs: null, nextEligibleAt: null}],
    completedAt: new Date(Number(frontier.now())).toISOString(),
  });
  const checkpoint = pageCheckpointRecord(frontier, identity.workUnitId, identity.inputHashes, "terminal", 1, "terminal", {
    pageKey: identity.pageKey, queryVariantId, pageEntry: entry, candidateRows: [], admissionRefused: true,
  });
  return {...identity, checkpoint: frontier.checkpointStore.writeCheckpoint(identity.workUnitId, checkpoint)};
}

function getPageCheckpoint(frontier, query, cursor, adapter = providerAdapter(query.providerId, frontier.providers)) {
  // Admission is decided on a query's first page; later pages exist only after it was admitted. Skipping the refusal
  // lookup there keeps P04 at one checkpoint read per page (W529 scale budget).
  if (cursor !== (query.cursor ?? null) && !query.admissionError) return getPageCheckpointCore(frontier, query, cursor, adapter);
  const admission = admissionIdentity(frontier, query, cursor, adapter);
  const priorRefusal = frontier.checkpointStore.readCheckpoint(admission.workUnitId);
  if (priorRefusal) {
    if (!priorRefusal.admissionRefused || priorRefusal.status !== "terminal" || stable(priorRefusal.inputHashes) !== stable(admission.inputHashes) || priorRefusal.pageKey !== admission.pageKey || !priorRefusal.pageEntry) throw errorWithCode("STALE_CHECKPOINT", "query admission checkpoint is malformed");
    assertRecord(QUERY_SCHEMA, priorRefusal.pageEntry, "query admission ledger entry");
    return {...admission, checkpoint: priorRefusal};
  }
  if (query.admissionError) return refusedPage(frontier, query, cursor, adapter, query.admissionError);
  try { return getPageCheckpointCore(frontier, query, cursor, adapter); }
  catch (error) { if (!admissionFailure(error)) throw error; return refusedPage(frontier, query, cursor, adapter, error); }
}

// The last alternative: yt-dlp per-item unavailability failed whole youtube pages before W534 (adapter now skips the item).
const MISCLASSIFIED_TRANSIENT = /provider-wide cooldown after transport failure|deadline exhausted|operation was aborted|yt-dlp failed \(status=1\): ERROR: \[youtube\] [^:]+: (?:This video is not available|Video unavailable|Private video)/i;
export function misclassifiedTransientTerminal(checkpoint) {
  if (checkpoint?.status !== "terminal" || checkpoint.admissionRefused || !checkpoint.pageEntry) return false;
  const last = (checkpoint.pageEntry.errors || []).at(-1);
  return last?.code === "PROVIDER_SHAPE_ERROR" && MISCLASSIFIED_TRANSIENT.test(String(last.message || ""));
}
export function getPageCheckpointCore(frontier, query, cursor, adapter) {
  let identity = pageIdentity(frontier, query, cursor, adapter);
  // Validate the page variant before dispatch, even when no page checkpoint exists yet.
  const queryVariantId = pageVariantId(frontier, query, cursor);
  let checkpoint = frontier.checkpointStore.readCheckpoint(identity.workUnitId);
  if (!checkpoint) {
    const legacy = preW561PageIdentity(frontier, query, cursor, adapter);
    if (legacy) {
      const saved = frontier.checkpointStore.readCheckpoint(legacy.workUnitId);
      if (saved) {
        identity = legacy;
        checkpoint = saved;
        const eventKey = legacy.workUnitId;
        if ((saved.status === "completed" || saved.pageResponse) && !frontier.legacyHits.has(eventKey)) {
          frontier.legacyHits.add(eventKey);
          frontier.projectionEvents.push({pageKey: legacy.pageKey, result: "hit", reason: "legacy-identity"});
        }
      }
    }
  }
  if (checkpoint) {
    if (stable(checkpoint.inputHashes) !== stable(identity.inputHashes)) throw errorWithCode("STALE_CHECKPOINT", "page checkpoint input hashes do not match the current frontier");
    if (checkpoint.pageKey !== identity.pageKey || checkpoint.queryVariantId !== queryVariantId)
      throw errorWithCode("STALE_CHECKPOINT", "page checkpoint identity does not match its content key");
    if (checkpoint.pageEntry) {
      assertRecord(QUERY_SCHEMA, checkpoint.pageEntry, "QueryLedgerV2 checkpoint entry");
      if (checkpoint.pageEntry.runId !== frontier.runId || checkpoint.pageEntry.requirementId !== query.requirementId || checkpoint.pageEntry.providerId !== query.providerId || checkpoint.pageEntry.pageKey !== identity.pageKey || cursorKey(checkpoint.pageEntry.cursor) !== cursorKey(cursor))
        throw errorWithCode("STALE_CHECKPOINT", "page checkpoint ledger identity is stale");
      if (checkpoint.pageEntry.status !== checkpoint.status) throw errorWithCode("STALE_CHECKPOINT", "page checkpoint status differs from its ledger entry");
      if (checkpoint.pageEntry.queryVariantId !== checkpoint.queryVariantId) throw errorWithCode("STALE_CHECKPOINT", "page checkpoint query variant is stale");
    }
    if (checkpoint.pageResponse) {
      const pageResponse = checkpoint.pageResponse;
      if (!HASH.test(String(pageResponse.rawResponseHash || "")) || !Array.isArray(pageResponse.candidateIds) || !Array.isArray(pageResponse.candidates) || new Set(pageResponse.candidateIds).size !== pageResponse.candidateIds.length || pageResponse.candidateIds.some(id => typeof id !== "string" || !id.trim()) || pageResponse.candidates.length !== pageResponse.candidateIds.length || pageResponse.candidates.some((candidate,index) => validateCandidateV2(candidate).length || candidate.candidateId !== pageResponse.candidateIds[index]))
        throw errorWithCode("STALE_CHECKPOINT", "saved provider page response is malformed");
      if (checkpoint.pageEntry?.rawResponseHash !== pageResponse.rawResponseHash || cursorKey(checkpoint.pageEntry?.nextCursor) !== cursorKey(pageResponse.nextCursor) || stable(checkpoint.pageEntry?.candidateIds) !== stable(pageResponse.candidateIds))
        throw errorWithCode("STALE_CHECKPOINT", "saved provider page response differs from its ledger entry");
      if ((Object.hasOwn(pageResponse, "normalizerInputs") || Object.hasOwn(pageResponse, "normalizerInputsGzip")) &&
          (!unpackInputs(pageResponse) || unpackInputs(pageResponse).length !== pageResponse.candidates.length ||
          unpackInputs(pageResponse).some(row => !row?.raw || typeof row.raw !== "object") ||
          pageResponse.normalizerFingerprint !== frontier.normalizerFingerprint))
        throw errorWithCode("STALE_CHECKPOINT", "saved normalizer input is malformed or belongs to another projection");
    }
    if (!Array.isArray(checkpoint.candidateRows || []) || (checkpoint.candidateRows || []).some(row => validateJsonSchema(row, CANDIDATE_SCHEMA).length))
      throw errorWithCode("STALE_CHECKPOINT", "saved candidate ledger rows are malformed");
    if (checkpoint.status === "completed" && checkpoint.outputManifestHash !== pageManifestHash(checkpoint.pageEntry, checkpoint.candidateRows || [], checkpoint.pageResponse))
      throw errorWithCode("STALE_CHECKPOINT", "completed page output hash does not match its ledger rows");
  }
  if (misclassifiedTransientTerminal(checkpoint)) {
    // Reopen as eligible-deferred (attempt advances on dispatch); the checkpoint store allows replacing a terminal record.
    const reopened = {...checkpoint, status: "deferred", retryClass: "transient", nextEligibleAt: new Date(0).toISOString(),
      pageEntry: {...checkpoint.pageEntry, status: "deferred"}, reopenedFrom: "misclassified-transient-terminal"};
    return {...identity, checkpoint: reopened};
  }
  return {...identity, checkpoint};
}

export function makeFailure(error, nowMs) {
  const rawCode = String(error?.code || "").toUpperCase();
  const status = Number(error?.status ?? error?.statusCode ?? 0);
  const text = `${error?.name || ""} ${error?.message || ""}`;
  const code = rawCode === "RATE_LIMIT" || status === 429 || /\b429\b|rate.?limit|too many requests/i.test(text) ? "RATE_LIMIT"
    : rawCode === "QUOTA_EXHAUSTED" || /quota.?exhaust/i.test(text) ? "QUOTA_EXHAUSTED"
      : rawCode === "AUTH_UNAVAILABLE" || status === 401 || status === 403 ? "AUTH_UNAVAILABLE"
        : rawCode === "SCHEMA_MISMATCH" || rawCode === "MISSING_FIELD" || rawCode === "PROVIDER_SHAPE_ERROR" || rawCode === "NO_COVERAGE" || rawCode === "CAPABILITY_UNAVAILABLE" || rawCode === "STALE_CHECKPOINT" ? rawCode
          // An explicit TRANSPORT_FAILURE (the provider-wide cooldown cascade) and aborted request deadlines are transient. Both fell
          // through to PROVIDER_SHAPE_ERROR (terminal) and killed ~1,200 EP001 P04 queries unfetched (2026-10-13).
          : rawCode === "TRANSPORT_FAILURE" || status >= 500 || /timeout|fetch failed|socket|network|ECONNRESET|ETIMEDOUT|EAI_AGAIN|deadline exhausted|operation was aborted|AbortError/i.test(text) ? "TRANSPORT_FAILURE"
            : "PROVIDER_SHAPE_ERROR";
  const headers = error?.headers || error?.response?.headers || error?.responseHeaders;
  const retryHeader = typeof headers?.get === "function" ? headers.get("retry-after") : Object.entries(headers || {}).find(([key]) => key.toLowerCase() === "retry-after")?.[1];
  const parsedRetry = retryHeader == null ? null : parseRetryAfter(retryHeader, nowMs);
  const retryAfterMsValue = Number(parsedRetry ?? error?.retryAfterMs);
  const retryAfterMs = Number.isFinite(retryAfterMsValue) && retryAfterMsValue >= 0 ? Math.ceil(retryAfterMsValue) : null;
  const retryAfterAt = typeof error?.retryAfterAt === "string" && Number.isFinite(Date.parse(error.retryAfterAt))
    ? new Date(Date.parse(error.retryAfterAt)).toISOString()
    : retryAfterMs !== null ? new Date(nowMs + retryAfterMs).toISOString() : null;
  const terminal = TERMINAL_CODES.has(code) || !RETRY_CODES.has(code);
  const action = code === "RATE_LIMIT" ? "BACKOFF"
    : code === "TRANSPORT_FAILURE" ? "RETRY"
      : code === "AUTH_UNAVAILABLE" || code === "QUOTA_EXHAUSTED" ? "DEFER"
        : code === "PROVIDER_SHAPE_ERROR" ? "QUARANTINE_UNIT"
          : code === "STALE_CHECKPOINT" ? "REOPEN_CHECKPOINT"
            : code === "CAPABILITY_UNAVAILABLE" ? "BLOCK_RUN"
              : "REPAIR_INPUT";
  const genericMessage = code === "RATE_LIMIT" ? "provider rate limit; this frontier is deferred"
    : code === "TRANSPORT_FAILURE" ? "provider transport failed; this frontier is deferred"
      : code === "AUTH_UNAVAILABLE" ? "provider authorization is unavailable"
        : code === "QUOTA_EXHAUSTED" ? "provider quota is exhausted"
          : code === "NO_COVERAGE" ? "provider returned no normalized candidates"
            : code === "CAPABILITY_UNAVAILABLE" ? "provider route is unavailable"
              : code === "SCHEMA_MISMATCH" || code === "MISSING_FIELD" ? "provider input did not satisfy its contract"
                : code === "STALE_CHECKPOINT" ? "frontier checkpoint identity is stale"
                  // Keep the adapter's reason (a missing key read as a shape error on 2026-10-12); URL query strings can carry keys.
                  : `provider response did not satisfy its declared shape: ${String(error?.message || "").replace(/\?[^\s"']*/g, "?<redacted>").slice(0, 200)}`;
  const preservesCause = ["CAPABILITY_UNAVAILABLE","SCHEMA_MISMATCH","MISSING_FIELD"].includes(code);
  const original = preservesCause ? redactSecretText(error?.message || "", {root: process.cwd()}).replace(/\s+/g," ").trim().slice(0,240) : "";
  const message = preservesCause && original ? `${genericMessage}: ${original}` : genericMessage;
  return {
    code,
    action,
    message,
    retryAfterMs: terminal ? null : retryAfterMs,
    nextEligibleAt: terminal ? null : retryAfterAt,
    status: terminal ? "terminal" : "deferred",
    retryClass: code === "RATE_LIMIT" ? "rate-limit" : code === "QUOTA_EXHAUSTED" ? "quota" : terminal ? "terminal" : "transport",
  };
}

function recordEntry(runId, query, queryVariantId, pageKey, cursor, {rawResponseHash = null, status, attempt, nextCursor = null, candidateIds = [], errors = [], plannedAt, dispatchedAt, completedAt, elapsedMs}) {
  return assertRecord(QUERY_SCHEMA, {
    runId,
    requirementId: query.requirementId,
    providerId: query.providerId,
    query: query.resolvedRequest?.nativeQuery?.query ?? query.query,
    queryKind: query.queryKind,
    ...(query.filters?.some?.(row=>row.name==="mediaType"&&row.value==="model3d")?{mediaType:"model3d"}:{}),
    queryVariantId,
    pageKey,
    cursor,
    rawResponseHash,
    status,
    attempt,
    nextCursor,
    candidateIds: [...new Set(candidateIds)],
    errors,
    ...(query.resolvedRequest?.requestKey ? {requestKey: query.resolvedRequest.requestKey} : {}),
    ...(plannedAt ? {plannedAt} : {}), ...(dispatchedAt ? {dispatchedAt} : {}), ...(completedAt ? {completedAt} : {}),
    ...(Number.isFinite(elapsedMs) ? {elapsedMs} : {}),
  }, "QueryLedgerV2 entry");
}

function pageCheckpointRecord(frontier, workUnitId, inputHashes, status, attempt, retryClass, details = {}) {
  return {
    runId: frontier.runId,
    workUnitId,
    inputHashes,
    status,
    attempt,
    retryClass,
    ...details,
  };
}

function pageManifestHash(pageEntry, candidateRows, pageResponse) {
  const value = {pageEntry, candidateRows, candidateRecords: pageResponse?.candidates || []};
  // Preserve historical hashes when the page has no saved normalizer evidence.
  if (pageResponse && Object.hasOwn(pageResponse, "normalizerInputs")) value.normalizerInputs = pageResponse.normalizerInputs;
  if (pageResponse && Object.hasOwn(pageResponse, "normalizerInputsGzip")) value.normalizerInputsGzip = pageResponse.normalizerInputsGzip;
  if (pageResponse && Object.hasOwn(pageResponse, "projectionReuse")) value.projectionReuse = pageResponse.projectionReuse;
  return `sha256:${sha256(value)}`;
}

function uniqueQueries(queries, requirements) {
  if (!Array.isArray(queries)) throw new TypeError("queries must be an array of QueryVariantV1 values");
  const seen = new Set();
  return queries.map(value => {
    const query = value?.queryVariant || value;
    const validation = validateQueryVariant(query);
    // Keep identifiable invalid variants in the frontier so one bad input is recorded as its
    // own terminal admission instead of preventing every independent query from starting.
    if (typeof query?.requirementId !== "string" || !query.requirementId.trim() || typeof query?.providerId !== "string" || !query.providerId.trim() || typeof query?.canonicalKey !== "string" || !HASH.test(query.canonicalKey)) throw new TypeError("query variant lacks a stable admission identity");
    if (!requirements.has(query.requirementId)) throw new TypeError(`query variant references unknown requirement ${query.requirementId}`);
    const key = `${query.requirementId}\0${query.providerId}\0${query.canonicalKey}`;
    if (seen.has(key)) throw new TypeError("duplicate query variant identity");
    seen.add(key);
    const row = {...query, ...(value?.resolvedRequest ? {resolvedRequest: structuredClone(value.resolvedRequest)} : {})};
    if (!validation.ok) Object.defineProperty(row, "admissionError", {value: errorWithCode("SCHEMA_MISMATCH", `query variant failed validation: ${validation.errors.join("; ")}`)});
    return row;
  });
}

/** Open a run-bound set of query/provider page and candidate work units. */
export function openProviderFrontier(config = {}) {
  const {root = process.cwd(), episodeId=null, runId, requirements, queries, providers = {}, checkpointStore = null, reuseIdentity = null, now, pagesPerQuery = Infinity, sharedCacheDir = null, allowQuery = null} = config;
  if (!Object.hasOwn(config, "requirements") && !Object.hasOwn(config, "queries")) return openLegacyProviderFrontier({root, runId});
  if (typeof runId !== "string" || !/^run-v1-[a-f0-9]{64}$/.test(runId)) throw new TypeError("provider frontier runId is invalid");
  if (!Array.isArray(requirements) || !requirements.length) throw new TypeError("provider frontier requires a nonempty requirement list");
  const requirementMap = new Map();
  for (const row of requirements) {
    const id = normalizeRequirementId(row);
    if (requirementMap.has(id)) throw new TypeError(`duplicate requirement ${id}`);
    requirementMap.set(id, structuredClone(row));
  }
  const queryRows = uniqueQueries(queries, requirementMap);
  const providerRows = providerMap(providers);
  const identity = reuseIdentity === null ? computeS12ReuseIdentity(root) : assertHash(reuseIdentity, "reuseIdentity");
  const frontier = {
    root: path.resolve(root),
    episodeId,
    runId,
    requirements: requirementMap,
    queries: queryRows,
    providers: providerRows,
    // P-stage runtime supplies its own ordinary store. Use a run-owned batching view over the
    // same durable files for the P04 frontier; preserve custom injected stores in diagnostics.
    checkpointStore: checkpointStore?.isCheckpointStore && !checkpointStore.batchWrites
      ? openCheckpointStore({root, runId, stageId: checkpointStore.stageId, batchWrites: true})
      : checkpointStore || openCheckpointStore({root, runId, batchWrites: true}),
    reuseIdentity: identity,
    normalizerFingerprint: typeof config.normalizerFingerprint === "string" ? assertHash(config.normalizerFingerprint, "normalizerFingerprint") : providerNormalizerFingerprint(),
    projectionEvents: [],
    legacyHits: new Set(),
    unknownCorpusNonce: crypto.randomUUID(),
    now: typeof now === "function" ? now : () => Date.now(),
    pagesPerQuery: Number.isSafeInteger(pagesPerQuery) && pagesPerQuery > 0 ? pagesPerQuery : Infinity,
    sharedCacheDir,
    contractMemo: new Map(),
    contractHashes: new WeakMap(),
    credentialMemo: new Map(),
    configMemo: new Map(),
    allowQuery: typeof allowQuery === "function" ? allowQuery : null,
  };
  frontier.queriesByProvider = new Map();
  frontier.transportGroups = new Map();
  frontier.wireKeys = new WeakMap();
  frontier.providerPositions = new Map();
  frontier.inFlightQueries = new Set();
  for (const query of queryRows) {
    if (!frontier.queriesByProvider.has(query.providerId)) frontier.queriesByProvider.set(query.providerId, []);
    frontier.queriesByProvider.get(query.providerId).push(query);
    const key = wireRequestKey(query);
    if (key) {
      frontier.wireKeys.set(query, key);
      if (!frontier.transportGroups.has(key)) frontier.transportGroups.set(key, []);
      frontier.transportGroups.get(key).push(query);
    }
  }
  frontier.store = frontier.checkpointStore;
  frontier.nextPageWork = options => nextPageWork(frontier, options);
  frontier.recordPage = (work, response) => recordPage(frontier, work, response);
  frontier.recordCandidate = (work, candidate) => recordCandidate(frontier, work, candidate);
  frontier.resumeFrontier = options => resumeFrontier(frontier, options);
  frontier.deferFrontier = (work, error) => deferFrontier(frontier, work, error, true, {source: error?.derivedDeferral === true ? "ladder-derived" : "request"});
  return frontier;
}

/** Return the first resumable page, skipping independent provider frontiers in cooldown. */
export function nextPageWork(frontier, {now = frontier?.now?.() ?? Date.now(),requirementId=null,queryVariantId=null,providerId=null} = {}) {
  if (!frontier || !Array.isArray(frontier.queries)) throw new TypeError("provider frontier is required");
  // A query whose page chain ended completed/terminal yields no work again in this process (completed checkpoints are immutable and
  // this stage process owns the run). Skipping it keeps each lookup O(remaining) instead of re-reading and re-validating every finished
  // page from the first query on: EP001 P04 2026-10-12 slowed to zero pages/20 min at ~350 pages with that O(n^2) rescan.
  const settled = frontier.settledQueries || (frontier.settledQueries = new WeakSet());
  const providerQueries = providerId ? frontier.queriesByProvider?.get(providerId) || [] : frontier.queries;
  const start = providerId ? frontier.providerPositions.get(providerId) || 0 : 0;
  for (let index = start; index < providerQueries.length; index++) {
    const query = providerQueries[index];
    // P04 demand may close a requirement while other provider pages remain queued.
    // The checkpoint and its prior evidence remain intact for audit and reuse.
    if (frontier.allowQuery && !frontier.allowQuery(query)) continue;
    if (settled.has(query)) {
      if (providerId && index === (frontier.providerPositions.get(providerId) || 0)) frontier.providerPositions.set(providerId, index + 1);
      continue;
    }
    if (frontier.inFlightQueries?.has(query)) continue;
    if(requirementId&&query.requirementId!==requirementId||queryVariantId&&(query.variantId!==queryVariantId&&query.queryVariantId!==queryVariantId)||providerId&&query.providerId!==providerId)continue;
    const circuit = readProviderCircuit(frontier, query.providerId);
    const circuitEligibility = Date.parse(circuit?.nextEligibleAt || "");
    if (circuit?.externalHold || Number.isFinite(circuitEligibility) && circuitEligibility > Number(now)) continue;
    const adapter = providerAdapter(query.providerId, frontier.providers);
    let cursor = query.cursor ?? null;
    const visited = new Set();
    let pages = 0;
    for (;;) {
      const key = cursorKey(cursor);
      if (visited.has(key)) return {status: "cycle", query, cursor, adapter, ...getPageCheckpoint(frontier, query, cursor, adapter), error: errorWithCode("PROVIDER_SHAPE_ERROR", "provider cursor repeated within one query frontier")};
      visited.add(key);
      const page = getPageCheckpoint(frontier, query, cursor, adapter);
      const checkpoint = page.checkpoint;
      if (!checkpoint) return {status: "pending", query, cursor, adapter, ...page, attempt: 1};
      if (checkpoint.status === "completed" || checkpoint.status === "terminal") {
        if (checkpoint.status === "terminal" || checkpoint.pageEntry?.nextCursor === null || ++pages >= frontier.pagesPerQuery) {
          settled.add(query);
          if (providerId && index === (frontier.providerPositions.get(providerId) || 0)) frontier.providerPositions.set(providerId, index + 1);
          break;
        }
        cursor = checkpoint.pageEntry.nextCursor;
        continue;
      }
      if (checkpoint.status === "deferred") {
        const eligible = checkpoint.nextEligibleAt ? Date.parse(checkpoint.nextEligibleAt) : NaN;
        if (Number.isFinite(eligible) && eligible <= Number(now)) {
          return {status: "eligible-deferred", query, cursor, adapter, ...page, attempt: checkpoint.attempt + 1, checkpoint};
        }
        break;
      }
      if (checkpoint.status === "running" && checkpoint.pageResponse) {
        return {status: "resume-candidates", query, cursor, adapter, ...page, attempt: checkpoint.attempt, checkpoint};
      }
      return {status: "pending", query, cursor, adapter, ...page, attempt: checkpoint.attempt, checkpoint};
    }
  }
  return null;
}

function fromSavedResponse(checkpoint) {
  return checkpoint?.pageResponse ? {rawResponseHash: checkpoint.pageResponse.rawResponseHash, nextCursor:checkpoint.pageResponse.nextCursor,page: {nextCursor: checkpoint.pageResponse.nextCursor}, candidates: checkpoint.pageResponse.candidates} : null;
}

function extractRawCandidates(response) {
  const candidates = response?.candidates;
  if (!Array.isArray(candidates)) throw errorWithCode("PROVIDER_SHAPE_ERROR", "provider page is missing normalized candidates");
  return candidates;
}

function normalizeCandidate(frontier, query, candidate) {
  const existing = candidate?.candidateV2 || (candidate?.schemaVersion === "2.0.0" ? candidate : null);
  if (existing) {
    if (typeof existing.candidateId !== "string" || !existing.candidateId.trim() || existing.providerId !== query.providerId)
      throw errorWithCode("PROVIDER_SHAPE_ERROR", "provider returned a candidate with mismatched normalized identity");
    const errors = validateCandidateV2(existing);
    if (errors.length) throw errorWithCode("PROVIDER_SHAPE_ERROR", `normalized candidate failed schema validation: ${errors.join("; ")}`);
    return structuredClone(existing);
  }
  const contractRoot = fs.existsSync(path.join(frontier.root, "build", "config", "provider_contracts.json")) ? frontier.root : undefined;
  const contract = loadProviderContract(contractRoot, query.providerId);
  return normalizeCandidateV2({
    providerId: query.providerId,
    raw: candidate,
    contract,
    requestContext: {query: query.query, queryVariant: query, queryVariantId: query.variantId},
  });
}

function pageVariantId(frontier, query, cursor, response = null) {
  if (response?.queryVariant) return computePageVariantId(frontier, query, cursor, response);
  return frontierMemo(frontier, "pageVariant", query, cursorKey(cursor), () => computePageVariantId(frontier, query, cursor));
}
function computePageVariantId(frontier, query, cursor, response = null) {
  const contractRoot = fs.existsSync(path.join(frontier.root, "build", "config", "provider_contracts.json")) ? frontier.root : undefined;
  const contract = loadProviderContract(contractRoot, query.providerId);
  const filters = Object.fromEntries((query.filters || []).map(row => [row.name, row.value]));
  const pageQuery = buildQueryVariant({
    contract,
    query: query.query,
    queryKind: query.queryKind,
    requirementId: query.requirementId,
    filters,
    protectedContext: query.protectedContext,
    negativeContext: query.negativeContext,
    cursor,
    // Bound to the frontier's channel, never the process cwd: a structured page re-admits its protected context against that channel's
    // adopted qualification (the engine-checkout p04_smoke --live hit "projection is missing" through the cwd default, 2026-10-12).
    root: frontier.root,
    episodeId: frontier.episodeId,
  });
  const returned = response?.queryVariant;
  if (returned) {
    const validation = validateQueryVariant(returned);
    if (!validation.ok || returned.canonicalKey !== pageQuery.canonicalKey || returned.variantId !== pageQuery.variantId)
      throw errorWithCode("PROVIDER_SHAPE_ERROR", "provider returned a query variant that differs from the requested page identity");
  }
  return pageQuery.variantId;
}

/** Bind one provider response to a page checkpoint before any candidate rows are emitted. */
export function recordPage(frontier, work, response) {
  if (!work || !work.query || typeof work.workUnitId !== "string") throw new TypeError("page work is invalid");
  const existing = frontier.checkpointStore.readCheckpoint(work.workUnitId);
  if (existing?.pageResponse) {
    const observedHash = response?.page?.rawResponseHash ?? response?.rawResponseHash;
    if (response && observedHash && existing.pageEntry?.rawResponseHash !== observedHash)
      throw errorWithCode("STALE_CHECKPOINT", "a different provider response cannot replace a checkpointed page");
    return existing;
  }
  const rawResponseHash = response?.page?.rawResponseHash ?? response?.rawResponseHash ?? sha256(response);
  if (!HASH.test(String(rawResponseHash || ""))) throw errorWithCode("PROVIDER_SHAPE_ERROR", "provider response raw hash is malformed");
  if (response?.page?.rawResponseHash && response?.rawResponseHash && response.page.rawResponseHash !== response.rawResponseHash)
    throw errorWithCode("PROVIDER_SHAPE_ERROR", "provider page envelope contains conflicting raw response hashes");
  const queryVariantId = pageVariantId(frontier, work.query, work.cursor, response);
  // A shared-cache hit carries its raw inputs packed; keeping them lets the page checkpoint serve re-projection and W707 record evidence.
  const suppliedInputs = response.normalizerInputs || unpackInputs(response) || normalizerInputs(response, frontier.root);
  const sourceInputs = Array.isArray(suppliedInputs) && suppliedInputs.length === response.candidates?.length &&
    suppliedInputs.every(row => row?.raw && typeof row.raw === "object") &&
    !containsMediaBytes(suppliedInputs) && stable(suppliedInputs) === stable(redactPersistedSecrets(suppliedInputs, {root: frontier.root})) ? suppliedInputs : null;
  const candidates = extractRawCandidates(response).map(value => {
    const candidate = normalizeCandidate(frontier, work.query, value);
    // One exact wire request can serve several requirements. Each occurrence retains its own
    // query variant provenance even when the provider response came from a shared cache.
    candidate.provenance = {...candidate.provenance, queryVariantId};
    return candidate;
  });
  const seen = new Set();
  const expectedCandidates = [];
  const expectedInputs = [];
  for (const [index, candidate] of candidates.entries()) {
    if (seen.has(candidate.candidateId)) continue;
    seen.add(candidate.candidateId);
    expectedCandidates.push(candidate);
    if (sourceInputs) expectedInputs.push(sourceInputs[index]);
  }
  const nextCursor = response?.page && Object.hasOwn(response.page, "nextCursor")
    ? response.page.nextCursor
    : response?.paginationContract && Object.hasOwn(response.paginationContract, "cursor")
      ? response.paginationContract.cursor
      : response?.next ?? null;
  if (nextCursor !== null && typeof nextCursor !== "string" && !Number.isSafeInteger(nextCursor))
    throw errorWithCode("PROVIDER_SHAPE_ERROR", "provider page next cursor is malformed");
  if (nextCursor !== null && cursorKey(nextCursor) === cursorKey(work.cursor))
    throw errorWithCode("PROVIDER_SHAPE_ERROR", "provider page did not advance its cursor");
  const empty = expectedCandidates.length === 0;
  const failureHistory = [...(existing?.failureHistory || [])];
  const errors = [...failureHistory, ...(empty ? [{code: "NO_COVERAGE", action: "QUARANTINE_UNIT", message: "provider returned no normalized candidates", retryAfterMs: null, nextEligibleAt: null}] : [])];
  const status = empty ? "terminal" : "running";
  // This checkpoint is keyed only by fetch inputs. Completed projections can be
  // replaced by a new normalizer version without repeating the provider request.
  if (sourceInputs) writeFetchCheckpoint(frontier, work, {...response, rawResponseHash, normalizerInputs: expectedInputs}, nextCursor);
  const entry = recordEntry(frontier.runId, work.query, queryVariantId, work.pageKey, work.cursor, {
    rawResponseHash,
    status,
    attempt: work.attempt || 1,
    nextCursor,
    candidateIds: expectedCandidates.map(candidate => candidate.candidateId),
    errors,
    plannedAt: work.plannedAt,
    dispatchedAt: work.dispatchedAt,
    completedAt: new Date(Number(frontier.now())).toISOString(),
    elapsedMs: work.dispatchedAtMs == null ? undefined : Math.max(0, Number(frontier.now()) - work.dispatchedAtMs),
  });
  const pageResponse = {rawResponseHash, nextCursor, candidateIds: expectedCandidates.map(candidate => candidate.candidateId), candidates: expectedCandidates,
    projectionReuse: response.projectionReuse || {result: "miss", reason: "provider-request"},
    ...(sourceInputs ? {normalizerInputsGzip: packedInputs(expectedInputs), normalizerFingerprint: frontier.normalizerFingerprint} : {})};
  const record = pageCheckpointRecord(frontier, work.workUnitId, work.inputHashes, status, work.attempt || 1, empty ? "terminal" : "transport", {
    pageKey: work.pageKey,
    queryVariantId,
    pageEntry: entry,
    // Persist the exact normalized response records so a crash after this write resumes without
    // asking the provider again or losing source, rights, and technical fields.
    pageResponse,
    candidateRows: [],
    recordedCandidateIds: [],
    failureHistory,
    ...(empty ? {outputManifestHash: pageManifestHash(entry, [], pageResponse)} : {}),
  });
  frontier.checkpointStore.writeCheckpoint(work.workUnitId, record);
  const circuitId = circuitWorkUnit(frontier, work.query.providerId);
  frontier.checkpointStore.writeCheckpoint(circuitId, {runId: frontier.runId, workUnitId: circuitId, inputHashes: {provider: `sha256:${sha256({runId: frontier.runId, providerId: work.query.providerId})}`}, status: "pending", attempt: 1, retryClass: "none", schemaVersion: 1, providerId: work.query.providerId, attempts: 0, failureCode: null, nextEligibleAt: null, externalHold: false, observations: [], reservations: [], identity: {projectHash: sha256(frontier.root), providerHash: sha256(work.query.providerId), modelHash: sha256(work.query.resolvedRequest?.model || work.query.providerId), endpointHash: sha256(work.query.resolvedRequest?.endpoint || work.query.providerId)}});
  // A provider page response is durable before its candidate checkpoints (test_page_resume): flush it now even with
  // W551 batched writes, so a crash here resumes from the stored response instead of asking the provider again.
  frontier.checkpointStore.flush?.();
  return frontier.checkpointStore.readCheckpoint(work.workUnitId);
}

function candidateLedgerEntry(query, work, candidateId, rawResponseHash) {
  const edgeKey = `edge-v1-${sha256({requirementId: query.requirementId, queryVariantId: work.checkpoint.pageEntry.queryVariantId, providerId: query.providerId, pageKey: work.pageKey, cursor: work.cursor, candidateId})}`;
  return assertRecord(CANDIDATE_SCHEMA, {
    runId: work.frontierRunId,
    requirementId: query.requirementId,
    providerId: query.providerId,
    queryVariantId: work.checkpoint.pageEntry.queryVariantId,
    pageKey: work.pageKey,
    cursor: work.cursor,
    rawResponseHash,
    status: "completed",
    attempt: 1,
    nextCursor: work.checkpoint.pageEntry.nextCursor,
    candidateIds: [candidateId],
    errors: work.checkpoint.pageEntry.errors || [],
    edgeKey,
    ...(query.resolvedRequest?.requestKey ? {requestKey: query.resolvedRequest.requestKey} : {}),
  }, "CandidateLedgerV2 entry");
}

/** Persist one normalized candidate identity; identical provider candidate IDs are emitted once. */
export function recordCandidate(frontier, work, candidateValue, {deferPageWrite = false} = {}) {
  if (!work?.query || !work.workUnitId) throw new TypeError("page work is invalid");
  const checkpoint = frontier.checkpointStore.readCheckpoint(work.workUnitId);
  if (!checkpoint?.pageResponse) throw errorWithCode("STALE_CHECKPOINT", "page response must be checkpointed before its candidates");
  const normalized = candidateValue?.candidateV2 || (candidateValue?.schemaVersion === "2.0.0" ? candidateValue : null);
  const candidate = normalized ? normalizeCandidate(frontier, work.query, candidateValue) : null;
  const candidateId = candidate?.candidateId ?? (typeof candidateValue === "string" ? candidateValue : candidateValue?.candidateId);
  if (typeof candidateId !== "string" || !candidateId.trim() || (candidateValue?.providerId && candidateValue.providerId !== work.query.providerId))
    throw errorWithCode("PROVIDER_SHAPE_ERROR", "candidate identity is malformed or belongs to another provider");
  if (!checkpoint.pageResponse.candidateIds.includes(candidateId)) throw errorWithCode("STALE_CHECKPOINT", "candidate is not part of the checkpointed provider page");
  const candidateWork = candidateIdentity(frontier, work.query, candidateId, work.adapter);
  let candidateCheckpoint = frontier.checkpointStore.readCheckpoint(candidateWork.workUnitId);
  if (candidateCheckpoint) {
    if (stable(candidateCheckpoint.inputHashes) !== stable(candidateWork.inputHashes) || candidateCheckpoint.candidateKey !== candidateWork.candidateKey || candidateCheckpoint.candidateId !== candidateId)
      throw errorWithCode("STALE_CHECKPOINT", "candidate checkpoint identity differs from the normalized candidate");
    if (candidateCheckpoint.candidateEntry) assertRecord(CANDIDATE_SCHEMA, candidateCheckpoint.candidateEntry, "CandidateLedgerV2 checkpoint entry");
    if (candidate && candidateCheckpoint.candidateRecordHash && candidateCheckpoint.candidateRecordHash !== sha256({rights: candidate.rights, contentHash: candidate.contentHash, transferRecipe: candidate.transferRecipe}))
      throw errorWithCode("PROVIDER_SHAPE_ERROR", "duplicate provider source identity has conflicting rights or content; candidate quarantined");
    if (candidateCheckpoint.status === "completed" && candidateCheckpoint.outputManifestHash !== `sha256:${sha256(candidateCheckpoint.candidateEntry)}`)
      throw errorWithCode("STALE_CHECKPOINT", "completed candidate output hash does not match its ledger entry");
  }
  let row = candidateCheckpoint?.candidateEntry || null;
  if (row && (row.requirementId !== work.query.requirementId || row.pageKey !== work.pageKey || row.queryVariantId !== checkpoint.pageEntry.queryVariantId || cursorKey(row.cursor) !== cursorKey(work.cursor))) {
    row = candidateLedgerEntry(work.query, {...work, checkpoint, frontierRunId: frontier.runId}, candidateId, checkpoint.pageEntry.rawResponseHash);
  }
  if (!candidateCheckpoint) {
    const entry = candidateLedgerEntry(work.query, {...work, checkpoint, frontierRunId: frontier.runId}, candidateId, checkpoint.pageEntry.rawResponseHash);
    const outputManifestHash = `sha256:${sha256(entry)}`;
    candidateCheckpoint = frontier.checkpointStore.writeCheckpoint(candidateWork.workUnitId, {
      runId: frontier.runId,
      workUnitId: candidateWork.workUnitId,
      inputHashes: candidateWork.inputHashes,
      status: "completed",
      attempt: 1,
      retryClass: "none",
      outputManifestHash,
      candidateKey: candidateWork.candidateKey,
      candidateId,
      candidateEntry: entry,
      ...(candidate ? {candidateRecordHash: sha256({rights: candidate.rights, contentHash: candidate.contentHash, transferRecipe: candidate.transferRecipe})} : {}),
    });
    row = entry;
  }
  if (candidateCheckpoint.status !== "completed" || !candidateCheckpoint.candidateEntry) throw errorWithCode("STALE_CHECKPOINT", "candidate checkpoint is not complete");

  if (deferPageWrite) return row;
  const current = frontier.checkpointStore.readCheckpoint(work.workUnitId);
  const recorded = new Set(current.recordedCandidateIds || []);
  if (!recorded.has(candidateId)) {
    recorded.add(candidateId);
    const known = (current.candidateRows || []).some(item => item.candidateIds?.[0] === candidateId);
    const candidateRows = [...(current.candidateRows || [])];
    const rowBelongsToPage = row?.pageKey === work.pageKey
      && row?.requirementId === work.query.requirementId
      && cursorKey(row?.cursor) === cursorKey(work.cursor);
    if (!known && rowBelongsToPage) candidateRows.push(row);
    const allRecorded = current.pageResponse.candidateIds.every(id => recorded.has(id));
    const pageEntry = {...current.pageEntry, status: allRecorded ? "completed" : "running"};
    frontier.checkpointStore.writeCheckpoint(work.workUnitId, {
      ...current,
      status: allRecorded ? "running" : "running",
      recordedCandidateIds: [...recorded],
      candidateRows,
      pageEntry,
      retryClass: "transport",
    });
    if (allRecorded) {
      const manifestHash = pageManifestHash(pageEntry, candidateRows, current.pageResponse);
      frontier.checkpointStore.completeCheckpoint(work.workUnitId, manifestHash);
      frontier.checkpointStore.flush?.();
    }
  }
  return row;
}

function recordPageCandidates(frontier, work, candidates) {
  const current = frontier.checkpointStore.readCheckpoint(work.workUnitId);
  if (!current?.pageResponse || current.status === "completed") return;
  const rows = [], seen = new Set(), quarantined = [];
  for (const candidate of candidates) {
    let row;
    try { row = recordCandidate(frontier, work, candidate, {deferPageWrite: true}); }
    catch (error) {
      // A source seen before with different rights/content is quarantined on its own; it failed the whole of EP001 P04
      // (nonretryable) after 1 h 34 min on 2026-10-13. Every other candidate on the page is kept.
      if (error?.code !== "PROVIDER_SHAPE_ERROR" || !/duplicate provider source identity has conflicting/.test(String(error.message))) throw error;
      const id = typeof candidate === "string" ? candidate : candidate?.candidateV2?.candidateId || candidate?.candidateId;
      if (typeof id !== "string" || !current.pageResponse.candidateIds.includes(id)) throw error;
      if (!seen.has(id)) { seen.add(id); quarantined.push(id); }
      continue;
    }
    const id = row.candidateIds[0];
    if (!seen.has(id)) { seen.add(id); rows.push(row); }
  }
  if (seen.size !== current.pageResponse.candidateIds.length || current.pageResponse.candidateIds.some(id => !seen.has(id)))
    throw errorWithCode("STALE_CHECKPOINT", "page candidates do not match its saved response");
  const pageEntry = {...current.pageEntry, status: "completed"};
  const manifestHash = pageManifestHash(pageEntry, rows, current.pageResponse);
  frontier.checkpointStore.writeCheckpoint(work.workUnitId, {...current, status: "completed", retryClass: "none", pageEntry,
    candidateRows: rows, recordedCandidateIds: [...seen], ...(quarantined.length ? {quarantinedCandidateIds: quarantined.sort()} : {}), outputManifestHash: manifestHash, completedAt: new Date(Number(frontier.now())).toISOString()});
  frontier.checkpointStore.flush?.();
}

/** Record a typed page failure without losing unrelated provider/query work. */
// Closed table of deferral sources (W541). Only a provider's own response to a request it actually received moves its
// circuit. 2026-10-13 EP001 P04: cascade siblings, pacing-bucket waits, ladder-derived deferrals and every page of a shared
// (fanned-out) request each bumped the circuit and pushed nextEligibleAt 80 s out, so wikimedia, commons-agency, pexels and
// smithsonian never sent another request (1,400+ "failures" each, none from the provider).
export const DEFERRAL_SOURCES = Object.freeze({
  request: {countsAgainstProvider: true},
  "shared-request": {countsAgainstProvider: false},
  cascade: {countsAgainstProvider: false},
  pacing: {countsAgainstProvider: false},
  "ladder-derived": {countsAgainstProvider: false},
  "record-error": {countsAgainstProvider: false},
});
const CIRCUIT_OBSERVATION_LIMIT = 100;
export function deferFrontier(frontier, work, error, providerCascade = true, {source = "request"} = {}) {
  if (!work?.query || !work.workUnitId) throw new TypeError("page work is invalid");
  if (!Object.hasOwn(DEFERRAL_SOURCES, source)) throw errorWithCode("UNDECLARED_PATH", `undeclared deferral source: ${source}`);
  const nowValue = frontier.now();
  const nowMs = nowValue instanceof Date ? nowValue.getTime() : Number(nowValue);
  if (!Number.isFinite(nowMs)) throw new TypeError("frontier clock must return a date or finite timestamp");
  const failure = makeFailure(error, nowMs);
  if (!DEFERRAL_SOURCES[source].countsAgainstProvider && ["RATE_LIMIT", "TRANSPORT_FAILURE", "QUOTA_EXHAUSTED", "AUTH_UNAVAILABLE"].includes(failure.code)) {
    // Not the provider's answer: wait for whatever the circuit already says (or the stated refill), never extend it.
    const circuit = readProviderCircuit(frontier, work.query.providerId);
    const candidates = [failure.nextEligibleAt, circuit?.nextEligibleAt].map(value => Date.parse(value || "")).filter(Number.isFinite);
    const nextEligibleAt = candidates.length ? new Date(Math.max(...candidates)).toISOString() : new Date(nowMs).toISOString();
    failure.nextEligibleAt = nextEligibleAt;
    failure.retryAfterMs = Math.max(0, Date.parse(nextEligibleAt) - nowMs);
  } else if (["RATE_LIMIT", "TRANSPORT_FAILURE", "QUOTA_EXHAUSTED", "AUTH_UNAVAILABLE"].includes(failure.code)) {
    const previous = readProviderCircuit(frontier, work.query.providerId);
    const attempts = Number(previous?.attempts || 0) + 1;
    const policy = (() => { try { return JSON.parse(fs.readFileSync(path.join(frontier.root, "build/config/provider_rate_limits.json"), "utf8")); } catch { return {}; } })();
    const configured = policy.providers?.[work.query.providerId] || policy[work.query.providerId] || {};
    const fallbackMs = Math.min(Number(configured.maxCooldownMs || 300000), Math.max(Number(configured.minCooldownMs || 5000), Number(configured.cooldownMs || 5000) * Math.min(16, 2 ** Math.max(0, attempts - 1))));
    const nextEligibleAt = failure.code === "AUTH_UNAVAILABLE" ? null : failure.nextEligibleAt || new Date(nowMs + fallbackMs).toISOString();
    if (failure.retryAfterMs == null && failure.code !== "AUTH_UNAVAILABLE") failure.retryAfterMs = Math.max(0, Date.parse(nextEligibleAt) - nowMs);
    const circuitId = circuitWorkUnit(frontier, work.query.providerId);
    frontier.checkpointStore.writeCheckpoint(circuitId, {runId: frontier.runId, workUnitId: circuitId, inputHashes: {provider: `sha256:${sha256({runId: frontier.runId, providerId: work.query.providerId})}`}, status: "pending", attempt: 1, retryClass: "none", schemaVersion: 1, providerId: work.query.providerId, attempts, failureCode: failure.code, nextEligibleAt, externalHold: failure.code === "AUTH_UNAVAILABLE", observationCount: Number(previous?.observationCount ?? previous?.observations?.length ?? 0) + 1, observations: [...(previous?.observations || []), {code: failure.code, source, message: String(error?.message || "").slice(0, 200), status: Number(error?.status ?? error?.statusCode ?? 0) || null, observedAt: new Date(nowMs).toISOString(), eligibleAt: nextEligibleAt}].slice(-CIRCUIT_OBSERVATION_LIMIT), reservations: previous?.reservations || [], identity: {projectHash: sha256(frontier.root), providerHash: sha256(work.query.providerId), modelHash: sha256(work.query.resolvedRequest?.model || work.query.providerId), endpointHash: sha256(work.query.resolvedRequest?.endpoint || work.query.providerId)}});
    failure.nextEligibleAt = nextEligibleAt;
  }
  const prior = frontier.checkpointStore.readCheckpoint(work.workUnitId);
  if (prior?.pageResponse) throw errorWithCode("STALE_CHECKPOINT", "a checkpointed provider page cannot be replaced by a failure record");
  const failureRecord = {code: failure.code, action: failure.action, message: failure.message, retryAfterMs: failure.retryAfterMs, nextEligibleAt: failure.nextEligibleAt};
  const failureHistory = [...(prior?.failureHistory || []), failureRecord];
  const queryVariantId = pageVariantId(frontier, work.query, work.cursor);
  const entry = recordEntry(frontier.runId, work.query, queryVariantId, work.pageKey, work.cursor, {
    rawResponseHash: null,
    status: failure.status,
    attempt: work.attempt || 1,
    nextCursor: null,
    candidateIds: [],
    errors: failureHistory,
    plannedAt: work.plannedAt,
    dispatchedAt: work.dispatchedAt,
    completedAt: new Date(nowMs).toISOString(),
    elapsedMs: work.dispatchedAtMs == null ? undefined : Math.max(0, nowMs - work.dispatchedAtMs),
  });
  const record = pageCheckpointRecord(frontier, work.workUnitId, work.inputHashes, failure.status, work.attempt || 1, failure.retryClass, {
    pageKey: work.pageKey,
    queryVariantId,
    pageEntry: entry,
    candidateRows: [],
    recordedCandidateIds: [],
    failureHistory,
    nextEligibleAt: failure.nextEligibleAt,
  });
  frontier.checkpointStore.writeCheckpoint(work.workUnitId, record);
  if (providerCascade && failure.status === "deferred") {
    // Only this provider's unsettled queries from its scheduling position: walking every query's finished page chain on each
    // deferral was O(queries x pages) and made a rate-limited P04 CPU-bound (38% of CPU, 2026-10-13 live profile).
    const settled = frontier.settledQueries || (frontier.settledQueries = new WeakSet());
    const providerQueries = frontier.queriesByProvider?.get(work.query.providerId) || frontier.queries;
    const start = frontier.queriesByProvider?.has(work.query.providerId) ? frontier.providerPositions?.get(work.query.providerId) || 0 : 0;
    for (let index = start; index < providerQueries.length; index++) {
      const query = providerQueries[index];
      if (query.providerId !== work.query.providerId || (settled.has(query) && query !== work.query)) continue;
      if (frontier.inFlightQueries?.has(query) && query !== work.query) continue;
      const adapter = providerAdapter(query.providerId, frontier.providers);
      let cursor = query.cursor ?? null;
      const visited = new Set();
      for (;;) {
        const cursorIdentity = cursorKey(cursor);
        if (visited.has(cursorIdentity)) break;
        visited.add(cursorIdentity);
        const pending = getPageCheckpoint(frontier, query, cursor, adapter);
        if (query === work.query && cursorIdentity === cursorKey(work.cursor)) break;
        if (pending.checkpoint?.status === "completed" && pending.checkpoint.pageEntry?.nextCursor !== null) { cursor = pending.checkpoint.pageEntry.nextCursor; continue; }
        if (pending.checkpoint?.status === "completed" || pending.checkpoint?.status === "terminal") break;
        if (pending.checkpoint?.pageResponse) break;
        if (pending.checkpoint?.status !== "deferred") {
          const sibling = {query, cursor, adapter, ...pending, attempt: pending.checkpoint?.attempt || 1};
          deferFrontier(frontier, sibling, Object.assign(new Error("provider-wide cooldown after transport failure"), {code: failure.code, retryAfterMs: failure.retryAfterMs, retryAfterAt: failure.nextEligibleAt}), false, {source: "cascade"});
        }
        break;
      }
    }
  }
  return entry;
}

function pageWorkFromCheckpoint(frontier, query, cursor, adapter) {
  const page = getPageCheckpoint(frontier, query, cursor, adapter);
  return {query, cursor, adapter, ...page, attempt: page.checkpoint?.attempt || 1};
}

function promoteDeferred(frontier, work) {
  const current = frontier.checkpointStore.readCheckpoint(work.workUnitId);
  if (!current || current.status !== "deferred") return current;
  if (!current.ratePaced && current.attempt >= CHECKPOINT_MAX_ATTEMPTS) {
    const pageEntry = {...current.pageEntry, status: "terminal", errors: current.failureHistory || current.pageEntry.errors};
    return frontier.checkpointStore.writeCheckpoint(work.workUnitId, {...current, status: "terminal", retryClass: "terminal", pageEntry, nextEligibleAt: null});
  }
  const pageEntry = {...current.pageEntry, status: "running", errors: current.failureHistory || current.pageEntry.errors};
  return frontier.checkpointStore.writeCheckpoint(work.workUnitId, {
    ...current,
    status: "running",
    attempt: current.attempt + (current.ratePaced ? 0 : 1),
    ratePaced: false,
    retryClass: "transport",
    pageEntry,
    nextEligibleAt: null,
  });
}

/** Reconcile to the first incomplete page and reopen only a deferred page past eligibility. */
export function resumeFrontier(frontier, {now = frontier?.now?.() ?? Date.now(), providerId = null} = {}) {
  const work = nextPageWork(frontier, {now, providerId});
  if (work?.status === "eligible-deferred") {
    promoteDeferred(frontier, work);
    return nextPageWork(frontier, {now, providerId});
  }
  if (work?.status === "resume-candidates") return {...work, response: fromSavedResponse(work.checkpoint)};
  return work;
}

function providerOptions(query, cursor, frontier) {
  const resolved = query.resolvedRequest || {};
  const filters = Object.fromEntries((query.filters || []).map(row => [row.name, row.value]));
  return {
    root: frontier.root,
    episodeId: frontier.episodeId,
    queryKind: query.queryKind,
    requirementId: query.requirementId,
    filters,
    contractFilters: filters,
    protectedContext: query.protectedContext,
    negativeContext: query.negativeContext,
    cursor,
    queryVariant: queryVariantOf(query),
    nativeQuery: resolved.nativeQuery || undefined,
    limit: Number(resolved.limit || query.limit || query.pageSize || 0) || undefined,
    mediaType: filters.mediaType || resolved.mediaType || query.mediaType || undefined,
    env: resolved.env || frontierEnv(frontier),
    requestJson: resolved.requestJson || query.requestJson || undefined,
    requestDeadlineMs: Number(resolved.requestDeadlineMs || query.requestDeadlineMs || 0) || undefined,
    operation: resolved.operation || query.operation || undefined,
    endpoint: resolved.endpoint || query.endpoint || undefined,
    item: {id: query.requirementId, mediaType: filters.mediaType || resolved.mediaType || query.mediaType || undefined, orientation: filters.orientation || undefined, domain: query.queryKind === "domain" ? resolved.nativeQuery?.params?.domain || query.query : undefined},
  };
}

async function requestPage(frontier, work) {
  const options = providerOptions(work.query, work.cursor, frontier);
  const configured = work.adapter.configured;
  if (typeof configured?.requestJson === "function") options.requestJson = configured.requestJson;
  if (configured?.env && typeof configured.env === "object") options.env = configured.env;
  if (work.adapter.fn) {
    if (configured && typeof configured === "object" && work.adapter.fn.length <= 1) {
      return work.adapter.fn({providerId: work.query.providerId, query: work.query.query, queryVariant: work.query, cursor: work.cursor, options});
    }
    if (work.adapter.fn.length === 2) return work.adapter.fn(work.query.query, options);
    return work.adapter.fn(work.query.providerId, work.query.query, options);
  }
  return searchProviderPage(work.query.providerId, work.query.query, options);
}

function sameTransportFrontier(frontier, work) {
  const key = frontier.wireKeys.get(work.query);
  if (!key) return [work];
  const matches = [];
  for (const query of frontier.transportGroups.get(key) || []) {
    if (frontier.inFlightQueries.has(query)) continue;
    const adapter = providerAdapter(query.providerId, frontier.providers);
    let cursor = query.cursor ?? null, pages = 0;
    const visited = new Set();
    while (cursorKey(cursor) !== cursorKey(work.cursor) && !visited.has(cursorKey(cursor)) && pages < frontier.pagesPerQuery) {
      visited.add(cursorKey(cursor));
      const previous = getPageCheckpoint(frontier, query, cursor, adapter).checkpoint;
      if (previous?.status !== "completed" || previous.pageEntry?.nextCursor === null) break;
      cursor = previous.pageEntry.nextCursor; pages++;
    }
    if (cursorKey(cursor) !== cursorKey(work.cursor) || pages >= frontier.pagesPerQuery) continue;
    const candidate = pageWorkFromCheckpoint(frontier, query, work.cursor, adapter);
    if (!candidate.checkpoint || candidate.checkpoint.status === "running" && !candidate.checkpoint.pageResponse || candidate.checkpoint.status === "deferred" && Date.parse(candidate.checkpoint.nextEligibleAt || "") <= Number(frontier.now())) matches.push(candidate);
  }
  return matches.length ? matches : [work];
}

function isWorkReady(work) {
  return work && ["pending", "resume-candidates", "eligible-deferred"].includes(work.status);
}

function pageRows(frontier) {
  const rows = [];
  for (const query of frontier.queries) {
    const adapter = providerAdapter(query.providerId, frontier.providers);
    let cursor = query.cursor ?? null;
    const visited = new Set();
    for (;;) {
      const key = cursorKey(cursor);
      if (visited.has(key)) break;
      visited.add(key);
      const page = getPageCheckpoint(frontier, query, cursor, adapter);
      if (!page.checkpoint?.pageEntry) break;
      rows.push({...page.checkpoint.pageEntry, query: query.resolvedRequest?.nativeQuery?.query ?? query.query, queryKind: query.queryKind});
      if (["terminal", "deferred"].includes(page.checkpoint.status) || page.checkpoint.pageEntry.nextCursor === null) break;
      cursor = page.checkpoint.pageEntry.nextCursor;
    }
  }
  return rows;
}

function candidateRows(frontier) {
  const rows = [];
  for (const query of frontier.queries) {
    const adapter = providerAdapter(query.providerId, frontier.providers);
    let cursor = query.cursor ?? null;
    const visited = new Set();
    for (;;) {
      const key = cursorKey(cursor);
      if (visited.has(key)) break;
      visited.add(key);
      const page = getPageCheckpoint(frontier, query, cursor, adapter);
      for (const row of page.checkpoint?.candidateRows || []) {
        rows.push(row);
      }
      if (!page.checkpoint?.pageEntry || ["terminal", "deferred"].includes(page.checkpoint.status) || page.checkpoint.pageEntry.nextCursor === null) break;
      cursor = page.checkpoint.pageEntry.nextCursor;
    }
  }
  return rows;
}

function providerConcurrentLimit(root, providerId) {
  // A registry row's documented maxConcurrentRequests (with its docs URL, W529) wins; otherwise the W537 per-provider policy.
  let row = null;
  try { row = JSON.parse(fs.readFileSync(path.join(root, "build/config/provider_registry.json"), "utf8")).providers?.find?.(item => item.id === providerId) || null; }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  if (row?.maxConcurrentRequests !== undefined) {
    const value = row.maxConcurrentRequests;
    if (!Number.isSafeInteger(value) || value < 1 || value > 16 || typeof row.concurrencyDocsUrl !== "string" || !/^https:\/\//.test(row.concurrencyDocsUrl))
      throw new TypeError(`provider ${providerId} has an invalid documented concurrency limit`);
    return value;
  }
  try { return mediaSearchProviderConcurrency(mediaSearchConcurrencyPolicy(root), providerId); }
  catch (error) { if (/unreadable/.test(error.message) && !fs.existsSync(path.join(root, "build/config/provider_rate_limits.json"))) return 1; throw error; }
}

/** Run each provider up to its documented limit; page and candidate checkpoints survive a restart. */
export async function runDiscoveryFrontier({requirements, queries, providers, checkpointStore, root = process.cwd(), episodeId=null, runId, reuseIdentity, normalizerFingerprint, now, pagesPerQuery, sharedCacheDir, runDeadlineMs, waitUntil, allowQuery = null, demandMode = false, stopDispatch = null} = {}) {
  const startingFaceBatches = faceBatchCount();
  const frontier = openProviderFrontier({root, episodeId, runId: runId || checkpointStore?.runId, requirements, queries, providers, checkpointStore, reuseIdentity, normalizerFingerprint, now, pagesPerQuery, sharedCacheDir, allowQuery});
  try {
  const policy = fs.existsSync(path.join(frontier.root, "build/config/provider_rate_limits.json")) ? mediaSearchConcurrencyPolicy(frontier.root) : null;
  const deadline = Number(frontier.now()) + Number(runDeadlineMs ?? policy?.timeBudget.runDeadlineMs ?? 0);
  const rateStateDir = path.join(frontier.root, "build/runtime/media-provider-limiter");
  const waiting = new Map();
  const mediaLimits = new Map([...frontier.queriesByProvider.keys()].map(id => [id, mediaProviderLimit(frontier.root, id)]));
  const maxGlobal = policy?.maxGlobal || 16;
  let activeRequests = 0;
  const requestQueue = [];
  const withGlobalSlot = async task => {
    if (activeRequests < maxGlobal) activeRequests++;
    else await new Promise(resolve => requestQueue.push(resolve));
    try { return await task(); }
    finally { if (requestQueue.length) requestQueue.shift()(); else activeRequests--; }
  };
  const drain = async providerId => { for (;;) {
    let work = resumeFrontier(frontier, {providerId});
    if (work?.status === "cycle") throw work.error;
    if (!isWorkReady(work)) break;
    if (work.status === "eligible-deferred") {
      promoteDeferred(frontier, work);
      work = nextPageWork(frontier, {providerId});
      if (!isWorkReady(work)) continue;
    }
    if (work.status === "resume-candidates") {
      const response = work.response || fromSavedResponse(work.checkpoint);
      frontier.inFlightQueries.add(work.query);
      try { recordPageCandidates(frontier, work, response.candidates); }
      finally { frontier.inFlightQueries.delete(work.query); }
      continue;
    }
    const fanout = sameTransportFrontier(frontier, work);
    for (const target of fanout) frontier.inFlightQueries.add(target.query);
    try {
    const dispatchTime = Number(frontier.now());
    work.plannedAt ||= new Date(dispatchTime).toISOString();
    let response;
    try {
      response = readFetchCheckpoint(frontier, work) || readPageCache(frontier, work) || readSharedPage(frontier, work);
      // W560: a demand caller's wall budget stops new provider requests mid-batch; cached pages still replay.
      if (!response && typeof stopDispatch === "function" && stopDispatch()) break;
      if (!response) {
        const admitted = await withGlobalSlot(async () => {
          const limit = mediaLimits.get(providerId);
          if (limit?.windows?.length) {
            const bucketId = limit.sharedBucket || providerId;
            const grant = await reserveMediaProviderToken({providerId: bucketId, windows: limit.windows, stateDir: rateStateDir, now: frontier.now()});
            if (!grant.allowed) return {nextEligibleAt: grant.nextEligibleAt};
          }
          work.dispatchedAt = new Date(frontier.now()).toISOString(); work.dispatchedAtMs = Number(frontier.now());
          return {response: await requestPage(frontier, work)};
        });
        if (admitted.nextEligibleAt) { waiting.set(providerId, Math.max(waiting.get(providerId) || 0, Date.parse(admitted.nextEligibleAt))); break; }
        response = admitted.response;
      }
    }
    catch (error) {
      const failure = makeFailure(error, Number(frontier.now()));
      if (failure.code === "RATE_LIMIT" && mediaLimits.get(providerId)?.windows?.length) {
        const until = Date.parse(failure.nextEligibleAt || "");
        if (Number.isFinite(until)) await drainMediaProviderBucket({providerId: mediaLimits.get(providerId).sharedBucket || providerId, stateDir: rateStateDir, now: frontier.now(), until});
      }
      // One request failed once: only the first deferred page records it against the provider.
      let counted = false;
      for (const target of fanout) {
        const checkpoint = frontier.checkpointStore.readCheckpoint(target.workUnitId);
        if (checkpoint?.status === "deferred") continue;
        deferFrontier(frontier, {...target, plannedAt: work.plannedAt, dispatchedAt: work.dispatchedAt, dispatchedAtMs: work.dispatchedAtMs}, error, true, {source: counted ? "shared-request" : "request"});
        counted = true;
      }
      continue;
    }
    let checkpoints;
    try { checkpoints = fanout.map((target, index) => {const saved=recordPage(frontier, {...target, plannedAt: work.plannedAt, dispatchedAt: work.dispatchedAt, dispatchedAtMs: work.dispatchedAtMs}, index === 0 ? response : {...response, queryVariant: undefined});try{writePageCache(frontier,target,saved);}catch{/* page cache is disposable; the run checkpoint is authoritative */}return saved;});
      writeSharedPage(frontier, work, {...response, queryVariant: undefined,
        candidates: checkpoints[0].pageResponse.candidates,
        normalizerInputsGzip: checkpoints[0].pageResponse.normalizerInputsGzip || null});
    }
    catch (error) {
      for (const target of fanout) if (!frontier.checkpointStore.readCheckpoint(target.workUnitId)?.pageResponse) deferFrontier(frontier, target, error, true, {source: "record-error"});
      continue;
    }
    for (let index = 0; index < checkpoints.length; index++) if (checkpoints[index].status === "running") {
      const target = fanout[index]; const savedWork = pageWorkFromCheckpoint(frontier, target.query, target.cursor, target.adapter);
      recordPageCandidates(frontier, savedWork, checkpoints[index].pageResponse.candidates);
    }
    } finally { for (const target of fanout) frontier.inFlightQueries.delete(target.query); }
  } };
  const ids = [...frontier.queriesByProvider.keys()];
  const workers = () => ids.flatMap(id => Array.from({length: providerConcurrentLimit(frontier.root, id)}, () => drain(id)));
  for (;;) {
    waiting.clear();
    await Promise.all(workers());
    for (const id of ids) {
      const circuit = readProviderCircuit(frontier, id);
      const eligible = Date.parse(circuit?.nextEligibleAt || "");
      if (!circuit?.externalHold && Number.isFinite(eligible) && eligible > Number(frontier.now()))
        waiting.set(id, Math.max(waiting.get(id) || 0, eligible));
    }
    if (!waiting.size) break;
    const earliest = Math.min(...waiting.values());
    if (earliest > deadline) {
      for (const [providerId, at] of waiting) {
        const work = nextPageWork(frontier, {providerId});
        if (!isWorkReady(work)) continue;
        deferFrontier(frontier, work, Object.assign(new Error("provider bucket refill pending"), {code: "QUOTA_EXHAUSTED", retryAfterAt: new Date(at).toISOString()}), false, {source: "pacing"});
        const current = frontier.checkpointStore.readCheckpoint(work.workUnitId);
        frontier.checkpointStore.writeCheckpoint(work.workUnitId, {...current, ratePaced: true});
      }
      break;
    }
    await (waitUntil ? waitUntil(earliest) : new Promise(resolve => setTimeout(resolve, Math.max(0, earliest - Number(frontier.now())))));
  }
  const queriesOut = pageRows(frontier).map(row => assertRecord(QUERY_SCHEMA, row, "QueryLedgerV2 entry"));
  const refused = queriesOut.filter(row => row.status === "terminal" && row.errors.some(error => error.action === "QUARANTINE_UNIT" && ["CAPABILITY_UNAVAILABLE", "SCHEMA_MISMATCH", "MISSING_FIELD"].includes(error.code)));
  const refusedByRequirement = [...new Set(refused.map(row => row.requirementId))].sort().map(requirementId => {
    const rows = refused.filter(row => row.requirementId === requirementId);
    return {requirementId, count: rows.length, codes: Object.fromEntries([...new Set(rows.map(row => row.errors.at(-1).code))].sort().map(code => [code, rows.filter(row => row.errors.at(-1).code === code).length]))};
  });
  const plannedByRequirement = new Map();
  for (const query of frontier.queries) plannedByRequirement.set(query.requirementId, (plannedByRequirement.get(query.requirementId) || 0) + 1);
  const allRefusedRequirementIds = refusedByRequirement.filter(row => row.count >= plannedByRequirement.get(row.requirementId) && !queriesOut.some(page => page.requirementId === row.requirementId && page.status === "completed")).map(row => row.requirementId);
  if (!demandMode && refused.length && (refused.length / frontier.queries.length > 0.2 || allRefusedRequirementIds.length)) {
    const error = errorWithCode("CAPABILITY_UNAVAILABLE", `P04 query admission refused ${refused.length}/${frontier.queries.length} variants; fully refused requirements: ${allRefusedRequirementIds.length}`);
    error.admissionRefusals = {planned: frontier.queries.length, count: refused.length, byRequirement: refusedByRequirement, allRefusedRequirementIds};
    throw error;
  }
  const candidatesOut = candidateRows(frontier).map(row => assertRecord(CANDIDATE_SCHEMA, row, "CandidateLedgerV2 entry"));
  const candidateRecords = [];
  const seenCandidates = new Set();
  // W707: the catalogue date/title of each candidate, read from the page checkpoint raw inputs and bound by raw-record hash.
  const recordEvidence = [];
  for (const query of frontier.queries) {
    const adapter = providerAdapter(query.providerId, frontier.providers); let cursor = query.cursor ?? null; const visited = new Set();
    for (;;) { const key = cursorKey(cursor); if (visited.has(key)) break; visited.add(key); const page = getPageCheckpoint(frontier, query, cursor, adapter);
      const fresh = [];
      for (const record of page.checkpoint?.pageResponse?.candidates || []) { const identity = `${record.providerId}\0${record.candidateId}`; if (!seenCandidates.has(identity)) { seenCandidates.add(identity); candidateRecords.push(record); fresh.push(record); } }
      if (fresh.length) recordEvidence.push(...recordEvidenceRows(fresh, unpackInputs(page.checkpoint?.pageResponse)));
      if (!page.checkpoint?.pageEntry || ["terminal", "deferred"].includes(page.checkpoint.status) || page.checkpoint.pageEntry.nextCursor === null) break; cursor = page.checkpoint.pageEntry.nextCursor;
    }
  }
  return {
    runId: frontier.runId,
    queryLedger: queriesOut,
    candidateLedger: candidatesOut,
    candidateRecords,
    recordEvidence,
    projectionReuse: {hits: frontier.projectionEvents.filter(row => row.result === "hit").length,
      misses: frontier.projectionEvents.filter(row => row.result === "miss").length,
      events: frontier.projectionEvents},
    admissionRefusals: {planned: frontier.queries.length, count: refused.length, byRequirement: refusedByRequirement},
    status: queriesOut.some(row => row.status === "deferred") ? "deferred"
      : queriesOut.some(row => row.status === "running") ? "running"
        : queriesOut.some(row => row.status === "terminal" && !refused.includes(row)) ? "terminal" : "completed",
    frontier,
    nextEligibleAt: queriesOut.filter(row => row.status === "deferred").map(row => row.errors.at(-1)?.nextEligibleAt).filter(Boolean).sort()[0] || null,
    counts: {planned: queriesOut.length, dispatched: queriesOut.filter(row => row.dispatchedAt).length, completed: queriesOut.filter(row => row.status === "completed").length, deferred: queriesOut.filter(row => row.status === "deferred").length, terminal: queriesOut.filter(row => row.status === "terminal").length, refused: refused.length, elapsedMs: queriesOut.reduce((sum, row) => sum + Number(row.elapsedMs || 0), 0)},
  };
  } finally {
    frontier.checkpointStore.flush?.();
    const hot = frontier.checkpointStore.metrics || {reads: 0, memoHits: 0, writes: 0};
    console.log(`P04_HOTPATH reads=${hot.reads} memoHits=${hot.memoHits} writes=${hot.writes} faceBatches=${faceBatchCount() - startingFaceBatches}`);
  }
}

export {QUERY_SCHEMA as QUERY_LEDGER_V2_SCHEMA, CANDIDATE_SCHEMA as CANDIDATE_LEDGER_V2_SCHEMA};
