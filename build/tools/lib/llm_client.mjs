// LLM judgment-work client: Claude Code subscription (editorial text), configured Luna worker
// routes (bounded work), and Gemini (vision/audio/video review). Retired task routes are
// read from the routing policy and fail closed before adapter dispatch.
// Mirrors ai33_client.mjs's shape and reuses lib/http.mjs's retry/backoff/redaction.
//
// Callers pass a TASK NAME, never a model id or provider name -- resolveTask() below is the only
// place a model gets chosen, so a caller cannot silently escalate to an expensive model. If a task
// is not listed in llm_routing.json's tasks{}, it cannot run.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {request, requestJson, withRequestPolicy} from "./http.mjs";
import {renameWithRetry} from "./files.mjs";
import {redactSecretText} from "./secret_redaction.mjs";
import {loadEnv, credential} from "./env.mjs";
import {recordCall, recordCooldown, quotaHeadroom, reserveIfAvailable, releaseReservation, keyRecencyTable, quotaBucketId, bindLegacyKeyBuckets, recordLearnedLimit} from "./llm_rate_tracker.mjs";
import {appendRateLimitEvent, loadLimitState, observeProviderResponse, recordLimitObservation, providerBackoffSnapshot, recordProviderBackoff} from "./provider_rate_limits.mjs";
import {mediaReviewTransmissionAuthority} from "./build_delegation.mjs";
import {selectFreeFirstRoute} from "./free_first_router.mjs";
import {dispatchUnitMatchesSummary} from "./s15_exact_review_scope.mjs";
import {validateS15ProviderDispatchBoundary} from "./s15_provider_dispatch_boundary.mjs";
import {TEMPORAL_SCORECARD_COMPANION_ROLE, temporalAuthoritativeProvenanceValid, validateSealedReviewCapability} from "./s15_temporal_provenance.mjs";
import {admitOutputBudget, normalizeStructuredContract, typedFailure, validateLlmCompletion} from "./llm_limits.mjs";
import {creativeAuthorRouteRevision} from "./creative_reuse_identity.mjs";
import {callClaudeLocal} from "./claude_local_client.mjs";
import {callAgentSpaceText} from "./agent_space_client.mjs";
import {P_LUNA_TASKS,validateProductionLunaPolicy,runLunaCompletion} from "./p_luna_routes.mjs";
import {createGeminiAdmission} from "./gemini_admission.mjs";
import {geminiKeyFingerprint} from "./gemini_key_loader.mjs";
import {modelCallIdentity,readModelCallReuse,reuseLedgerRow,writeModelCallReuse} from "./model_call_reuse.mjs";
export {TEMPORAL_SCORECARD_COMPANION_ROLE, temporalAuthoritativeProvenanceValid, validateSealedReviewCapability};

const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // provider responses are deterministic-ish text/JSON; keep 30d
const CACHE_SCHEMA_VERSION = 1;
const MODULE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
// The editorial task set is the routing group list, which validateEditorialModelOptions (p_editorial_options.mjs) pins to
// P_EDITORIAL_TASKS; a second hard-coded copy here drifted when p03-visual-plan joined the group (W496, 2026-10-12).
const GEMINI_ACTUAL_MEDIA_TASK = "gemini-actual-media-observer";
const GEMINI_WATCHTHROUGH_IMAGE_TASK = "gemini-watchthrough-image-observer";
const GEMINI_ACTUAL_MEDIA_ADAPTER = "gemini-generate-content-image-audio-v1";
const GEMINI_ACTUAL_MEDIA_BODY_MAX = 18_000_000;
const GEMINI_ACTUAL_MEDIA_RESPONSE_SCHEMA_SHA256 = "3407ea3963525edea8500ddb4fc862a679df9ceef30a92e3ca42dc30928d2aef";
const GEMINI_P_AUDIO_TASKS = new Set(["gemini-p-audio-observer", "gemini-p-audio-reviewer"]);
const MODEL_CALL_REUSE_HASH = /^sha256:[a-f0-9]{64}$/;
let cacheWriteCount = 0;

function strictModelCallReuseContract(input, taskName, strictMedia, {resolvedRoute, outputBudget, structured} = {}) {
  const candidate = input.modelCallReuse;
  if (!strictMedia || input.disableCache !== true || !candidate || candidate.owner !== taskName ||
      !candidate.fields || typeof candidate.fields !== "object" || Array.isArray(candidate.fields) ||
      typeof candidate.validate !== "function" || !MODEL_CALL_REUSE_HASH.test(candidate.validatorIdentityHash || "") ||
      typeof candidate.runId !== "string" || !candidate.runId.trim()) return null;
  try {
    const schemaHash = structured?.schema
      ? crypto.createHash("sha256").update(canonicalJson(structured.schema), "utf8").digest("hex")
      : null;
    const identityFields = {
      ownerProjection: candidate.fields,
      strictClient: {
        taskName,
        provider: resolvedRoute.requestedProvider,
        model: resolvedRoute.requestedModel,
        adapterContractVersion: resolvedRoute.adapterContractVersion || null,
        endpoint: "generateContent",
        reasoningEffort: null,
        qualificationFingerprint: resolvedRoute.qualificationFingerprint || null,
        providerContextWindow: Number(resolvedRoute.providerContextWindow),
        providerMaxOutputTokens: Number(resolvedRoute.providerMaxOutputTokens),
        allowedProviderProjectKeyBuckets: [...(resolvedRoute.allowedProviderProjectKeyBuckets || [])],
        requestedOutputTokens: Number(outputBudget?.requestedOutputTokens),
        providerOutputTokens: Number(outputBudget?.providerOutputTokens),
        jsonMode: Boolean(input.jsonMode),
        responseSchemaSha256: schemaHash,
      },
    };
    return {...candidate, ...modelCallIdentity({episode: input.episode, owner: candidate.owner, fields: identityFields})};
  } catch {
    // Incomplete identity projections are deliberately ineligible. They remain uncached calls.
    return null;
  }
}

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}

function strictMediaError(code, message, errorClass = code) {
  const error = new Error(message);
  error.code = code;
  error.errorClass = errorClass;
  error.retryable = false;
  error.preDispatch = true;
  return error;
}

function validateActualMediaTask({root, taskName, spec, route, input, media}) {
  if (taskName !== GEMINI_ACTUAL_MEDIA_TASK && taskName !== GEMINI_WATCHTHROUGH_IMAGE_TASK) return null;
  const fail = (code, message) => strictMediaError(code, message);
  const imageOnly = taskName === GEMINI_WATCHTHROUGH_IMAGE_TASK;
  const taskFields=["provider","model","requiresVision","requiresAudio","maxTokens","mayAccept","allowModelFallback","fallbackModels","googleRequestFormat","adapterContractVersion"];
  if (Object.keys(spec).sort().join("\0")!==taskFields.sort().join("\0") || spec.provider !== "gemini" || spec.model !== "gemini-3.5-flash-lite" || spec.maxTokens !== 48000 || spec.mayAccept !== false || spec.allowModelFallback !== false || !Array.isArray(spec.fallbackModels) || spec.fallbackModels.length || spec.adapterContractVersion !== (imageOnly ? "gemini-watchthrough-image-v1" : GEMINI_ACTUAL_MEDIA_ADAPTER) || !spec.requiresVision || spec.requiresAudio !== !imageOnly || JSON.stringify(spec.googleRequestFormat)!==JSON.stringify({mediaResolution:"MEDIA_RESOLUTION_HIGH",thinkingLevel:"high"})) throw fail("route-config-invalid", "actual-media task configuration does not match the pinned contract");
  if (route.requestedProvider !== "gemini" || route.requestedModel !== "gemini-3.5-flash-lite" || route.adapterContractVersion !== spec.adapterContractVersion || !/^[a-f0-9]{64}$/.test(route.qualificationFingerprint || "") || route.providerContextWindow !== 1048576 || Number(route.providerMaxOutputTokens) !== 65536 || !Array.isArray(route.allowedProviderProjectKeyBuckets) || !route.allowedProviderProjectKeyBuckets.length) throw fail("resolved-provider-mismatch", "actual-media route is not pinned to its qualified model and capacity");
  const requestId = String(input.actualMediaRequestId || "");
  const manifest = input.actualMediaManifest;
  if (!requestId || !Array.isArray(manifest) || manifest.length !== media.length || !manifest.length) throw fail("actual-media-binding-invalid", "actual-media request identity or manifest is missing");
  if (typeof input.userText !== "string" || !input.userText.includes(`requestId=${requestId};`)) throw fail("actual-media-binding-invalid", "actual-media prompt does not bind the dispatch request identity");
  if (media.filter(item=>item.mimeType==="image/jpeg").length<1 || media.filter(item=>item.mimeType==="audio/wav").length!==(imageOnly?0:1) || media.some(item=>!["image/jpeg","audio/wav"].includes(item.mimeType))) throw fail("actual-media-binding-invalid", "actual-media task has an invalid JPEG/WAV census");
  if (route.providerContextWindow !== 1048576 || route.allowedProviderProjectKeyBuckets.length===0 || !input.jsonMode || !input.responseJsonSchema || typeof input.responseJsonSchema!=="object") throw fail("actual-media-binding-invalid", "actual-media route, project buckets, or strict response schema is incomplete");
  const configuredBuckets=[...new Set(geminiConfiguredKeyBucketPairs({...loadEnv(root),...process.env}).map(pair=>pair.bucketId))].sort();
  if (!configuredBuckets.length || JSON.stringify(route.allowedProviderProjectKeyBuckets.slice().sort())!==JSON.stringify(configuredBuckets)) throw fail("resolved-provider-mismatch", "actual-media route buckets differ from the current configured pool");
  const imageSchema={type:"object",additionalProperties:false,required:["verdict","narrationVisualMatch","textOverflow","observedNarration","note"],properties:{verdict:{type:"string",enum:["PASS","FAIL","UNCERTAIN"]},narrationVisualMatch:{type:"boolean"},textOverflow:{type:"boolean"},observedNarration:{type:"string"},note:{type:"string"}}};
  const expectedSchemaHash=imageOnly?crypto.createHash("sha256").update(canonicalJson(imageSchema)).digest("hex"):GEMINI_ACTUAL_MEDIA_RESPONSE_SCHEMA_SHA256;
  if (crypto.createHash("sha256").update(canonicalJson(input.responseJsonSchema),"utf8").digest("hex")!==expectedSchemaHash) throw fail("actual-media-binding-invalid", "actual-media response schema differs from the pinned closed contract");
  if (input.actualMediaAttemptLimit != null && (!Number.isInteger(input.actualMediaAttemptLimit) || input.actualMediaAttemptLimit < 1 || input.actualMediaAttemptLimit > 3)) throw fail("actual-media-binding-invalid", "actual-media attempt limit must be from one through three");
  if (input.actualMediaCountTokenLimit != null && (!Number.isInteger(input.actualMediaCountTokenLimit) || input.actualMediaCountTokenLimit < 1 || input.actualMediaCountTokenLimit > 8)) throw fail("actual-media-binding-invalid", "actual-media countTokens limit must be from one through eight");
  const measured = media.map(item => ({mimeType: item.mimeType, sha256: crypto.createHash("sha256").update(Buffer.from(item.base64, "base64")).digest("hex"), byteLength: Buffer.from(item.base64, "base64").length}));
  const seenMediaIds = new Set();
  for (let i = 0; i < manifest.length; i++) {
    const row = manifest[i];
    if (!row || Object.keys(row).sort().join("\0") !== ["mediaId","mimeType","sha256","byteLength","partIndex"].sort().join("\0") || row.mimeType !== measured[i].mimeType || row.sha256 !== measured[i].sha256 || row.byteLength !== measured[i].byteLength || row.partIndex !== i + 1 || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/.test(row.mediaId || "") || seenMediaIds.has(row.mediaId)) throw fail("actual-media-binding-invalid", "actual-media manifest does not match serialized media bytes");
    seenMediaIds.add(row.mediaId);
  }
  const ordinalTable = manifest.map((row,index)=>`${index+1}=${row.mediaId}`).join("; ");
  if (!input.userText.includes(`media ordinals: ${ordinalTable}.`)) throw fail("actual-media-binding-invalid", "actual-media prompt does not bind ordered media identifiers");
  const body = JSON.stringify(buildGeminiRequestBody({models:[spec.model],userText:input.userText,media,systemText:input.systemText,googleRequestFormat:spec.googleRequestFormat,jsonMode:true,maxTokens:48000,responseJsonSchema:input.responseJsonSchema}));
  if (Buffer.byteLength(body, "utf8") > GEMINI_ACTUAL_MEDIA_BODY_MAX) throw fail("packet-too-large", "serialized actual-media request exceeds the contract byte ceiling");
  return {requestId, manifest, body};
}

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
  if (Object.hasOwn(spec, "editorialOptionsRef")) {
    const reference = spec.editorialOptionsRef;
    if (typeof reference !== "string" || !reference || reference !== "p07-p09-editorial-v1" || routing.editorialModelOptions?.id !== reference || !Array.isArray(routing.editorialModelOptions?.tasks) || !routing.editorialModelOptions.tasks.includes(taskName)) {
      throw Object.assign(new Error(`llm_client: task "${taskName}" has a malformed or unauthorized editorial option reference`), {code: "SCHEMA_MISMATCH"});
    }
    return {routing, spec, editorialOptions: true};
  }
  const provider = String(spec.provider || "").trim().toLowerCase();
  const activeProvider = ["gemini", "claude-local", "agent-space"].includes(provider) || (provider==="codex-subscription"&&Object.hasOwn(P_LUNA_TASKS,taskName)&&spec.model==="gpt-6-luna");
  const retiredProvider = routing.deprecatedProviders?.[provider] === "provider-deprecated";
  if (!activeProvider && !retiredProvider) throw new Error(`llm_client: task "${taskName}" names an unknown provider "${spec.provider}"`);
  if (!spec.model) throw new Error(`llm_client: task "${taskName}" has no model configured`);
  return { routing, spec };
}

export function isCreativeAuthorRouteAllowed(routing, {provider, model} = {}) {
  const routeId = `${String(provider || "").trim()}/${String(model || "").trim()}`;
  return Array.isArray(routing?.creativeAuthorRouteAllowlist) && routing.creativeAuthorRouteAllowlist.includes(routeId);
}

export function creativeAuthorTaskRoute(root, taskName) {
  const {routing, spec} = resolveTask(root, taskName);
  if(spec.editorialOptionsRef)return {provider:null,model:null,maxTokens:spec.maxTokens,allowlisted:false,editorialOptionsRef:spec.editorialOptionsRef};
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
  const declaredCapacity = provider === "gemini"
    ? routing?.geminiModelLimits?.[model]?.maxOutputTokens
    : routing?.providerOutputLimits?.[provider]?.[model]?.maxOutputTokens;
  const suppliedCapacity = supplied?.providerMaxOutputTokens ?? supplied?.maxOutputTokens ?? null;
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
    // ceiling. Caller/sealed evidence wins; otherwise use the durable routing declaration. Runtime
    // capability files are refreshable diagnostics and are never required for this admission.
    providerMaxOutputTokens: suppliedCapacity ?? declaredCapacity ?? null,
    providerMaxOutputTokensSource: suppliedCapacity != null
      ? "sealed-route-authoritative"
      : declaredCapacity != null ? "routing-config" : null,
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
// This catches stale dispatch summaries that select a different provider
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
  let configured = [];
  try {
    const routing = JSON.parse(fs.readFileSync(path.join(MODULE_ROOT, "build", "config", "llm_routing.json"), "utf8"));
    configured = [...new Set([routing?.geminiLive?.preferredModel, ...(routing?.geminiLive?.fallbackModels || [])].map(value => String(value || "").trim()).filter(Boolean))];
  } catch { return false; }
  return String(route.requestedProvider || route.provider || "").trim().toLowerCase() === "gemini"
    && configured.includes(String(route.requestedModel || route.model || "").trim());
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

export function cacheFile(root, task, model, promptText, schemaVersion, maxTokens, jsonMode, mediaFingerprint = "", responseFormat = null, responseJsonSchema = null, creativeReuseIdentity = null, requestCacheIdentity = null) {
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
    creativeReuseIdentity: creativeReuseIdentity?.sha256 || creativeReuseIdentity || null,
    requestCacheIdentity: requestCacheIdentity?.sha256 || requestCacheIdentity || null,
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
function withSpendLedgerLock(root, fn) {
  const lockDir = path.join(root, "build", "analytics", "llm_spend.json.lock");
  fs.mkdirSync(path.dirname(lockDir), { recursive: true });
  const deadline = Date.now() + 15000;
  const owner = {pid: process.pid, acquiredAt: new Date().toISOString(), lockId: crypto.randomUUID()};
  for (;;) {
    try {
      fs.mkdirSync(lockDir);
      try { fs.writeFileSync(path.join(lockDir, "owner.json"), `${JSON.stringify(owner)}\n`, {flag: "wx"}); }
      catch (error) { fs.rmSync(lockDir, {recursive: true, force: true}); throw error; }
      break;
    }
    catch (error) {
      // Windows reports EPERM/EACCES (not EEXIST) while another process's rmdir of the lock is still pending; that is
      // contention, not a permission failure (2026-10-17: two concurrent qualification fixtures crashed the catalog run on it).
      if (!["EEXIST", "EPERM", "EACCES"].includes(error.code)) throw error;
      if (Date.now() > deadline) throw new Error(`llm_spend.json.lock held past 15s (${error.code}) -- possible stuck lock, refusing to proceed`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5 + Math.floor(Math.random() * 20));
    }
  }
  try { return fn(); }
  finally {
    try {
      const ownerPath = path.join(lockDir, "owner.json"), current = JSON.parse(fs.readFileSync(ownerPath, "utf8"));
      if (current.pid === owner.pid && current.lockId === owner.lockId) { fs.unlinkSync(ownerPath); fs.rmdirSync(lockDir); }
    } catch { /* do not remove a lock whose ownership cannot be proven */ }
  }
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
  if (/agent-space-quota-exhausted|claude-auth-required|claude-usage-limit|claude-desktop-unavailable|claude-timeout|agent-space-auth-required|agent-space-rate-limit|agent-space-unavailable|provider-deprecated/i.test(`${error?.code || ""} ${message}`)) {
    return String(error?.errorClass || error?.code || "provider-error").trim();
  }
  // A restricted worker token can be denied creation of the shared quota lock directory. This is
  // an infrastructure failure, not a provider response and not a reason to retry every item.
  if (/EPERM|EACCES/i.test(message) && /llm_(?:gemini_)?usage\.json\.lock|quota/i.test(message)) return "quota-state-unavailable";
  if (status === 429) return "rate-limit";
  // Providers can report quota exhaustion as HTTP 403 instead of 429. Keep it
  // distinct from unrelated permission/auth responses.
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

// W718 (2026-10-24): the journal is append-only, so a reader parses only the bytes appended since its last read. Re-reading
// the whole 40 MB / 25k-row journal on every call held the event loop ~1 s per LLM call and took 33% of EP001 P05 wall clock.
// The bytes just before the parsed offset are kept and compared on every read; a shrink, a rewrite or a legacy change re-reads all.
const SPEND_TAIL_PROBE_BYTES = 256;

function readFileRange(file, start, end) {
  const fd = fs.openSync(file, "r");
  try {
    const buffer = Buffer.alloc(Math.max(0, end - start));
    let offset = 0;
    while (offset < buffer.length) {
      const read = fs.readSync(fd, buffer, offset, buffer.length - offset, start + offset);
      if (!read) break;
      offset += read;
    }
    return buffer.subarray(0, offset);
  } finally { fs.closeSync(fd); }
}

function parseSpendJournal(text, rowsBefore) {
  if (text && !text.endsWith("\n")) throw new Error("llm_client: spend journal has a partial trailing record; refusing to undercount");
  return text.split(/\r?\n/).filter(Boolean).map((line, index) => {
    try { return JSON.parse(line); }
    catch (error) { throw new Error(`llm_client: malformed spend journal row ${rowsBefore + index + 1}; refusing to undercount: ${error.message}`); }
  });
}

function readSpendJournalTail(cached, journal) {
  let stat;
  try { stat = fs.statSync(journal); } catch (error) { if (error.code === "ENOENT") return false; throw error; }
  if (!cached.journalBytes || stat.size < cached.journalBytes) return false;
  if (stat.size === cached.journalBytes) return stat.mtimeMs === cached.journalMtimeMs; // touched without an append: re-read
  if (!readFileRange(journal, 0, cached.headProbe.length).equals(cached.headProbe)) return false;
  const probeStart = Math.max(0, cached.journalBytes - SPEND_TAIL_PROBE_BYTES);
  const bytes = readFileRange(journal, probeStart, stat.size);
  const probeLength = cached.journalBytes - probeStart;
  if (bytes.length < probeLength || !bytes.subarray(0, probeLength).equals(cached.tailProbe)) return false;
  const rows = parseSpendJournal(bytes.subarray(probeLength).toString("utf8"), cached.journalRows);
  for (const row of rows) cached.entries.push(row);
  cached.journalRows += rows.length;
  cached.journalBytes = probeStart + bytes.length;
  cached.journalMtimeMs = stat.mtimeMs;
  cached.tailProbe = Buffer.from(bytes.subarray(Math.max(0, bytes.length - SPEND_TAIL_PROBE_BYTES)));
  return true;
}

function readSpendEntriesLocked(root) {
  const {legacy, journal} = spendLedgerFiles(root);
  const legacyIdentity = statIdentity(legacy);
  const cached = spendLedgerCache.get(root);
  if (cached?.legacyIdentity === legacyIdentity && readSpendJournalTail(cached, journal)) return cached.entries;

  let legacyEntries = [];
  if (legacyIdentity !== "missing") {
    let doc;
    try { doc = JSON.parse(fs.readFileSync(legacy, "utf8")); }
    catch (error) { throw new Error(`llm_client: legacy spend ledger is malformed; refusing to undercount: ${error.message}`); }
    if (!Array.isArray(doc.entries)) throw new Error("llm_client: legacy spend ledger has no entries[]; refusing to undercount");
    legacyEntries = doc.entries;
  }

  let journalEntries = [], journalBytes = 0, journalMtimeMs = null, tailProbe = Buffer.alloc(0), headProbe = Buffer.alloc(0);
  let journalStat = null;
  try { journalStat = fs.statSync(journal); } catch (error) { if (error.code !== "ENOENT") throw error; }
  if (journalStat) {
    // Size comes from the bytes read, not the stat: an append between the two is picked up by the next tail read.
    const bytes = fs.readFileSync(journal);
    journalEntries = parseSpendJournal(bytes.toString("utf8"), 0);
    journalBytes = bytes.length;
    journalMtimeMs = journalStat.mtimeMs;
    tailProbe = Buffer.from(bytes.subarray(Math.max(0, bytes.length - SPEND_TAIL_PROBE_BYTES)));
    headProbe = Buffer.from(bytes.subarray(0, SPEND_TAIL_PROBE_BYTES));
  }
  const entries = [...legacyEntries, ...journalEntries];
  spendLedgerCache.set(root, {legacyIdentity, entries, journalRows: journalEntries.length, journalBytes, journalMtimeMs, tailProbe, headProbe});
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
    // The next read parses this append from the journal tail (W718).
  });
}

// Unreleased reservations for one episode/task/route revision. Calls written before revision scope
// existed remain visible to unscoped readers, but cannot block a newly configured route revision.
export function creativeCallsUsed(root, {episode, taskName, routeRevisionId = null, readOnly = false} = {}) {
  const key = String(episode || "").trim().toUpperCase(), task = String(taskName || "").trim();
  const revision = String(routeRevisionId || "").trim();
  const inspect = () => {
    const entries = readSpendEntriesLocked(root);
    const released = new Set(entries.filter(row => row?.creativeCallRelease === true).map(row => row.reservationId));
    return entries.filter(row => row?.creativeCallReservation === true && row.episode === key && row.task === task
      && (!revision || row.routeRevisionId === revision) && !released.has(row.reservationId)).length;
  };
  return readOnly ? inspect() : withSpendLedgerLock(root, inspect);
}

export function releaseCreativeCall(root, reservationId, reason) {
  if (!reservationId) return;
  return withSpendLedgerLock(root, () => {
    const entries = readSpendEntriesLocked(root);
    if (entries.some(row => row?.creativeCallRelease === true && row.reservationId === reservationId)) return;
    const reservation = entries.find(row => row?.creativeCallReservation === true && row.reservationId === reservationId) || {};
    const {dir, journal} = spendLedgerFiles(root);
    fs.mkdirSync(dir, {recursive: true});
    fs.appendFileSync(journal, `${JSON.stringify({at: new Date().toISOString(), creativeCallRelease: true, reservationId, task: reservation.task || "creative-call-release", episode: reservation.episode || null, provider: reservation.provider || "claude-local", model: reservation.model || "claude-opus-5-5", ...(reservation.routeRevisionId ? {routeRevisionId: reservation.routeRevisionId} : {}), ...(reservation.runId ? {runId: reservation.runId} : {}), reason: String(reason || "not-dispatched")})}\n`, "utf8");
    // The next read parses this append from the journal tail (W718).
  });
}

export function releaseCreativeCallForRun(root, runId, {classification = "engine-defect", reason = "creative-output-discarded"} = {}) {
  const requestedRunId = String(runId || "").trim();
  if (!requestedRunId) return {released: 0};
  return withSpendLedgerLock(root, () => {
    const entries = readSpendEntriesLocked(root);
    const released = new Set(entries.filter(row => row?.creativeCallRelease === true).map(row => row.reservationId));
    const reservations = entries.filter(row => row?.creativeCallReservation === true && row.runId === requestedRunId && !released.has(row.reservationId));
    if (!reservations.length) return {released: 0};
    const {dir, journal} = spendLedgerFiles(root);
    fs.mkdirSync(dir, {recursive: true});
    const at = new Date().toISOString();
    for (const reservation of reservations) {
      fs.appendFileSync(journal, `${JSON.stringify({at, creativeCallRelease: true, reservationId: reservation.reservationId, task: reservation.task, episode: reservation.episode, provider: reservation.provider, model: reservation.model, ...(reservation.routeRevisionId ? {routeRevisionId: reservation.routeRevisionId} : {}), runId: requestedRunId, classification: String(classification), reason: String(reason)})}\n`, "utf8");
    }
    // The next read parses this append from the journal tail (W718).
    return {released: reservations.length, reservationIds: reservations.map(row => row.reservationId)};
  });
}

export function reserveCreativeCall(root, {episode, taskName, maxCalls, provider = "claude-local", model = "claude-opus-5-5", routeRevisionId = null, runId = null, reuseIdentityHash = null} = {}) {
  const key = String(episode || "").trim().toUpperCase();
  const task = String(taskName || "").trim();
  const ceiling = Number(maxCalls);
  if (!/^EP\d{3}$/.test(key) || !task || !Number.isInteger(ceiling) || ceiling < 1) {
    return {ok: false, errorClass: "creative-call-budget-invalid", reason: "creative call budget needs EP###, taskName, and a positive integer ceiling"};
  }
  const revision = String(routeRevisionId || "").trim() || null;
  return withSpendLedgerLock(root, () => {
    const entries = readSpendEntriesLocked(root);
    const released = new Set(entries.filter(row => row?.creativeCallRelease === true).map(row => row.reservationId));
    const used = entries.filter(row => row?.creativeCallReservation === true && row.episode === key && row.task === task
      && (!revision || row.routeRevisionId === revision) && !released.has(row.reservationId)).length;
    if (used >= ceiling) return {ok: false, errorClass: "creative-call-ceiling", reason: `${task} used ${used}/${ceiling} authorized creative calls for ${key}`, routeRevisionId: revision};
    const reservationId = crypto.randomUUID();
    const {dir, journal} = spendLedgerFiles(root);
    fs.mkdirSync(dir, {recursive: true});
    fs.appendFileSync(journal, `${JSON.stringify({at: new Date().toISOString(), task, episode: key, provider, model, ...(revision ? {routeRevisionId: revision} : {}), ...(runId ? {runId: String(runId)} : {}), ...(reuseIdentityHash ? {reuseIdentityHash: String(reuseIdentityHash)} : {}), creativeCallReservation: true, reservationId, maxCalls: ceiling, outcome: "reserved"})}\n`, "utf8");
    // The next read parses this append from the journal tail (W718).
    return {ok: true, reservationId, used: used + 1, maxCalls: ceiling, routeRevisionId: revision};
  });
}

/** @returns {{total: number, unpricedCalls: number, unpricedModels: string[]}} `total` is a LOWER
 *  BOUND when unpricedCalls > 0 -- those calls really happened and really cost something, we just
 *  have no rate for them. Entries written before 2026-08-07 carry no `priced` field at all; those
 *  are legacy-unknown rather than known-unpriced and are not counted here, so historical records do
 *  not generate a warning nobody can act on. */
export function episodeSpendTotal(root, episode, {readOnly = false} = {}) {
  const entries = readOnly ? readSpendEntriesLocked(root) : withSpendLedgerLock(root, () => readSpendEntriesLocked(root));
  // W718: the total is folded forward over rows appended since the last call, in ledger order (the same additions as a full
  // pass). A full reload replaces the cached entries array and a pricing-table change re-prices from row zero.
  const cache = spendLedgerCache.get(root);
  const pricingIdentity = pricingTableFiles(root).map(file => { try { return statIdentity(file); } catch { return "unreadable"; } }).join("|");
  let aggregate = cache?.entries === entries ? cache.episodeSpend?.get(episode) : null;
  if (!aggregate || aggregate.pricingIdentity !== pricingIdentity) aggregate = {pricingIdentity, scanned: 0, total: 0, unpricedCalls: 0, unpricedModels: new Set()};
  // A failed reservation/rate-limit prediction can be ledgered as priced:false before a
  // provider accepts any body.  Such receipts have no token usage and therefore do not create
  // an unknown-cost lower bound; counting them made every later call repeat a misleading warning.
  // Keep genuinely unpriced receipts with observed usage visible to the budget guard.
  let total = aggregate.total;
  for (let index = aggregate.scanned; index < entries.length; index += 1) {
    const entry = entries[index];
    if (entry?.episode !== episode) continue;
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
      if (hasUsage) { aggregate.unpricedCalls += 1; aggregate.unpricedModels.add(`${entry.provider}/${entry.model}`); }
    }
  }
  aggregate.total = total;
  aggregate.scanned = entries.length;
  if (cache?.entries === entries) (cache.episodeSpend ||= new Map()).set(episode, aggregate);
  return {
    total,
    unpricedCalls: aggregate.unpricedCalls,
    unpricedModels: [...aggregate.unpricedModels],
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

export function geminiQuotaHeadroomExists(headroom) {
  if (headroom?.available) return true;
  if (headroom?.blockingDimension !== "dispatch") return false;
  return ["rpm", "tpm", "rpd"].every(dimension => Number(headroom.remaining?.[dimension]) > 0);
}

/** Read-only prediction used to move non-sealed video review to qualified Live only after every
 * configured Flash-Lite project/model bucket lacks RPM, TPM, or RPD headroom for this payload. */
export function geminiFlashLiteCapacityStatus(root = process.cwd(), env = {...loadEnv(root), ...process.env}, estimatedTokens = 0) {
  let routing;
  try { routing = JSON.parse(fs.readFileSync(path.join(root, "build", "config", "llm_routing.json"), "utf8")); }
  catch { return {exhausted: false, reason: "routing-config-unavailable", models: [], configuredKeys: 0}; }
  const task = routing?.tasks?.["media-review"] || {};
  const modelLimits = routing?.geminiModelLimits || {};
  const models = [...new Set([task.model, ...(task.fallbackModels || [])].map(String))]
    .filter(model => /flash-lite$/i.test(model) && Number(modelLimits[model]?.rpd) > 0);
  const keys = geminiConfiguredKeyBucketPairs(env);
  if (!models.length || !keys.length) return {exhausted: false, reason: !models.length ? "no-configured-flash-lite-models" : "no-configured-gemini-keys", models, configuredKeys: keys.length};
  const modelHeadroom = models.map(model => {
    let availableKeys = 0;
    const bestRemaining = {rpm: 0, tpm: 0, rpd: 0};
    const blockedDimensions = new Set();
    for (const key of keys) {
      const headroom = quotaHeadroom(root, model, key.index, modelLimits[model], key.bucketId, "gemini", estimatedTokens);
      for (const dimension of ["rpm", "tpm", "rpd"]) {
        bestRemaining[dimension] = Math.max(bestRemaining[dimension], Number(headroom.remaining?.[dimension] || 0));
      }
      if (geminiQuotaHeadroomExists(headroom)) availableKeys += 1;
      else if (headroom.blockingDimension) blockedDimensions.add(headroom.blockingDimension);
      else for (const dimension of ["rpm", "tpm", "rpd"]) {
        if (Number(modelLimits[model]?.[dimension]) > 0 && Number(headroom.remaining?.[dimension] || 0) <= 0) blockedDimensions.add(dimension);
      }
    }
    return {model, availableKeys, bestRemaining, blockedDimensions: [...blockedDimensions].sort()};
  });
  return {exhausted: modelHeadroom.every(row => row.availableKeys === 0), reason: "all-flash-lite-key-capacity-exhausted", estimatedTokens: Number(estimatedTokens) || 0, models: modelHeadroom, configuredKeys: keys.length};
}
// Compatibility export for existing diagnostics; the gate now checks every quota dimension.
export const geminiFlashLiteRpdStatus = geminiFlashLiteCapacityStatus;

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
// W731 (EP001 P05 2026-10-24): eleven provider-capacity 429s on four keys put gemini-3.5-flash-lite on an 8 minute model-wide
// block (the quota-window ladder 60 s -> 2 -> 4 -> 8 min), idling all 19 independent keys; P05 judged ~2 of every ~10 minutes.
// Capacity is a brief overload signal, not a quota window: its shared pause follows the provider hint (at least 5 s) and never
// grows past 30 s, callers wait out a pause that short instead of failing, and an adaptive per-model concurrency gate (halved on
// capacity, +1 after each full round of successes) stops the next wave from forming. Quota-window pauses keep the ladder.
export const GEMINI_CAPACITY_PAUSE_MIN_MS = 5_000, GEMINI_CAPACITY_PAUSE_MAX_MS = 30_000, GEMINI_SHARED_PAUSE_WAIT_MAX_MS = 30_000;
export const GEMINI_ADAPTIVE_CONCURRENCY = Object.freeze({initial: 64, min: 8, max: 64, decreaseIntervalMs: 2_000});
const geminiSlots = new Map();
const slotState = model => { let row = geminiSlots.get(model); if (!row) geminiSlots.set(model, row = {limit: GEMINI_ADAPTIVE_CONCURRENCY.initial, active: 0, successes: 0, waiting: [], lastDecreaseAt: 0}); return row; };
const drainGeminiSlots = row => { while (row.active < row.limit && row.waiting.length) { const next = row.waiting.shift(); clearTimeout(next.timer); row.active++; next.resolve(); } };
/** Wait for an adaptive slot for one network attempt; a wait beyond waitMs fails typed and retryable (no request was sent). */
export function acquireGeminiSlot(model, waitMs = Infinity) {
  const row = slotState(model);
  if (row.active < row.limit) { row.active++; return Promise.resolve(); }
  return new Promise((resolve, reject) => {
    const entry = {resolve, timer: null};
    if (Number.isFinite(waitMs)) entry.timer = setTimeout(() => { row.waiting.splice(row.waiting.indexOf(entry), 1); reject(Object.assign(new Error(`${model} adaptive concurrency slot wait exceeded the caller's bound`), {status: 429, errorClass: "rate-limit-predicted", code: "rate-limit-predicted", retryable: true, retryAfterMs: 5_000})); }, Math.max(0, waitMs));
    row.waiting.push(entry);
  });
}
export function releaseGeminiSlot(model, outcome) {
  const row = slotState(model); row.active = Math.max(0, row.active - 1);
  // W734 (EP001 P05 2026-10-24 23:00): +1 per round took ~16 min to climb 8 -> 64 at a 17 s judge latency after a capacity wave;
  // each full round of successes now grows the limit by a quarter (8 -> 63 in ten rounds, ~3 min), still halved by the next wave.
  if (outcome === "success" && ++row.successes >= row.limit) { row.successes = 0; row.limit = Math.min(GEMINI_ADAPTIVE_CONCURRENCY.max, row.limit + Math.max(1, Math.floor(row.limit / 4))); }
  drainGeminiSlots(row);
}
/** A provider-capacity 429 halves the model's concurrency (at most once per decreaseIntervalMs, so one burst halves it once). */
export function geminiCapacitySignal(model, now = Date.now()) {
  const row = slotState(model);
  if (now - row.lastDecreaseAt >= GEMINI_ADAPTIVE_CONCURRENCY.decreaseIntervalMs) { row.limit = Math.max(GEMINI_ADAPTIVE_CONCURRENCY.min, Math.floor(row.limit / 2)); row.successes = 0; row.lastDecreaseAt = now; }
  return row.limit;
}
export function geminiSlotLimit(model) { return slotState(model).limit; }
/** Milliseconds until every requested model leaves its shared pause (0 when any model is usable now). */
export function sharedGeminiPauseRemainingMs(root, models, now = Date.now()) {
  const observations = Object.values(loadLimitState(root)?.observations || {});
  const remaining = models.map(model => {
    const persisted = observations.filter(row => row?.provider === "gemini" && row?.model === model && !row?.scopeIdHash && row?.classification === "shared-scope-rate-limited").map(row => Date.parse(row.eligibleAt || "") || 0);
    return Math.max(0, Math.max(exhaustedGeminiModels.get(`shared:${model}`) || 0, ...persisted) - now);
  });
  return remaining.length ? Math.min(...remaining) : 0;
}
export function recordSharedGeminiCooldown(root, model, bucket, eligibleAt, retryAfterMs, allowInference = false, minBuckets = 3, capacity = false) {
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
    ["rate-limited", "quota-window-exhausted", "shared-scope-rate-limited", "provider-capacity"].includes(row?.classification) &&
    Date.parse(row.observedAt || "") >= now - GEMINI_SHARED_SCOPE_INFERENCE_WINDOW_MS && Date.parse(row.eligibleAt || "") > now,
  );
  const buckets = new Set(recent.map(row => row.scopeIdHash));
  buckets.add(bucket);
  // Three independent credential buckets failing the same model in one short window is strong
  // evidence that the provider is enforcing a project/model boundary, not that three keys died.
  // Persist one unscoped observation so sibling processes stop rotating through the same outage.
  if (buckets.size < minBuckets) return false;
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
  const baseMs = capacity ? Math.max(GEMINI_CAPACITY_PAUSE_MIN_MS, Number(retryAfterMs || 0)) : Math.max(60_000, Number(retryAfterMs || 0));
  const cooldownMs = Math.min(capacity ? GEMINI_CAPACITY_PAUSE_MAX_MS : 15 * 60_000, baseMs * (2 ** Math.max(0, level - 1)));
  const at = capacity ? now + cooldownMs : Math.max(Date.parse(eligibleAt) || now + 60_000, now + cooldownMs);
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
// W735 (EP001 P05 2026-10-24 23:03): the set never expired - a combo left it only by succeeding, yet an excluded combo is never
// tried again - so once a provider-capacity wave touched all 19 keys every judge call failed locally in ~150 ms for the rest of
// the process while Google answered direct requests. Exclusions now carry an expiry: the provider's eligibleAt for 429/403,
// a short transport cool-off, an hour for a dead credential. Within one call the walk still never retries a failed combo.
export const GEMINI_COMBO_EXCLUSION_MS = Object.freeze({transport: 30_000, credential: 60 * 60_000, fallback: 60_000});
const exhaustedGeminiCombos = new Map();
export function geminiComboExcluded(comboKey, now = Date.now()) {
  const until = exhaustedGeminiCombos.get(comboKey);
  if (until === undefined) return false;
  if (until > now) return true;
  exhaustedGeminiCombos.delete(comboKey);
  return false;
}
export function excludeGeminiCombo(comboKey, untilMs) { exhaustedGeminiCombos.set(comboKey, Math.max(exhaustedGeminiCombos.get(comboKey) || 0, untilMs)); }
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

export function geminiReviewRetryPolicy(taskName) {
  if (taskName === "gemini-media-escalator") return {attemptCap:3,maxPhysicalAttempts:3,continueAfterTransportPair:false,retrySameKeyTransport:false};
  if (taskName === "semantic-frame-review") {
    return {attemptCap: 2, maxPhysicalAttempts: 8, continueAfterTransportPair: true, retrySameKeyTransport: false};
  }
  if (["media-review", "media-review-structured", "media-review-strong"].includes(taskName)) {
    return {attemptCap: 2, maxPhysicalAttempts: 4, continueAfterTransportPair: false, retrySameKeyTransport: true};
  }
  return {attemptCap: GEMINI_KEYS_PER_MODEL_ATTEMPT_CAP, maxPhysicalAttempts: null, continueAfterTransportPair: false, retrySameKeyTransport: true};
}

/** Keep one truncation retry inside the model's output cap while reserving the global 35% headroom. */
export function geminiReviewRetryMaxTokens(maxTokens, modelMaxOutputTokens) {
  const requested = Number(maxTokens);
  const capacity = Number(modelMaxOutputTokens);
  if (!Number.isSafeInteger(requested) || requested < 1 || !Number.isSafeInteger(capacity) || capacity < 1) {
    throw new TypeError("Gemini review retry requires positive integer output budgets");
  }
  return Math.min(2 * requested, Math.floor(capacity / 1.35));
}

/** Keep configured model order while trying the greatest predicted quota headroom first per
 * model. Recency is a deterministic tie-breaker; it no longer starves a bucket with more room. */
export function orderGeminiAttemptCombos(combos = [], {modelRank = new Map(), headroomByCombo = new Map(), recency = []} = {}) {
  return (Array.isArray(combos) ? combos : []).slice().sort((a, b) => {
    const rank = (modelRank.get(a.model) ?? Number.MAX_SAFE_INTEGER) - (modelRank.get(b.model) ?? Number.MAX_SAFE_INTEGER);
    if (rank) return rank;
    const headroom = (headroomByCombo.get(`${a.model}::${a.keyIndex}`) ?? 0) - (headroomByCombo.get(`${b.model}::${b.keyIndex}`) ?? 0);
    if (headroom) return -headroom;
    return (recency[a.keyIndex] ?? 0) - (recency[b.keyIndex] ?? 0) || a.keyIndex - b.keyIndex;
  });
}

function modelCooldownActive(model, bucket = "legacy") {
  const until = Math.max(exhaustedGeminiModels.get(`${bucket}:${model}`) || 0, exhaustedGeminiModels.get(`shared:${model}`) || 0);
  if (until > Date.now()) return true;
  exhaustedGeminiModels.delete(`${bucket}:${model}`);
  exhaustedGeminiModels.delete(`shared:${model}`);
  return false;
}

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

function persistedModelCooldown(root, model, bucket = null) {
  const observations = Object.values(loadLimitState(root)?.observations || {});
  const now = Date.now();
  return observations.some(row => row?.provider === "gemini" && row?.scope === "project-model-endpoint" &&
    row?.model === model && row?.classification === "shared-scope-rate-limited" && !row?.scopeIdHash &&
    Date.parse(row?.eligibleAt || "") > now) || Boolean(bucket && observations.some(row =>
      row?.provider === "gemini" && row?.scope === "project-model-endpoint" && row?.model === model &&
      row?.scopeIdHash === bucket &&
      ["rate-limited", "quota-window-exhausted", "permission-blocked"].includes(row?.classification) &&
      Date.parse(row?.eligibleAt || "") > now,
    ));
}
function earliestGeminiAlternativeMs(root, models = [], keyCount = 0, geminiModelLimits = {}, buckets = [], provider = "gemini", estimatedTokens = 0) {
  const now = Date.now();
  let best = Infinity;
  for (const model of models || []) for (let keyIndex = 0; keyIndex < keyCount; keyIndex += 1) {
    const bucket = buckets[keyIndex] ?? null;
    const capacity = quotaHeadroom(root, model, keyIndex, geminiModelLimits?.[model], bucket, provider, estimatedTokens);
    const sharedWait = Object.values(loadLimitState(root)?.observations || {})
      .filter(row => row?.provider === "gemini" && row?.scope === "project-model-endpoint" &&
        row?.model === model && row?.classification === "shared-scope-rate-limited" && !row?.scopeIdHash)
      .reduce((wait, row) => Math.max(wait, Math.max(0, Date.parse(row?.eligibleAt || "") - now)), 0);
    const wait = Math.max(sharedWait, geminiQuotaHeadroomExists(capacity) ? 0 : Number(capacity.retryAfterMs || 0));
    best = Math.min(best, wait);
  }
  return Number.isFinite(best) ? best : 0;
}

/**
 * Conservative fallback when the provider's countTokens endpoint is unavailable.
 * This is intentionally an upper bound: it may defer a call earlier than necessary,
 * but it can never make the shared TPM ledger under-count a multimodal request.
 */
export function conservativeGeminiInputTokens(userText = "", media = []) {
  const textTokens = Math.max(1, Math.ceil(Buffer.byteLength(String(userText || ""), "utf8") / 4));
  const mediaTokens = (Array.isArray(media) ? media : []).reduce((sum, item) => {
    const declaredBytes = Number(item?.byteLength);
    const bytes = Number.isFinite(declaredBytes) && declaredBytes >= 0
      ? declaredBytes
      : Buffer.byteLength(String(item?.base64 || ""), "base64");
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
 * Flash-Lite. Low-RPD strong Flash models belong only to the finalist route.
 */
export function mediaReviewModelOrder(models = [], gemmaOrder = [], { callHasAudio = false } = {}) {
  const available = Array.isArray(models) ? models : [];
  if (callHasAudio) return available.filter((model) => /gemini-.*flash-lite$/i.test(model));
  return [
    ...available.filter((model) => Array.isArray(gemmaOrder) && gemmaOrder.includes(model)),
    ...available.filter((model) => /gemini-.*flash-lite$/i.test(model) && !(Array.isArray(gemmaOrder) && gemmaOrder.includes(model))),
  ];
}

/**
 * countTokens body for one generateContent payload. The endpoint rejects a top-level systemInstruction ("Unknown name
 * systemInstruction", live 2026-10-16: every strict-media P12/P09 count failed TOKEN_COUNT_UNAVAILABLE); a payload with a system
 * instruction is counted as a full generateContentRequest so the measurement covers exactly what is sent.
 */
export function geminiCountTokensRequestBody({ model, body }) {
  if (!body?.systemInstruction) return { contents: body.contents };
  return { generateContentRequest: { model: String(model).startsWith("models/") ? model : `models/${model}`, systemInstruction: body.systemInstruction, contents: body.contents } };
}

const geminiTokenCountCache = new Map();
const GEMINI_TOKEN_COUNT_CACHE_TTL_MS = 10 * 60_000;

async function countGeminiInputTokens({ base, model, key, body, userText, media, requireExact = false, onRequest = null }) {
  const requestBody = geminiCountTokensRequestBody({ model, body });
  const cacheKey = crypto.createHash("sha256").update(JSON.stringify({ model, requestBody })).digest("hex");
  const cached = geminiTokenCountCache.get(cacheKey);
  if (cached && Date.now() - cached.at < GEMINI_TOKEN_COUNT_CACHE_TTL_MS) return cached;
  try {
    if (typeof onRequest === "function") onRequest();
    // countTokens is a preflight measurement of the exact multimodal payload.  It
    // is intentionally not retried across keys: a measurement failure must not
    // create the same fallback amplification as a generation 429.
    const json = await requestJson(`${base}/v1beta/models/${encodeURIComponent(model)}:countTokens`, {
      method: "POST",
      headers: { "x-goog-api-key": key, "content-type": "application/json" },
      body: JSON.stringify(requestBody),
    }, 30_000, requireExact ? 0 : 1);
    const tokens = Number(json?.totalTokens || json?.total_tokens || 0);
    if (!Number.isFinite(tokens) || tokens <= 0) throw new Error("countTokens returned no totalTokens");
    const result = { tokens, source: "gemini-countTokens", at: Date.now() };
    geminiTokenCountCache.set(cacheKey, result);
    return result;
  } catch (error) {
    if (requireExact) throw strictMediaError("token-count-unavailable", "Gemini countTokens failed for the exact actual-media payload", "TOKEN_COUNT_UNAVAILABLE");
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

export async function waitForDispatchSlot(handle, deadlineAt = Infinity) {
  const dispatchAt = Number(handle?.dispatchAt || 0);
  const waitMs = dispatchAt - Date.now();
  if (dispatchAt > deadlineAt) throw Object.assign(new Error("Gemini media dispatch slot exceeds the total wall-time bound"), {code:"MEDIA_WALL_TIMEOUT",errorClass:"media-wall-timeout",retryable:true});
  if (waitMs > 0) await new Promise(resolve => setTimeout(resolve, waitMs));
}

// MODEL FALLBACK (2026-08-15, capacity-first):
// The Lite models carry the high-volume free-tier budget (500 RPD/15 RPM) while flagship Flash
// models carry only 20 RPD/5 RPM. The routing file therefore orders Lite before flagship models;
// task-specific flagship routes still get first choice when explicitly configured (audio review
// and semantic QA), while bulk image review uses Gemma then Lite so a review batch cannot burn
// the small flagship pool before reaching the models sized for the workload. Iterate model-major,
// key-minor and never bypass the persisted bucket/cooldown checks.
/** W602: the exact generateContent body (exported so the Google request layout is unit-tested). */
export function buildGeminiRequestBody({ models, userText, media, systemText = null, googleRequestFormat = null, jsonMode = false, maxTokens = 2000, responseFormat = null, responseJsonSchema = null }) {
  const googleFormat = googleRequestFormat && models.every(model => /^gemini-[34]/.test(model)) ? googleRequestFormat : null;
  if (googleRequestFormat && !googleFormat) throw Object.assign(new Error(`llm_client: googleRequestFormat needs Gemini 3+ models, got ${models.join(",")}`), {errorClass: "route-config-invalid", retryable: false, preDispatch: true});
  const mediaPart = item => ({ inline_data: { mime_type: item.mimeType, data: item.base64 },
    ...(googleFormat?.mediaResolution && item.mimeType?.startsWith("image/") ? { media_resolution: { level: item.mediaResolution || googleFormat.mediaResolution } } : {}) });
  const parts = googleFormat
    ? [...(media || []).flatMap(item => [...(item.label ? [{ text: item.label }] : []), mediaPart(item)]), { text: userText }]
    : [{ text: userText }, ...(media || []).map(mediaPart)];
  // jsonMode was previously accepted by callLlm() but never threaded through to the actual Gemini
  // request -- callers relied entirely on prompt wording to get JSON back. Flash models mostly
  // complied anyway, which hid the gap; Gemma (much smaller, wired in 2026-07-30 for triage) does
  // not, producing near-constant "response did not parse as JSON" retries. responseMimeType and
  // responseJsonSchema are Gemini's native structured-output fields; use the schema when the
  // caller has a concrete contract instead of leaving shape enforcement to prompt wording.
  const generationConfig = geminiGenerationConfig({jsonMode, maxTokens, responseFormat, responseJsonSchema});
  if (googleFormat?.thinkingLevel) generationConfig.thinkingConfig = { thinkingLevel: googleFormat.thinkingLevel };
  const body = { ...(googleFormat && systemText ? { systemInstruction: { parts: [{ text: systemText }] } } : {}), contents: [{ parts }], generationConfig };
  return body;
}

/**
 * Cooldown for a Gemini 429/403 on one key: the provider's retry-after or reset time, at least 1 s. A body without a parseable
 * reset time gave Date.parse("")=NaN -> NaN cooldown -> "Invalid time value", so the call failed as a non-retryable unknown
 * error instead of cooling this key and rotating (P05 tie-break live check 2026-10-15).
 */
export function geminiRateLimitCooldownMs({providerObservation = null, error = null, now = Date.now()} = {}) {
  const providerWait = Number(providerObservation?.retryAfterMs || error?.retryAfterMs || 0) || 0;
  const observedEligibleMs = Date.parse(providerObservation?.eligibleAt || "");
  const observationWait = Number.isFinite(observedEligibleMs) ? Math.max(0, observedEligibleMs - now) : 0;
  return Math.max(1_000, providerWait, observationWait);
}

async function callGemini({ root, env, models, userText, media, maxTokens, geminiModelLimits, jsonMode, responseFormat = null, responseJsonSchema, attemptCap, maxPhysicalAttempts, continueAfterTransportPair = false, retrySameKeyTransport = true, allowedProviderProjectKeyBuckets = [], actualMediaRequestId = null, actualMediaManifest = null, actualMediaCountTokenLimit = 8, pAudioRequestId = null, pAudioManifest = null, actualMediaDeadlineAt = Infinity, strictMediaTaskName = null, systemText = null, googleRequestFormat = null, maxDispatchWaitMs = Infinity }) {
  const assertWallTime=()=>{if(Date.now()>=actualMediaDeadlineAt)throw Object.assign(new Error("Gemini media total wall-time bound expired"),{code:"MEDIA_WALL_TIMEOUT",errorClass:"media-wall-timeout",retryable:true});};
  const trace=phase=>{if(process.env.GEMINI_MEDIA_TRACE==="1"&&Number.isFinite(actualMediaDeadlineAt))console.error(`GEMINI_MEDIA_STEP ${new Date().toISOString()} ${strictMediaTaskName||"gemini-media-escalator"} ${phase}`);};
  const strictActualMedia = Boolean(actualMediaRequestId);
  const strictPAudio = Boolean(pAudioRequestId);
  const strictMedia = strictActualMedia || strictPAudio;
  const strictRequestId = strictActualMedia ? actualMediaRequestId : pAudioRequestId;
  const strictManifest = strictActualMedia ? actualMediaManifest : pAudioManifest;
  const configuredPairs = geminiConfiguredKeyBucketPairs(env);
  if (!configuredPairs.length) {
    const error = new Error("llm_client: GEMINI_API_KEY is missing or PENDING in .env");
    error.errorClass = "credential-required";
    error.preDispatch = true;
    throw error;
  }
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
  const base = strictPAudio ? "https://generativelanguage.googleapis.com" : String(env.GEMINI_BASE_URL || "https://generativelanguage.googleapis.com").replace(/\/$/, "");
  const sharedAdmission = createGeminiAdmission({root});
  // W602 Google request format (ai.google.dev image-understanding / media-resolution / gemini-3, 2026-10): a route that opts in
  // sends its system prompt as systemInstruction (otherwise it was dropped on this path), each media item after its own text
  // label with a per-part media_resolution, the instruction AFTER the media, and an explicit thinkingLevel. Gemini 3+ only.
  const body = buildGeminiRequestBody({ models, userText, media, systemText, googleRequestFormat, jsonMode, maxTokens, responseFormat, responseJsonSchema });
  const serializedBody = JSON.stringify(body);
  if (strictMedia && Buffer.byteLength(serializedBody, "utf8") > GEMINI_ACTUAL_MEDIA_BODY_MAX) throw strictMediaError("packet-too-large", "serialized strict-media request exceeds the contract byte ceiling", "PACKET_TOO_LARGE");

  const allCombos = [];
  for (const model of models) for (let keyIndex = 0; keyIndex < keys.length; keyIndex++) {
    if (blockedBuckets.has(buckets[keyIndex])) continue;
    if (sealedBuckets.length && !sealedBuckets.includes(buckets[keyIndex])) continue;
    allCombos.push({ model, keyIndex });
  }
  if (!allCombos.length) {
    const error = new Error("llm_client: every configured Gemini credential is permanently blocked; provision a working key before retrying");
    error.errorClass = "credential-blocked";
    error.preDispatch = true;
    throw error;
  }
  // FAIL CLOSED ON KNOWN-EXHAUSTED COMBOS (2026-07-30, user-directed: "if it already knows keys have
  // reached limit it should stop trying them otherwise this shows as attempted abuse"). Previously,
  // once every combo was marked exhausted (either by this in-process 429/403 memory, or by the
  // persisted-ledger predictedAvailable check below coming back empty), the client fell back to
  // retrying ALL of them for real anyway -- repeatedly hammering keys it already knew were over
  // quota. checkAvailability's ledger check is a rolling 24h window computed from real call
  // timestamps, so it already self-corrects as the window ages past midnight-style resets -- there is
  // no "quota may have reset" case it misses that justifies blindly re-hitting a known-exhausted key.
  // If nothing is predicted available, fail the call immediately with no network request instead.
  // W731: a short shared pause (capacity) is waited out instead of failing the caller into a deferral; a long one still fails fast.
  const sharedPauseMs = sharedGeminiPauseRemainingMs(root, models);
  if (sharedPauseMs > 0 && sharedPauseMs <= Math.min(GEMINI_SHARED_PAUSE_WAIT_MAX_MS, maxDispatchWaitMs) && Date.now() + sharedPauseMs < actualMediaDeadlineAt) {
    await new Promise(resolve => setTimeout(resolve, sharedPauseMs + Math.floor(Math.random() * 1_000)));
    for (const model of models) modelCooldownActive(model);
  }
  let combos = allCombos.filter((c) => !geminiComboExcluded(`${c.model}::${c.keyIndex}`) &&
    !modelCooldownActive(c.model, buckets[c.keyIndex]) && !persistedModelCooldown(root, c.model, buckets[c.keyIndex]));

  // Preserve model priority, then spread calls toward the key with the most predicted remaining
  // quota headroom. Recency is only a tie-breaker, so a heavily-used key stops receiving work while
  // another bucket has substantially more RPM/RPD/TPM capacity.
  const recency = keyRecencyTable(root, keys.length, models, buckets);
  const modelRank = new Map(models.map((m, i) => [m, i]));
  const estimatedInputTokens = conservativeGeminiInputTokens(userText, media);
  const estimatedRequestTokens = estimatedInputTokens;
  const headroomByCombo = new Map(combos.map(combo => [
    `${combo.model}::${combo.keyIndex}`,
    quotaHeadroom(root, combo.model, combo.keyIndex, geminiModelLimits?.[combo.model], buckets[combo.keyIndex], "gemini", estimatedRequestTokens).headroomRatio,
  ]));
  combos = orderGeminiAttemptCombos(combos, {modelRank, headroomByCombo, recency});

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
  const predictedAvailable = combos.filter(c => geminiQuotaHeadroomExists(quotaHeadroom(root, c.model, c.keyIndex, geminiModelLimits?.[c.model], buckets[c.keyIndex], "gemini", estimatedRequestTokens)));
  if (!predictedAvailable.length) {
    const waitMs = earliestGeminiAlternativeMs(root, models, keys.length, geminiModelLimits, buckets, "gemini", estimatedRequestTokens);
    const cooldownMs = Math.max(1_000, waitMs || 0);
    const eligibleAt = new Date(Date.now() + cooldownMs).toISOString();
    // Persist the aggregate prediction, not just the in-memory refusal. A new
    // worker/process must observe the same project cooldown and remain quiet
    // until the rolling window has a real eligible slot again.
    const anyModelHeadroom = allCombos.some(combo => geminiQuotaHeadroomExists(quotaHeadroom(root, combo.model, combo.keyIndex, geminiModelLimits?.[combo.model], buckets[combo.keyIndex], "gemini", estimatedRequestTokens)));
    if (!anyModelHeadroom) recordLimitObservation(root, {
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
  // The cap bounds NETWORK attempts per model, not keys considered (2026-10-17): concurrent calls rank keys identically, so with
  // the order cut to the first 2-4 keys a key a sibling had just claimed used up a slot and the call failed locally ("aggregate
  // reservations were claimed") while most of the 19 keys sat idle. A locally refused key now costs nothing; the call moves on.
  const keyAttemptCap = Math.max(1, Number(attemptCap) || GEMINI_KEYS_PER_MODEL_ATTEMPT_CAP);
  const attemptOrder = capGeminiAttemptOrder(predictedAvailable, Number.MAX_SAFE_INTEGER);
  const networkAttemptsByModel = new Map();
  const physicalAttemptLimit = Number(maxPhysicalAttempts) > 0 ? Math.max(1, Math.floor(Number(maxPhysicalAttempts))) : Infinity;

  // attempts counts combos actually TRIED, not combos considered -- a combo skipped because another
  // concurrent call claimed its remaining room never reached the network, so counting it would
  // overstate how hard this call worked. Surfaced on the return value and recorded in the spend
  // ledger: "succeeded on the 5th key" and "succeeded immediately" cost the same USD but mean very
  // different things about quota health, and the ledger could not tell them apart.
  let json, lastError, modelUsed, providerProjectKeyBucket = null, attempts = 0, countTokensCalls = 0, inputTokenSource = "unknown", exactInputTokens = 0, actualMediaStartedAt = null;
  for (let n = 0; n < attemptOrder.length && attempts < physicalAttemptLimit; n++) {
    assertWallTime();
    trace("countTokens");
    const { model, keyIndex } = attemptOrder[n];
    const comboKey = `${model}::${keyIndex}`;
    if ((networkAttemptsByModel.get(model) || 0) >= keyAttemptCap) continue;
    if (modelCooldownActive(model, buckets[keyIndex])) continue;
    // Concurrent callers may have built their attempt order before a sibling observed a
    // provider-wide outage. Re-check the persisted unscoped model cooldown before every network
    // attempt so those already-running calls stop at the circuit boundary instead of continuing
    // to rotate through every credential after the shared signal is known.
    if (persistedModelCooldown(root, model, buckets[keyIndex])) {
      const error = new Error(`llm_client: Gemini model ${model} is provider-deferred after a shared quota signal`);
      error.status = 429;
      error.retryAfterMs = Math.max(1_000, earliestGeminiAlternativeMs(root, [model], keys.length, geminiModelLimits, buckets, "gemini", estimatedRequestTokens));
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
    let tokenCount;
    try { tokenCount = await countGeminiInputTokens({ base, model, key: keys[keyIndex], body, userText, media, requireExact: strictMedia, onRequest: strictMedia ? () => { if (countTokensCalls >= actualMediaCountTokenLimit) throw strictMediaError("token-count-unavailable", "strict-media countTokens invocation cap was reached", "TOKEN_COUNT_UNAVAILABLE"); countTokensCalls += 1; } : null }); }
    catch (error) { assertWallTime(); if (strictMedia) { error.attempts = attempts; error.countTokensCalls = countTokensCalls; } throw error; }
    assertWallTime();
    trace("admission");
    if (strictMedia && tokenCount.source !== "gemini-countTokens") throw strictMediaError("token-count-unavailable", "strict-media dispatch requires exact countTokens", "TOKEN_COUNT_UNAVAILABLE");
    const contextWindow = strictMedia ? 1_048_576 : 0;
    const requestTokenBudget = tokenCount.tokens;
    if (strictMedia && requestTokenBudget + Number(maxTokens) > contextWindow) throw strictMediaError("output-budget-rejected", "measured input plus reserved output exceeds the pinned context window", "OUTPUT_BUDGET_REJECTED");
    exactInputTokens = requestTokenBudget;
    let admissionReservation;
    try {
      const admissionRequestId = !strictMedia || attempts === 0 ? (strictMedia ? strictRequestId : crypto.randomUUID()) : `${crypto.createHash("sha256").update(strictRequestId).digest("hex").slice(0,32)}:attempt-${attempts+1}`;
      admissionReservation = sharedAdmission.reserve({
        requestId: admissionRequestId, task: strictMedia ? (strictMediaTaskName || GEMINI_ACTUAL_MEDIA_TASK) : "llm-review", model,
        candidates: [{projectId: buckets[keyIndex], keyFingerprint: geminiKeyFingerprint(keys[keyIndex]), keyLabel: pairs[keyIndex].name}],
        inputTokens: requestTokenBudget, maxOutputTokens: Number(maxTokens), priority: "normal",
      });
    } catch (error) {
      lastError = error;
      if (error?.retryable || ["GEMINI_RPM_EXCEEDED", "GEMINI_TPM_EXCEEDED", "GEMINI_RPD_EXCEEDED"].includes(error?.code)) continue;
      throw error;
    }
    const reserved = reserveIfAvailable(root, model, keyIndex, geminiModelLimits?.[model], requestTokenBudget, buckets[keyIndex], undefined, "gemini");
    if (!reserved) {
      sharedAdmission.reconcile({reservationId: admissionReservation.reservationId, outcome: "not-dispatched"});
      continue; // both the shared authority and the legacy predictor must admit the attempt
    }
    // A caller may bound how long a paced slot may wait (W606 live check 2026-10-16: a 3.8 Flash escalation slept until the
    // exhausted daily window reopened and hung its stage). A slot beyond the bound is released untried; the call then fails typed.
    if (Number(reserved?.dispatchAt || 0) - Date.now() > maxDispatchWaitMs || Number(reserved?.dispatchAt || 0) > actualMediaDeadlineAt) {
      releaseReservation(reserved);
      sharedAdmission.reconcile({reservationId: admissionReservation.reservationId, outcome: "not-dispatched"});
      lastError = Object.assign(new Error(`${model} slot is beyond the caller's dispatch wait bound`), {status: 429, errorClass: "rate-limit-predicted", code: "rate-limit-predicted", retryable: true, nextEligibleAt: new Date(Number(reserved.dispatchAt)).toISOString()});
      continue;
    }
    attempts += 1;
    networkAttemptsByModel.set(model, (networkAttemptsByModel.get(model) || 0) + 1);
    trace("dispatch-wait");
    try { await waitForDispatchSlot(reserved, actualMediaDeadlineAt); assertWallTime(); }
    catch(error){releaseReservation(reserved);sharedAdmission.reconcile({reservationId:admissionReservation.reservationId,outcome:"not-dispatched"});throw error;}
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
      sharedAdmission.reconcile({reservationId: admissionReservation.reservationId, outcome: "not-dispatched"});
      const error = new Error("llm_client: Gemini configured key/bucket no longer matches the sealed provider project/key bucket set");
      error.errorClass = "resolved-provider-mismatch";
      error.retryable = false;
      error.attempts = attempts;
      throw error;
    }
    // W731: the network attempt waits for an adaptive per-model slot (halved on provider capacity, +1 per full round of successes).
    try { await acquireGeminiSlot(model, Math.min(maxDispatchWaitMs, Math.max(0, actualMediaDeadlineAt - Date.now()))); }
    catch (error) { releaseReservation(reserved); sharedAdmission.reconcile({reservationId: admissionReservation.reservationId, outcome: "not-dispatched"}); lastError = error; continue; }
    try {
      sharedAdmission.markDispatched({reservationId: admissionReservation.reservationId});
      if (strictMedia) actualMediaStartedAt = new Date().toISOString();
      trace("generateContent");
      json = await requestJson(`${base}/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: "POST",
        headers: { "x-goog-api-key": livePair.key, "content-type": "application/json" },
        body: serializedBody,
      }, 120000, strictMedia ? 0 : (retrySameKeyTransport && !isLastCombo ? 1 : 0)); // strict media never replays an uncertain request
      // Both success and failure spend this combo's RPM/RPD -- record it regardless of outcome.
      // Tokens are known only on success (a failed request never returned usageMetadata).
      await recordCall(root, model, keyIndex, Number(json?.usageMetadata?.promptTokenCount || requestTokenBudget), buckets[keyIndex]);
      sharedAdmission.reconcile({reservationId: admissionReservation.reservationId, outcome: "success", actualInputTokens: Number(json?.usageMetadata?.promptTokenCount || requestTokenBudget), actualOutputTokens: Number(json?.usageMetadata?.candidatesTokenCount ?? maxTokens), actualMediaTokens: 0, providerRequestId: json?.responseId || null});
      if (reserved) releaseReservation(reserved);
      lastError = null;
      trace("complete");
      modelUsed = model;
      providerProjectKeyBucket = livePair.bucketId || null;
      inputTokenSource = tokenCount.source;
      exhaustedGeminiCombos.delete(comboKey);
      releaseGeminiSlot(model, "success");
      break;
    } catch (error) {
      releaseGeminiSlot(model, "error");
      await recordCall(root, model, keyIndex, requestTokenBudget, buckets[keyIndex]);
      if (Number(error?.status) === 429 || (Number(error?.status) === 403 && error?.responseBody)) {
        let quotaMetric = null;
        try { quotaMetric = JSON.parse(error.responseBody).error?.details?.find(item => item?.metadata?.quota_metric)?.metadata?.quota_metric || null; } catch { /* provider body is never persisted raw */ }
        sharedAdmission.record429({reservationId: admissionReservation.reservationId, status: Number(error.status), quotaMetric, quotaScope: "model", retryAfterMs: error.retryAfterMs ?? null, retryAfterRaw: error.retryAfter || null, providerRequestId: error.providerRequestId || null});
      } else {
        // Never let admission bookkeeping replace the provider/transport error being handled (2026-10-10: a missing
        // reservation masked the real Gemini failure as "Gemini reservation does not exist").
        try { sharedAdmission.reconcile({reservationId: admissionReservation.reservationId, outcome: "uncertain"}); }
        catch (bookkeepingError) { error.admissionBookkeepingError = String(bookkeepingError?.message || bookkeepingError); }
      }
      if (reserved) releaseReservation(reserved);
      lastError = error;
      trace(`transport-error status=${Number(error?.status||0)} class=${classifyLlmError(error)} code=${String(error?.code||"none")}`);
      assertWallTime();
      // 401 is included alongside 429/403/503: a key whose bound service account was deleted/
      // disabled (confirmed live 2026-07-30 -- ACCOUNT_STATE_INVALID) returns 401 on EVERY call,
      // not a transient auth glitch. Without this, callGemini's `!rotatable` branch threw on the
      // very first combo tried whenever that combo landed on the dead key, skipping the other 6
      // keys and every fallback model entirely -- the exact "stuck on one dead combo" failure the
      // sticky-exhaustion comment above already fixed for 429/403, just missing this status code.
      const errorClass = classifyLlmError(error);
      if (errorClass === "quota-window-exhausted") { error.attempts=attempts; throw error; }
      const networkTransport = ["network", "provider-unavailable", "provider-error", "http-502", "http-503", "http-504"].includes(errorClass);
      const permanentCredentialFailure = error.status === 401 ||
        (error.status === 403 && !/rate[ -]?limit|quota|resource.?exhaust|retry.?after|temporar/i.test(String(error.message || "")));
      const typedQuotaFailure = error.status === 429 || (error.status === 403 && ["rate-limit", "quota-window-exhausted"].includes(errorClass));
      const rotatable = strictMedia ? (typedQuotaFailure || permanentCredentialFailure) : (error.status === 429 || error.status === 403 || error.status === 503 || error.status === 401 || networkTransport);
      if (rotatable) excludeGeminiCombo(comboKey, Date.now() + (permanentCredentialFailure ? GEMINI_COMBO_EXCLUSION_MS.credential : networkTransport ? GEMINI_COMBO_EXCLUSION_MS.transport : GEMINI_COMBO_EXCLUSION_MS.fallback));
      let providerObservation = null;
      if ((error.status === 429 || error.status === 403) && error.responseBody) {
        try {
          providerObservation = observeProviderResponse({
            provider: "gemini", body: JSON.parse(error.responseBody), model,
            endpoint: "generateContent", scope: "project-model-endpoint", scopeIdHash: buckets[keyIndex],
          });
        } catch { /* the bounded transport message remains the fallback classification */ }
      }
      // Provider capacity only when Google's body was read and carried no quota violation. A 429 whose body could not be read
      // is unclassified: it cools that one key and never trips the model-wide breaker (2026-10-24: truncated bodies made every
      // per-minute 429 look like capacity and stopped all 19 keys after two failures).
      const capacity429 = error.status === 429 && providerObservation?.classification === "provider-capacity";
      if (capacity429) geminiCapacitySignal(model);
      if (error.status === 429) {
        for (const dim of providerObservation?.dimensions || []) if (Number.isFinite(dim.quotaValue))
          recordLearnedLimit(root, {model, bucketId:buckets[keyIndex], dimension:dim.kind, quotaValue:dim.quotaValue});
        let providerError = null; try { providerError = JSON.parse(error.responseBody || "null")?.error || null; } catch { /* bounded body may be truncated */ }
        appendRateLimitEvent(root, {t:Date.now(),provider:"gemini",model,bucket:buckets[keyIndex],status:Number(error.status),message:providerError?.message||null,providerStatus:providerError?.status||null,kind:capacity429?"provider-capacity":(providerObservation ? "quota" : "unclassified"),dimensions:(providerObservation?.dimensions||[]).map(d=>d.kind),quotaValues:(providerObservation?.dimensions||[]).map(d=>d.quotaValue??null)});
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
        const cooldownMs = geminiRateLimitCooldownMs({providerObservation, error});
        const eligibleAt = new Date(Date.now() + cooldownMs).toISOString();
        exhaustedGeminiModels.set(`${buckets[keyIndex]}:${model}`, Date.parse(eligibleAt));
        if (!permanentCredentialFailure) exhaustedGeminiCombos.set(comboKey, Date.parse(eligibleAt));
        recordCooldown(root, model, buckets[keyIndex], eligibleAt, "rate-limited");
        recordLimitObservation(root, {
          provider: "gemini", model, endpoint: "generateContent", scope: "project-model-endpoint", scopeIdHash: buckets[keyIndex],
          classification: permanentCredentialFailure ? "permission-blocked" : (capacity429 ? "provider-capacity" : (providerObservation?.classification || "rate-limited")),
          dimensions: providerObservation?.dimensions || [], retryAfterMs: cooldownMs, eligibleAt,
          observedAt: new Date().toISOString(), source: "llm-client-circuit-breaker", confidence: "observed", retryable: true,
        });
        const alternativeHeadroom = allCombos.some(combo => (combo.model !== model || combo.keyIndex !== keyIndex) &&
          !geminiComboExcluded(`${combo.model}::${combo.keyIndex}`) &&
          !modelCooldownActive(combo.model, buckets[combo.keyIndex]) &&
          !persistedModelCooldown(root, combo.model, buckets[combo.keyIndex]) &&
          geminiQuotaHeadroomExists(quotaHeadroom(root, combo.model, combo.keyIndex, geminiModelLimits?.[combo.model], buckets[combo.keyIndex], "gemini", estimatedRequestTokens)));
        const sharedScope = recordSharedGeminiCooldown(root, model, buckets[keyIndex], eligibleAt, cooldownMs, capacity429 || (allowSharedQuotaInference && !alternativeHeadroom), capacity429 ? 2 : 3, capacity429);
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
        if (attempts >= 2 && !continueAfterTransportPair) {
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
      if (!rotatable || isLastCombo || attempts >= physicalAttemptLimit) { error.attempts = attempts; if (strictMedia) error.countTokensCalls = countTokensCalls; throw error; }
      console.error(`llm_client: Gemini ${model} key ${keyIndex + 1}/${keys.length} failed (${error.status ?? error.code ?? error.name}); rotating`);
    }
  }
  assertWallTime();
  if (!modelUsed && !lastError) {
    const retryAfterMs = Math.max(1_000, earliestGeminiAlternativeMs(root, models, keys.length, geminiModelLimits, buckets, "gemini", estimatedRequestTokens));
    const eligibleAt = new Date(Date.now() + retryAfterMs).toISOString();
    // Reservation exhaustion is provider capacity, not an unknown semantic or transport error.
    // Without a durable observation, a large media batch can launch every lane again immediately,
    // producing hundreds of unpriced `unknown` failures and terminalizing S15 instead of deferring
    // until the next honest quota window.  Record the aggregate cooldown exactly as we do for a
    // provider 429, but without claiming that a network request was sent.
    const anyModelHeadroom = allCombos.some(combo => geminiQuotaHeadroomExists(quotaHeadroom(root, combo.model, combo.keyIndex, geminiModelLimits?.[combo.model], buckets[combo.keyIndex], "gemini", estimatedRequestTokens)));
    if (!anyModelHeadroom) recordLimitObservation(root, {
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
      const retryAfterMs = Math.max(1_000, earliestGeminiAlternativeMs(root, models, keys.length, geminiModelLimits, buckets, "gemini", estimatedRequestTokens));
      lastError.retryAfterMs = retryAfterMs;
      lastError.retryAfterAt = new Date(Date.now() + retryAfterMs).toISOString();
    }
    if (strictMedia) { lastError.attempts = attempts; lastError.countTokensCalls = countTokensCalls; }
    throw lastError;
  }
  if (json.error) throw new Error(`llm_client: Gemini ${json.error.code || ""} ${json.error.message || "request failed"}`);
  const candidateRows = Array.isArray(json.candidates) ? json.candidates : [];
  if (strictMedia && (candidateRows.length !== 1 || candidateRows[0]?.finishReason !== "STOP" || !String(json.responseId || "").trim())) throw strictMediaError("invalid-completion", "strict-media response must contain one STOP candidate and a provider responseId", "INVALID_COMPLETION");
  const candidate = candidateRows[0];
  // Thinking-enabled models (confirmed live 2026-07-30: gemma-4-31b-it) return a reasoning part
  // ahead of the real answer, marked "thought": true in the same parts[] array. Concatenating every
  // part blindly (the prior behavior) glued that chain-of-thought text onto the front of the actual
  // response, which would corrupt every jsonMode caller's JSON.parse -- exactly the failure mode the
  // responseMimeType fix above was chasing, just from a different cause. Skip thought parts.
  const answerParts = (candidate?.content?.parts || []).filter(p => !p.thought);
  // Gemini 3 generateContent may attach thoughtSignature metadata to any part, including the final text part
  // (ai.google.dev/gemini-api/docs/thinking, "Thought signatures"); it is metadata, not a tool or media part.
  if (strictMedia && (!answerParts.length || answerParts.some(p => typeof p.text !== "string" || Object.keys(p).some(k => !["text", "thought", "thoughtSignature"].includes(k))))) throw strictMediaError("invalid-completion", "strict-media response contains non-text or tool parts", "INVALID_COMPLETION");
  const text = answerParts.map(p => p.text || "").join("").trim();
  if (strictMedia) { try { JSON.parse(text); } catch { throw strictMediaError("invalid-completion", "strict-media completion is not strict JSON", "INVALID_COMPLETION"); } }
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
    requestId: strictMedia ? strictRequestId : "",
    responseId: json.responseId || "",
    mediaTransportEvidence: strictMedia ? {
      schemaVersion: 1,
      requestId: strictRequestId,
      taskName: strictMediaTaskName || GEMINI_ACTUAL_MEDIA_TASK,
      providerResponseId: json.responseId,
      model: modelUsed,
      providerProjectKeyBucket,
      requestBodySha256: crypto.createHash("sha256").update(serializedBody, "utf8").digest("hex"),
      responseBodySha256: crypto.createHash("sha256").update(canonicalJson(json), "utf8").digest("hex"),
      media: strictManifest.map((row, index) => ({...row, partIndex: index + 1})),
      responseSchemaSha256: crypto.createHash("sha256").update(canonicalJson(responseJsonSchema), "utf8").digest("hex"),
      finishReason: candidate?.finishReason || "",
      tokenCount: exactInputTokens,
      inputTokenSource,
      attempt: attempts,
      countTokensCalls,
      provider: "gemini",
      endpoint: "generateContent",
      startedAt: actualMediaStartedAt,
      completedAt: new Date().toISOString(),
      response: JSON.parse(text),
      responseHash: crypto.createHash("sha256").update(canonicalJson(JSON.parse(text)), "utf8").digest("hex"),
    } : null,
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
function pricingTableFiles(root) {
  return [path.join(root, "build", "runtime", "maintenance", "llm_capabilities.json"), path.join(root, "build", "config", "provider_capabilities.json")];
}

// W718: parsed pricing tables are reused while the file's size:mtime is unchanged (episodeSpendTotal re-priced each
// historical row by re-reading and parsing both tables).
const pricingTableCache = new Map();
function pricingTable(file) {
  let identity;
  try { identity = statIdentity(file); } catch { return null; }
  const cached = pricingTableCache.get(file);
  if (cached?.identity === identity) return cached.doc;
  let doc = null;
  try { if (identity !== "missing") doc = JSON.parse(fs.readFileSync(file, "utf8")); } catch { doc = null; }
  pricingTableCache.set(file, {identity, doc});
  return doc;
}

export function resolveModelRate(root, provider, model) {
  let pricing;
  for (const file of pricingTableFiles(root)) {
    pricing = pricingTable(file);
    if (pricing?.models?.[provider]?.[model]) break;
  }
  const rate = pricing?.models?.[provider]?.[model]?.pricing;
  const fallback = {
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
  const env = {...loadEnv(root), ...process.env};
  const { routing, spec, editorialOptions = false } = resolveTask(root, taskName);
  if(editorialOptions){
    if(!input.pEditorialContext)return typedFailure({errorClass:"AUTH_UNAVAILABLE",reason:"editorial route requires engine-created P-stage context",completionStatus:"rejected-before-dispatch",provider:null,model:null});
    const {runEditorialCompletion}=await import("./p_editorial_options.mjs");
    return runEditorialCompletion({context:input.pEditorialContext,taskName,input,transports:input.pEditorialContext.services?.editorialTransports});
  }
  if(Object.hasOwn(P_LUNA_TASKS,taskName)){
    if(spec.provider!=="codex-subscription"||spec.model!=="gpt-6-luna"||!input.pLunaContext)return typedFailure({errorClass:"AUTH_UNAVAILABLE",reason:"production Luna route requires an exact configured task and engine-created P-stage context",completionStatus:"rejected-before-dispatch",provider:spec.provider,model:spec.model});
    const checked=validateProductionLunaPolicy(routing);if(!checked.ok)return typedFailure({errorClass:"SCHEMA_MISMATCH",reason:checked.reason,completionStatus:"rejected-before-dispatch",provider:spec.provider,model:spec.model});
    // Admission services can return Error values through runLunaCompletion; normalize them just like thrown refusals.
    try{const result=await runLunaCompletion({context:input.pLunaContext,taskName,input,routing,accountSelector:input.pLunaContext.services?.selectCodexAccounts,transport:input.pLunaContext.services?.codexTextTransport});if(result instanceof Error)throw result;return result;}catch(error){return typedFailure({errorClass:error.errorClass||error.code||"TRANSPORT_FAILURE",reason:error.message,completionStatus:error.completionStatus||(["output-budget-rejected","AUTH_UNAVAILABLE","SCHEMA_MISMATCH"].includes(error.code)?"rejected-before-dispatch":"failed"),provider:error.provider||spec.provider,model:error.model||spec.model,routeEvidence:error.routeEvidence||null,outputBudget:error.outputBudget||null,normalizedCode:error.normalizedCode,action:error.action,retryable:error.retryable,nextEligibleAt:error.nextEligibleAt,attempts:error.attempts||undefined,usage:error.usage||{available:false}});}
  }
  const deprecatedProvider = String(spec.provider || "").trim().toLowerCase();
  if (routing.deprecatedProviders?.[deprecatedProvider] === "provider-deprecated") {
    return typedFailure({
      errorClass: "provider-deprecated",
      reason: `${spec.provider} is marked retired in build/config/llm_routing.json; update it to a qualified current provider`,
      completionStatus: "rejected-before-dispatch",
      provider: spec.provider,
      model: spec.model,
      routeProvenance: {taskName, requestedProvider: spec.provider, requestedModel: spec.model, routeId: `${spec.provider}/${spec.model}`},
    });
  }
  const dispatch = resolveDispatchRoute({taskName, spec, routing, input});
  if (!dispatch.ok) return resolvedProviderMismatch({expected: dispatch.route, actual: {provider: spec.provider, model: spec.model}, reason: dispatch.reason});
  const resolvedRoute = dispatch.route;
  let actualMediaBinding;
  try { actualMediaBinding = validateActualMediaTask({root, taskName, spec, route: resolvedRoute, input, media: Array.isArray(input.media) ? input.media : []}); }
  catch (error) { return typedFailure({errorClass:error.errorClass||"actual-media-binding-invalid",reason:error.message,completionStatus:"rejected-before-dispatch",provider:"gemini",model:spec.model,routeProvenance:resolvedRoute}); }
  let pAudioBinding = null;
  if (GEMINI_P_AUDIO_TASKS.has(taskName)) {
    try {
      const {validateGeminiPAudioTask}=await import("./gemini_p_audio_audition.mjs");
      pAudioBinding=validateGeminiPAudioTask({root,taskName,spec,route:resolvedRoute,input,media:Array.isArray(input.media)?input.media:[]});
    } catch(error) {
      return typedFailure({errorClass:error?.code||"p-audio-binding-invalid",reason:error.message,completionStatus:"rejected-before-dispatch",provider:"gemini",model:spec.model,routeProvenance:resolvedRoute});
    }
  }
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
  const strictActualMedia = taskName === GEMINI_ACTUAL_MEDIA_TASK || taskName === GEMINI_WATCHTHROUGH_IMAGE_TASK;
  const strictPAudio = GEMINI_P_AUDIO_TASKS.has(taskName);
  const strictMedia = strictActualMedia || strictPAudio;
  // Preserve the configured 48000-token logical budget with the shared 35% headroom gate.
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
        ? (resolvedRoute.providerMaxOutputTokensSource || "sealed-route-authoritative")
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
  const modelReuse = strictModelCallReuseContract(input, taskName, strictMedia, {resolvedRoute, outputBudget, structured});

  if (spec.requiresVision || spec.requiresAudio) {
    const multimodal = new Set(routing.multimodalModels || []);
    const preflightReason = !multimodal.has(spec.model)
      ? `llm_client: task "${taskName}" requires ${spec.requiresVision ? "vision" : "audio"} but is routed to non-multimodal model "${spec.model}"`
      : null;
    if (preflightReason) return typedFailure({errorClass: "preflight-rejected", reason: preflightReason, completionStatus: "rejected-before-dispatch", provider: resolvedRoute.requestedProvider, model: resolvedRoute.requestedModel, outputBudget: outputBudget.budget, routeProvenance: resolvedRoute});
  }

  const creativeBudget = input.creativeCallBudget;
  let creativeBudgetRevisionId = null;
  if (creativeBudget && (String(creativeBudget.taskName || taskName) !== taskName || resolvedRoute.requestedProvider !== spec.provider || resolvedRoute.requestedModel !== spec.model || !isCreativeAuthorRouteAllowed(routing, {provider: spec.provider, model: spec.model}))) return typedFailure({errorClass: "routing-policy-violation", reason: "creative call budget must match the configured allowlisted creative-author route", completionStatus: "rejected-before-dispatch", provider: resolvedRoute.requestedProvider, model: resolvedRoute.requestedModel, routeProvenance: resolvedRoute});
  if (creativeBudget) {
    try {
      const routeRevision = creativeAuthorRouteRevision({root, episode: input.episode, taskName, provider: resolvedRoute.requestedProvider, model: resolvedRoute.requestedModel, maxOutputTokens: spec.maxTokens});
      if (creativeBudget.routeRevisionId && creativeBudget.routeRevisionId !== routeRevision.routeRevisionId) {
        return typedFailure({errorClass: "engine-defect", reason: "creative call route revision changed after task binding", completionStatus: "rejected-before-dispatch", provider: resolvedRoute.requestedProvider, model: resolvedRoute.requestedModel, routeProvenance: resolvedRoute});
      }
      creativeBudgetRevisionId = routeRevision.routeRevisionId;
    } catch (error) {
      return typedFailure({errorClass: "engine-defect", reason: `creative call route revision could not be bound: ${error.message}`, completionStatus: "rejected-before-dispatch", provider: resolvedRoute.requestedProvider, model: resolvedRoute.requestedModel, routeProvenance: resolvedRoute});
    }
  }

  const episode = input.episode || "";
  const ceilingUsd = Number(routing.ceilings?.perEpisodeUsd || 0);
  let episodeSpendCeilingReached = false;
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
    episodeSpendCeilingReached = spentSoFar >= ceilingUsd;
    if (episodeSpendCeilingReached && !modelReuse) {
      return typedFailure({errorClass: "episode-spend-ceiling", reason: `episode ${episode} LLM spend $${spentSoFar.toFixed(4)} has reached the $${ceilingUsd} ceiling`, completionStatus: "rejected-before-dispatch", provider: resolvedRoute.requestedProvider, model: resolvedRoute.requestedModel, outputBudget: outputBudget.budget, routeProvenance: resolvedRoute});
    }
  }

  const promptText = `${input.systemText || ""}\n---\n${input.userText || ""}`;
  const mediaFingerprint = mediaFingerprintOf(input.media);
  // Route identity participates in the cache key.  A cached Gemma answer must never satisfy a
  // summary that explicitly selected direct Flash-Lite (or vice versa).
  const creativeCacheIdentity = input.creativeReuseIdentity || (creativeBudgetRevisionId ? {sha256: creativeBudgetRevisionId} : null);
  const file = cacheFile(root, taskName, resolvedRoute.requestedModel, promptText, spec.schemaVersion || 1, outputBudget.requestedOutputTokens || spec.maxTokens || 2000, input.jsonMode, mediaFingerprint, structured.responseFormat, structured.schema, creativeCacheIdentity, input.requestCacheIdentity || null);
  // A caller may disable the response cache when the cached answer cannot safely carry a
  // typed evidence contract (notably action-required video windows).  This is deliberately
  // per-call: the shared cache remains useful for ordinary contextual/image work, while a
  // stale 0/0 temporal answer can never suppress the provider request that must replace it.
  const cached = input.disableCache || strictMedia ? null : readCache(file, {persistent: Boolean(input.creativeCallBudget)});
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

  // Strict actual-media routes remain out of the ordinary response cache. Reuse is available
  // only when the owning observer supplies a complete semantic identity and the shared owner
  // validator accepts the original result under current inputs. All strict route, media,
  // qualification, spend-authority, and transmission checks above still run on a hit.
  if (modelReuse) {
    const cachedCall = await readModelCallReuse({root, episode, identitySha256: modelReuse.identitySha256, validate: modelReuse.validate});
    if (cachedCall.hit) {
      appendSpendLedger(root, reuseLedgerRow({episode, runId: modelReuse.runId, task: taskName, provider: resolvedRoute.requestedProvider, model: resolvedRoute.requestedModel, reusedFrom: cachedCall.reusedFrom}));
      return {...cachedCall.record.result, cacheHit: true, modelCallReuse: cachedCall.reusedFrom, modelCallReuseSource: cachedCall.record.source};
    }
  }
  if (episodeSpendCeilingReached) {
    return typedFailure({errorClass: "episode-spend-ceiling", reason: `episode ${episode} LLM spend has reached the configured ceiling`, completionStatus: "rejected-before-dispatch", provider: resolvedRoute.requestedProvider, model: resolvedRoute.requestedModel, outputBudget: outputBudget.budget, routeProvenance: resolvedRoute});
  }

  // Reserve only after the exact input-hash cache and dispatch-authority checks. A resume or
  // rejected dispatch spends no slot; a crash after transport cannot erase a sent attempt.
  let creativeReservation = null;
  if (creativeBudget) {
    const reservation = reserveCreativeCall(root, {
      episode, taskName, maxCalls: creativeBudget.maxCalls, provider: resolvedRoute.requestedProvider,
      model: resolvedRoute.requestedModel, routeRevisionId: creativeBudgetRevisionId,
      runId: creativeBudget.runId || null, reuseIdentityHash: input.creativeReuseIdentity?.sha256 || null,
    });
    creativeReservation = reservation;
    if (!reservation.ok) return typedFailure({errorClass: reservation.errorClass, reason: reservation.reason, completionStatus: "rejected-before-dispatch", provider: resolvedRoute.requestedProvider, model: resolvedRoute.requestedModel, routeProvenance: resolvedRoute, creativeBudgetRevisionId: reservation.routeRevisionId || null});
  }

  let result;
  try {
    if (spec.provider === "claude-local") {
      const claudeClient = process.env.NODE_ENV === "test" && typeof input.testClaudeLocalClient === "function"
        ? input.testClaudeLocalClient
        : callClaudeLocal;
      result = await claudeClient({
        root,
        model: resolvedRoute.requestedModel, systemText: input.systemText, userText: input.userText,
        jsonMode: Boolean(input.jsonMode), imageAttachments: input.imageAttachments || [], maxOutputTokens: outputBudget.providerOutputTokens,
        timeoutMs: input.timeoutMs,
      });
    } else if (spec.provider === "agent-space") {
      result = await callAgentSpaceText({
        model: resolvedRoute.requestedModel, systemText: input.systemText, userText: input.userText,
        jsonMode: Boolean(input.jsonMode), maxOutputTokens: outputBudget.providerOutputTokens,
        responseFormat: structured.responseFormat, timeoutMs: input.timeoutMs,
      });
    } else if (spec.provider === "gemini") {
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
      const reviewTask = ["media-review", "media-review-structured", "media-review-strong", "semantic-frame-review"].includes(taskName);
      const explicitChain = Array.isArray(spec.fallbackModels)
        ? [...new Set([resolvedRoute.requestedModel, ...spec.fallbackModels, ...(reviewTask ? [] : [...gemmaOrder, ...flashChain])])].filter((m) => !(callHasAudio && gemmaOrder.includes(m)))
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
      // provider's quota ledger still gates every project/model bucket. A configured fallback
      // list must not defeat bulk ordering; a sealed explicit dispatch remains exactly pinned.
      const mediaReviewFallbackAllowed = taskName === "media-review" && !dispatch.explicit && spec.allowModelFallback !== false;
      const structuredReviewFallbackAllowed = taskName === "media-review-structured" && !dispatch.explicit && spec.allowModelFallback !== false;
      const mediaReviewModels = (mediaReviewFallbackAllowed || structuredReviewFallbackAllowed)
        ? mediaReviewModelOrder(models, gemmaOrder, { callHasAudio })
        : models;
      const retryPolicy = geminiReviewRetryPolicy(taskName);
      const mediaTaskBounded = strictMedia || taskName === "gemini-media-escalator";
      const configuredMediaWallMs = Number(routing.pMediaEscalation?.totalWallTimeMs);
      if(mediaTaskBounded && (!Number.isInteger(configuredMediaWallMs)||configuredMediaWallMs<=0))throw Object.assign(new Error("Gemini media total wall-time policy is missing"),{errorClass:"route-config-invalid"});
      const mediaWallMs = mediaTaskBounded ? Math.min(configuredMediaWallMs,Number.isFinite(input.maxTotalWallTimeMs)?Number(input.maxTotalWallTimeMs):configuredMediaWallMs) : Infinity;
      const mediaDeadlineAt = Number.isFinite(mediaWallMs)?Date.now()+Math.max(1,mediaWallMs):Infinity;
      result = await withRequestPolicy({totalDeadlineMs:mediaWallMs},()=>callGemini({
        root, env, models: mediaReviewModels,
        userText: input.userText, media: input.media,
        ...(spec.googleRequestFormat ? { systemText: input.systemText, googleRequestFormat: spec.googleRequestFormat } : {}), maxTokens: outputBudget.providerOutputTokens,
        geminiModelLimits: routing.geminiModelLimits, jsonMode: input.jsonMode, responseFormat: structured.responseFormat,
        responseJsonSchema: input.responseJsonSchema,
        ...(Number.isFinite(input.maxDispatchWaitMs) ? { maxDispatchWaitMs: Number(input.maxDispatchWaitMs) } : {}),
        actualMediaDeadlineAt:mediaDeadlineAt,
        allowedProviderProjectKeyBuckets: resolvedRoute.allowedProviderProjectKeyBuckets.length
          ? resolvedRoute.allowedProviderProjectKeyBuckets
          : (resolvedRoute.providerProjectKeyBucket ? [resolvedRoute.providerProjectKeyBucket] : []),
        attemptCap: retryPolicy.attemptCap,
        // Recover key-local throttles across two independent buckets at the preferred model and
        // two at its first fallback. Later frontier items use other keys through least-loaded
        // selection rather than serially walking the full credential pool.
        maxPhysicalAttempts: retryPolicy.maxPhysicalAttempts,
        continueAfterTransportPair: retryPolicy.continueAfterTransportPair,
        retrySameKeyTransport: retryPolicy.retrySameKeyTransport,
        ...(strictActualMedia ? {
          actualMediaRequestId: actualMediaBinding.requestId,
          actualMediaManifest: actualMediaBinding.manifest,
          strictMediaTaskName: taskName,
          actualMediaCountTokenLimit: input.actualMediaCountTokenLimit || 8,
          attemptCap: 3,
          maxPhysicalAttempts: Math.min(3, input.actualMediaAttemptLimit || 3),
          retrySameKeyTransport: false,
        } : {}),
        ...(strictPAudio ? {
          pAudioRequestId: input.pAudioRequest.requestId,
          pAudioManifest: pAudioBinding.manifest,
          strictMediaTaskName: taskName,
          actualMediaCountTokenLimit: Number(input.pAudioCountTokenLimit || 8),
          attemptCap: 3,
          maxPhysicalAttempts: Math.min(3, Number(input.pAudioAttemptLimit || 3)),
          retrySameKeyTransport: false,
        } : {}),
      }));
    } else throw new Error(`llm_client: no active adapter is configured for provider "${spec.provider}"`);
  } catch (error) {
    // A creative call the model never received (credential missing / provider rate-limited before dispatch) must not
    // consume the episode's authorized calls: pre-dispatch failures are released for every allowlisted route.
    if (creativeReservation?.ok && ["claude-auth-required", "claude-usage-limit", "claude-desktop-unavailable", "agent-space-auth-required", "agent-space-rate-limit"].includes(error?.errorClass || error?.code)) releaseCreativeCall(root, creativeReservation.reservationId, error?.errorClass || error?.code);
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
      attempts: error?.attempts == null ? 1 : Number(error.attempts), countTokensCalls: Number(error?.countTokensCalls || 0),
      durationMs: Date.now() - dispatchStartedAt,
      promptSha256: crypto.createHash("sha256").update(promptText).digest("hex"),
      outcome: "error", errorClass: classifyLlmError(error),
      // W745f (2026-10-25): 144 of 212 failed EP001 judge calls were "unknown" with nothing to diagnose them from.
      errorStatus: Number(error?.status) || null, errorCode: error?.code ? String(error.code).slice(0, 60) : null,
      errorMessage: redactSecretText(String(error?.message || "")).replace(/\s+/g, " ").slice(0, 240) || null,
      outputBudget: error?.outputBudget || outputBudget.budget,
      completionTelemetry: error?.completionTelemetry || null,
    });
    const errorClass = classifyLlmError(error);
    const out = typedFailure({
      errorClass,
      reason: redactSecretText(`${spec.provider} call failed: ${error?.message || errorClass}`),
      retryable: Boolean(error?.retryable || ["network", "provider-unavailable", "provider-error"].includes(errorClass) || [429, 403, 502, 503, 504].includes(Number(error?.status || 0))),
      provider: resolvedRoute.requestedProvider,
      model: resolvedRoute.requestedModel,
      outputBudget: error?.outputBudget || outputBudget.budget,
      completionTelemetry: error?.completionTelemetry || null,
      routeProvenance: {...resolvedRoute, actualResolvedProvider: null, actualResolvedModel: null, providerProjectKeyBucket: null},
    });
    if (error.retryAfterMs !== undefined) {
      out.retryAfterMs = error.retryAfterMs;
      out.retryAfterAt = error.retryAfterAt || new Date(Date.now() + error.retryAfterMs).toISOString();
      out.nextEligibleAt = out.retryAfterAt;
    }
    if (error.attempts !== undefined) out.attempts = Number(error.attempts);
    if (strictMedia) out.countTokensCalls = Number(error.countTokensCalls || 0);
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
  const out = { text: outText, finishReason: result.finishReason, responseId: result.responseId || "", usage: result.usage, costUsd, authoredBy, routeProvenance, cacheHit: false, attempts:Number(result.attempts||1), outputBudget: result.outputBudget || outputBudget.budget, completionTelemetry: result.completionTelemetry || null };
  if (strictMedia) out.mediaTransportEvidence = result.mediaTransportEvidence;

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
  if (modelReuse && out.mediaTransportEvidence?.finishReason === "STOP") {
    try {
      if (await modelReuse.validate(out) === true) {
        const wire = out.mediaTransportEvidence;
        const reuseSource = {
          runId: modelReuse.runId,
          stageRunId: modelReuse.stageRunId ?? null,
          requestId: wire.requestId,
          responseId: wire.providerResponseId,
          sessionId: modelReuse.sessionId ?? input.pAudioRequest?.sessionId ?? null,
          recordedAt: new Date().toISOString(),
        };
        await writeModelCallReuse({
          root, episode, identity: modelReuse.identity, identitySha256: modelReuse.identitySha256,
          source: reuseSource,
          result: out,
          validation: {status: "PASS", validatorIdentityHash: modelReuse.validatorIdentityHash, validate: modelReuse.validate},
        });
      }
    } catch {
      // Persistence or semantic revalidation failures disable reuse only; the fresh result stays
      // governed by the normal strict client and owner validators.
    }
  }
  // Never cache an unparseable jsonMode response (2026-07-29): confirmed live -- a single
  // malformed-JSON reply from Gemini (a trailing comma before an array close) got cached
  // unconditionally, then replayed byte-for-byte on every retry, so re-running --all to "retry"
  // the gap kept failing identically forever instead of ever reaching the API for a fresh
  // response. writeCache exists to save real, valid API output for reuse -- caching a response
  // the caller cannot even parse defeats the retry path's entire purpose.
  const cacheable = !input.jsonMode || (() => { try { JSON.parse(outText); return true; } catch { return false; } })();
  if (!strictMedia && cacheable && !input.disableCache) writeCache(file, out);
  else if (!strictMedia && !cacheable) console.error(`llm_client: "${taskName}" response did not parse as JSON -- not caching, so the next call gets a fresh attempt instead of replaying this one`);
  return creativeReservation?.ok
    ? {...out, creativeCallReservationId: creativeReservation.reservationId, creativeBudgetRevisionId: creativeReservation.routeRevisionId || null}
    : out;
}

export function isMayAcceptTask(root, taskName) {
  const { spec } = resolveTask(root, taskName);
  return !!spec.mayAccept;
}
