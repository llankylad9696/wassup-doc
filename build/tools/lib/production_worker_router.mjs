/**
 * Production text-worker route selection.
 *
 * This module is deliberately side-effect free.  It does not discover models, call a
 * provider, mutate admission state, or turn a catalog row into qualification.  Callers
 * supply current route/admission records and may then dispatch the returned lane through
 * an independently controlled executor.  Build-time Agent.Space routes are intentionally
 * outside this production candidate set.
 */

export const PRODUCTION_WORKER_ROUTER_SCHEMA_VERSION = 1;
export const PRODUCTION_WORKER_ROUTER_CONTRACT = "production-worker-routing-v1";
export const PRODUCTION_WORKER_PROVIDERS = Object.freeze(["local-luna", "omniroute", "direct-provider"]);

const text = value => String(value ?? "").trim();
const lower = value => text(value).toLowerCase();
const token = value => lower(value).replace(/[^a-z0-9]+/g, "");
const finite = value => {
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? number : null;
};

const LOCAL_MODELS = new Map([
  ["gpt-5.6-luna", "gpt-5.6-luna"],
  ["gpt-5.6-luna-xhigh", "gpt-5.6-luna-xhigh"],
  ["luna", "gpt-5.6-luna"],
  ["luna-xhigh", "gpt-5.6-luna-xhigh"],
  ["luna_xhigh", "gpt-5.6-luna-xhigh"],
]);

const PROVIDER_ALIASES = new Map([
  ["local", "local-luna"],
  ["localluna", "local-luna"],
  ["local-luna", "local-luna"],
  ["local_luna", "local-luna"],
  ["omni", "omniroute"],
  ["omni-route", "omniroute"],
  ["omniroute", "omniroute"],
  ["direct", "direct-provider"],
  ["direct-key", "direct-provider"],
  ["direct_key", "direct-provider"],
  ["direct-provider", "direct-provider"],
  ["direct_provider", "direct-provider"],
  ["provider-key", "direct-provider"],
  ["provider_key", "direct-provider"],
]);

const AGENT_SPACE_TOKEN = "agentspace";
const LOCAL_FORBIDDEN_TOKENS = new Set(["agentspace", "agentrouter", "omniroute", "opencode", "sol", "native", "remote"]);

function canonicalProvider(value) {
  const raw = lower(value).replace(/[./:_-]+/g, "-");
  return PROVIDER_ALIASES.get(raw) || PROVIDER_ALIASES.get(token(value)) || raw || null;
}

function directProviderHint(route = {}) {
  const adapter = token(firstText(route.adapter, route.routeClass, route.route_class, route.executionMode, route.execution_mode));
  return route.directKey === true
    || route.direct_key === true
    || ["direct", "directkey", "directprovider", "providerkey"].some(value => adapter.includes(value));
}

function canonicalLocalModel(value) {
  let raw = lower(value).replace(/^`|`$/g, "");
  if (raw.startsWith("local/")) raw = raw.slice("local/".length);
  if (raw.includes("/") || /(?:agent[ ._-]?space|agentrouter|omniroute|opencode|sol|native)/i.test(raw)) return null;
  return LOCAL_MODELS.get(raw) || null;
}

function finiteTime(value) {
  if (value instanceof Date) return value.getTime();
  const number = finite(value);
  if (number !== null) return number;
  const parsed = Date.parse(text(value));
  return Number.isFinite(parsed) ? parsed : NaN;
}

function nowMs(value) {
  const parsed = finiteTime(value);
  return Number.isFinite(parsed) ? parsed : Date.now();
}

function values(value, depth = 0, seen = new Set()) {
  if (depth > 8 || value == null) return [];
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return [String(value)];
  if (typeof value !== "object" || seen.has(value)) return [];
  seen.add(value);
  const result = [];
  if (Array.isArray(value)) {
    for (const item of value) result.push(...values(item, depth + 1, seen));
  } else {
    for (const [key, item] of Object.entries(value)) {
      result.push(key, ...values(item, depth + 1, seen));
    }
  }
  return result;
}

/**
 * Detect Agent.Space wherever it is carried in a route descriptor, including aliases,
 * nested effective-provider records and route-provenance metadata.  Functions are ignored
 * so an executor callback cannot accidentally become provider identity evidence.
 */
export function containsAgentSpaceRouteMetadata(value) {
  return values(value).some(item => token(item).includes(AGENT_SPACE_TOKEN));
}

function firstText(...candidates) {
  for (const candidate of candidates) {
    if (candidate && typeof candidate === "object") {
      const nested = firstText(...[candidate.id, candidate.name, candidate.model, candidate.value].filter(value => value !== candidate));
      if (nested) return nested;
      continue;
    }
    const value = text(candidate);
    if (value) return value;
  }
  return null;
}

function arrayText(...candidates) {
  const output = new Set();
  for (const candidate of candidates) {
    const rows = Array.isArray(candidate) ? candidate : candidate == null ? [] : [candidate];
    for (const row of rows) {
      const value = lower(row);
      if (value) output.add(value);
    }
  }
  return [...output].sort();
}

function readNested(route, key) {
  const provenance = route?.routeProvenance || route?.route_provenance || route?.provenance || {};
  const qualification = route?.qualification || route?.qualificationEvidence || route?.qualification_evidence || route?.admission || {};
  return {provenance, qualification, value: firstText(route?.[key], provenance?.[key], qualification?.[key])};
}

function routeQualification(route) {
  const {provenance, qualification} = readNested(route, "status");
  const status = lower(firstText(route?.qualificationStatus, route?.qualification_status, qualification?.status, provenance?.qualificationStatus, route?.status));
  const fingerprint = firstText(
    route?.qualificationFingerprint,
    route?.qualification_fingerprint,
    qualification?.qualificationFingerprint,
    qualification?.fingerprint,
    provenance?.qualificationFingerprint,
    provenance?.qualification_fingerprint,
  );
  const receipt = firstText(
    route?.qualificationReceipt,
    route?.qualification_receipt,
    qualification?.receipt,
    qualification?.receiptPath,
    qualification?.receipt_path,
    provenance?.qualificationReceipt,
    provenance?.qualification_receipt,
  );
  const source = firstText(route?.qualificationSource, qualification?.source, provenance?.qualificationSource, provenance?.source);
  const taskTypes = arrayText(
    route?.qualifiedTasks,
    route?.qualified_tasks,
    route?.qualifiedPurposes,
    route?.qualified_purposes,
    qualification?.taskType,
    qualification?.task_type,
    qualification?.taskTypes,
    qualification?.task_types,
    qualification?.purposes,
    qualification?.purpose,
    route?.qualifiedTaskTypes,
    route?.qualified_task_types,
    route?.taskType,
    route?.task_type,
    route?.purpose,
    provenance?.taskType,
    provenance?.task_type,
  );
  const current = route?.qualificationCurrent !== false
    && route?.qualification_current !== false
    && qualification?.current !== false
    && provenance?.qualificationCurrent !== false;
  const explicitEvidence = Boolean(fingerprint || receipt || (source && text(qualification?.contract || route?.contract)));
  return {status, fingerprint, receipt, source, current, explicitEvidence, taskTypes};
}

function routeHealth(route, qualification) {
  const health = route?.health && typeof route.health === "object" ? route.health : {};
  const available = route?.available !== false
    && health.available !== false
    && qualification.available !== false;
  const healthy = route?.healthy !== false
    && health.healthy !== false
    && qualification.healthy !== false
    && lower(route?.status) !== "unhealthy"
    && lower(health.status) !== "unhealthy"
    && lower(qualification.status) !== "unhealthy";
  return {available, healthy};
}

function futureCooldown(route, qualification, at) {
  const candidate = firstText(
    route?.nextEligibleAt,
    route?.next_eligible_at,
    route?.cooldownUntil,
    route?.coolingUntil,
    route?.deferredUntil,
    qualification?.nextEligibleAt,
    qualification?.next_eligible_at,
    qualification?.cooldownUntil,
  );
  const timestamp = finiteTime(candidate);
  return Number.isFinite(timestamp) && timestamp > at ? new Date(timestamp).toISOString() : null;
}

function quotaState(route) {
  if (route?.quotaAvailable === false || route?.quota_available === false) return {ok: false, ratio: 0};
  const remaining = finite(firstText(route?.quotaRemaining, route?.quota_remaining, route?.remainingQuota, route?.remaining_quota));
  const limit = finite(firstText(route?.quotaLimit, route?.quota_limit, route?.quotaCapacity, route?.quota_capacity));
  if (remaining !== null && remaining <= 0) return {ok: false, ratio: 0};
  if (remaining !== null && limit !== null && limit > 0) return {ok: true, ratio: Math.max(0, Math.min(1, remaining / limit))};
  const headroom = finite(firstText(route?.quotaHeadroom, route?.quota_headroom));
  if (headroom !== null && headroom <= 0) return {ok: false, ratio: 0};
  return {ok: true, ratio: headroom === null ? 0.5 : Math.max(0, Math.min(1, headroom))};
}

function capacityState(route) {
  const max = finite(firstText(route?.maxConcurrent, route?.max_concurrent));
  const inFlight = finite(firstText(route?.inFlight, route?.in_flight)) ?? 0;
  if (max !== null && max > 0 && inFlight >= max) return {ok: false, headroom: 0};
  if (max !== null && max > 0) return {ok: true, headroom: Math.max(0, Math.min(1, (max - inFlight) / max))};
  return {ok: true, headroom: 0.5};
}

function provenanceFor(route, provider, model, qualification) {
  const provenance = route?.routeProvenance || route?.route_provenance || route?.provenance || {};
  // Direct adapters (notably Gemini Live/Flash) use the explicit `actualResolved*`
  // vocabulary at their dispatch boundary.  Normalize both spellings here so a valid
  // direct-key qualification cannot be rejected merely because its provenance was emitted
  // by the adapter's resolved-identity contract rather than the generic selector shape.
  const actualProvider = firstText(route?.actualProvider, route?.actual_provider, route?.resolvedProvider, route?.resolved_provider, route?.actualResolvedProvider, route?.actual_resolved_provider, provenance.actualProvider, provenance.provider, provenance.actualResolvedProvider, provenance.actual_resolved_provider);
  const actualModel = firstText(route?.actualModel, route?.actual_model, route?.resolvedModel, route?.resolved_model, route?.actualResolvedModel, route?.actual_resolved_model, provenance.actualModel, provenance.model, provenance.actualResolvedModel, provenance.actual_resolved_model);
  const providerProjectKeyBucket = firstText(route?.providerProjectKeyBucket, route?.provider_project_key_bucket, route?.actualProviderProjectKeyBucket, route?.actual_provider_project_key_bucket, route?.actualResolvedProviderProjectKeyBucket, route?.actual_resolved_provider_project_key_bucket, route?.projectKeyBucket, route?.project_key_bucket, route?.keyBucket, route?.key_bucket, route?.credentialBucket, route?.credential_bucket, provenance.providerProjectKeyBucket, provenance.provider_project_key_bucket, provenance.actualProviderProjectKeyBucket, provenance.actual_provider_project_key_bucket, provenance.actualResolvedProviderProjectKeyBucket, provenance.actual_resolved_provider_project_key_bucket, provenance.projectKeyBucket, provenance.project_key_bucket, provenance.keyBucket, provenance.key_bucket);
  const transmissionAuthorized = route?.transmissionAuthorized === true
    || route?.transmission_authorized === true
    || route?.transmissionAuthority === true
    || provenance.transmissionAuthorized === true
    || provenance.transmission_authorized === true
    || provenance.transmissionAuthority === true
    || qualification.transmissionAuthorized === true;
  const explicitProvider = Boolean(actualProvider && actualModel);
  const quality = finite(firstText(route?.provenanceScore, route?.provenance_score, provenance.score));
  const originEvidence = firstText(route?.verifiedProviderOrigin, route?.verified_provider_origin, route?.providerOriginEvidence, route?.provider_origin_evidence, provenance.providerOriginEvidence, provenance.provider_origin_evidence);
  const inferred = (qualification.fingerprint ? 1 : qualification.receipt ? 0.75 : 0.5)
    + (explicitProvider ? 0.5 : 0)
    + (providerProjectKeyBucket ? 0.25 : 0)
    + (originEvidence ? 0.25 : 0);
  const score = quality === null ? Math.min(2, inferred) : Math.max(0, Math.min(2, quality));
  return {actualProvider, actualModel, providerProjectKeyBucket, transmissionAuthorized, explicitProvider, originEvidence, score};
}

function rejection(code, reason, extra = {}) {
  return {ok: false, code, reason, ...extra};
}

/**
 * Normalize and validate one candidate without granting it production eligibility.
 * The returned object is a sanitized route identity plus the exact rejection reason.
 */
export function inspectProductionWorkerRoute(route = {}, {task = {}, now = Date.now()} = {}) {
  if (!route || typeof route !== "object" || Array.isArray(route)) return rejection("ROUTE_RECORD_INVALID", "production route must be an object");
  if (containsAgentSpaceRouteMetadata(route)) return rejection("AGENT_SPACE_PRODUCTION_FORBIDDEN", "Agent.Space metadata is build-time-only and cannot enter a production worker route");

  const providerRaw = firstText(route.provider, route.providerId, route.adapter, route.gatewayId, route.gateway);
  const provider = directProviderHint(route) ? "direct-provider" : canonicalProvider(providerRaw);
  if (!PRODUCTION_WORKER_PROVIDERS.includes(provider)) return rejection("PROVIDER_NOT_ALLOWED", "production workers must be qualified local Luna, OmniRoute or direct-provider-key lanes", {provider: provider || providerRaw || null});

  const routeProvenance = route?.routeProvenance || route?.route_provenance || route?.provenance || {};
  const qualificationDoc = route?.qualification || route?.qualificationEvidence || route?.qualification_evidence || route?.admission || {};
  const modelRaw = firstText(route.model, route.modelId, route.model_id, route.actualModel, route.resolvedModel, routeProvenance.model, qualificationDoc.model);
  const model = provider === "local-luna" ? canonicalLocalModel(modelRaw) : modelRaw;
  if (!model) return rejection("MODEL_ID_INVALID", "production route requires an explicit allowed model identity", {provider, model: modelRaw || null});
  if (/^(?:auto|best|default|latest|unknown|opaque)(?:[/_.:-]|$)/i.test(model)) return rejection("MODEL_ID_OPAQUE", "opaque model aliases are not production evidence", {provider, model});

  const qualification = routeQualification(route);
  if (qualification.status !== "qualified") return rejection("QUALIFICATION_REQUIRED", "route qualification must explicitly report qualified", {provider, model, qualificationStatus: qualification.status || null});
  if (!qualification.current) return rejection("QUALIFICATION_STALE", "route qualification is not current", {provider, model});
  if (!qualification.explicitEvidence) return rejection("QUALIFICATION_EVIDENCE_MISSING", "a catalog row or status alone is not route qualification evidence", {provider, model});

  const health = routeHealth(route, qualificationDoc);
  if (!health.available) return rejection("ROUTE_UNAVAILABLE", "route is not currently available", {provider, model});
  if (!health.healthy) return rejection("ROUTE_UNHEALTHY", "route health is not currently healthy", {provider, model});
  const cooldownUntil = futureCooldown(route, qualificationDoc, nowMs(now));
  if (cooldownUntil) return rejection("ROUTE_COOLDOWN", "route is cooling down until its recorded eligibility time", {provider, model, cooldownUntil});
  const quota = quotaState(route);
  if (!quota.ok) return rejection("ROUTE_QUOTA_EXHAUSTED", "route has no usable quota headroom", {provider, model});
  const capacity = capacityState(route);
  if (!capacity.ok) return rejection("ROUTE_CAPACITY_EXHAUSTED", "route has no concurrency capacity", {provider, model});

  const requiredCapabilities = arrayText(task.requiredCapabilities, task.required_capabilities, task.capabilities);
  const capabilities = arrayText(route.capabilities, route.capability, qualificationDoc.capabilities, routeProvenance.capabilities);
  const missingCapabilities = requiredCapabilities.filter(capability => !capabilities.includes(capability));
  if (missingCapabilities.length) return rejection("CAPABILITY_MISMATCH", `route lacks required capabilities: ${missingCapabilities.join(", ")}`, {provider, model, missingCapabilities});
  const declaredCapabilityScore = finite(firstText(route.capabilityScore, route.capability_score, qualificationDoc.capabilityScore, qualificationDoc.capability_score));
  const capabilityScore = declaredCapabilityScore === null
    ? (requiredCapabilities.length ? requiredCapabilities.length / Math.max(requiredCapabilities.length, capabilities.length) : 0.5)
    : Math.max(0, Math.min(1, declaredCapabilityScore));

  const provenance = provenanceFor(route, provider, model, qualification);
  if (provider === "local-luna") {
    const executionLocation = lower(firstText(route.executionLocation, route.execution_location, route.localExecutionLocation));
    if (executionLocation !== "local-process") return rejection("LOCAL_EXECUTION_UNVERIFIED", "local Luna requires explicit local-process execution evidence", {provider, model});
    if (route.networkAllowed === true || route.network_allowed === true || Number(route.networkRequests ?? route.network_requests ?? 0) !== 0) return rejection("LOCAL_NETWORK_FORBIDDEN", "local Luna production execution must prove networkAllowed:false and zero network requests", {provider, model});
    const configuredProvider = firstText(route.configuredProvider, route.configured_provider);
    const verifiedOrigin = firstText(route.verifiedProviderOrigin, route.verified_provider_origin);
    if (!configuredProvider || !verifiedOrigin || token(configuredProvider) !== token(verifiedOrigin)) return rejection("LOCAL_PROVIDER_ORIGIN_UNVERIFIED", "local Luna requires matching configured and verified local provider origin", {provider, model});
    if ([configuredProvider, verifiedOrigin, route.backend, route.executor].some(value => value && LOCAL_FORBIDDEN_TOKENS.has(token(value)))) return rejection("LOCAL_PROVIDER_ORIGIN_REMOTE", "local Luna metadata identifies a remote or forbidden provider", {provider, model});
  } else if (provider === "omniroute") {
    if (!provenance.explicitProvider || !provenance.actualProvider || !provenance.actualModel) return rejection("OMNI_PROVENANCE_MISSING", "OmniRoute requires explicit resolved provider and model provenance", {provider, model});
    if (!provenance.providerProjectKeyBucket) return rejection("OMNI_KEY_BUCKET_MISSING", "OmniRoute qualification requires a stable provider project/key bucket", {provider, model});
    if (!provenance.transmissionAuthorized) return rejection("OMNI_TRANSMISSION_UNAUTHORIZED", "OmniRoute production dispatch requires explicit transmission authority", {provider, model});
  } else {
    const requestedTask = firstText(task.taskType, task.task_type, task.purpose, task.workflowStep, task.workflow_step, task.kind, task.role);
    const qualifiedTasks = qualification.taskTypes;
    if (!provenance.explicitProvider || !provenance.actualProvider || !provenance.actualModel) return rejection("DIRECT_PROVENANCE_MISSING", "direct provider-key routes require explicit provider and model provenance", {provider, model});
    if (!provenance.providerProjectKeyBucket) return rejection("DIRECT_KEY_BUCKET_MISSING", "direct provider-key routes require a stable credential/project key bucket", {provider, model});
    if (!provenance.transmissionAuthorized) return rejection("DIRECT_TRANSMISSION_UNAUTHORIZED", "direct provider-key dispatch requires explicit transmission authority", {provider, model});
    if (!qualifiedTasks.length) return rejection("DIRECT_TASK_QUALIFICATION_MISSING", "direct provider-key routes require task-specific qualification evidence", {provider, model});
    if (requestedTask && !qualifiedTasks.includes("all") && !qualifiedTasks.includes(lower(requestedTask))) return rejection("DIRECT_TASK_NOT_QUALIFIED", `direct provider-key route is not qualified for task ${requestedTask}`, {provider, model, task: requestedTask, qualifiedTasks});
  }

  const laneId = firstText(route.laneId, route.lane_id, route.routeId, route.route_id, route.id, route.route, `${provider}/${model}`);
  return {
    ok: true,
    schemaVersion: PRODUCTION_WORKER_ROUTER_SCHEMA_VERSION,
    contract: PRODUCTION_WORKER_ROUTER_CONTRACT,
    laneId,
    provider,
    model,
    capabilities,
    capabilityScore,
    qualification: {
      status: qualification.status,
      current: qualification.current,
      fingerprint: qualification.fingerprint || null,
      receipt: qualification.receipt || null,
      source: qualification.source || null,
    },
    health,
    quota,
    capacity,
    cooldownUntil: null,
    provenance,
    latencyMs: finite(firstText(route.latencyMs, route.latency_ms, route.measuredLatencyMs, route.measured_latency_ms)),
    costUsd: finite(firstText(route.costUsd, route.cost_usd, route.estimatedCostUsd, route.estimated_cost_usd)),
    policyRank: finite(firstText(route.policyRank, route.policy_rank, route.rank, route.priority)),
    routePreferences: arrayText(route.routePreferences, route.route_preferences),
  };
}

function normalizeWeights(task = {}) {
  const supplied = task.routeWeights || task.route_weights || {};
  const weight = (value, fallback) => Math.max(0, finite(value) ?? fallback);
  return {
    capability: weight(supplied.capability, 8),
    health: weight(supplied.health, 8),
    provenance: weight(supplied.provenance, 6),
    latency: weight(supplied.latency, 3),
    cost: weight(supplied.cost, 3),
    quota: weight(supplied.quota, 3),
    capacity: weight(supplied.capacity, 2),
    policy: weight(supplied.policy, 2),
    preference: weight(supplied.preference, 0),
  };
}

function utilityLower(value, valuesList) {
  if (value === null || !valuesList.length) return 0;
  const min = Math.min(...valuesList), max = Math.max(...valuesList);
  return min === max ? 1 : (max - value) / (max - min);
}

function preferredUtility(route, task) {
  const preferred = arrayText(task.preferredRoutes, task.preferred_routes, task.preferredProviders, task.preferred_providers, task.preferredModels, task.preferred_models);
  if (!preferred.length) return 0.5;
  const routeTokens = new Set([lower(route.laneId), lower(route.provider), lower(route.model), ...route.routePreferences]);
  const index = preferred.findIndex(value => routeTokens.has(value));
  return index < 0 ? 0 : 1 - (index / Math.max(1, preferred.length - 1));
}

function scoreRows(rows, task) {
  const weights = normalizeWeights(task);
  const latencies = rows.map(row => row.latencyMs).filter(value => value !== null);
  const costs = rows.map(row => row.costUsd).filter(value => value !== null);
  const policyRanks = rows.map(row => row.policyRank).filter(value => value !== null);
  const scores = rows.map(route => {
    const capability = route.capabilityScore;
    const health = route.health.healthy && route.health.available ? 1 : 0;
    const latency = utilityLower(route.latencyMs, latencies);
    const cost = utilityLower(route.costUsd, costs);
    const policy = utilityLower(route.policyRank, policyRanks);
    const preference = preferredUtility(route, task);
    const score = weights.capability * capability
      + weights.health * health
      + weights.provenance * Math.max(0, Math.min(1, route.provenance.score / 2))
      + weights.latency * latency
      + weights.cost * cost
      + weights.quota * route.quota.ratio
      + weights.capacity * route.capacity.headroom
      + weights.policy * policy
      + weights.preference * preference;
    return {...route, selection: {score, capability, health, latency, cost, quota: route.quota.ratio, capacity: route.capacity.headroom, policy, provenance: route.provenance.score, preference}};
  });
  return scores.sort((left, right) => right.selection.score - left.selection.score
    || right.selection.provenance - left.selection.provenance
    || (right.selection.quota ?? 0) - (left.selection.quota ?? 0)
    || (left.latencyMs ?? Number.POSITIVE_INFINITY) - (right.latencyMs ?? Number.POSITIVE_INFINITY)
    || (left.costUsd ?? Number.POSITIVE_INFINITY) - (right.costUsd ?? Number.POSITIVE_INFINITY)
    || left.laneId.localeCompare(right.laneId));
}

/**
 * Select one current, qualified production worker.  No provider is preferred by name:
 * the supplied task weights and live route evidence determine the winner.  Rejected lanes
 * remain typed so callers can diagnose a missing qualification, quota, health or provenance
 * condition without retrying an ineligible route.
 */
export function selectProductionWorkerRoute({task = {}, routes = [], now = Date.now()} = {}) {
  const inspected = [], rejected = [];
  for (const candidate of Array.isArray(routes) ? routes : []) {
    const checked = inspectProductionWorkerRoute(candidate, {task, now});
    if (checked.ok) inspected.push(checked);
    else rejected.push({laneId: firstText(candidate?.laneId, candidate?.lane_id, candidate?.id, candidate?.route) || null, ...checked});
  }
  const candidates = scoreRows(inspected, task);
  if (!candidates.length) return {
    ok: false,
    status: "no-qualified-production-route",
    classification: "production-route-unavailable",
    reason: "no local Luna, OmniRoute or direct provider-key candidate satisfies current qualification, health, capacity, quota and provenance requirements",
    candidates: [],
    rejected,
    providerCalls: 0,
    networkRequests: 0,
  };
  const requestedFailoverLimit = finite(task.maxFailoverCandidates ?? task.max_failover_candidates);
  const failoverLimit = Math.max(1, Math.min(5, requestedFailoverLimit === null ? 2 : Math.trunc(requestedFailoverLimit)));
  const dispatchCandidates = candidates.slice(0, failoverLimit);
  const [route, ...alternates] = dispatchCandidates;
  return {
    ok: true,
    status: "selected",
    contract: PRODUCTION_WORKER_ROUTER_CONTRACT,
    route,
    // `candidates` is the bounded execution set.  `allCandidates` is diagnostic only and
    // must not be used to launch an unbounded failover loop.
    candidates: dispatchCandidates,
    allCandidates: candidates,
    alternates,
    rejected,
    providerCalls: 0,
    networkRequests: 0,
  };
}

/**
 * A small guard for callers that want to retain Agent.Space for Astra architecture/build
 * assistance while making the production boundary explicit.  It does not validate the full
 * authority envelope; Build-1 authority code remains responsible for that evidence.
 */
export function isBuildTimeAgentSpaceRoute(route = {}) {
  const scope = firstText(route.buildScope, route.build_scope, route.scope);
  const executionOnly = route.executionOnly === true || route.execution_only === true;
  const provider = token(firstText(route.provider, route.adapter, route.gatewayId, route.gateway));
  const model = token(firstText(route.model, route.modelId, route.model_id));
  const explicitAgentSpace = provider === AGENT_SPACE_TOKEN;
  const providerlessAstra = !provider && model === "gpt6astra";
  return scope === "Build-1" && executionOnly && (explicitAgentSpace || providerlessAstra);
}
