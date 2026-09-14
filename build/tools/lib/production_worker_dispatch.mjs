/**
 * Production worker dispatch boundary.
 *
 * The selector is deliberately kept separate from execution.  This module accepts a
 * caller-supplied, trusted route snapshot and caller-supplied adapters/reservation hooks;
 * it does not discover credentials, call providers, mutate configuration, or choose a
 * legacy/default lane.  It is therefore safe to import from a future production entrypoint
 * without making build-time authority part of the shipped dependency graph.
 */

import {
  inspectProductionWorkerRoute,
  selectProductionWorkerRoute,
} from "./production_worker_router.mjs";

export const PRODUCTION_WORKER_DISPATCH_SCHEMA_VERSION = 1;
export const PRODUCTION_WORKER_DISPATCH_CONTRACT = "production-worker-dispatch-v1";

const text = value => String(value ?? "").trim();
const lower = value => text(value).toLowerCase();
const finite = value => {
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? number : null;
};

function firstText(...values) {
  for (const value of values) {
    if (value && typeof value === "object") {
      const nested = firstText(value.id, value.name, value.model, value.value);
      if (nested) return nested;
      continue;
    }
    const candidate = text(value);
    if (candidate) return candidate;
  }
  return null;
}

function timestamp(value) {
  if (value instanceof Date) return value.getTime();
  const number = finite(value);
  if (number !== null && number > 0) return number;
  const parsed = Date.parse(text(value));
  return Number.isFinite(parsed) ? parsed : NaN;
}

function clockValue(clock) {
  const value = typeof clock === "function" ? clock() : clock;
  const parsed = timestamp(value);
  return Number.isFinite(parsed) ? parsed : Date.now();
}

function qualificationDocument(route = {}) {
  return route?.qualification
    || route?.qualificationEvidence
    || route?.qualification_evidence
    || route?.admission
    || {};
}

function provenanceDocument(route = {}) {
  return route?.routeProvenance || route?.route_provenance || route?.provenance || {};
}

function routeIdentity(route = {}) {
  return firstText(
    route.laneId,
    route.lane_id,
    route.routeId,
    route.route_id,
    route.id,
    route.route,
    `${firstText(route.provider, route.adapter, route.gatewayId, route.gateway) || "route"}/${firstText(route.model, route.modelId, route.model_id) || "unknown"}`,
  );
}

function adapterFor(adapters, laneId) {
  if (adapters instanceof Map) return adapters.get(laneId) || null;
  if (adapters && typeof adapters === "object") return adapters[laneId] || null;
  return null;
}

function normalizeAdapter(adapter) {
  if (typeof adapter === "function") return {invoke: adapter};
  if (adapter && typeof adapter.invoke === "function") return adapter;
  return null;
}

function normalizedRouteEvidence(route, at, task = {}) {
  const qualification = qualificationDocument(route);
  const provenance = provenanceDocument(route);
  const observed = firstText(
    route.qualificationObservedAt,
    route.qualification_observed_at,
    route.evidenceObservedAt,
    route.evidence_observed_at,
    qualification.observedAt,
    qualification.observed_at,
    qualification.issuedAt,
    qualification.issued_at,
    provenance.evidenceObservedAt,
    provenance.evidence_observed_at,
  );
  const expires = firstText(
    route.qualificationExpiresAt,
    route.qualification_expires_at,
    route.evidenceExpiresAt,
    route.evidence_expires_at,
    qualification.expiresAt,
    qualification.expires_at,
    qualification.validUntil,
    qualification.valid_until,
    provenance.evidenceExpiresAt,
    provenance.evidence_expires_at,
  );
  const observedAt = observed == null ? null : timestamp(observed);
  const expiresAt = expires == null ? null : timestamp(expires);
  if (expires != null && !Number.isFinite(expiresAt)) {
    return {ok: false, code: "QUALIFICATION_FRESHNESS_INVALID", reason: "qualification expiry is not a valid timestamp"};
  }
  if (Number.isFinite(expiresAt) && expiresAt <= at) {
    return {ok: false, code: "QUALIFICATION_EXPIRED", reason: "qualification evidence has expired", expiresAt: new Date(expiresAt).toISOString()};
  }
  if (observed != null && !Number.isFinite(observedAt)) {
    return {ok: false, code: "QUALIFICATION_FRESHNESS_INVALID", reason: "qualification observation time is not a valid timestamp"};
  }
  if (Number.isFinite(observedAt) && observedAt > at) {
    return {ok: false, code: "QUALIFICATION_FRESHNESS_INVALID", reason: "qualification observation time is in the future"};
  }
  const ttlMs = finite(
    task.routeEvidenceTtlMs
      ?? task.route_evidence_ttl_ms
      ?? task.qualificationMaxAgeMs
      ?? task.qualification_max_age_ms
      ?? route.routeEvidenceTtlMs
      ?? qualification.maxAgeMs
      ?? qualification.max_age_ms,
  );
  if (!Number.isFinite(expiresAt) && !Number.isFinite(observedAt)) {
    return {ok: false, code: "QUALIFICATION_FRESHNESS_MISSING", reason: "qualification evidence has no bounded validity or observation timestamp"};
  }
  if (Number.isFinite(observedAt) && ttlMs !== null && ttlMs >= 0 && at - observedAt > ttlMs) {
    return {ok: false, code: "QUALIFICATION_STALE", reason: "qualification evidence exceeds its configured freshness window", observedAt: new Date(observedAt).toISOString(), ttlMs};
  }
  if (Number.isFinite(observedAt) && ttlMs === null && !Number.isFinite(expiresAt)) {
    return {ok: false, code: "QUALIFICATION_FRESHNESS_MISSING", reason: "observation timestamp has no configured freshness window"};
  }
  return {
    ok: true,
    observedAt: Number.isFinite(observedAt) ? new Date(observedAt).toISOString() : null,
    expiresAt: Number.isFinite(expiresAt) ? new Date(expiresAt).toISOString() : null,
    ttlMs: ttlMs === null ? null : ttlMs,
  };
}

function recheckRoute(route, {task = {}, at} = {}) {
  const checked = inspectProductionWorkerRoute(route, {task, now: at});
  if (!checked.ok) return checked;
  const freshness = normalizedRouteEvidence(route, at, task);
  if (!freshness.ok) return freshness;
  return {...checked, evidence: freshness};
}

function executionIdentity(response = {}) {
  const provenance = response.routeProvenance || response.route_provenance || response.provenance || {};
  return {
    actualResolvedProvider: firstText(
      response.actualResolvedProvider,
      response.actual_resolved_provider,
      response.actualProvider,
      response.actual_provider,
      response.provider,
      provenance.actualResolvedProvider,
      provenance.actual_resolved_provider,
      provenance.actualProvider,
      provenance.actual_provider,
    ),
    actualResolvedModel: firstText(
      response.actualResolvedModel,
      response.actual_resolved_model,
      response.actualModel,
      response.actual_model,
      response.model,
      provenance.actualResolvedModel,
      provenance.actual_resolved_model,
      provenance.actualModel,
      provenance.actual_model,
    ),
    providerProjectKeyBucket: firstText(
      response.actualResolvedProviderProjectKeyBucket,
      response.actual_resolved_provider_project_key_bucket,
      response.providerProjectKeyBucket,
      response.provider_project_key_bucket,
      response.keyBucket,
      response.key_bucket,
      provenance.actualResolvedProviderProjectKeyBucket,
      provenance.actual_resolved_provider_project_key_bucket,
      provenance.providerProjectKeyBucket,
      provenance.provider_project_key_bucket,
      provenance.keyBucket,
      provenance.key_bucket,
    ),
  };
}

function numericSideEffects(response = {}) {
  const providerCalls = finite(response.providerCalls ?? response.provider_calls) ?? 0;
  const networkRequests = finite(response.networkRequests ?? response.network_requests) ?? 0;
  return {
    providerCalls: providerCalls >= 0 ? providerCalls : null,
    networkRequests: networkRequests >= 0 ? networkRequests : null,
  };
}

function sideEffectState(response = {}) {
  const raw = lower(response.sideEffectState ?? response.side_effect_state);
  if (["none", "safe", "not-started", "not_started"].includes(raw)) return "none";
  if (["completed", "done", "committed"].includes(raw)) return "completed";
  if (["uncertain", "unknown", "ambiguous", "in-flight", "in_flight"].includes(raw)) return "uncertain";
  if (response.sideEffectUncertain === false || response.side_effect_uncertain === false) return "none";
  if (response.sideEffectUncertain === true || response.side_effect_uncertain === true) return "uncertain";
  return "uncertain";
}

function safeError(error) {
  const raw = text(error?.message || error || "worker adapter failed");
  return raw
    .replace(/(?:bearer|token|api[-_ ]?key|secret)\s*[:=]?\s*[^\s,;]+/gi, "$1 [redacted]")
    .slice(0, 500);
}

function reject(code, reason, extra = {}) {
  return {ok: false, code, reason, ...extra};
}

function normalizeAdapterResponse(response) {
  if (!response || typeof response !== "object" || Array.isArray(response)) {
    return reject("ADAPTER_RESPONSE_INVALID", "worker adapter must return an object");
  }
  const effects = numericSideEffects(response);
  if (effects.providerCalls === null || effects.networkRequests === null) {
    return reject("ADAPTER_SIDE_EFFECT_INVALID", "worker adapter reported a negative provider/network count");
  }
  return {
    ...response,
    ...effects,
    sideEffectState: sideEffectState(response),
    identity: executionIdentity(response),
  };
}

function verifyExecution(route, response) {
  const normalized = normalizeAdapterResponse(response);
  if (normalized.code) return normalized;
  if (route.provider === "local-luna") {
    if (normalized.executionLocation && lower(normalized.executionLocation) !== "local-process") {
      return reject("LOCAL_EXECUTION_IDENTITY_MISMATCH", "local adapter did not report local-process execution", {response: normalized});
    }
    if (normalized.networkRequests !== 0 || normalized.providerCalls !== 0 || normalized.networkAllowed === true) {
      return reject("LOCAL_SIDE_EFFECT_CONTRACT", "local adapter reported a provider or network side effect", {response: normalized});
    }
    const identity = normalized.identity;
    if (identity.actualResolvedProvider && lower(identity.actualResolvedProvider) !== lower(route.provider)) {
      return reject("ROUTE_EXECUTION_IDENTITY_MISMATCH", "local adapter resolved a different provider identity", {expectedProvider: route.provider, actualProvider: identity.actualResolvedProvider, response: normalized});
    }
    if (identity.actualResolvedModel && identity.actualResolvedModel !== route.model) {
      return reject("ROUTE_EXECUTION_IDENTITY_MISMATCH", "local adapter resolved a different model identity", {expectedModel: route.model, actualModel: identity.actualResolvedModel, response: normalized});
    }
    return {ok: true, response: normalized, identity: {
      actualResolvedProvider: identity.actualResolvedProvider || route.provider,
      actualResolvedModel: identity.actualResolvedModel || route.model,
      providerProjectKeyBucket: identity.providerProjectKeyBucket || null,
    }};
  }

  const expected = route.provenance || {};
  const identity = normalized.identity;
  if (!identity.actualResolvedProvider || lower(identity.actualResolvedProvider) !== lower(expected.actualProvider || "")) {
    return reject("ROUTE_EXECUTION_IDENTITY_MISMATCH", "adapter did not preserve the qualified resolved provider identity", {expectedProvider: expected.actualProvider || null, actualProvider: identity.actualResolvedProvider, response: normalized});
  }
  if (!identity.actualResolvedModel || identity.actualResolvedModel !== expected.actualModel) {
    return reject("ROUTE_EXECUTION_IDENTITY_MISMATCH", "adapter did not preserve the qualified resolved model identity", {expectedModel: expected.actualModel || null, actualModel: identity.actualResolvedModel, response: normalized});
  }
  if (!identity.providerProjectKeyBucket || identity.providerProjectKeyBucket !== expected.providerProjectKeyBucket) {
    return reject("ROUTE_EXECUTION_IDENTITY_MISMATCH", "adapter did not preserve the qualified provider/project/key bucket", {expectedBucket: expected.providerProjectKeyBucket || null, actualBucket: identity.providerProjectKeyBucket, response: normalized});
  }
  return {ok: true, response: normalized, identity};
}

async function reserveRoute(reserveCapacity, context) {
  if (typeof reserveCapacity !== "function") {
    return reject("CAPACITY_RESERVATION_UNWIRED", "production dispatch requires an injected atomic capacity reservation hook");
  }
  const reservation = await reserveCapacity(context);
  if (reservation === false || reservation?.ok === false) {
    return reject("CAPACITY_RESERVATION_FAILED", reservation?.reason || "capacity reservation was rejected", {reservation});
  }
  return {ok: true, reservation: reservation === true ? null : reservation};
}

async function releaseRoute(releaseCapacity, context) {
  if (typeof releaseCapacity !== "function") return {ok: true};
  try {
    await releaseCapacity(context);
    return {ok: true};
  } catch (error) {
    return reject("CAPACITY_RELEASE_FAILED", safeError(error));
  }
}

/**
 * Dispatch one task through the bounded, injected production route set.
 *
 * `routes` are trusted qualification snapshots and `adapters` is a Map/object keyed by
 * laneId.  `reserveCapacity` is required so two callers cannot race the selector's static
 * capacity observation.  The returned execution set is capped at one primary plus one
 * independently-qualified alternate; an adapter with unknown side-effect state is never
 * retried.
 */
export async function dispatchProductionWorkerTask({
  task = {},
  routes = [],
  adapters = {},
  reserveCapacity,
  releaseCapacity,
  now = Date.now,
  beforeDispatch,
  selector = selectProductionWorkerRoute,
} = {}) {
  if (!Array.isArray(routes)) return reject("ROUTES_INVALID", "production dispatch routes must be an array");
  const clock = () => clockValue(now);
  const selectionAt = clock();
  const seenIds = new Set();
  const duplicateIds = [];
  for (const route of routes) {
    const id = routeIdentity(route);
    if (seenIds.has(id)) duplicateIds.push(id);
    seenIds.add(id);
  }
  if (duplicateIds.length) return reject("ROUTE_ID_DUPLICATE", "production dispatch requires one unambiguous adapter per laneId", {duplicateIds: [...new Set(duplicateIds)]});

  let decision;
  try {
    decision = selector({task: {...task, maxFailoverCandidates: 2}, routes, now: selectionAt});
  } catch (error) {
    return reject("SELECTOR_FAILED", safeError(error));
  }
  if (!decision?.ok) {
    return {
      ok: false,
      status: "no-qualified-production-route",
      classification: "production-route-unavailable",
      reason: decision?.reason || "no qualified production route",
      candidates: [],
      rejected: decision?.rejected || [],
      attempts: 0,
      providerCalls: 0,
      networkRequests: 0,
    };
  }

  const byId = new Map(routes.map(route => [routeIdentity(route), route]));
  const selected = (decision.candidates || []).slice(0, 2);
  const events = [];
  let attempted = 0;
  let failoverUsed = false;
  let lastFailure = null;

  for (let index = 0; index < selected.length; index++) {
    const selectedRoute = selected[index];
    const sourceRoute = byId.get(selectedRoute.laneId);
    const at = clock();
    if (typeof beforeDispatch === "function") {
      try {
        await beforeDispatch({index, route: sourceRoute || selectedRoute, task, now: at});
      } catch (error) {
        return reject("PRE_DISPATCH_HOOK_FAILED", safeError(error), {events, attempts: attempted});
      }
    }
    const checked = sourceRoute ? recheckRoute(sourceRoute, {task, at}) : reject("ROUTE_SOURCE_MISSING", "selected route no longer has a source descriptor");
    if (!checked.ok) {
      events.push({laneId: selectedRoute.laneId, status: "not-dispatched", code: checked.code, reason: checked.reason});
      lastFailure = checked;
      continue;
    }
    const adapter = normalizeAdapter(adapterFor(adapters, checked.laneId));
    if (!adapter) {
      events.push({laneId: checked.laneId, status: "not-dispatched", code: "ADAPTER_UNWIRED", reason: "no injected adapter exists for the selected qualified lane"});
      lastFailure = reject("ADAPTER_UNWIRED", "no injected adapter exists for the selected qualified lane");
      continue;
    }
    const reservation = await reserveRoute(reserveCapacity, {route: checked, task, now: at});
    if (!reservation.ok) {
      events.push({laneId: checked.laneId, status: "not-dispatched", code: reservation.code, reason: reservation.reason});
      lastFailure = reservation;
      continue;
    }
    let rawResponse;
    let invocationError = null;
    try {
      rawResponse = await adapter.invoke({task, route: checked, now: at});
    } catch (error) {
      invocationError = error;
      rawResponse = {ok: false, error: safeError(error), retryable: error?.retryable === true, sideEffectState: error?.sideEffectState || error?.side_effect_state, sideEffectUncertain: error?.sideEffectUncertain, providerCalls: error?.providerCalls, networkRequests: error?.networkRequests};
    }
    attempted++;
    const verified = rawResponse?.ok === false
      ? normalizeAdapterResponse(rawResponse)
      : verifyExecution(checked, rawResponse);
    const release = await releaseRoute(releaseCapacity, {reservation: reservation.reservation, route: checked, task, now: at, response: rawResponse});
    if (!release.ok) {
      events.push({laneId: checked.laneId, status: "failed", code: release.code, reason: release.reason});
      return {ok: false, status: "capacity-release-failed", classification: release.code, reason: release.reason, events, attempts: attempted, failoverUsed, providerCalls: 0, networkRequests: 0};
    }
    if (verified.ok) {
      const response = verified.response;
      const outcome = {
        ok: true,
        status: "completed",
        contract: PRODUCTION_WORKER_DISPATCH_CONTRACT,
        route: checked,
        laneId: checked.laneId,
        value: response.value ?? response.output,
        execution: {
          actualResolvedProvider: verified.identity.actualResolvedProvider,
          actualResolvedModel: verified.identity.actualResolvedModel,
          providerProjectKeyBucket: verified.identity.providerProjectKeyBucket || null,
          providerCalls: response.providerCalls,
          networkRequests: response.networkRequests,
        },
        attempts: attempted,
        failoverUsed,
        events,
      };
      return outcome;
    }

    const response = verified.response || rawResponse || {};
    const state = sideEffectState(response);
    const retrySafe = response.retryable === true && state === "none";
    const failure = {
      laneId: checked.laneId,
      status: "failed",
      code: verified.code || response.code || (invocationError ? "ADAPTER_INVOCATION_FAILED" : "ADAPTER_REJECTED"),
      reason: verified.reason || response.reason || response.error || "worker adapter did not produce an admissible result",
      retryable: response.retryable === true,
      sideEffectState: state,
      sideEffectUncertain: state !== "none",
    };
    events.push(failure);
    lastFailure = failure;
    if (!retrySafe) break;
    if (index + 1 < selected.length) failoverUsed = true;
  }

  const hasNotDispatched = events.length > attempted;
  return {
    ok: false,
    status: hasNotDispatched && attempted === 0 ? "no-qualified-production-route" : (lastFailure?.code || "worker-failed"),
    classification: hasNotDispatched && attempted === 0 ? "production-route-unavailable" : "production-worker-dispatch-failed",
    reason: lastFailure?.reason || "no selected route could be dispatched",
    events,
    attempts: attempted,
    failoverUsed,
    providerCalls: 0,
    networkRequests: 0,
  };
}

export const runProductionWorkerTask = dispatchProductionWorkerTask;
