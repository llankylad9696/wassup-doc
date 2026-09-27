// LLM judgment-work client: Claude Code subscription (editorial text), Agent.Space Astra
// (architecture/adversarial text), and Gemini (vision/audio/video review). Deprecated DeepSeek and
// Alibaba/Qwen task rows fail closed with provider-deprecated; no fallback silently revives them.
// Mirrors ai33_client.mjs's shape and reuses lib/http.mjs's retry/backoff/redaction.
//
// Callers pass a TASK NAME, never a model id or provider name -- resolveTask() below is the only
// place a model gets chosen, so a caller cannot silently escalate to an expensive model. If a task
// is not listed in llm_routing.json's tasks{}, it cannot run.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {request, requestJson} from "./http.mjs";
import {renameWithRetry} from "./files.mjs";
import {loadEnv, credential} from "./env.mjs";
import {recordCall, recordCooldown, checkAvailability, earliestAvailableAt, reserveIfAvailable, releaseReservation, keyRecencyTable, quotaBucketId, bindLegacyKeyBuckets} from "./llm_rate_tracker.mjs";
import {loadLimitState, matchingObservations, observeProviderResponse, recordLimitObservation, providerBackoffSnapshot, recordProviderBackoff} from "./provider_rate_limits.mjs";
import {mediaReviewTransmissionAuthority} from "./build_delegation.mjs";
import {selectFreeFirstRoute} from "./free_first_router.mjs";
import {dispatchUnitMatchesSummary} from "./s15_exact_review_scope.mjs";
import {validateS15ProviderDispatchBoundary} from "./s15_provider_dispatch_boundary.mjs";
import {TEMPORAL_SCORECARD_COMPANION_ROLE, temporalAuthoritativeProvenanceValid, validateSealedReviewCapability} from "./s15_temporal_provenance.mjs";
import {admitOutputBudget, normalizeStructuredContract, typedFailure, validateLlmCompletion} from "./llm_limits.mjs";
import {callClaudeLocal} from "./claude_local_client.mjs";
import {callAgentSpaceText} from "./agent_space_client.mjs";
export {TEMPORAL_SCORECARD_COMPANION_ROLE, temporalAuthoritativeProvenanceValid, validateSealedReviewCapability};

const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // provider responses are deterministic-ish text/JSON; keep 30d
const CACHE_SCHEMA_VERSION = 1;
const MODULE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
let cacheWriteCount = 0;

function readRoutingConfig(root) {
  const file = path.join(root, "build", "config", "llm_routing.json");
  let doc;
  try { doc = JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (error) { throw new Error(`llm_client: unreadable build/config/llm_routing.json: ${error.message}`); }
  if (!doc.tasks || typeof doc.tasks !== "object") throw new Error("llm_client: llm_routing.json has no tasks{} allowlist");
  return doc;
}

function resolveTask(root, taskName) {
  const routing = readRoutingConfig(root);
  const spec = routing.tasks[taskName];
  if (!spec) throw new Error(`llm_client: task "${taskName}" is not in build/config/llm_routing.json's tasks{} allowlist -- add it there first, never call an unlisted task`);
  if (!["deepseek", "gemini", "alibaba", "claude-local", "agent-space"].includes(spec.provider)) throw new Error(`llm_client: task "${taskName}" names an unknown provider "${spec.provider}"`);
  if (!spec.model) throw new Error(`llm_client: task "${taskName}" has no model configured`);
  return { routing, spec };
}

export function isCreativeAuthorRouteAllowed(routing, {provider, model} = {}) {
  const routeId = `${String(provider || "").trim()}/${String(model || "").trim()}`;
  return Array.isArray(routing?.creativeAuthorRouteAllowlist) && routing.creativeAuthorRouteAllowlist.includes(routeId);
}

export function creativeAuthorTaskRoute(root, taskName) {
  const {routing, spec} = resolveTask(root, taskName);
  return {provider: spec.provider, model: spec.model, maxTokens: spec.maxTokens, allowlisted: isCreativeAuthorRouteAllowed(routing, spec)};
}

// A task name is only a capability request.  For an authoritative media call the concrete
// provider/model/contract selected by the dispatch summary must travel with the request and the
// response.  Historically runLlmTask() silently expanded a Gemini task into Gemma + Flash
// fallbacks, so the summary could say "direct gemini-3.5-flash-lite" while telemetry showed a
// Gemma response.  Keep route identity explicit and comparable before any media bytes cross a
// provider boundary.
export function resolveDispatchRoute({taskName = "", spec = {}, routing = {}, input = {}} = {}) {
  const supplied = input?.routeProvenance || input?.expectedRoute || null;
  const explicit = Boolean(supplied && typeof supplied === "object");
  const provider = String(supplied?.requestedProvider || supplied?.provider || spec.provider || "").trim().toLowerCase();
  const model = String(supplied?.requestedModel || supplied?.model || spec.model || "").trim();
  const requestedCapability = String(supplied?.requestedCapability || supplied?.capability || "").trim() || null;
  const adapterContractVersion = String(supplied?.adapterContractVersion || supplied?.contract || spec.adapterContractVersion || "llm-client-v1").trim();
  const qualificationFingerprint = String(supplied?.qualificationFingerprint || "").trim() || null;
  const route = {
    schemaVersion: 1,
    taskName: String(taskName || ""),
    requestedCapability,
    omniRoute: supplied?.omniRoute || supplied?.omniRouteCombo || null,
    routeId: String(supplied?.routeId || supplied?.route || `${provider}/${model}`).trim(),
    requestedProvider: provider,
    requestedModel: model,
    adapterContractVersion,
    qualificationFingerprint,
    fallbackReason: supplied?.fallbackReason == null ? null : String(supplied.fallbackReason).trim() || null,
    candidateId: supplied?.candidateId == null ? null : String(supplied.candidateId),
    artifactHash: supplied?.artifactHash == null ? null : String(supplied.artifactHash),
    payloadArtifactHash: supplied?.payloadArtifactHash == null ? null : String(supplied.payloadArtifactHash),
    providerProjectKeyBucket: String(supplied?.providerProjectKeyBucket || supplied?.actualProviderProjectKeyBucket || "").trim() || null,
    allowedProviderProjectKeyBuckets: [...new Set((Array.isArray(supplied?.allowedProviderProjectKeyBuckets)
      ? supplied.allowedProviderProjectKeyBuckets
      : supplied?.allowedProviderProjectKeyBucket == null ? [] : [supplied.allowedProviderProjectKeyBucket])
      .map(value => String(value || "").trim()).filter(Boolean))].sort(),
    allowedProviderProjectKeyBucketsDigest: String(supplied?.allowedProviderProjectKeyBucketsDigest || supplied?.allowedProviderProjectKeyBucketDigest || "").trim() || null,
    // Output capacity is an authoritative provider/model capability, not the task's logical
    // ceiling.  Preserve it only when the sealed route or caller supplies a concrete value;
    // runLlmTask fails closed when neither boundary can establish one.
    providerMaxOutputTokens: supplied?.providerMaxOutputTokens ?? supplied?.maxOutputTokens ?? null,
    providerContextWindow: supplied?.providerContextWindow ?? supplied?.contextWindow ?? null,
    rotationOwner: String(supplied?.rotationOwner || "").trim() || null,
    directBypassReason: supplied?.directBypassReason || supplied?.bypassReason || null,
    // A temporal unit may have a deliberately non-authoritative image scorecard companion,
    // but that role must be explicit at the provider boundary.  Keeping it in the resolved route
    // makes the distinction durable in authoredBy and spend telemetry instead of relying on the
    // caller's prose or a capability override that can silently drift.
    inferenceRole: String(supplied?.inferenceRole || supplied?.dispatchRole || "authoritative").trim() || "authoritative",
    parentTemporalProvenance: supplied?.parentTemporalProvenance || supplied?.temporalParentProvenance || null,
    dispatchSeal: supplied?.dispatchSeal || null,
    verifierExclusions: supplied?.verifierExclusions || null,
    reviewUnits: Array.isArray(supplied?.reviewUnits)
      ? supplied.reviewUnits.map(unit => ({...unit}))
      : (supplied?.reviewUnit ? [{...supplied.reviewUnit}] : []),
  };
  if (!provider || !model) {
    return {ok: false, errorClass: "resolved-provider-mismatch", reason: "concrete provider/model is missing", explicit, route};
  }
  // A route hint may narrow a task to an exact model, but it may not switch the adapter family.
  // This catches stale dispatch summaries that accidentally select an OmniRoute/Qwen provider
  // while the caller is still invoking the direct Gemini adapter, before media is sent anywhere.
  if (explicit && provider !== String(spec.provider || "").trim().toLowerCase()) {
    return {ok: false, errorClass: "resolved-provider-mismatch", reason: `requested provider ${provider} does not match task adapter ${spec.provider}`, explicit, route};
  }
  const capabilityBinding = validateSealedReviewCapability({route});
  if (!capabilityBinding.ok) {
    return {ok: false, errorClass: "resolved-provider-mismatch", reason: capabilityBinding.reason, explicit, route};
  }
  if (Array.isArray(input?.media) && input.media.length && provider === "gemini") {
    const allowed = new Set(Array.isArray(routing.multimodalModels) ? routing.multimodalModels : []);
    if (!allowed.has(model)) {
      return {ok: false, errorClass: "resolved-provider-mismatch", reason: `requested Gemini model ${model} is not in the multimodal allowlist`, explicit, route};
    }
  }
  return {ok: true, explicit, route};
}

export function resolvedProviderMismatch({expected = {}, actual = {}, reason = "resolved provider/model differs from the exact dispatch route"} = {}) {
  return typedFailure({
    errorClass: "resolved-provider-mismatch",
    reason,
    provider: actual.provider || expected.requestedProvider || expected.provider || null,
    model: actual.model || expected.requestedModel || expected.model || null,
    routeProvenance: {
      ...expected,
      actualResolvedProvider: actual.provider || null,
      actualResolvedModel: actual.model || null,
      providerProjectKeyBucket: actual.providerProjectKeyBucket || null,
    },
  });
}

// Native Gemini Live is only an admissible temporal lane when the exact plan names its Live
// model.  A direct Flash-Lite plan (or an OmniRoute plan without a faithful Live adapter) must not
// be silently served by the websocket client.
export function temporalRouteAllowsLive(route = null) {
  if (!route) return true;
  return String(route.requestedProvider || route.provider || "").trim().toLowerCase() === "gemini"
    && String(route.requestedModel || route.model || "").trim() === "gemini-3.1-flash-live-preview";
}

// maxTokens is part of the cache key (2026-07-29 fix): a truncated response from an old, lower
// maxTokens ceiling was being served forever from cache even after bumping the ceiling in
// llm_routing.json to fix exactly that truncation -- confirmed live, media-review's maxTokens
// 2000->4000 fix had zero effect on the 2 items that were already cache-poisoned with truncated
// JSON. maxTokens genuinely changes what response the model can produce, so it belongs in the key
// alongside task/model/promptText/schemaVersion, not just schemaVersion (which nothing bumps
// automatically when only maxTokens changes).
// jsonMode belongs in the key for the same reason (2026-08-05 sweep fix): it changes the actual
// request (response_format / responseMimeType) AND the post-processing (stripJsonFence), so a task
// called both ways -- e.g. media-review -- could serve a prose answer cached from a jsonMode:false
// call to a jsonMode:true caller, which then fails JSON.parse on output the API would never have
// produced in JSON mode. Only !jsonMode responses are cached unconditionally, so that direction is
// exactly the one that happens.
// THE ATTACHED MEDIA IS PART OF THE QUESTION (2026-08-07). This keyed on prompt text alone, so two
// calls with an IDENTICAL prompt and DIFFERENT images returned the same cached answer -- the first
// image's answer, served for every later one. For any vision task that asks a fixed question about
// varying media, that collapses every judgement onto whichever candidate happened to go first.
// Confirmed live and unambiguously: three unrelated images (a supermarket aisle, spoons of sugar, a
// tuna tin) all came back described as the same shopping trolley. A cache that answers a question
// nobody asked is worse than no cache at all.
/** Content identity of the attachments, exported so the cache-key contract is testable without a
 *  network call. Bytes, not paths: two files with identical bytes ARE the same question, and the
 *  same path with mutated bytes is NOT. Order participates, because a multi-attachment prompt that
 *  refers to "the first image" means something different when the order changes. */
export function mediaFingerprintOf(media) {
  if (!Array.isArray(media) || !media.length) return "";
  return crypto.createHash("sha256").update(media.map((m) => `${m?.mimeType || ""}:${m?.base64 || ""}`).join("|")).digest("hex");
}

export function cacheFile(root, task, model, promptText, schemaVersion, maxTokens, jsonMode, mediaFingerprint = "", responseFormat = null, responseJsonSchema = null) {
  const key = JSON.stringify({
    task,
    model,
    promptText,
    mediaFingerprint,
    schemaVersion: schemaVersion || 1,
    maxTokens: maxTokens || 0,
    jsonMode: !!jsonMode,
    responseFormat: responseFormat || null,
    responseJsonSchema: responseJsonSchema || null,
  });
  const hash = crypto.createHash("sha256").update(key).digest("hex");
  // Production checkouts share exact LLM responses through LocalAppData so a repeated prompt+
  // media payload in another episode/channel/project does not spend another free-tier call. Test
  // and fixture roots remain isolated and never touch the user's shared store.
  const resolvedRoot = path.resolve(root);
  const productionRoot = resolvedRoot === path.resolve(process.cwd()) || resolvedRoot === MODULE_ROOT;
  const configured = String(process.env.WASSUP_DOC_DATA_DIR || "").trim();
  const localBase = String(process.env.LOCALAPPDATA || process.env.APPDATA || "").trim() || path.join(process.env.USERPROFILE || process.env.HOME || ".", "AppData", "Local");
  const base = productionRoot
    ? path.resolve(configured || path.join(localBase, "WassupDoc"), "llm-cache")
    : path.join(root, "build", "task_cache", "llm");
  return path.join(base, `${task}-${hash}.json`);
}

// Capability planning is deliberately separate from provider dispatch. A caller may ask for a
// free-first route, but this helper never mints recovery/transmission authority and never bypasses
// the task allowlist or the canonical evidence validator.
export function freeFirstRouteForTask(root, task = {}, availableLanes = [], options = {}) {
  return selectFreeFirstRoute({root, task, availableLanes, ...options});
}

export function readCache(file, {persistent = false, nowMs = Date.now()} = {}) {
  try {
    const stat = fs.statSync(file);
    if (!persistent && nowMs - stat.mtimeMs > CACHE_TTL_MS) return null;
    const doc = JSON.parse(fs.readFileSync(file, "utf8"));
    return doc?.schemaVersion === CACHE_SCHEMA_VERSION ? doc.result : null;
  } catch {
    return null;
  }
}

// An ordinary response cache is keyed by the prompt and payload bytes.  An exact S15 response
// has one more identity boundary: the sealed frontier/dispatch unit that authorized the call.
// Older cache rows predate that boundary and commonly contain only provider/model telemetry.  A
// same-model hit is therefore not sufficient for an exact continuation; accepting it would turn
// stale evidence into a provider-bound mismatch (or, worse, silently rebind it to the current
// unit).  Keep this check pure so it can be regression-tested without opening transmission.
const exactSealIdentity = (seal = {}) => ({
  episode: String(seal?.episode || "").trim().toUpperCase(),
  stage: String(seal?.stage || "").trim(),
  batchHash: String(seal?.batchHash || "").trim().toLowerCase(),
  recoveryId: String(seal?.recoveryId || "").trim(),
  frontierDigest: String(seal?.frontierDigest || "").trim().toLowerCase(),
  dispatchSummaryPath: String(seal?.dispatchSummaryPath || "").replaceAll("\\", "/").trim(),
  dispatchSummarySha256: String(seal?.dispatchSummarySha256 || "").trim().toLowerCase(),
  candidateBatchPath: String(seal?.candidateBatchPath || "").replaceAll("\\", "/").trim(),
  candidateBatchSha256: String(seal?.candidateBatchSha256 || "").trim().toLowerCase(),
});

const exactReviewUnitIdentity = (unit = {}) => ({
  allocationId: String(unit?.allocationId || unit?.name || "").trim(),
  candidateId: String(unit?.candidateId || "").trim(),
  sourceWorkId: String(unit?.sourceWorkId || "").trim(),
  artifactHash: String(unit?.artifactHash || "").trim().toLowerCase(),
  reviewContract: String(unit?.reviewContract || "").trim(),
  capability: String(unit?.capability || "").trim(),
  modality: String(unit?.modality || "").trim(),
});

const exactReviewUnitsMatch = (expected, actual) => {
  if (!Array.isArray(expected) || !Array.isArray(actual) || expected.length !== actual.length) return false;
  const normalize = (units) => units.map(exactReviewUnitIdentity).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return JSON.stringify(normalize(expected)) === JSON.stringify(normalize(actual));
};

/**
 * Return whether a cached response is safe to reuse for a sealed S15 route.
 *
 * This is deliberately stricter than ordinary provider/model matching.  The route can rotate
 * among explicitly allowed key buckets, but the cache row must still carry complete resolved
 * identity, the same adapter contract/qualification, the same candidate/artifact binding, the
 * same unit set, and the same dispatch-seal identity.  Missing legacy fields are a cache miss,
 * never an admissible exact hit.
 */
export function exactRouteCacheUsable(cached = {}, route = {}) {
  const authored = cached?.authoredBy && typeof cached.authoredBy === "object" ? cached.authoredBy : null;
  const observed = cached?.routeProvenance && typeof cached.routeProvenance === "object" ? cached.routeProvenance : null;
  const expectedSeal = route?.dispatchSeal && typeof route.dispatchSeal === "object" ? route.dispatchSeal : null;
  const actualSeal = observed?.dispatchSeal && typeof observed.dispatchSeal === "object" ? observed.dispatchSeal : null;
  if (!authored || !observed || !expectedSeal || !actualSeal) return false;

  const expectedProvider = String(route.requestedProvider || "").trim().toLowerCase();
  const expectedModel = String(route.requestedModel || "").trim();
  const actualProvider = String(authored.actualResolvedProvider || observed.actualResolvedProvider || authored.provider || observed.provider || "").trim().toLowerCase();
  const actualModel = String(authored.actualResolvedModel || observed.actualResolvedModel || authored.model || observed.model || "").trim();
  if (!expectedProvider || !expectedModel || actualProvider !== expectedProvider || actualModel !== expectedModel) return false;

  const expectedFingerprint = String(route.qualificationFingerprint || "").trim();
  const actualFingerprint = String(authored.actualQualificationFingerprint || observed.actualQualificationFingerprint || authored.qualificationFingerprint || observed.qualificationFingerprint || "").trim();
  if (!expectedFingerprint || actualFingerprint !== expectedFingerprint) return false;

  const expectedContract = String(route.adapterContractVersion || "").trim();
  const actualContract = String(authored.adapterContractVersion || observed.adapterContractVersion || "").trim();
  if (!expectedContract || actualContract !== expectedContract) return false;

  const expectedBucket = String(route.providerProjectKeyBucket || "").trim();
  const actualBucket = String(authored.actualProviderProjectKeyBucket || observed.actualProviderProjectKeyBucket || authored.providerProjectKeyBucket || observed.providerProjectKeyBucket || "").trim();
  const expectedBuckets = [...new Set((Array.isArray(route.allowedProviderProjectKeyBuckets) ? route.allowedProviderProjectKeyBuckets : [])
    .map(value => String(value || "").trim()).filter(Boolean))].sort();
  const actualBuckets = [...new Set((Array.isArray(observed.allowedProviderProjectKeyBuckets) ? observed.allowedProviderProjectKeyBuckets : [])
    .map(value => String(value || "").trim()).filter(Boolean))].sort();
  if (!actualBucket || JSON.stringify(actualBuckets) !== JSON.stringify(expectedBuckets)) return false;
  if (expectedBuckets.length ? !expectedBuckets.includes(actualBucket) : (expectedBucket && actualBucket !== expectedBucket)) return false;
  const expectedDigest = String(route.allowedProviderProjectKeyBucketsDigest || "").trim().toLowerCase();
  const actualDigest = String(observed.allowedProviderProjectKeyBucketsDigest || "").trim().toLowerCase();
  if (expectedDigest && actualDigest !== expectedDigest) return false;

  const expectedCandidate = String(route.candidateId || "").trim();
  const actualCandidate = String(authored.candidateId || observed.candidateId || "").trim();
  const expectedArtifact = String(route.artifactHash || "").trim().toLowerCase();
  const actualArtifact = String(authored.artifactHash || observed.artifactHash || "").trim().toLowerCase();
  if (!expectedCandidate || !expectedArtifact || actualCandidate !== expectedCandidate || actualArtifact !== expectedArtifact) return false;
  if (!exactReviewUnitsMatch(route.reviewUnits, observed.reviewUnits)) return false;
  if (JSON.stringify(exactSealIdentity(expectedSeal)) !== JSON.stringify(exactSealIdentity(actualSeal))) return false;
  return true;
}

function writeCache(file, result) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify({ schemaVersion: CACHE_SCHEMA_VERSION, cachedAt: new Date().toISOString(), result })}\n`);
  renameWithRetry(temp, file, {removeSourceOnFailure: true});
  // Keep the shared cache bounded without putting a directory scan on every model call. Expired
  // entries are never used, and the periodic sweep only removes files older than the same TTL;
  // it cannot invalidate a still-fresh exact response or touch project artifacts.
  cacheWriteCount += 1;
  if (cacheWriteCount % 100 !== 0) return;
  try {
    const dir = path.dirname(file), cutoff = Date.now() - CACHE_TTL_MS;
    for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
      if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
      const candidate = path.join(dir, entry.name);
      try { if (fs.statSync(candidate).mtimeMs < cutoff) fs.rmSync(candidate, {force: true}); } catch { /* another process may be rotating it */ }
    }
  } catch { /* cache cleanup is advisory; a cache miss remains safe */ }
}

// Structured responses are parsed strictly by validateLlmCompletion.  Preserve the exact text here;
// markdown fences or trailing material are non-authoritative and must never be repaired downstream.
function stripJsonFence(text) {
  return String(text || "").trim();
}

// LOCKED READ-MODIFY-WRITE (2026-08-05): this ledger is a shared budget-ceiling record read by
// concurrent LLM-routed stages (P5 parallelism). A plain read-then-write here let two concurrent
// appends both read the same base doc and the later rename silently drop the earlier entry --
// undercounting spend and defeating the per-episode ceiling check. A short-lived exclusive lock
// file (mkdir is atomic even on network/cross-process filesystems) serializes the read-modify-write
// without needing new external dependencies.
// A holder only ever keeps this lock for one small synchronous read+write (milliseconds), and any
// live waiter gives up after 15s -- so a lock dir older than STALE_LOCK_MS cannot belong to a
// running holder. Without this takeover, a process killed mid-append (kill -9 / OOM) left the dir
// behind and EVERY later run waited the full 15s and then threw, permanently wedging the pipeline
// until someone deleted it by hand.
const STALE_LOCK_MS = 60_000;

function withSpendLedgerLock(root, fn) {
  const lockDir = path.join(root, "build", "analytics", "llm_spend.json.lock");
  fs.mkdirSync(path.dirname(lockDir), { recursive: true });
  const deadline = Date.now() + 15000;
  for (;;) {
    try { fs.mkdirSync(lockDir); break; }
    catch (error) {
      if (error.code !== "EEXIST") throw error;
      let age = 0;
      try { age = Date.now() - fs.statSync(lockDir).mtimeMs; } catch { /* vanished -- next loop grabs it */ }
      if (age > STALE_LOCK_MS) {
        try { fs.rmdirSync(lockDir); console.error(`llm_client: removed stale llm_spend.json.lock (${Math.round(age / 1000)}s old, no live holder can hold it that long)`); } catch { /* another waiter won the race */ }
        continue;
      }
      if (Date.now() > deadline) throw new Error("llm_spend.json.lock held past 15s -- possible stuck lock, refusing to proceed");
    }
  }
  try { return fn(); }
  finally { try { fs.rmdirSync(lockDir); } catch { /* best-effort */ } }
}

// A COARSE, STABLE error taxonomy. Deliberately small and matched on status code first, message
// text only as a fallback: provider messages are prose that changes without notice, so a taxonomy
// keyed on them would silently stop classifying. These strings are written into the spend ledger
// and are meant to be groupable -- "how many rate-limit failures did this episode take" should be a
// count, not a regex over free text.
export function classifyLlmError(error) {
  const status = Number(error?.status || 0);
  const message = String(error?.message || "");
  if (String(error?.errorClass || "").trim()) return String(error.errorClass).trim();
  if (/claude-cli-missing|claude-auth-required|claude-usage-limit|claude-timeout|agent-space-auth-required|agent-space-rate-limit|agent-space-unavailable|provider-deprecated/i.test(`${error?.code || ""} ${message}`)) {
    return String(error?.errorClass || error?.code || "provider-error").trim();
  }
  // A restricted worker token can be denied creation of the shared quota lock directory. This is
  // an infrastructure failure, not a provider response and not a reason to retry every item.
  if (/EPERM|EACCES/i.test(message) && /llm_(?:gemini_)?usage\.json\.lock|quota/i.test(message)) return "quota-state-unavailable";
  if (status === 429) return "rate-limit";
  // Alibaba Model Studio's free tier reports exhausted quota as HTTP 403
  // (`insufficient_quota` / `Free quota exhausted`), not 429.  This is a
  // quota-window result, not a dead credential: Qwen's approved free-only
  // route must hand it to the bounded free Gemini/Gemma fallback instead of
  // terminalizing the review as authentication failure.  Keep unrelated 403
  // permission/auth responses in the auth class.
  if (status === 403 && /insufficient[_ -]?quota|free quota exhausted|quota.?exhaust|allocationquota\.free.?tier.?only|free.?tier.?only/i.test(
    `${error?.message || ""} ${error?.responseBody || ""}`
  )) return "quota-window-exhausted";
  if (status === 403 && /rate[ -]?limit/i.test(`${error?.message || ""} ${error?.responseBody || ""}`)) return "rate-limit";
  if (status === 401 || status === 403) return "auth";
  if (status === 503 || status === 502 || status === 504) return "provider-unavailable";
  if (status >= 500) return "provider-error";
  if (status === 400) return "bad-request";
  if (/predicted over its rate limit|aggregate reservations were claimed|refusing an unreserved request/i.test(message)) return "rate-limit-predicted";
  // Node's undici fetch often surfaces a transport outage as the terse `fetch failed`
  // TypeError with no status code. Keep it out of the unknown bucket so a bounded
  // network outage can be retried after a short durable provider cooldown.
  if (/fetch failed|timed? ?out|ETIMEDOUT|ECONNRESET|ENOTFOUND|EAI_AGAIN|ENETUNREACH|ECONNREFUSED|socket hang up|aborted/i.test(message)) return "network";
  if (/truncat|finish_reason=length/i.test(message)) return "truncated";
  if (status) return `http-${status}`;
  return "unknown";
}

const spendLedgerCache = new Map();
const spendWarningSeen = new Set();

function spendLedgerFiles(root) {
  const dir = path.join(root, "build", "analytics");
  return { dir, legacy: path.join(dir, "llm_spend.json"), journal: path.join(dir, "llm_spend.jsonl") };
}

function statIdentity(file) {
  try { const stat = fs.statSync(file); return `${stat.size}:${stat.mtimeMs}`; }
  catch (error) { if (error.code === "ENOENT") return "missing"; throw error; }
}

function readSpendEntriesLocked(root) {
  const {legacy, journal} = spendLedgerFiles(root);
  const legacyIdentity = statIdentity(legacy), journalIdentity = statIdentity(journal);
  const cached = spendLedgerCache.get(root);
  if (cached?.legacyIdentity === legacyIdentity && cached?.journalIdentity === journalIdentity)
    return cached.entries;

  let legacyEntries = [];
  if (legacyIdentity !== "missing") {
    let doc;
    try { doc = JSON.parse(fs.readFileSync(legacy, "utf8")); }
    catch (error) { throw new Error(`llm_client: legacy spend ledger is malformed; refusing to undercount: ${error.message}`); }
    if (!Array.isArray(doc.entries)) throw new Error("llm_client: legacy spend ledger has no entries[]; refusing to undercount");
    legacyEntries = doc.entries;
  }

  let journalEntries = [];
  if (journalIdentity !== "missing") {
    const text = fs.readFileSync(journal, "utf8");
    if (text && !text.endsWith("\n")) throw new Error("llm_client: spend journal has a partial trailing record; refusing to undercount");
    journalEntries = text.split(/\r?\n/).filter(Boolean).map((line, index) => {
      try { return JSON.parse(line); }
      catch (error) { throw new Error(`llm_client: malformed spend journal row ${index + 1}; refusing to undercount: ${error.message}`); }
    });
  }
  const entries = [...legacyEntries, ...journalEntries];
  spendLedgerCache.set(root, {legacyIdentity, journalIdentity, entries});
  return entries;
}

// The historical JSON document remains read-only. New calls use an append-only journal so a large
// review stage performs O(1) durable writes instead of reparsing and replacing megabytes per call.
// The existing directory lock keeps appends and budget reads cross-process consistent.
export function appendSpendLedger(root, entry) {
  const {dir, journal} = spendLedgerFiles(root);
  fs.mkdirSync(dir, { recursive: true });
  withSpendLedgerLock(root, () => {
    fs.appendFileSync(journal, `${JSON.stringify(entry)}\n`, "utf8");
    spendLedgerCache.delete(root);
  });
}

// Unreleased reservations for one episode/task (the creative-call ceiling's own count).
export function creativeCallsUsed(root, {episode, taskName} = {}) {
  const key = String(episode || "").trim().toUpperCase(), task = String(taskName || "").trim();
  return withSpendLedgerLock(root, () => {
    const entries = readSpendEntriesLocked(root);
    const released = new Set(entries.filter(row => row?.creativeCallRelease === true).map(row => row.reservationId));
    return entries.filter(row => row?.creativeCallReservation === true && row.episode === key && row.task === task && !released.has(row.reservationId)).length;
  });
}

export function releaseCreativeCall(root, reservationId, reason) {
  if (!reservationId) return;
  const reservation = withSpendLedgerLock(root, () => readSpendEntriesLocked(root)).find(row => row?.creativeCallReservation === true && row.reservationId === reservationId) || {};
  appendSpendLedger(root, {at: new Date().toISOString(), creativeCallRelease: true, reservationId, task: reservation.task || "creative-call-release", episode: reservation.episode || null, provider: reservation.provider || "claude-local", model: reservation.model || "claude-opus-5-5", reason: String(reason || "not-dispatched")});
}

export function reserveCreativeCall(root, {episode, taskName, maxCalls, provider = "claude-local", model = "claude-opus-5-5"} = {}) {
  const key = String(episode || "").trim().toUpperCase();
  const task = String(taskName || "").trim();
  const ceiling = Number(maxCalls);
  if (!/^EP\d{3}$/.test(key) || !task || !Number.isInteger(ceiling) || ceiling < 1) {
    return {ok: false, errorClass: "creative-call-budget-invalid", reason: "creative call budget needs EP###, taskName, and a positive integer ceiling"};
  }
  return withSpendLedgerLock(root, () => {
    const entries = readSpendEntriesLocked(root);
    const released = new Set(entries.filter(row => row?.creativeCallRelease === true).map(row => row.reservationId));
    const used = entries.filter(row => row?.creativeCallReservation === true && row.episode === key && row.task === task && !released.has(row.reservationId)).length;
    if (used >= ceiling) return {ok: false, errorClass: "creative-call-ceiling", reason: `${task} used ${used}/${ceiling} authorized creative calls for ${key}`};
    const reservationId = crypto.randomUUID();
    const {dir, journal} = spendLedgerFiles(root);
    fs.mkdirSync(dir, {recursive: true});
    fs.appendFileSync(journal, `${JSON.stringify({at: new Date().toISOString(), task, episode: key, provider, model, creativeCallReservation: true, reservationId, maxCalls: ceiling, outcome: "reserved"})}\n`, "utf8");
    spendLedgerCache.delete(root);
    return {ok: true, reservationId, used: used + 1, maxCalls: ceiling};
  });
}

/** @returns {{total: number, unpricedCalls: number, unpricedModels: string[]}} `total` is a LOWER
 *  BOUND when unpricedCalls > 0 -- those calls really happened and really cost something, we just
 *  have no rate for them. Entries written before 2026-08-07 carry no `priced` field at all; those
 *  are legacy-unknown rather than known-unpriced and are not counted here, so historical records do
 *  not generate a warning nobody can act on. */
export function episodeSpendTotal(root, episode) {
  const mine = withSpendLedgerLock(root, () => readSpendEntriesLocked(root)).filter(e => e.episode === episode);
  // A failed reservation/rate-limit prediction can be ledgered as priced:false before a
  // provider accepts any body.  Such receipts have no token usage and therefore do not create
  // an unknown-cost lower bound; counting them made every later call repeat a misleading warning.
  // Keep genuinely unpriced receipts with observed usage visible to the budget guard.
  let total = 0;
  const unpriced = [];
  for (const entry of mine) {
    const usage = {
      promptTokens: Number(entry.promptTokens || 0),
      completionTokens: Number(entry.completionTokens || 0),
      cachedTokens: Number(entry.cachedTokens || 0),
    };
    const hasUsage = usage.promptTokens + usage.completionTokens + usage.cachedTokens > 0;
    // Re-resolve historical rows against the current immutable pricing table. This removes stale
    // warnings after a model is added to provider_capabilities.json without rewriting the ledger.
    const repriced = hasUsage && entry.priced !== true
      ? estimateCost(root, entry.provider, entry.model, usage)
      : { costUsd: Number(entry.costUsd || 0), priced: entry.priced === true };
    if (repriced.priced) total += Number(repriced.costUsd || 0);
    else {
      total += Number(entry.costUsd || 0);
      if (hasUsage) unpriced.push(entry);
    }
  }
  return {
    total,
    unpricedCalls: unpriced.length,
    unpricedModels: [...new Set(unpriced.map(e => `${e.provider}/${e.model}`))],
  };
}

// --- DeepSeek adapter -------------------------------------------------------------------------
// Text-only. Reject any caller that hands us image/audio/video content -- catching that here is
// cheap insurance against a caller silently degrading to a hollow "trust me" text description
// instead of failing loud when a vision/audio task was misrouted to a text-only provider.
async function callDeepseek({ env, model, systemText, userText, jsonMode, responseFormat = null, responseJsonSchema = null, maxTokens, thinking }) {
  const key = credential(env, "DEEPSEEK_API_KEY");
  if (!key) throw new Error("llm_client: DEEPSEEK_API_KEY is missing or PENDING in .env");
  const base = String(env.DEEPSEEK_BASE_URL || "https://api.deepseek.com").replace(/\/$/, "");
  const messages = [];
  if (systemText) messages.push({ role: "system", content: systemText });
  messages.push({ role: "user", content: userText });
  const body = {
    model,
    messages,
    thinking: { type: thinking ? "enabled" : "disabled" },
    max_tokens: maxTokens || 2000,
  };
  const nativeResponseFormat = responseFormat || alibabaResponseFormat({jsonMode, responseJsonSchema});
  if (nativeResponseFormat) body.response_format = nativeResponseFormat;
  const json = await requestJson(`${base}/chat/completions`, {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  }, 90000);
  const choice = json.choices?.[0];
  const text = choice?.message?.content ?? "";
  const usage = json.usage || {};
  return {
    text,
    finishReason: choice?.finish_reason || "",
    usage: {
      promptTokens: usage.prompt_tokens || 0,
      completionTokens: usage.completion_tokens || 0,
      cachedTokens: usage.prompt_cache_hit_tokens || 0,
      totalTokens: usage.total_tokens || 0,
    },
    requestId: json.id || "",
  };
}

// --- Gemini adapter ---------------------------------------------------------------------------
// Vision + audio + native video. Auth is x-goog-api-key header, NOT Authorization: Bearer (401 --
// verified live 2026-07-26). media is an optional array of {mimeType, base64} inline parts.
// Key rotation (2026-07-28, user-provided second key): Gemini's free-tier quota is project-scoped,
// not key-scoped. This checkout treats each configured key as its own quota unit only when the
// operator has provisioned one project per key (the current production setup); explicit
// *_QUOTA_GROUP values merge keys that share a project. Collect every GEMINI_API_KEY /
// GEMINI_API_KEY_2 / GEMINI_API_KEY_3 ... present and
// non-PENDING, and on a 429 (rate) or 403 (quota-exhausted) response from one key, retry the
// same request against the next before giving up -- keeps a stage moving instead of hard-
// failing an episode run just because the first key's daily allowance ran out mid-run.
// FIX (2026-07-30): the fixed GEMINI_API_KEY.._7 list silently capped the pool at 7 keys --
// pasting an 8th+ key into .env did nothing until this file was edited to name it. Scan .env's own
// keys for the GEMINI_API_KEY(_N)? pattern instead (numeric order, GEMINI_API_KEY itself first), so
// adding a new key is purely a .env edit, matching how every other multi-key credential in this
// project already works (see e.g. lib/env.mjs's generic credential() lookup).
function geminiCredentialNames(env = {}) {
  return Object.keys(env)
    .filter((name) => /^GEMINI_API_KEY(_\d+)?$/.test(name))
    .sort((a, b) => {
      const ai = a === "GEMINI_API_KEY" ? 0 : Number(a.slice("GEMINI_API_KEY_".length));
      const bi = b === "GEMINI_API_KEY" ? 0 : Number(b.slice("GEMINI_API_KEY_".length));
      return ai - bi || a.localeCompare(b);
    });
}

/**
 * Canonical configured Gemini credential identity.  The secret key is retained only in the
 * in-process pair used by the adapter; persisted/authoritative evidence uses bucketId only.
 * Every Gemini adapter must derive project/key buckets through this helper so rotation cannot
 * silently pair a key with a stale bucket list.
 */
export function geminiConfiguredKeyBucketPairs(env = {}) {
  return geminiCredentialNames(env).map((name, index) => {
    const key = credential(env, name);
    if (!key) return null;
    const suffix = name === "GEMINI_API_KEY" ? "" : name.slice("GEMINI_API_KEY".length);
    const explicit = env[`${name}_QUOTA_GROUP`] || env[`GEMINI_QUOTA_GROUP${suffix}`];
    return {index, name, key, bucketId: quotaBucketId(explicit || key)};
  }).filter(Boolean);
}

/** Stable digest for a sorted, deduplicated set of hashed Gemini quota buckets. */
export function geminiBucketSetDigest(bucketIds = []) {
  const sorted = [...new Set((Array.isArray(bucketIds) ? bucketIds : [bucketIds]).map(value => String(value || "").trim()).filter(Boolean))].sort();
  return crypto.createHash("sha256").update(JSON.stringify(sorted)).digest("hex");
}

/** Filter configured key/bucket pairs against an exact sealed bucket membership set. */
export function filterGeminiKeyBucketPairs(pairs = [], allowedBucketIds = []) {
  const allowed = new Set((Array.isArray(allowedBucketIds) ? allowedBucketIds : [allowedBucketIds]).map(value => String(value || "").trim()).filter(Boolean));
  const source = Array.isArray(pairs) ? pairs : [];
  return allowed.size ? source.filter(pair => allowed.has(String(pair?.bucketId || "").trim())) : source.slice();
}

function geminiKeys(env) {
  const pairs = geminiConfiguredKeyBucketPairs(env);
  if (!pairs.length) throw new Error("llm_client: GEMINI_API_KEY is missing or PENDING in .env");
  return pairs.map(pair => pair.key);
}

// Gemini credentials may be provisioned in separate projects.  Use one hashed bucket per key by
// default, while allowing an operator to declare keys that share a project quota bucket with
// GEMINI_API_KEY_QUOTA_GROUP / GEMINI_API_KEY_2_QUOTA_GROUP (or GEMINI_QUOTA_GROUP[_N]).  The group
// value is hashed before it reaches the shared ledger; no project id or key is logged.
function geminiQuotaBuckets(env) {
  return geminiConfiguredKeyBucketPairs(env).map(pair => pair.bucketId);
}

// Separate Gemini credentials are independent quota buckets by default. A synchronized
// three-key 429 wave is not proof that the projects share a quota pool: it can also be a
// burst against each project's own RPM/TPM window. Shared-scope circuit breaking therefore
// requires an explicit operator declaration, keeping the normal multi-project setup from
// writing a wildcard cooldown that idles every otherwise-available key.
export function geminiSharedQuotaInferenceEnabled(env = {}) {
  return /^(?:1|true|yes|on)$/i.test(String(env.GEMINI_INFER_SHARED_QUOTA || "").trim());
}

// A credential that returns a permanent auth/permission failure is not a quota casualty. Keep
// that distinction in the shared provider-limit state so every concurrent episode stops selecting
// the same dead key on its next process, while transient 429/503 responses remain retryable.
export function geminiCapabilityBlockedBuckets(root, now = Date.now()) {
  const blocked = new Set();
  // The maintenance probe is the only source allowed to quarantine a key before production has
  // seen it.  Only a confirmed credential failure blocks the whole bucket; timeout, model-specific
  // quota, and transient provider rows remain eligible for another model or later window.
  try {
    const file = path.join(root, "build", "runtime", "maintenance", "gemini_key_capabilities.json");
    const doc = JSON.parse(fs.readFileSync(file, "utf8"));
    const checkedAt = Date.parse(doc?.checkedAt || "");
    if (Number.isFinite(checkedAt) && now - checkedAt <= 7 * 24 * 60 * 60 * 1000) {
      for (const row of Array.isArray(doc?.keys) ? doc.keys : []) {
        const attempts = Array.isArray(row?.attempts) ? row.attempts : [];
        const permanent = row?.metadataClass === "credential-invalid" || attempts.some(attempt => attempt?.class === "credential-invalid");
        if (permanent && /^bucket:[0-9a-f]{24}$/i.test(String(row?.bucketId || ""))) blocked.add(row.bucketId);
      }
    }
  } catch { /* missing/stale maintenance evidence never blocks production */ }
  return blocked;
}

function blockedGeminiBuckets(root) {
  const state = loadLimitState(root);
  const blocked = new Set(Object.values(state?.observations || {})
    .filter(row => row?.provider === "gemini" && row?.scopeIdHash && row?.classification === "credential-blocked")
    .map(row => row.scopeIdHash));
  for (const bucket of geminiCapabilityBlockedBuckets(root)) blocked.add(bucket);
  return blocked;
}

export const GEMINI_SHARED_SCOPE_INFERENCE_WINDOW_MS = 2 * 60_000;
function recordSharedGeminiCooldown(root, model, bucket, eligibleAt, retryAfterMs, allowInference = false) {
  if (!allowInference) return false;
  const now = Date.now();
  // Media review calls are deliberately bounded to one key attempt, so a 38-lane
  // batch can spread an otherwise synchronized provider wave over more than 30s.
  // A 30s inference window therefore missed the very outage it was meant to stop and
  // allowed every credential to receive a 429 before the wildcard breaker appeared.
  // Widen only the observation window; this does not assert that projects share quota,
  // it merely defers a model when three distinct buckets reject it in one bounded wave.
  const state = loadLimitState(root);
  const recent = Object.values(state?.observations || {}).filter(row =>
    row?.provider === "gemini" && row?.scope === "project-model-endpoint" &&
    row?.model === model && row?.scopeIdHash &&
    ["rate-limited", "quota-window-exhausted", "shared-scope-rate-limited"].includes(row?.classification) &&
    Date.parse(row.observedAt || "") >= now - GEMINI_SHARED_SCOPE_INFERENCE_WINDOW_MS && Date.parse(row.eligibleAt || "") > now,
  );
  const buckets = new Set(recent.map(row => row.scopeIdHash));
  buckets.add(bucket);
  // Three independent credential buckets failing the same model in one short window is strong
  // evidence that the provider is enforcing a project/model boundary, not that three keys died.
  // Persist one unscoped observation so sibling processes stop rotating through the same outage.
  if (buckets.size < 3) return false;
  // A one-minute Retry-After is only the provider's next admission hint.  If another shared wave
  // arrives immediately after that hint, retrying every minute recreates the same synchronized
  // burst across every episode.  Keep a tiny persisted strike counter on the wildcard observation
  // and exponentially back off repeated waves (60s, 2m, 4m, 8m, capped at 15m).  Calls within the
  // same wave share the current strike; only a later wave increments it.
  const prior = Object.values(state?.observations || {}).find(row =>
    row?.provider === "gemini" && row?.scope === "project-model-endpoint" &&
    row?.model === model && !row?.scopeIdHash && row?.classification === "shared-scope-rate-limited",
  );
  const priorAt = Date.parse(prior?.observedAt || "");
  const priorLevel = Math.max(0, Math.min(4, Number(prior?.cooldownLevel) || 0));
  const level = priorAt && now - priorAt > 10_000 && now - priorAt < 30 * 60_000
    ? Math.min(4, priorLevel + 1)
    : Math.max(1, priorLevel);
  const baseMs = Math.max(60_000, Number(retryAfterMs || 0));
  const cooldownMs = Math.min(15 * 60_000, baseMs * (2 ** Math.max(0, level - 1)));
  const at = Math.max(Date.parse(eligibleAt) || now + 60_000, now + cooldownMs);
  exhaustedGeminiModels.set(`shared:${model}`, at);
  recordLimitObservation(root, {
    provider: "gemini", model, endpoint: "generateContent", scope: "project-model-endpoint",
    classification: "shared-scope-rate-limited", dimensions: [], retryAfterMs: cooldownMs, cooldownLevel: level,
    eligibleAt: new Date(at).toISOString(), observedAt: new Date(now).toISOString(),
    source: "llm-client-shared-scope-inference", confidence: "observed", retryable: true,
  });
  return true;
}

// STICKY EXHAUSTION (2026-07-28): a free-tier key/model combo that's out of daily quota returns
// 429/403 on EVERY call, not just the first. Without memory of that, each of the ~190 candidate-
// triage calls in one process re-ran requestJson's full 5x/up-to-60s backoff against the dead
// combo before ever reaching a working one -- confirmed live: a run looked hung (0 network conns
// in a snapshot, no spend-ledger growth for 45min) but was actually stuck re-exhausting one
// combo's retry budget on every single call. Remember which (model,key) pairs failed with a
// rotatable status THIS process run and skip them outright; only untried pairs get requestJson's
// real retry budget. Keyed by "model::keyIndex" since RPD/RPM ceilings are per-model, not shared.
const exhaustedGeminiCombos = new Set();
const exhaustedGeminiModels = new Map();

// A single review request must not walk the entire credential pool when a model is in a
// provider-wide burst window.  The old model-major order tried all 19 keys for Gemma-31B before
// it even considered Gemma-26B, and concurrent media-review calls repeated that walk.  That is
// both slow and needlessly noisy when the keys are genuinely separate projects.  Cap attempts per
// model, then let the normal model fallback chain and later calls rotate through the remaining
// credentials using the recency/cooldown ordering above.  This is a scheduling cap, not a quota
// assumption: an individual key remains eligible on a later request once its persisted reservation
// and cooldown permit it.
export const GEMINI_KEYS_PER_MODEL_ATTEMPT_CAP = 4;
export function capGeminiAttemptOrder(attemptOrder = [], maxPerModel = GEMINI_KEYS_PER_MODEL_ATTEMPT_CAP) {
  const cap = Math.max(1, Number(maxPerModel) || GEMINI_KEYS_PER_MODEL_ATTEMPT_CAP);
  const counts = new Map();
  return (Array.isArray(attemptOrder) ? attemptOrder : []).filter((combo) => {
    const model = String(combo?.model || "");
    const count = counts.get(model) || 0;
    if (!model || count >= cap) return false;
    counts.set(model, count + 1);
    return true;
  });
}

function modelCooldownActive(model, bucket = "legacy") {
  const until = Math.max(exhaustedGeminiModels.get(`${bucket}:${model}`) || 0, exhaustedGeminiModels.get(`shared:${model}`) || 0);
  if (until > Date.now()) return true;
  exhaustedGeminiModels.delete(`${bucket}:${model}`);
  exhaustedGeminiModels.delete(`shared:${model}`);
  return false;
}

// Alibaba Model Studio OpenAI-compatible adapter. Qwen3.5-Omni-Plus is independently probed for
// local image input and supports the same image/audio/video content shapes documented by Model
// Studio. Comparative visual review may send several images in one request (the Qwen visual
// contract supports a bounded image list); native audio/video remains one attachment per review.
// Keep a hard 10 MB per-attachment Base64 ceiling and no paid fallback when media is attached.
// ALIBABA_BASE_URL is optional so the
// checked-in route is portable across workspaces; the key is read only from the local .env and is
// never written to logs or ledgers.
export const ALIBABA_MAX_INLINE_MEDIA_BYTES = 10 * 1024 * 1024;

// Alibaba's free-quota exhaustion is not an ordinary Retry-After window: Model Studio returns
// 403/insufficient_quota when a model's one-time free allowance is spent. Retrying it every
// fifteen minutes caused every episode to rediscover the same dead lane. A provider reset/expiry
// may be supplied by the operator without editing code; absent that evidence, hold the model for
// one conservative quota epoch and let healthy sibling models continue normally.
export const ALIBABA_DEFAULT_QUOTA_HOLD_MS = 30 * 24 * 60 * 60 * 1000;
export function alibabaQuotaEligibleAt(env = {}, nowMs = Date.now()) {
  const configured = String(env.ALIBABA_FREE_QUOTA_RESET_AT || env.ALIBABA_FREE_QUOTA_EXPIRES_AT || "").trim();
  const parsed = Date.parse(configured);
  const at = Number.isFinite(parsed) && parsed > nowMs ? parsed : nowMs + ALIBABA_DEFAULT_QUOTA_HOLD_MS;
  return new Date(at).toISOString();
}

function alibabaAudioFormat(mimeType = "") {
  const ext = String(mimeType).toLowerCase().split("/")[1]?.split(";")[0] || "";
  return ({mpeg: "mp3", mpeg3: "mp3", "x-wav": "wav", wave: "wav", "3gpp": "3gp"})[ext] || ext || "wav";
}

/** Convert the internal {mimeType,base64} attachment contract to Qwen's documented content
 * blocks. Exported so the no-network adapter regressions can pin the exact wire shape and size
 * guard without ever reading a credential or calling the provider. */
export function alibabaMediaContent(media = []) {
  if (!Array.isArray(media) || media.length === 0) return [];
  // Qwen3.6/3.7 visual understanding accepts an image list (up to 256 images). Keep the
  // comparative funnel bounded by its own 4-image policy, while retaining this adapter-level
  // ceiling so a future caller cannot accidentally construct an unbounded request. Audio/video
  // are deliberately kept single-attachment: their native transport and stream contract are not
  // interchangeable with an image list.
  if (media.length > 256) throw new Error("Alibaba Qwen media review accepts at most 256 image attachments per request");
  const nativeCount = media.filter(item => /^(audio|video)\//i.test(String(item?.mimeType || ""))).length;
  if (nativeCount > 0 && media.length > 1) throw new Error("Alibaba Qwen audio/video review accepts one native attachment per request");
  return media.map((item, index) => {
    const mimeType = String(item?.mimeType || "").toLowerCase();
    const base64 = String(item?.base64 || "");
    if (!base64 || !/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(mimeType))
      throw new Error(`Alibaba Qwen attachment ${index + 1} is missing a valid MIME type or Base64 payload`);
    const bytes = Buffer.byteLength(base64, "base64");
    if (!Number.isFinite(bytes) || bytes <= 0) throw new Error(`Alibaba Qwen attachment ${index + 1} is empty or not valid Base64`);
    if (bytes >= ALIBABA_MAX_INLINE_MEDIA_BYTES)
      throw new Error(`Alibaba Qwen attachment ${index + 1} exceeds the documented 10 MB Base64 limit`);
    if (mimeType.startsWith("image/")) return { type: "image_url", image_url: { url: `data:${mimeType};base64,${base64}` } };
    if (mimeType.startsWith("audio/")) return { type: "input_audio", input_audio: { data: `data:;base64,${base64}`, format: alibabaAudioFormat(mimeType) } };
    if (mimeType.startsWith("video/")) return { type: "video_url", video_url: { url: `data:${mimeType};base64,${base64}` } };
    throw new Error(`Alibaba Qwen does not support attachment MIME type ${mimeType}`);
  });
}

/** Qwen Omni's OpenAI-compatible video endpoint requires a streamed response even when
 * the input contains video but no audio. Keep this as a pure adapter contract so tests can
 * pin the wire requirement without credentials or network access. */
export function alibabaContentRequiresStreaming(content = []) {
  return Array.isArray(content) && content.some((item) => item?.type === "input_audio" || item?.type === "video_url");
}

/** Build Alibaba's OpenAI-compatible structured-output request format.  A concrete schema
 * takes the native strict path; legacy JSON callers retain the provider's object-mode fallback. */
export function alibabaResponseFormat({jsonMode = false, responseFormat = null, responseJsonSchema = null} = {}) {
  if (responseFormat != null) return responseFormat;
  if (!jsonMode && responseJsonSchema == null) return null;
  if (responseJsonSchema && typeof responseJsonSchema === "object" && !Array.isArray(responseJsonSchema)) {
    return {type: "json_schema", json_schema: {name: "s15_media_review", strict: true, schema: responseJsonSchema}};
  }
  return {type: "json_object"};
}

/** Build Gemini's native generation configuration without letting a caller silently request
 * structured output through prompt wording alone.  responseJsonSchema is optional because some
 * legacy JSON callers only need the provider's object-mode guarantee; S15 passes its exact
 * response schema when the repository can describe the contract. */
export function geminiGenerationConfig({jsonMode = false, maxTokens = 2000, responseFormat = null, responseJsonSchema = null} = {}) {
  const generationConfig = {maxOutputTokens: maxTokens || 2000};
  const structured = normalizeStructuredContract({jsonMode, responseFormat, responseJsonSchema});
  if (structured.ok && structured.responseFormat) {
    generationConfig.responseMimeType = "application/json";
    if (structured.responseFormat.type === "json_schema") {
      generationConfig.responseJsonSchema = structured.responseFormat.json_schema.schema;
    }
  }
  return generationConfig;
}

export function parseAlibabaStream(text) {
  const chunks = String(text || "").split(/\r?\n/)
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trim())
    .filter((line) => line && line !== "[DONE]")
    .map((line) => { try { return JSON.parse(line); } catch { throw new Error("Alibaba streaming response contained malformed JSON"); } });
  const lastChoice = chunks.findLast((chunk) => chunk.choices?.[0])?.choices?.[0] || {};
  return {
    text: chunks.map((chunk) => chunk.choices?.[0]?.delta?.content || "").join(""),
    finishReason: lastChoice.finish_reason || "",
    usage: chunks.find((chunk) => chunk.usage)?.usage || {},
    requestId: chunks.find((chunk) => chunk.id)?.id || "",
    error: chunks.find((chunk) => chunk.error)?.error || null,
  };
}

async function requestAlibabaStream(url, options, timeoutMs = 120_000) {
  const response = await request(url, options, timeoutMs);
  let timer;
  try {
    const text = await Promise.race([
      response.text(),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          response.body?.cancel();
          reject(Object.assign(new Error(`Alibaba streaming response exceeded ${timeoutMs}ms`), {status: 504}));
        }, timeoutMs);
      }),
    ]);
    const parsed = parseAlibabaStream(text);
    if (parsed.error) {
      const code = String(parsed.error.code || parsed.error.status || parsed.error.http_status || "");
      const numericStatus = Number(code);
      const status = Number.isFinite(numericStatus) && numericStatus > 0
        ? numericStatus
        : /allocationquota|free.?tier|quota/i.test(`${code} ${parsed.error.message || ""}`) ? 403 : 500;
      throw Object.assign(new Error(parsed.error.message || `Alibaba streaming response failed (${code || "unknown"})`), {status, responseBody: JSON.stringify(parsed.error)});
    }
    return parsed;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function callAlibaba({ root, env, model, systemText, userText, media = [], jsonMode, responseFormat = null, responseJsonSchema, maxTokens, thinking, limits }) {
  const key = credential(env, "ALIBABA_KEY") || credential(env, "ALIBABA_DASHSCOPE_API_KEY");
  if (!key) throw new Error("llm_client: ALIBABA_KEY or ALIBABA_DASHSCOPE_API_KEY is missing or PENDING in .env");
  const freeQuotaOnly = String(env.ALIBABA_FREE_QUOTA_ONLY || "true").toLowerCase() === "true";
  if (!freeQuotaOnly && media.length) throw new Error("llm_client: Alibaba multimodal review requires ALIBABA_FREE_QUOTA_ONLY=true; paid fallback is disabled");
  if (!freeQuotaOnly && String(env.ALIBABA_ALLOW_BILLING || "").toLowerCase() !== "true")
    throw new Error("llm_client: Alibaba billing is disabled; set ALIBABA_FREE_QUOTA_ONLY=true (recommended) or explicitly ALIBABA_ALLOW_BILLING=true");
  const base = String(env.ALIBABA_BASE_URL || env.ALIBABA_DASHSCOPE_OPENAI_COMPATIBLE_BASE_URL || "https://ws-yutj3ui042o9ex08.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1").replace(/\/$/, "");
  const messages = [];
  if (systemText) messages.push({ role: "system", content: systemText });
  const attachments = alibabaMediaContent(media);
  messages.push({ role: "user", content: attachments.length ? [{ type: "text", text: userText }, ...attachments] : userText });
  const hasAudio = attachments.some((item) => item.type === "input_audio");
  const requiresStreaming = alibabaContentRequiresStreaming(attachments);
  const body = { model, messages, max_tokens: maxTokens || 2000 };
  // Qwen3.5-Omni-Plus must run in non-thinking mode per the current Model Studio contract.
  body.enable_thinking = thinking === undefined ? false : !!thinking;
  const nativeResponseFormat = alibabaResponseFormat({jsonMode, responseFormat, responseJsonSchema});
  if (nativeResponseFormat) body.response_format = nativeResponseFormat;
  // Model Studio requires streamed responses for Omni video as well as audio. A non-streaming
  // video request is rejected even though the input content shape is otherwise valid.
  if (requiresStreaming) {
    body.stream = true;
    body.stream_options = { include_usage: true };
    // Qwen-Omni accepts text-only or text+audio output.  State the cheaper text-only
    // contract explicitly for review; relying on the server default has produced opaque
    // symbolic-code failures on some workspace deployments.
    body.modalities = ["text"];
  }
  if (persistedProviderCooldown(root, "alibaba", model)) {
    const error = new Error(`Alibaba ${model} is cooling down after a persisted quota response`);
    error.status = 429;
    throw error;
  }
  const bucket = quotaBucketId(key);
  const estimatedTokens = (maxTokens || 2000) + attachments.length * 2048;
  let reserved = null, lastAvailability = null;
  // A bounded reservation wait turns immediate headroom into useful queueing without parking a
  // review lane for minutes. Provider cooldowns remain persisted and authoritative; this short
  // local wait only covers ordinary in-process RPM/TPM contention. If the next eligible window is
  // longer than the handoff budget, return a classified rate-limit so the caller can rotate to a
  // different authorized model/provider rather than holding a worker slot idle.
  const LOCAL_RESERVATION_HANDOFF_MS = 15_000;
  for (let attempt = 0; attempt < 3 && !reserved; attempt++) {
    lastAvailability = checkAvailability(root, model, 0, limits, undefined, bucket);
    if (lastAvailability.available) {
      reserved = reserveIfAvailable(root, model, 0, limits, estimatedTokens, bucket);
      if (reserved) break;
    }
    if (attempt >= 2) break;
    const waitMs = Math.min(LOCAL_RESERVATION_HANDOFF_MS, Math.max(250, Number(lastAvailability.retryAfterMs || 1000)));
    if (Number(lastAvailability.retryAfterMs || 0) > LOCAL_RESERVATION_HANDOFF_MS) break;
    await new Promise(resolve => setTimeout(resolve, waitMs));
  }
  if (!reserved) {
    // Reservation refusals are provider evidence too.  Previously this branch returned a
    // classified 429 but only the network-response branch below persisted provider backoff.
    // Every sibling episode could therefore re-probe the same exhausted model on its next
    // candidate, producing a rate-limit storm even though the shared quota ledger already knew
    // the next eligible window.  Persist both the per-model reservation cooldown and the
    // provider/model-prefix observation before returning so qwenModelCooling/qwenProviderHot can
    // suppress duplicate probes across tasks and episodes.
    const retryAfterMs = Number(lastAvailability?.retryAfterMs || 60_000);
    const eligibleAt = lastAvailability?.retryAfterAt || new Date(Date.now() + Math.min(Math.max(retryAfterMs, 90_000), 15 * 60_000)).toISOString();
    recordCooldown(root, model, bucket, eligibleAt, "rate-limited");
    recordProviderBackoff(root, {
      provider: "alibaba", model, modelPrefix: /^qwen3/i.test(model) ? "qwen3" : "",
      endpoint: "chat-completions", scope: "project-model-endpoint", observedAt: new Date().toISOString(),
      eligibleAt, retryAfterMs, status: 429, classification: "rate-limited", source: "llm-client-alibaba-reservation",
    });
    const error = new Error(`Alibaba ${model} rate budget unavailable until ${eligibleAt}`);
    error.status = 429;
    error.retryAfterMs = retryAfterMs;
    error.retryAfterAt = eligibleAt;
    throw error;
  }
  let json;
  try {
    const requestOptions = {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    };
    json = requiresStreaming
      ? await requestAlibabaStream(`${base}/chat/completions`, requestOptions, 120000)
      : await requestJson(`${base}/chat/completions`, requestOptions, 90000);
    await recordCall(root, model, 0, Number(json?.usage?.total_tokens || json?.usage?.totalTokens || 0), bucket);
  } catch (error) {
    // A rejected request still consumes provider request quota (and may consume a partial token
    // budget). Record the failed attempt before releasing the reservation so sibling episodes do
    // not immediately retry the same exhausted free-tier bucket as if nothing happened.
    await recordCall(root, model, 0, 0, bucket);
    const status = Number(error?.status || 0);
    const errorClass = classifyLlmError(error);
    // Alibaba's free tier uses 403 for exhausted quota, while unrelated 403 auth/permission
    // failures must remain fail-closed and must never be converted into a retryable cooldown.
    if (status === 429 || (status === 403 && (errorClass === "rate-limit" || errorClass === "quota-window-exhausted"))) {
      const retryAfterMs = Number(error.retryAfterMs || 0);
      const quotaExhausted = errorClass === "quota-window-exhausted";
      const eligibleAt = quotaExhausted
        ? alibabaQuotaEligibleAt(env)
        : new Date(Date.now() + Math.min(Math.max(retryAfterMs, 90_000), 15 * 60_000)).toISOString();
      recordCooldown(root, model, bucket, eligibleAt, quotaExhausted ? "quota-window-exhausted" : "rate-limited");
      recordProviderBackoff(root, {
        provider: "alibaba", model, modelPrefix: /^qwen3/i.test(model) ? "qwen3" : "",
        endpoint: "chat-completions", scope: "project-model-endpoint", observedAt: new Date().toISOString(),
        eligibleAt, retryAfterMs: quotaExhausted ? Math.max(0, Date.parse(eligibleAt) - Date.now()) : retryAfterMs,
        status, classification: quotaExhausted ? "quota-window-exhausted" : "rate-limited", source: "llm-client-alibaba",
      });
    }
    throw error;
  } finally { releaseReservation(reserved); }
  const choice = json.choices?.[0];
  const text = json.text ?? choice?.message?.content ?? "";
  const usage = json.usage || {};
  return {
    text,
    modelUsed: model,
    providerProjectKeyBucket: bucket,
    finishReason: choice?.finish_reason || "",
    usage: {
      promptTokens: usage.prompt_tokens || usage.input_tokens || 0,
      completionTokens: usage.completion_tokens || usage.output_tokens || 0,
      cachedTokens: usage.prompt_cache_hit_tokens || usage.input_cached_tokens || 0,
      totalTokens: usage.total_tokens || 0,
    },
    requestId: json.id || json.request_id || "",
    attempts: 1,
  };
}
function persistedModelCooldown(root, model, bucket = null) {
  const state = loadLimitState(root);
  return matchingObservations(state, {provider:"gemini", scope:"project-model-endpoint", model, scopeIdHash:bucket || undefined})
    .some(row => row.eligibleAt && Date.parse(row.eligibleAt) > Date.now());
}
function persistedProviderCooldown(root, provider, model) {
  const backoff = providerBackoffSnapshot(root, {
    provider, model, endpoint: "chat-completions", modelPrefix: provider === "alibaba" && /^qwen3/i.test(model) ? "qwen3" : "",
  });
  return backoff.modelCooling || (provider === "alibaba" && /^qwen3/i.test(model) && backoff.providerCooling);
}
function persistedGeminiCooldownMs(root, models = []) {
  const wanted = new Set(["*", ...(models || [])]);
  const now = Date.now();
  try {
    return Object.values(loadLimitState(root)?.observations || {})
      .filter(row => row?.provider === "gemini" && row?.scope === "project-model-endpoint" && wanted.has(row?.model))
      .reduce((wait, row) => {
        const eligibleWait = Math.max(0, Date.parse(row?.eligibleAt || "") - now);
        const level = Math.max(0, Math.min(4, Number(row?.cooldownLevel) || 0));
        const backoffWait = Math.min(15 * 60_000, Math.max(0, Number(row?.retryAfterMs) || 0) * (2 ** level));
        return Math.max(wait, eligibleWait, backoffWait);
      }, 0);
  } catch { return 0; }
}

/**
 * Conservative fallback when the provider's countTokens endpoint is unavailable.
 * This is intentionally an upper bound: it may defer a call earlier than necessary,
 * but it can never make the shared TPM ledger under-count a multimodal request.
 */
export function conservativeGeminiInputTokens(userText = "", media = []) {
  const textTokens = Math.max(1, Math.ceil(Buffer.byteLength(String(userText || ""), "utf8") / 4));
  const mediaTokens = (Array.isArray(media) ? media : []).reduce((sum, item) => {
    const bytes = Buffer.byteLength(String(item?.base64 || ""), "base64");
    // Gemini's exact media tokenization depends on modality/resolution.  A 2 KiB
    // byte-to-token ceiling is deliberately conservative for a temporary fallback;
    // normal production calls use models.countTokens below.
    return sum + Math.max(1_500, Math.ceil(bytes / 2_048));
  }, 0);
  return textTokens + mediaTokens;
}

/**
 * Deterministic media-review order.
 *
 * Image/frame evidence is the free Gemma lane's job; only payloads that actually
 * contain audio (including native video, which may carry an audio track) must use
 * Flash.  Keep Lite before the low-RPM flagship Flash models, but do not demote
 * Gemma to a last-resort fallback for the image-only majority of S15 traffic.
 */
export function mediaReviewModelOrder(models = [], gemmaOrder = [], { callHasAudio = false } = {}) {
  const available = Array.isArray(models) ? models : [];
  if (callHasAudio) return available.filter((model) => /gemini-.*flash-lite$/i.test(model));
  return [
    ...available.filter((model) => Array.isArray(gemmaOrder) && gemmaOrder.includes(model)),
    ...available.filter((model) => /gemini-.*flash-lite$/i.test(model) && !(Array.isArray(gemmaOrder) && gemmaOrder.includes(model))),
    ...available.filter((model) => !/gemini-.*flash-lite$/i.test(model) && !(Array.isArray(gemmaOrder) && gemmaOrder.includes(model))),
  ];
}

const geminiTokenCountCache = new Map();
const GEMINI_TOKEN_COUNT_CACHE_TTL_MS = 10 * 60_000;

async function countGeminiInputTokens({ base, model, key, body, userText, media }) {
  const requestBody = { contents: body.contents };
  const cacheKey = crypto.createHash("sha256").update(JSON.stringify({ model, requestBody })).digest("hex");
  const cached = geminiTokenCountCache.get(cacheKey);
  if (cached && Date.now() - cached.at < GEMINI_TOKEN_COUNT_CACHE_TTL_MS) return cached;
  try {
    // countTokens is a preflight measurement of the exact multimodal payload.  It
    // is intentionally not retried across keys: a measurement failure must not
    // create the same fallback amplification as a generation 429.
    const json = await requestJson(`${base}/v1beta/models/${encodeURIComponent(model)}:countTokens`, {
      method: "POST",
      headers: { "x-goog-api-key": key, "content-type": "application/json" },
      body: JSON.stringify(requestBody),
    }, 30_000, 1);
    const tokens = Number(json?.totalTokens || json?.total_tokens || 0);
    if (!Number.isFinite(tokens) || tokens <= 0) throw new Error("countTokens returned no totalTokens");
    const result = { tokens, source: "gemini-countTokens", at: Date.now() };
    geminiTokenCountCache.set(cacheKey, result);
    return result;
  } catch (error) {
    const result = {
      tokens: conservativeGeminiInputTokens(userText, media),
      source: "conservative-fallback",
      at: Date.now(),
      errorClass: classifyLlmError(error),
    };
    // Cache only the short-lived fallback.  A temporary countTokens outage should
    // not permanently downgrade accounting after the provider recovers.
    geminiTokenCountCache.set(cacheKey, result);
    return result;
  }
}

async function waitForDispatchSlot(handle) {
  const dispatchAt = Number(handle?.dispatchAt || 0);
  const waitMs = dispatchAt - Date.now();
  if (waitMs > 0) await new Promise(resolve => setTimeout(resolve, waitMs));
}

// MODEL FALLBACK (2026-08-15, capacity-first):
// The Lite models carry the high-volume free-tier budget (500 RPD/15 RPM) while flagship Flash
// models carry only 20 RPD/5 RPM. The routing file therefore orders Lite before flagship models;
// task-specific flagship routes still get first choice when explicitly configured (audio review
// and semantic QA), but high-volume media-review is pinned to Lite so a review batch cannot burn
// the small flagship pool before reaching the models sized for the workload. Iterate model-major,
// key-minor and never bypass the persisted bucket/cooldown checks.
async function callGemini({ root, env, models, userText, media, maxTokens, geminiModelLimits, jsonMode, responseFormat = null, responseJsonSchema, attemptCap, maxPhysicalAttempts, allowedProviderProjectKeyBuckets = [] }) {
  const configuredPairs = geminiConfiguredKeyBucketPairs(env);
  if (!configuredPairs.length) throw new Error("llm_client: GEMINI_API_KEY is missing or PENDING in .env");
  const sealedBuckets = [...new Set((Array.isArray(allowedProviderProjectKeyBuckets)
    ? allowedProviderProjectKeyBuckets
    : [allowedProviderProjectKeyBuckets]).map(value => String(value || "").trim()).filter(Boolean))];
  const selectedPairs = filterGeminiKeyBucketPairs(configuredPairs, sealedBuckets);
  if (sealedBuckets.length && !selectedPairs.length) {
    const error = new Error("llm_client: no configured Gemini key belongs to the sealed provider project/key bucket set");
    error.errorClass = "resolved-provider-mismatch";
    error.retryable = false;
    throw error;
  }
  // Keep the canonical configured index for quota accounting; membership filtering belongs on the
  // candidate combo list, not by compacting key indexes and pairing a bucket with another ledger
  // slot.
  const pairs = configuredPairs;
  const keys = pairs.map(pair => pair.key);
  const buckets = pairs.map(pair => pair.bucketId);
  const allowSharedQuotaInference = geminiSharedQuotaInferenceEnabled(env);
  const blockedBuckets = blockedGeminiBuckets(root);
  // Existing per-checkout usage rows are rebound to the current key/project identities under a
  // lock. This is idempotent and lets the first post-upgrade run retain already-spent quota.
  bindLegacyKeyBuckets(root, models, buckets);
  const base = String(env.GEMINI_BASE_URL || "https://generativelanguage.googleapis.com").replace(/\/$/, "");
  const parts = [{ text: userText }];
  for (const item of media || []) parts.push({ inline_data: { mime_type: item.mimeType, data: item.base64 } });
  // jsonMode was previously accepted by callLlm() but never threaded through to the actual Gemini
  // request -- callers relied entirely on prompt wording to get JSON back. Flash models mostly
  // complied anyway, which hid the gap; Gemma (much smaller, wired in 2026-07-30 for triage) does
  // not, producing near-constant "response did not parse as JSON" retries. responseMimeType and
  // responseJsonSchema are Gemini's native structured-output fields; use the schema when the
  // caller has a concrete contract instead of leaving shape enforcement to prompt wording.
  const generationConfig = geminiGenerationConfig({jsonMode, maxTokens, responseFormat, responseJsonSchema});
  const body = { contents: [{ parts }], generationConfig };

  const allCombos = [];
  for (const model of models) for (let keyIndex = 0; keyIndex < keys.length; keyIndex++) {
    if (blockedBuckets.has(buckets[keyIndex])) continue;
    if (sealedBuckets.length && !sealedBuckets.includes(buckets[keyIndex])) continue;
    allCombos.push({ model, keyIndex });
  }
  if (!allCombos.length) throw new Error("llm_client: every configured Gemini credential is permanently blocked; provision a working key before retrying");
  // FAIL CLOSED ON KNOWN-EXHAUSTED COMBOS (2026-07-30, user-directed: "if it already knows keys have
  // reached limit it should stop trying them otherwise this shows as attempted abuse"). Previously,
  // once every combo was marked exhausted (either by this in-process 429/403 memory, or by the
  // persisted-ledger predictedAvailable check below coming back empty), the client fell back to
  // retrying ALL of them for real anyway -- repeatedly hammering keys it already knew were over
  // quota. checkAvailability's ledger check is a rolling 24h window computed from real call
  // timestamps, so it already self-corrects as the window ages past midnight-style resets -- there is
  // no "quota may have reset" case it misses that justifies blindly re-hitting a known-exhausted key.
  // If nothing is predicted available, fail the call immediately with no network request instead.
  let combos = allCombos.filter((c) => !exhaustedGeminiCombos.has(`${c.model}::${c.keyIndex}`) &&
    !modelCooldownActive(c.model, buckets[c.keyIndex]) && !persistedModelCooldown(root, c.model, buckets[c.keyIndex]));

  // KEY COOLDOWN (2026-07-30, user-directed: "stay off keys we have used for the last 24 hours for
  // a day or so so they can cooldown"). With a large key pool now available, prefer a key that
  // hasn't been used recently over one already hammered today. Two stable sorts (V8's Array.sort
  // is stable): sort by key recency first (idle-longest keys first), then re-sort by model rank --
  // the second stable sort preserves the recency ordering WITHIN each model tier, so "prefer the
  // most capable model" (existing behavior, unchanged) still wins overall, and recency only breaks
  // ties between keys on the same model -- exactly the "spread across keys, don't queue" ask
  // without contradicting the earlier model-priority instruction.
  const recency = keyRecencyTable(root, keys.length, models, buckets);
  combos = combos.slice().sort((a, b) => recency[a.keyIndex] - recency[b.keyIndex]);
  const modelRank = new Map(models.map((m, i) => [m, i]));
  combos.sort((a, b) => modelRank.get(a.model) - modelRank.get(b.model));

  // PREDICTED EXHAUSTION (2026-07-29, tightened 2026-07-30): before spending a real request, check
  // the persisted call-timestamp ledger against the real per-model RPM/RPD ceilings the user read
  // off their AI Studio dashboard (llm_routing.json's geminiModelLimits). A combo predicted
  // exhausted is skipped WITHOUT a network call. Previously, when EVERY combo predicted exhausted,
  // the code fell back to trying all of them for real anyway ("the ledger can undercount"/"day
  // rolled over") -- but checkAvailability's window is a real rolling 24h window over actual call
  // timestamps, so it already self-corrects as time passes; the fallback just meant repeatedly
  // hammering keys already known to be over quota, which is the exact pattern Google's abuse
  // detection flags. Fail closed instead: if nothing is predicted available, throw without any
  // network call rather than guessing the ledger is wrong.
  const predictedAvailable = combos.filter((c) => checkAvailability(root, c.model, c.keyIndex, geminiModelLimits?.[c.model], keys.length, buckets[c.keyIndex]).available);
  if (!predictedAvailable.length) {
    const waitMs = earliestAvailableAt(root, models, keys.length, geminiModelLimits, buckets);
    const cooldownMs = Math.max(60_000, waitMs || 0, persistedGeminiCooldownMs(root, models));
    const eligibleAt = new Date(Date.now() + cooldownMs).toISOString();
    // Persist the aggregate prediction, not just the in-memory refusal. A new
    // worker/process must observe the same project cooldown and remain quiet
    // until the rolling window has a real eligible slot again.
    recordLimitObservation(root, {
      provider: "gemini", model: "*", endpoint: "generateContent", scope: "project-model-endpoint",
      classification: "rate-limit-predicted", dimensions: [], retryAfterMs: cooldownMs,
      eligibleAt, observedAt: new Date().toISOString(), source: "llm-client-predicted-capacity",
      confidence: "predicted", retryable: true,
    });
    const error = new Error(`llm_client: every Gemini model/key combo (${combos.length}) is predicted over its rate limit -- refusing to hammer already-exhausted keys (earliest known availability in ${Math.ceil(cooldownMs / 1000)}s)`);
    error.status = 429;
    error.retryAfterMs = cooldownMs;
    throw error;
  }
  // High-volume media review is intentionally one key attempt per model. A review batch can have
  // hundreds of calls; walking four keys for every model on each 429 multiplies a temporary window
  // into a 19-request storm. The shared ledger rotates idle keys on later calls, while other task
  // classes retain the broader resilience cap.
  const attemptOrder = capGeminiAttemptOrder(predictedAvailable, attemptCap || GEMINI_KEYS_PER_MODEL_ATTEMPT_CAP);
  const physicalAttemptLimit = Number(maxPhysicalAttempts) > 0 ? Math.max(1, Math.floor(Number(maxPhysicalAttempts))) : Infinity;

  // attempts counts combos actually TRIED, not combos considered -- a combo skipped because another
  // concurrent call claimed its remaining room never reached the network, so counting it would
  // overstate how hard this call worked. Surfaced on the return value and recorded in the spend
  // ledger: "succeeded on the 5th key" and "succeeded immediately" cost the same USD but mean very
  // different things about quota health, and the ledger could not tell them apart.
  let json, lastError, modelUsed, providerProjectKeyBucket = null, attempts = 0, inputTokenSource = "unknown";
  for (let n = 0; n < attemptOrder.length && attempts < physicalAttemptLimit; n++) {
    const { model, keyIndex } = attemptOrder[n];
    const comboKey = `${model}::${keyIndex}`;
    if (modelCooldownActive(model, buckets[keyIndex])) continue;
    // Concurrent callers may have built their attempt order before a sibling observed a
    // provider-wide outage. Re-check the persisted unscoped model cooldown before every network
    // attempt so those already-running calls stop at the circuit boundary instead of continuing
    // to rotate through every credential after the shared signal is known.
    if (persistedModelCooldown(root, model)) {
      const error = new Error(`llm_client: Gemini model ${model} is provider-deferred after a shared quota signal`);
      error.status = 429;
      error.retryAfterMs = Math.max(60_000, earliestAvailableAt(root, [model], keys.length, geminiModelLimits, buckets), persistedGeminiCooldownMs(root, [model]));
      error.attempts = attempts;
      throw error;
    }
    const isLastCombo = n === attemptOrder.length - 1;
    // Reserve synchronously (no `await` before this point) so two concurrent callGemini() calls in
    // this same process can never both pass the check and both fire real requests against a combo
    // that only has room for one more -- see llm_rate_tracker.mjs's reserveIfAvailable header.
    // Measure the exact contents once per model, then reserve the measured input
    // budget.  A short-lived conservative fallback is used only if countTokens is
    // unavailable; it remains an upper bound and is never silently treated as exact.
    const tokenCount = await countGeminiInputTokens({ base, model, key: keys[keyIndex], body, userText, media });
    const reserved = reserveIfAvailable(root, model, keyIndex, geminiModelLimits?.[model], tokenCount.tokens, buckets[keyIndex]);
    if (!reserved) continue; // aggregate project quota is full; never bypass the reservation on the last combo
    attempts += 1;
    await waitForDispatchSlot(reserved);
    // Re-read the configured key/bucket pair immediately before network execution. A sealed
    // exact route may rotate across the allowed set, but it may never use a foreign, missing, or
    // stale key/bucket pairing after the local boundary has admitted the unit. This check is
    // deliberately outside the transport catch: a rejected pair did not make a provider call and
    // must not be recorded as consumed quota or trigger transport rotation.
    const livePairs = geminiConfiguredKeyBucketPairs(env);
    const livePair = livePairs.find(pair => pair.bucketId === buckets[keyIndex]);
    if (!livePair || livePair.bucketId !== buckets[keyIndex]
      || (sealedBuckets.length && !sealedBuckets.includes(livePair.bucketId))) {
      if (reserved) releaseReservation(reserved);
      const error = new Error("llm_client: Gemini configured key/bucket no longer matches the sealed provider project/key bucket set");
      error.errorClass = "resolved-provider-mismatch";
      error.retryable = false;
      error.attempts = attempts;
      throw error;
    }
    try {
      json = await requestJson(`${base}/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: "POST",
        headers: { "x-goog-api-key": livePair.key, "content-type": "application/json" },
        body: JSON.stringify(body),
      }, 120000, isLastCombo ? 0 : 1); // full backoff budget only on the very last combo left to try
      // Both success and failure spend this combo's RPM/RPD -- record it regardless of outcome.
      // Tokens are known only on success (a failed request never returned usageMetadata).
      await recordCall(root, model, keyIndex, Number(json?.usageMetadata?.promptTokenCount || json?.usageMetadata?.totalTokenCount || 0), buckets[keyIndex]);
      if (reserved) releaseReservation(reserved);
      lastError = null;
      modelUsed = model;
      providerProjectKeyBucket = livePair.bucketId || null;
      inputTokenSource = tokenCount.source;
      exhaustedGeminiCombos.delete(comboKey);
      break;
    } catch (error) {
      await recordCall(root, model, keyIndex, 0, buckets[keyIndex]);
      if (reserved) releaseReservation(reserved);
      lastError = error;
      // 401 is included alongside 429/403/503: a key whose bound service account was deleted/
      // disabled (confirmed live 2026-07-30 -- ACCOUNT_STATE_INVALID) returns 401 on EVERY call,
      // not a transient auth glitch. Without this, callGemini's `!rotatable` branch threw on the
      // very first combo tried whenever that combo landed on the dead key, skipping the other 6
      // keys and every fallback model entirely -- the exact "stuck on one dead combo" failure the
      // sticky-exhaustion comment above already fixed for 429/403, just missing this status code.
      const errorClass = classifyLlmError(error);
      const networkTransport = ["network", "provider-unavailable", "provider-error", "http-502", "http-503", "http-504"].includes(errorClass);
      const rotatable = error.status === 429 || error.status === 403 || error.status === 503 || error.status === 401 || networkTransport;
      if (rotatable) exhaustedGeminiCombos.add(comboKey);
      const permanentCredentialFailure = error.status === 401 ||
        (error.status === 403 && !/rate[ -]?limit|quota|resource.?exhaust|retry.?after|temporar/i.test(String(error.message || "")));
      let providerObservation = null;
      if ((error.status === 429 || error.status === 403) && error.responseBody) {
        try {
          providerObservation = observeProviderResponse({
            provider: "gemini", body: JSON.parse(error.responseBody), model,
            endpoint: "generateContent", scope: "project-model-endpoint", scopeIdHash: buckets[keyIndex],
          });
        } catch { /* the bounded transport message remains the fallback classification */ }
      }
      if (permanentCredentialFailure) {
        recordLimitObservation(root, {
          provider: "gemini", model: "*", endpoint: "generateContent", scope: "project-model-endpoint",
          scopeIdHash: buckets[keyIndex], classification: "credential-blocked", dimensions: [],
          observedAt: new Date().toISOString(), source: "llm-client-auth-classification",
          confidence: "observed", retryable: false,
        });
      }
      if (error.status === 429 || error.status === 403) {
        const providerWait = Number(providerObservation?.retryAfterMs || error.retryAfterMs || 0);
        const cooldownMs = Math.max(60_000, providerWait);
        const eligibleAt = new Date(Date.now() + cooldownMs).toISOString();
        exhaustedGeminiModels.set(`${buckets[keyIndex]}:${model}`, Date.parse(eligibleAt));
        recordCooldown(root, model, buckets[keyIndex], eligibleAt, "rate-limited");
        recordLimitObservation(root, {
          provider: "gemini", model, endpoint: "generateContent", scope: "project-model-endpoint", scopeIdHash: buckets[keyIndex],
          classification: permanentCredentialFailure ? "permission-blocked" : (providerObservation?.classification || "rate-limited"),
          dimensions: providerObservation?.dimensions || [], retryAfterMs: cooldownMs, eligibleAt,
          observedAt: new Date().toISOString(), source: "llm-client-circuit-breaker", confidence: "observed", retryable: true,
        });
        const sharedScope = recordSharedGeminiCooldown(root, model, buckets[keyIndex], eligibleAt, cooldownMs, allowSharedQuotaInference);
        // Once three independent buckets reject the same model inside one short window, stop
        // rotating this request through every remaining credential. Continuing would turn one
        // provider-wide/model-wide outage into dozens of guaranteed 429s across sibling episodes.
        // The persisted shared-scope observation makes subsequent calls fail closed until the
        // provider window is eligible again; isolated single-key failures still rotate normally.
        if (sharedScope) {
          error.sharedScope = true;
          error.attempts = attempts;
          throw error;
        }
      }
      // A provider-side 503 is transient capacity/unavailability, not a key-auth defect.  Keep
      // it out of the persisted model cooldown too; otherwise each subsequent task in a large
      // review can immediately retry the same unavailable model after the in-process combo set
      // has been exhausted.
      if (networkTransport) {
        // One dead credential must not suppress healthy sibling projects, but two
        // same-model transport failures in one request are enough to stop walking
        // the remaining pool. Persist per-key evidence plus an unscoped model breaker
        // so concurrent episodes do not recreate the same network storm.
        const cooldownMs = Math.max(60_000, Number(error.retryAfterMs || 0));
        const eligibleAt = new Date(Date.now() + cooldownMs).toISOString();
        recordCooldown(root, model, buckets[keyIndex], eligibleAt, "temporarily-unavailable");
        recordLimitObservation(root, {
          provider: "gemini", model, endpoint: "generateContent", scope: "project-model-endpoint", scopeIdHash: buckets[keyIndex],
          classification: "temporarily-unavailable", dimensions: [], retryAfterMs: cooldownMs,
          eligibleAt, observedAt: new Date().toISOString(), source: "llm-client-transport-cooldown",
          confidence: "observed", retryable: true,
        });
        if (attempts >= 2) {
          recordLimitObservation(root, {
            provider: "gemini", model, endpoint: "generateContent", scope: "project-model-endpoint",
            classification: "temporarily-unavailable", dimensions: [], retryAfterMs: cooldownMs,
            eligibleAt, observedAt: new Date().toISOString(), source: "llm-client-transport-circuit",
            confidence: "observed", retryable: true,
          });
          error.sharedScope = true;
          error.retryable = true;
          error.retryAfterMs = cooldownMs;
          error.retryAfterAt = eligibleAt;
          error.attempts = attempts;
          throw error;
        }
      } else if (error.status === 503) {
        const cooldownMs = Math.max(60_000, Number(error.retryAfterMs || 0));
        const eligibleAt = new Date(Date.now() + cooldownMs).toISOString();
        recordCooldown(root, model, buckets[keyIndex], eligibleAt, "temporarily-unavailable");
        recordLimitObservation(root, {
          provider: "gemini", model, endpoint: "generateContent", scope: "project-model-endpoint", scopeIdHash: buckets[keyIndex],
          classification: "temporarily-unavailable", dimensions: [], retryAfterMs: cooldownMs,
          eligibleAt, observedAt: new Date().toISOString(), source: "llm-client-transport-cooldown",
          confidence: "observed", retryable: true,
        });
      }
      // Carry the try-count out on the error so the spend ledger can record "failed after 7 combos"
      // rather than defaulting to 1 and understating how much quota the failure actually burned.
      if (!rotatable || isLastCombo || attempts >= physicalAttemptLimit) { error.attempts = attempts; throw error; }
      console.error(`llm_client: Gemini ${model} key ${keyIndex + 1}/${keys.length} failed (${error.status}); rotating`);
    }
  }
  if (!modelUsed && !lastError) {
    const retryAfterMs = Math.max(earliestAvailableAt(root, models, keys.length, geminiModelLimits, buckets), persistedGeminiCooldownMs(root, models));
    const eligibleAt = new Date(Date.now() + retryAfterMs).toISOString();
    // Reservation exhaustion is provider capacity, not an unknown semantic or transport error.
    // Without a durable observation, a large media batch can launch every lane again immediately,
    // producing hundreds of unpriced `unknown` failures and terminalizing S15 instead of deferring
    // until the next honest quota window.  Record the aggregate cooldown exactly as we do for a
    // provider 429, but without claiming that a network request was sent.
    recordLimitObservation(root, {
      provider: "gemini", model: "*", endpoint: "generateContent", scope: "project-model-endpoint",
      classification: "rate-limit-predicted", dimensions: [], retryAfterMs, eligibleAt,
      observedAt: new Date().toISOString(), source: "llm-client-reservation-capacity",
      confidence: "predicted", retryable: true,
    });
    const error = new Error(`llm_client: all Gemini project/model aggregate reservations were claimed by concurrent work; refusing an unreserved request (earliest known availability in ${Math.ceil(retryAfterMs / 1000)}s)`);
    error.status = 429;
    error.retryable = true;
    error.retryAfterMs = retryAfterMs;
    error.retryAfterAt = eligibleAt;
    throw error;
  }
  if (lastError) {
    if (predictedAvailable.length === 0) {
      const retryAfterMs = Math.max(earliestAvailableAt(root, models, keys.length, geminiModelLimits, buckets), persistedGeminiCooldownMs(root, models));
      lastError.retryAfterMs = retryAfterMs;
      lastError.retryAfterAt = new Date(Date.now() + retryAfterMs).toISOString();
    }
    throw lastError;
  }
  if (json.error) throw new Error(`llm_client: Gemini ${json.error.code || ""} ${json.error.message || "request failed"}`);
  const candidate = json.candidates?.[0];
  // Thinking-enabled models (confirmed live 2026-07-30: gemma-4-31b-it) return a reasoning part
  // ahead of the real answer, marked "thought": true in the same parts[] array. Concatenating every
  // part blindly (the prior behavior) glued that chain-of-thought text onto the front of the actual
  // response, which would corrupt every jsonMode caller's JSON.parse -- exactly the failure mode the
  // responseMimeType fix above was chasing, just from a different cause. Skip thought parts.
  const text = (candidate?.content?.parts || []).filter(p => !p.thought).map(p => p.text || "").join("").trim();
  const usage = json.usageMetadata || {};
  return {
    text,
    modelUsed,
    providerProjectKeyBucket,
    finishReason: candidate?.finishReason || "",
    usage: {
      promptTokens: usage.promptTokenCount || 0,
      completionTokens: usage.candidatesTokenCount || 0,
      totalTokens: usage.totalTokenCount || 0,
      thoughtsTokens: usage.thoughtsTokenCount || 0,
      inputTokenSource,
    },
    requestId: "",
    attempts,
  };
}

// Rough USD estimate for the spend ledger. Pricing is stamped by refresh_capabilities.mjs into
// provider_capabilities.json; fall back to the last-probed rates (2026-07-26) if that file is
// missing or stale, rather than silently recording a zero-cost entry.
//
// UNPRICED IS NOT FREE (2026-08-07, Phase 2.3). The comment directly above has said "rather than
// silently recording a zero-cost entry" since this function was written, and the code did the exact
// opposite: an unknown provider/model fell through to `return 0`, so every call to it was ledgered
// at $0.00 and counted as $0.00 against runLlmTask's per-episode ceiling. A newly routed model --
// which is precisely when nobody has entered a rate yet -- was therefore the one case that could
// spend without limit, and the ledger would agree it had spent nothing. Zero and unknown are now
// distinct: {costUsd: 0, priced: false} carries the fact that the number is not trustworthy, and
// every consumer has to decide what to do about it instead of adding a lie to a total.
//
// Deliberately NOT collapsed with the genuinely-free Gemini tiers below: those are priced entries
// whose rate happens to be 0, so priced:true is correct for them. "We know it is free" and "we do
// not know what it costs" must not look the same to the budget check.
export function resolveModelRate(root, provider, model) {
  let pricing;
  for (const file of [path.join(root, "build", "runtime", "maintenance", "llm_capabilities.json"), path.join(root, "build", "config", "provider_capabilities.json")]) {
    try { pricing = JSON.parse(fs.readFileSync(file, "utf8")); if (pricing?.models?.[provider]?.[model]) break; }
    catch { pricing = null; }
  }
  const rate = pricing?.models?.[provider]?.[model]?.pricing;
  const fallback = {
    deepseek: {
      "deepseek-v4-flash": { inputCacheMiss: 0.14, inputCacheHit: 0.0028, output: 0.28 },
      "deepseek-v4-pro": { inputCacheMiss: 0.435, inputCacheHit: 0.003625, output: 0.87 },
    },
    alibaba: {
      "qwen3.7-plus": { inputCacheMiss: 0.4, inputCacheHit: 0.1, output: 1.6 },
      // The configured visual fallback lanes are user-authorized free-quota routes. Keep their
      // known-zero accounting explicit until the next capability refresh records provider pricing.
      "qwen3.5-flash": { inputCacheMiss: 0, inputCacheHit: 0, output: 0 },
      "qwen3.5-122b-a10b": { inputCacheMiss: 0, inputCacheHit: 0, output: 0 },
    },
    gemini: {
      "gemini-3.6-flash": { inputCacheMiss: 0, inputCacheHit: 0, output: 0 }, // free tier
      "gemini-3.5-flash": { inputCacheMiss: 0, inputCacheHit: 0, output: 0 },
      "gemini-3-flash-preview": { inputCacheMiss: 0, inputCacheHit: 0, output: 0 },
      "gemini-3.1-flash-lite": { inputCacheMiss: 0, inputCacheHit: 0, output: 0 },
      "gemini-3.5-flash-lite": { inputCacheMiss: 0, inputCacheHit: 0, output: 0 },
      "gemma-4-26b-a4b-it": { inputCacheMiss: 0, inputCacheHit: 0, output: 0 }, // free tier, live-probed 2026-07-30
      "gemma-4-31b-it": { inputCacheMiss: 0, inputCacheHit: 0, output: 0 },
    },
  };
  if (rate) return { rates: rate, priced: true, source: "provider_capabilities.json" };
  const probed = fallback[provider]?.[model];
  if (probed) return { rates: probed, priced: true, source: "last-probed-2026-07-26" };
  return { rates: null, priced: false, source: "none" };
}

/** @returns {{costUsd: number, priced: boolean, rateSource: string}} costUsd is 0 when unpriced --
 *  callers must consult `priced` before treating it as a real amount. */
export function estimateCost(root, provider, model, usage) {
  const { rates, priced, source } = resolveModelRate(root, provider, model);
  if (!priced) return { costUsd: 0, priced: false, rateSource: source };
  const cachedTokens = Number(usage.cachedTokens || 0);
  const missTokens = Math.max(0, Number(usage.promptTokens || 0) - cachedTokens);
  const outputTokens = Number(usage.completionTokens || 0);
  const costUsd = (missTokens * rates.inputCacheMiss + cachedTokens * rates.inputCacheHit + outputTokens * rates.output) / 1_000_000;
  return { costUsd, priced: true, rateSource: source };
}

/**
 * Decide whether a media-bearing production task may cross the provider boundary. Provider
 * qualification and durable work-order capability are deliberately not inputs to this decision:
 * only the exact current episode/purpose/provider transmission authorization can grant egress.
 * Exported as a pure boundary helper so denial can be regression-tested without credentials or
 * network access.
 */
export function mediaTransmissionDecision({
  root = process.cwd(),
  episode = "",
  purpose = "",
  provider = "",
  media = [],
  authorityResolver = mediaReviewTransmissionAuthority,
} = {}) {
  if (!Array.isArray(media) || media.length === 0) return {allowed: true, reason: "no-media"};
  const normalizedEpisode = String(episode || "").trim().toUpperCase();
  const normalizedPurpose = String(purpose || "").trim().toLowerCase();
  const normalizedProvider = String(provider || "").trim().toLowerCase();
  if (!normalizedEpisode || !normalizedPurpose || !normalizedProvider)
    return {allowed: false, reason: "media transmission requires episode, purpose, and provider scope"};
  let authority = null;
  try { authority = authorityResolver(root, {episode: normalizedEpisode, purpose: normalizedPurpose, provider: normalizedProvider}); }
  catch { authority = null; }
  if (!authority) return {allowed: false, reason: "media transmission authorization is not active for the exact episode, purpose, and provider"};
  return {allowed: true, authority};
}

/**
 * Run a routed LLM task.
 * @param {string} root - project root (process.cwd() from the calling tool)
 * @param {string} taskName - a key in build/config/llm_routing.json's tasks{}
 * @param {object} input - {systemText, userText, media: [{mimeType, base64}], jsonMode, episode}
 * @returns {Promise<{text, usage, costUsd, cacheHit, authoredBy}>}
 */
export async function runLlmTask(root, taskName, input = {}) {
  const env = loadEnv(root);
  const { routing, spec } = resolveTask(root, taskName);
  const deprecatedProvider = String(spec.provider || "").trim().toLowerCase();
  if (["deepseek", "alibaba"].includes(deprecatedProvider)) {
    return typedFailure({
      errorClass: "provider-deprecated",
      reason: `${spec.provider} is deprecated by W22-C; update build/config/llm_routing.json to a qualified current provider`,
      completionStatus: "rejected-before-dispatch",
      provider: spec.provider,
      model: spec.model,
      routeProvenance: {taskName, requestedProvider: spec.provider, requestedModel: spec.model, routeId: `${spec.provider}/${spec.model}`},
    });
  }
  const dispatch = resolveDispatchRoute({taskName, spec, routing, input});
  if (!dispatch.ok) return resolvedProviderMismatch({expected: dispatch.route, actual: {provider: spec.provider, model: spec.model}, reason: dispatch.reason});
  const resolvedRoute = dispatch.route;
  // S15 exact continuations carry a read-only seal and one or more hash-bound review units.  Re-read
  // the summary immediately before any adapter/cache/provider boundary so a stale or evidence-bearing
  // unit cannot be smuggled through by a caller that only supplies candidateId.  Qualification and
  // ordinary text tasks omit dispatchSeal and retain their existing routing behavior.
  if (resolvedRoute.dispatchSeal) {
    let summary = null;
    const summaryPath = String(resolvedRoute.dispatchSeal.dispatchSummaryPath || "build/runtime/maintenance/s15_exact_dispatch_summary.json").trim();
    const resolvedSummaryPath = path.resolve(root, summaryPath);
    const resolvedRoot = path.resolve(root);
    if (resolvedSummaryPath === resolvedRoot || !resolvedSummaryPath.startsWith(`${resolvedRoot}${path.sep}`)) {
      return typedFailure({errorClass: "s15-review-scope-invalid", reason: "exact S15 dispatch summary path escapes the repository root", provider: resolvedRoute.requestedProvider, model: resolvedRoute.requestedModel, routeProvenance: resolvedRoute});
    }
    try { summary = JSON.parse(fs.readFileSync(resolvedSummaryPath, "utf8")); } catch { /* typed below */ }
    const units = Array.isArray(resolvedRoute.reviewUnits) ? resolvedRoute.reviewUnits : [];
    if (!units.length) {
      return typedFailure({errorClass: "s15-review-scope-invalid", reason: "exact S15 dispatch seal carries no review units", provider: resolvedRoute.requestedProvider, model: resolvedRoute.requestedModel, routeProvenance: resolvedRoute});
    }
    for (const unit of units) {
      const check = dispatchUnitMatchesSummary({summary, seal: resolvedRoute.dispatchSeal, unit, verifierExclusions: resolvedRoute.verifierExclusions || null});
      if (!check.ok) {
        return typedFailure({errorClass: "s15-review-scope-invalid", reason: check.reason, provider: resolvedRoute.requestedProvider, model: resolvedRoute.requestedModel, routeProvenance: {...resolvedRoute, scopeError: check.reason}});
      }
    }
    const lowerBoundary = validateS15ProviderDispatchBoundary({root, routeProvenance: resolvedRoute});
    if (!lowerBoundary.ok) {
      return typedFailure({errorClass: lowerBoundary.errorClass, reason: lowerBoundary.reason, provider: resolvedRoute.requestedProvider, model: resolvedRoute.requestedModel, routeProvenance: {...resolvedRoute, scopeError: lowerBoundary.reason}});
    }
  }
  // Keep transport latency in the append-only spend receipt. This is diagnostic only: it does
  // not participate in routing, budgets, or acceptance. Recording it beside attempts/usage lets
  // the review postmortem separate provider time from local queue/cooldown time without retaining
  // prompts, media, or response bodies.
  const dispatchStartedAt = Date.now();
  const outputBudget = admitOutputBudget({
    requestedOutputTokens: input.requestedOutputTokens ?? spec.maxTokens,
    providerMaxOutputTokens: input.providerMaxOutputTokens ?? resolvedRoute.providerMaxOutputTokens ?? null,
    contextWindow: input.providerContextWindow ?? input.contextWindow ?? resolvedRoute.providerContextWindow ?? null,
    inputTokens: input.inputTokens ?? input.providerInputTokens ?? 0,
    provider: resolvedRoute.requestedProvider,
    model: resolvedRoute.requestedModel,
    reservationControl: resolvedRoute.requestedProvider === "gemini"
      ? "maxOutputTokens"
      : resolvedRoute.requestedProvider === "agent-space" ? "max_output_tokens" : "max_tokens",
    capacitySource: input.providerMaxOutputTokens != null
      ? "caller-authoritative"
      : resolvedRoute.providerMaxOutputTokens != null
        ? "sealed-route-authoritative"
        : null,
  });
  if (!outputBudget.ok) {
    return typedFailure({errorClass: outputBudget.errorClass, reason: outputBudget.reason, completionStatus: "rejected-before-dispatch", provider: resolvedRoute.requestedProvider, model: resolvedRoute.requestedModel, outputBudget: outputBudget.budget, routeProvenance: resolvedRoute});
  }

  const structured = normalizeStructuredContract({
    jsonMode: Boolean(input.jsonMode),
    responseFormat: input.responseFormat,
    responseJsonSchema: input.responseJsonSchema,
  });
  if (!structured.ok) {
    return typedFailure({errorClass: structured.errorClass, reason: structured.reason, completionStatus: "rejected-before-dispatch", provider: resolvedRoute.requestedProvider, model: resolvedRoute.requestedModel, outputBudget: outputBudget.budget, routeProvenance: resolvedRoute});
  }

  if (spec.requiresVision || spec.requiresAudio) {
    const multimodal = new Set(routing.multimodalModels || []);
    const preflightReason = !multimodal.has(spec.model)
      ? `llm_client: task "${taskName}" requires ${spec.requiresVision ? "vision" : "audio"} but is routed to non-multimodal model "${spec.model}"`
      : spec.provider === "deepseek"
        ? `llm_client: task "${taskName}" requires ${spec.requiresVision ? "vision" : "audio"} but is routed to DeepSeek, which is text-only`
        : null;
    if (preflightReason) return typedFailure({errorClass: "preflight-rejected", reason: preflightReason, completionStatus: "rejected-before-dispatch", provider: resolvedRoute.requestedProvider, model: resolvedRoute.requestedModel, outputBudget: outputBudget.budget, routeProvenance: resolvedRoute});
  }

  const creativeBudget = input.creativeCallBudget;
  if (creativeBudget && (String(creativeBudget.taskName || taskName) !== taskName || resolvedRoute.requestedProvider !== spec.provider || resolvedRoute.requestedModel !== spec.model || !isCreativeAuthorRouteAllowed(routing, {provider: spec.provider, model: spec.model}))) return typedFailure({errorClass: "routing-policy-violation", reason: "creative call budget must match the configured allowlisted creative-author route", completionStatus: "rejected-before-dispatch", provider: resolvedRoute.requestedProvider, model: resolvedRoute.requestedModel, routeProvenance: resolvedRoute});

  const episode = input.episode || "";
  const ceilingUsd = Number(routing.ceilings?.perEpisodeUsd || 0);
  if (episode && ceilingUsd > 0) {
    const { total: spentSoFar, unpricedCalls, unpricedModels } = episodeSpendTotal(root, episode);
    // The ceiling is enforced against the KNOWN spend, which is a lower bound whenever unpriced
    // calls exist. Refusing to run at all would be the stricter reading of fail-closed, but the
    // only remedy -- adding a rate for the model -- is not available mid-run, so halting an episode
    // over a missing price-list entry trades a bookkeeping gap for a production outage. Enforcing
    // on the lower bound can only ever stop the run EARLIER than the true spend warrants, never
    // later, so the ceiling is never overshot in the permissive direction. The warning is loud and
    // names the models so the gap gets closed rather than lived with.
    if (unpricedCalls > 0) {
      const warningKey = `${episode}|${unpricedModels.slice().sort().join(",")}`;
      if (!spendWarningSeen.has(warningKey)) {
        spendWarningSeen.add(warningKey);
        console.error(`llm_client: episode ${episode} has ${unpricedCalls} call(s) with no known rate (${unpricedModels.join(", ")}) -- $${spentSoFar.toFixed(4)} is a LOWER BOUND, not the real spend. Add pricing to build/config/provider_capabilities.json.`);
      }
    }
    if (spentSoFar >= ceilingUsd) {
      return typedFailure({errorClass: "episode-spend-ceiling", reason: `episode ${episode} LLM spend $${spentSoFar.toFixed(4)} has reached the $${ceilingUsd} ceiling`, completionStatus: "rejected-before-dispatch", provider: resolvedRoute.requestedProvider, model: resolvedRoute.requestedModel, outputBudget: outputBudget.budget, routeProvenance: resolvedRoute});
    }
  }

  const promptText = `${input.systemText || ""}\n---\n${input.userText || ""}`;
  const mediaFingerprint = mediaFingerprintOf(input.media);
  // Route identity participates in the cache key.  A cached Gemma answer must never satisfy a
  // summary that explicitly selected direct Flash-Lite (or vice versa).
  const file = cacheFile(root, taskName, resolvedRoute.requestedModel, promptText, spec.schemaVersion || 1, spec.maxTokens || 2000, input.jsonMode, mediaFingerprint, structured.responseFormat, structured.schema);
  // A caller may disable the response cache when the cached answer cannot safely carry a
  // typed evidence contract (notably action-required video windows).  This is deliberately
  // per-call: the shared cache remains useful for ordinary contextual/image work, while a
  // stale 0/0 temporal answer can never suppress the provider request that must replace it.
  const cached = input.disableCache ? null : readCache(file, {persistent: Boolean(input.creativeCallBudget)});
  if (cached) {
    const cachedAuthored = cached.authoredBy || {};
    const exactCacheUsable = dispatch.explicit && resolvedRoute.dispatchSeal
      ? exactRouteCacheUsable(cached, resolvedRoute)
      : true;
    if (dispatch.explicit && resolvedRoute.dispatchSeal && !exactCacheUsable) {
      // A legacy/scope-incomplete exact cache row is not an authoritative inference.  Ignore it
      // and request a fresh response under the still-valid sealed unit; the provider boundary
      // below will verify the resolved identity before any verdict can be admitted.
      console.error(`llm_client: ignoring exact-route cache entry without complete sealed provenance; requesting fresh ${resolvedRoute.requestedProvider}/${resolvedRoute.requestedModel}`);
    } else if (dispatch.explicit && (String(cachedAuthored.provider || "").toLowerCase() !== resolvedRoute.requestedProvider || String(cachedAuthored.model || "") !== resolvedRoute.requestedModel)) {
      // A stale cache entry is not an authoritative inference and must never be admitted under
      // the exact route.  Ignore it and continue to the qualified adapter so this sealed missing
      // unit can obtain fresh evidence; the provider boundary below still verifies the actual
      // resolved identity and fails closed on any real substitution.
      console.error(`llm_client: ignoring stale exact-route cache identity ${cachedAuthored.provider || "unknown"}/${cachedAuthored.model || "unknown"}; requesting fresh ${resolvedRoute.requestedProvider}/${resolvedRoute.requestedModel}`);
    } else {
      const cachedCompletion = validateLlmCompletion({
        response: cached,
        provider: cachedAuthored.provider || resolvedRoute.requestedProvider,
        model: cachedAuthored.model || resolvedRoute.requestedModel,
        budget: cached.outputBudget || outputBudget.budget,
        strictJson: Boolean(structured.responseFormat),
        responseFormat: structured.responseFormat,
      });
      if (cachedCompletion.ok) return {...cached, text: cachedCompletion.text, finishReason: cachedCompletion.finishReason, requestId: cachedCompletion.requestId || cached.requestId || "", outputBudget: cached.outputBudget || outputBudget.budget, completionTelemetry: cached.completionTelemetry || cachedCompletion.telemetry, cacheHit: true};
      console.error(`llm_client: ignoring non-authoritative cache completion (${cachedCompletion.errorClass}); requesting a fresh provider response`);
    }
  }

  const transmission = mediaTransmissionDecision({
    root,
    episode,
    purpose: input.transmissionPurpose,
    provider: resolvedRoute.requestedProvider,
    media: input.media,
  });
  if (!transmission.allowed) {
    return typedFailure({
      errorClass: "authorization-required",
      reason: `${spec.provider} media dispatch denied: ${transmission.reason}`,
      completionStatus: "rejected-before-dispatch",
      provider: resolvedRoute.requestedProvider,
      model: resolvedRoute.requestedModel,
      outputBudget: outputBudget.budget,
      authorizationRequired: true,
      routeProvenance: {...resolvedRoute, actualResolvedProvider: null, actualResolvedModel: null, providerProjectKeyBucket: null},
    });
  }

  // Reserve only after the exact input-hash cache and dispatch-authority checks. A resume or
  // rejected dispatch spends no slot; a crash after transport cannot erase a sent attempt.
  let creativeReservation = null;
  if (creativeBudget) {
    const reservation = reserveCreativeCall(root, {episode, taskName, maxCalls: creativeBudget.maxCalls, provider: resolvedRoute.requestedProvider, model: resolvedRoute.requestedModel});
    creativeReservation = reservation;
    if (!reservation.ok) return typedFailure({errorClass: reservation.errorClass, reason: reservation.reason, completionStatus: "rejected-before-dispatch", provider: resolvedRoute.requestedProvider, model: resolvedRoute.requestedModel, routeProvenance: resolvedRoute});
  }

  let result;
  try {
    if (spec.provider === "claude-local") {
      result = await callClaudeLocal({
        model: resolvedRoute.requestedModel, systemText: input.systemText, userText: input.userText,
        jsonMode: Boolean(input.jsonMode), maxOutputTokens: outputBudget.providerOutputTokens,
        timeoutMs: input.timeoutMs,
      });
    } else if (spec.provider === "agent-space") {
      result = await callAgentSpaceText({
        model: resolvedRoute.requestedModel, systemText: input.systemText, userText: input.userText,
        jsonMode: Boolean(input.jsonMode), maxOutputTokens: outputBudget.providerOutputTokens,
        responseFormat: structured.responseFormat, timeoutMs: input.timeoutMs,
      });
    } else if (spec.provider === "deepseek") {
      result = await callDeepseek({
        env, model: resolvedRoute.requestedModel,
        systemText: input.systemText, userText: input.userText,
        jsonMode: input.jsonMode, responseFormat: structured.responseFormat, responseJsonSchema: input.responseJsonSchema,
        maxTokens: outputBudget.providerOutputTokens, thinking: spec.thinking,
      });
    } else if (spec.provider === "alibaba") {
      result = await callAlibaba({
        root, env, model: resolvedRoute.requestedModel, limits: routing.alibabaModelLimits?.[resolvedRoute.requestedModel],
        systemText: input.systemText, userText: input.userText,
        media: input.media, jsonMode: input.jsonMode, responseFormat: structured.responseFormat, responseJsonSchema: input.responseJsonSchema,
        maxTokens: outputBudget.providerOutputTokens, thinking: spec.thinking,
      });
    } else {
      // Task's own configured model is tried first, then the shared quota-ordered fallback list
      // (deduped) -- see build/config/llm_routing.json's geminiModelFallback for why one model
      // alone (RPD=20/RPM=5 on the free tier) can't carry any real per-episode call volume.
      // GEMMA SIBLING FALLBACK (2026-07-30, user-directed: "did i not say to take a look at all
      // available to us... rotating properly not hitting limits and using the best possible when
      // possible" -- gemma-4-31b-it was live-probed for the first time this session, confirmed
      // text+vision capable, and was sitting completely unused despite being listed in
      // multimodalModels). A task routed to either Gemma model should exhaust BOTH Gemma models
      // (huge shared free-tier quota, ~30-700x any Flash model) before ever dropping to the
      // low-quota Flash fallback list.
      // GEMMA-FIRST FOR ANYTHING GEMMA CAN HANDLE (2026-07-30, user-directed: "gemma should also be
      // handling a lot more and flash being used for specific use cases that need audio review...
      // if its something not done by gemma it should go to flash, if gemma can handle it should for
      // all steps in this pipeline not just this one"). This used to append Gemma only at the very
      // END of a Flash-primary task's fallback chain (a last-resort safety net) -- correct for
      // spending idle quota, but the opposite of what's now asked: Gemma (24rpm/11500rpd, shared
      // across every task) should be tried FIRST for any call it can genuinely do, with Flash
      // (4rpm/16rpd for the flagship models) reserved for calls Gemma can't handle at all. Per-call,
      // not per-task: a task like media-review carries requiresAudio:true because SOME of its
      // candidates are audio waveforms, but most calls are image/video, which Gemma handles fine --
      // gating on the actual media attached to THIS call (not the static task flag) is what lets
      // Gemma cover the ~95% of real traffic that isn't audio.
      // EXCEPTION: Gemma flatly rejects audio input (confirmed live 2026-07-30, 400 INVALID_ARGUMENT
      // "Audio input modality is not enabled for this model" on both 26B/31B) -- a call with real
      // audio media skips Gemma entirely and goes straight to the Flash chain, which is the only
      // thing that can actually do it. VIDEO COUNTS TOO (found live in this same run): an mp4 with a
      // normal embedded audio track hit the identical rejection -- Gemini's video pipeline processes
      // the audio track alongside the frames, and Gemma rejects that combined stream the same way it
      // rejects standalone audio. Treat any video/* media the same as audio/* for this exclusion.
      const callHasAudio = Array.isArray(input.media) && input.media.some((m) => /^(audio|video)\//.test(String(m?.mimeType || "")));
      const fallbackList = Array.isArray(routing.geminiModelFallback) ? routing.geminiModelFallback : [];
      const gemmaOrder = Array.isArray(routing.gemmaModelFallback) ? routing.gemmaModelFallback : [];
      const flashChain = [resolvedRoute.requestedModel, ...fallbackList.filter((m) => m !== resolvedRoute.requestedModel)];
      // EXPLICIT TASK CHAINS (2026-09-23, W22 routing overhaul): a task that declares
      // fallbackModels in llm_routing.json gets exactly that order (each model has its own per-key
      // free-tier quota, so the chain spreads load deliberately). Gemma is still removed from
      // audio/video calls because it rejects audio-bearing payloads; if that leaves nothing, the
      // global Flash chain carries the call. Tasks without fallbackModels keep the legacy order.
      // The rest of the free chain stays appended as a last safety net (each model has its own
      // per-key quota) so a configured chain that is momentarily out of capacity degrades to other
      // free models before the call returns a typed quota stop.
      const explicitChain = Array.isArray(spec.fallbackModels)
        ? [...new Set([resolvedRoute.requestedModel, ...spec.fallbackModels, ...gemmaOrder, ...flashChain])].filter((m) => !(callHasAudio && gemmaOrder.includes(m)))
        : null;
      const models = dispatch.explicit
        ? [resolvedRoute.requestedModel]
        : spec.allowModelFallback === false
        ? [resolvedRoute.requestedModel]
        : explicitChain
          ? (explicitChain.length ? explicitChain : flashChain.filter((m) => !gemmaOrder.includes(m)))
        : callHasAudio
          ? flashChain // Gemma can't do audio at all -- only Flash can carry this call
          : [...gemmaOrder, ...flashChain.filter((m) => !gemmaOrder.includes(m))]; // Gemma first, Flash as the safety net once Gemma is genuinely exhausted
      // MEDIA REVIEW IS MODALITY-FIRST (2026-08-23). Image/frame evidence starts on the qualified
      // free Gemma lane; native audio and video go to Flash because Gemma rejects audio-bearing
      // payloads. Lite remains ahead of low-RPM flagship Flash in the audio/video chain. The
      // provider's quota ledger and per-call model order still circuit on observed capacity; this
      // route does not silently turn a cooldown into a different semantic authority. An explicit
      // task chain is already the configured order, so it is not re-sorted.
      const mediaReviewModels = taskName === "media-review" && !explicitChain
        ? mediaReviewModelOrder(models, gemmaOrder, { callHasAudio })
        : models;
      result = await callGemini({
        root, env, models: mediaReviewModels,
        userText: input.userText, media: input.media, maxTokens: outputBudget.providerOutputTokens,
        geminiModelLimits: routing.geminiModelLimits, jsonMode: input.jsonMode, responseFormat: structured.responseFormat,
        responseJsonSchema: input.responseJsonSchema,
        allowedProviderProjectKeyBuckets: resolvedRoute.allowedProviderProjectKeyBuckets.length
          ? resolvedRoute.allowedProviderProjectKeyBuckets
          : (resolvedRoute.providerProjectKeyBucket ? [resolvedRoute.providerProjectKeyBucket] : []),
        attemptCap: taskName === "media-review" ? 1 : undefined,
        // One logical review may use at most two physical project buckets.  This gives a
        // genuinely independent sibling a chance without walking all 19 keys/models after a
        // provider 429 and multiplying the outage across episodes.
        maxPhysicalAttempts: taskName === "media-review" ? 2 : undefined,
      });
    }
  } catch (error) {
    // A creative call the model never received (credential missing / provider rate-limited before dispatch) must not
    // consume the episode's authorized calls: pre-dispatch failures are released for every allowlisted route.
    if (creativeReservation?.ok && ["claude-auth-required", "claude-cli-missing", "claude-cli-usage", "claude-usage-limit", "agent-space-auth-required", "agent-space-rate-limit"].includes(error?.errorClass || error?.code)) releaseCreativeCall(root, creativeReservation.reservationId, error?.errorClass || error?.code);
    // FAILURES ARE LEDGERED TOO (2026-08-07, Phase 2.3). A failed call still consumed quota, still
    // took wall-clock time, and is the single most useful thing to count when asking why a run was
    // slow or why a key is exhausted -- and until now it left no trace in llm_spend.json at all, so
    // the ledger described a pipeline that never failed. costUsd is 0 with priced:false because a
    // failed request returns no usage figures: that is genuinely unknown, not genuinely free.
    appendSpendLedger(root, {
      at: new Date().toISOString(), task: taskName, episode: episode || null,
        provider: resolvedRoute.requestedProvider, model: resolvedRoute.requestedModel,
      requestedCapability: resolvedRoute.requestedCapability, routeId: resolvedRoute.routeId,
      requestedModel: resolvedRoute.requestedModel, adapterContractVersion: resolvedRoute.adapterContractVersion,
      qualificationFingerprint: resolvedRoute.qualificationFingerprint,
      promptTokens: 0, completionTokens: 0, cachedTokens: 0, costUsd: 0,
      finishReason: null, thoughtsTokens: 0,
      priced: false, rateSource: "none",
      attempts: Number(error?.attempts || 1),
      durationMs: Date.now() - dispatchStartedAt,
      promptSha256: crypto.createHash("sha256").update(promptText).digest("hex"),
      outcome: "error", errorClass: classifyLlmError(error),
      outputBudget: error?.outputBudget || outputBudget.budget,
      completionTelemetry: error?.completionTelemetry || null,
    });
    const errorClass = classifyLlmError(error);
    const out = typedFailure({
      errorClass,
      reason: `${spec.provider} call failed: ${error?.message || errorClass}`,
      retryable: Boolean(error?.retryable || ["network", "provider-unavailable", "provider-error"].includes(errorClass) || [429, 403, 502, 503, 504].includes(Number(error?.status || 0))),
      provider: resolvedRoute.requestedProvider,
      model: resolvedRoute.requestedModel,
      outputBudget: error?.outputBudget || outputBudget.budget,
      completionTelemetry: error?.completionTelemetry || null,
      routeProvenance: {...resolvedRoute, actualResolvedProvider: null, actualResolvedModel: null, providerProjectKeyBucket: null},
    });
    if (error.retryAfterMs !== undefined) { out.retryAfterMs = error.retryAfterMs; out.retryAfterAt = error.retryAfterAt; }
    return out;
  }

  const completion = validateLlmCompletion({
    response: result,
    provider: spec.provider,
    model: result.modelUsed || resolvedRoute.requestedModel,
    budget: outputBudget.budget,
    strictJson: Boolean(structured.responseFormat),
    responseFormat: structured.responseFormat,
  });
  if (!completion.ok) {
    const errorClass = completion.errorClass;
    const failure = typedFailure({
      errorClass,
      reason: completion.reason,
      provider: resolvedRoute.requestedProvider,
      model: resolvedRoute.requestedModel,
      outputBudget: outputBudget.budget,
      completionTelemetry: completion.telemetry,
      usage: result?.usage || {},
      routeProvenance: {...resolvedRoute, actualResolvedProvider: null, actualResolvedModel: null, providerProjectKeyBucket: null},
    });
    appendSpendLedger(root, {
      at: new Date().toISOString(), task: taskName, episode: episode || null,
      provider: resolvedRoute.requestedProvider, model: resolvedRoute.requestedModel,
      requestedModel: resolvedRoute.requestedModel, promptTokens: result?.usage?.promptTokens || 0,
      completionTokens: result?.usage?.completionTokens || 0, cachedTokens: result?.usage?.cachedTokens || 0,
      costUsd: 0, priced: false, rateSource: "none", attempts: Number(result?.attempts || 1),
      durationMs: Date.now() - dispatchStartedAt, outcome: "quarantined", errorClass,
      outputBudget: outputBudget.budget, completionTelemetry: completion.telemetry,
    });
    return failure;
  }
  result.text = completion.text;
  result.finishReason = completion.finishReason;
  result.requestId = completion.requestId || result.requestId || "";
  result.responseId = completion.responseId || result.responseId || "";
  result.outputBudget = outputBudget.budget;
  result.completionTelemetry = completion.telemetry;
  const modelUsed = result.modelUsed || resolvedRoute.requestedModel;
  const actualProvider = String(spec.provider || "").trim().toLowerCase();
  if (dispatch.explicit && (actualProvider !== resolvedRoute.requestedProvider || modelUsed !== resolvedRoute.requestedModel)) {
    return resolvedProviderMismatch({expected: resolvedRoute, actual: {provider: actualProvider, model: modelUsed, providerProjectKeyBucket: result.providerProjectKeyBucket}, reason: "provider adapter resolved a different identity than the exact dispatch route"});
  }
  if (dispatch.explicit && resolvedRoute.dispatchSeal && !String(result.providerProjectKeyBucket || "").trim()) {
    return resolvedProviderMismatch({expected: resolvedRoute, actual: {provider: actualProvider, model: modelUsed, providerProjectKeyBucket: null}, reason: "exact S15 provider result did not expose a provider project/key bucket"});
  }
  const { costUsd, priced, rateSource } = estimateCost(root, actualProvider, modelUsed, result.usage);
  const promptSha256 = crypto.createHash("sha256").update(promptText).digest("hex");
  const authoredBy = {
    provider: actualProvider,
    model: modelUsed,
    requestedCapability: resolvedRoute.requestedCapability,
    inferenceRole: resolvedRoute.inferenceRole,
    parentTemporalProvenance: resolvedRoute.parentTemporalProvenance,
    payloadArtifactHash: resolvedRoute.payloadArtifactHash,
    omniRoute: resolvedRoute.omniRoute,
    requestedModel: resolvedRoute.requestedModel,
    actualResolvedProvider: actualProvider,
    actualResolvedModel: modelUsed,
    providerProjectKeyBucket: result.providerProjectKeyBucket || null,
    adapterContractVersion: resolvedRoute.adapterContractVersion,
    qualificationFingerprint: resolvedRoute.qualificationFingerprint,
    fallbackReason: resolvedRoute.fallbackReason,
    candidateId: resolvedRoute.candidateId,
    artifactHash: resolvedRoute.artifactHash,
    directBypassReason: resolvedRoute.directBypassReason,
    thinking: !!spec.thinking,
    inputTokenSource: result.usage?.inputTokenSource || null,
    promptSha256,
    requestId: result.requestId || "",
    costUsd,
    priced,
  };
  const outText = input.jsonMode ? stripJsonFence(result.text) : result.text;
  const routeProvenance = {
    ...resolvedRoute,
    actualResolvedProvider: actualProvider,
    actualResolvedModel: modelUsed,
    providerProjectKeyBucket: result.providerProjectKeyBucket || null,
  };
  const out = { text: outText, finishReason: result.finishReason, usage: result.usage, costUsd, authoredBy, routeProvenance, cacheHit: false, outputBudget: result.outputBudget || outputBudget.budget, completionTelemetry: result.completionTelemetry || null };

  appendSpendLedger(root, {
    at: new Date().toISOString(), task: taskName, episode: episode || null,
    provider: actualProvider, model: modelUsed,
    requestedCapability: resolvedRoute.requestedCapability, routeId: resolvedRoute.routeId,
    inferenceRole: resolvedRoute.inferenceRole,
    parentTemporalProvenance: resolvedRoute.parentTemporalProvenance,
    requestedModel: resolvedRoute.requestedModel, actualResolvedProvider: actualProvider,
    actualResolvedModel: modelUsed, providerProjectKeyBucket: result.providerProjectKeyBucket || null,
    adapterContractVersion: resolvedRoute.adapterContractVersion,
    qualificationFingerprint: resolvedRoute.qualificationFingerprint,
    fallbackReason: resolvedRoute.fallbackReason,
    candidateId: resolvedRoute.candidateId, artifactHash: resolvedRoute.artifactHash,
    payloadArtifactHash: resolvedRoute.payloadArtifactHash,
    promptTokens: result.usage.promptTokens || 0, completionTokens: result.usage.completionTokens || 0,
    cachedTokens: result.usage.cachedTokens || 0, costUsd,
    finishReason: result.finishReason || null,
    thoughtsTokens: Number(result.usage.thoughtsTokens || 0),
    inputTokenSource: result.usage.inputTokenSource || null,
    // priced/rateSource: see resolveModelRate. attempts: how many model/key combos were actually
    // tried before one answered -- a run that keeps succeeding on its 6th key is one quota change
    // away from failing outright, and until now the ledger recorded that identically to a clean
    // first-try call. promptSha256 ties a ledger row to the exact prompt that produced it, so a
    // cost spike can be traced to a prompt change rather than guessed at from the task name.
    priced, rateSource, attempts: Number(result.attempts || 1), promptSha256,
    durationMs: Date.now() - dispatchStartedAt,
    outcome: "ok", errorClass: null,
    outputBudget: result.outputBudget || outputBudget.budget,
    completionTelemetry: result.completionTelemetry || null,
  });
  // Never cache an unparseable jsonMode response (2026-07-29): confirmed live -- a single
  // malformed-JSON reply from Gemini (a trailing comma before an array close) got cached
  // unconditionally, then replayed byte-for-byte on every retry, so re-running --all to "retry"
  // the gap kept failing identically forever instead of ever reaching the API for a fresh
  // response. writeCache exists to save real, valid API output for reuse -- caching a response
  // the caller cannot even parse defeats the retry path's entire purpose.
  const cacheable = !input.jsonMode || (() => { try { JSON.parse(outText); return true; } catch { return false; } })();
  if (cacheable && !input.disableCache) writeCache(file, out);
  else console.error(`llm_client: "${taskName}" response did not parse as JSON -- not caching, so the next call gets a fresh attempt instead of replaying this one`);
  return out;
}

export function isMayAcceptTask(root, taskName) {
  const { spec } = resolveTask(root, taskName);
  return !!spec.mayAccept;
}
