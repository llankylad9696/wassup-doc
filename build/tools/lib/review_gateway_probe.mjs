// Qualification telemetry is intentionally a small allowlist. Provider responses may contain
// arbitrary metadata, but the persisted probe record must never copy response bodies, media bytes,
// credentials, or unreviewed route fields into the maintenance evidence.
const ROUTE_PROVENANCE_FIELDS = [
  "gateway",
  "provider",
  "model",
  "providerProject",
  "providerKeyBucket",
  "providerProjectKeyBucket",
  "routeClass",
  "requestId",
  "correlationId",
  "version",
  "decision",
];

function safeRouteValue(value) {
  if (value == null) return null;
  if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") return null;
  return String(value).replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 512);
}

function routeValue(route, probe, field, fallback = null) {
  const routeCandidate = safeRouteValue(route?.[field]);
  if (routeCandidate != null) return routeCandidate;
  const probeCandidate = safeRouteValue(probe?.[field]);
  if (probeCandidate != null) return probeCandidate;
  return safeRouteValue(fallback);
}

/**
 * Return the only route fields that may be retained in qualification evidence.
 * Every field is present so an omitted providerProjectKeyBucket remains explicit as null.
 */
export function redactedRouteProvenance(probe, {gatewayId = null} = {}) {
  const route = probe?.routeProvenance && typeof probe.routeProvenance === "object" && !Array.isArray(probe.routeProvenance)
    ? probe.routeProvenance
    : {};
  return {
    gateway: routeValue(route, probe, "gateway", gatewayId || probe?.gatewayId),
    provider: routeValue(route, probe, "provider", probe?.actualProvider),
    model: routeValue(route, probe, "model", probe?.actualModel),
    providerProject: routeValue(route, probe, "providerProject"),
    providerKeyBucket: routeValue(route, probe, "providerKeyBucket"),
    providerProjectKeyBucket: routeValue(route, probe, "providerProjectKeyBucket"),
    routeClass: routeValue(route, probe, "routeClass"),
    requestId: routeValue(route, probe, "requestId", probe?.requestId),
    correlationId: routeValue(route, probe, "correlationId", probe?.correlationId),
    version: routeValue(route, probe, "version"),
    decision: routeValue(route, probe, "decision"),
  };
}

/**
 * Persistable probe telemetry. This deliberately excludes `text`, `media`, and any unknown
 * response fields while preserving the existing operational summary fields.
 */
export function qualificationProbeSnapshot(probe, {gatewayId = null} = {}) {
  const snapshot = {
    routeProvenance: redactedRouteProvenance(probe, {gatewayId}),
  };
  if (probe?.requestedModel !== undefined) snapshot.requestedModel = probe.requestedModel;
  if (probe?.actualModel !== undefined) snapshot.actualModel = probe.actualModel;
  if (probe?.requestId !== undefined) snapshot.requestId = probe.requestId;
  if (probe?.usage !== undefined) snapshot.usage = probe.usage;
  if (probe?.actualCostUsd !== undefined) snapshot.actualCostUsd = probe.actualCostUsd;
  if (probe?.latencyMs !== undefined) snapshot.latencyMs = probe.latencyMs;
  if (!probe?.ok) {
    if (probe?.errorClass !== undefined) snapshot.errorClass = probe.errorClass;
    if (probe?.error !== undefined) snapshot.error = probe.error;
  }
  return snapshot;
}

export {ROUTE_PROVENANCE_FIELDS};
