import fs from "node:fs";
import path from "node:path";

const CONFIG_RELATIVE = path.join("build", "config", "free_first_routing.json");

export function loadFreeFirstPolicy(root = process.cwd()) {
  const file = path.join(root, CONFIG_RELATIVE);
  const policy = JSON.parse(fs.readFileSync(file, "utf8"));
  if (![1, 2].includes(policy?.schemaVersion) || !Array.isArray(policy.tiers)) {
    throw new Error("free-first routing policy must use a supported schemaVersion (1 or 2) and declare tiers");
  }
  return policy;
}

const normalize = (value) => String(value || "").trim().toLowerCase();
const finite = (value, fallback = Number.POSITIVE_INFINITY) => Number.isFinite(Number(value)) ? Number(value) : fallback;

function requiredCapability(task) {
  if (task.operation === "preprocess" || task.operation === "deterministic") return "preprocess";
  if (task.operation === "rank" || task.authoritativeRequired === false) return "ranking";
  if (task.temporalRequired || /video|temporal/.test(normalize(task.modality))) return "temporal-video-review";
  if (/image|frame|visual/.test(normalize(task.modality))) return "image-semantic";
  return normalize(task.capability);
}

function laneIsEligible(policy, tier, lane, task, now) {
  const capabilities = new Set((lane.capabilities || tier.capabilities || []).map(normalize));
  const required = normalize(requiredCapability(task));
  if (!required || !capabilities.has(required)) return {ok: false, reason: "capability-mismatch"};
  if (task.authoritativeRequired === true && tier.authoritative !== true) return {ok: false, reason: "non-authoritative-tier"};
  if (task.authoritativeRequired !== false && tier.id === "gemini-embedding-2") return {ok: false, reason: "embedding-is-ranking-only"};
  if (policy.routing.requireQualification && tier.qualificationRequired !== false && lane.qualificationStatus !== "qualified") return {ok: false, reason: "qualification-required"};
  if (lane.healthy === false || lane.circuitState === "open") return {ok: false, reason: "lane-unhealthy"};
  if (finite(lane.coolingUntil, 0) > now) return {ok: false, reason: "lane-cooling"};
  if (Number(lane.inFlight || 0) >= Number(lane.maxConcurrent || Number.POSITIVE_INFINITY)) return {ok: false, reason: "lane-concurrency-cap"};
  if (tier.provider !== "local" && policy.routing.requireTransmissionAuthorityForNetwork && lane.transmissionAuthorized !== true) return {ok: false, reason: "transmission-authorization-required"};
  if (task.temporalRequired && !capabilities.has("temporal-video-review")) return {ok: false, reason: "temporal-capability-required"};
  return {ok: true};
}

function compareRoutes(a, b) {
  return a.rank - b.rank
    || a.costUsd - b.costUsd
    || b.admissiblePerMinute - a.admissiblePerMinute
    || a.latencyMs - b.latencyMs
    || a.laneId.localeCompare(b.laneId);
}

/**
 * Select a lane without granting authority or mutating runtime state.
 * Callers must supply current qualification, health, cooldown and scoped transmission state.
 */
export function selectFreeFirstRoute({root = process.cwd(), task = {}, availableLanes = [], now = Date.now(), cachedEvidence = false} = {}) {
  const policy = loadFreeFirstPolicy(root);
  if (cachedEvidence === true) return {ok: true, routeId: "cached-evidence", tierId: "cache", provider: "cache", model: "", requiresTransmission: false, authoritative: true, reasonCode: "VALID_CACHE_REUSE", candidates: []};
  const required = requiredCapability(task);
  if (!required) return {ok: false, reasonCode: "MISSING_CAPABILITY", requiredCapability: null, candidates: []};

  const tiers = new Map(policy.tiers.map(tier => [tier.id, tier]));
  const candidates = [];
  for (const lane of availableLanes) {
    const tier = tiers.get(String(lane.tierId || ""));
    if (!tier) continue;
    const eligibility = laneIsEligible(policy, tier, lane, task, now);
    if (!eligibility.ok) continue;
    candidates.push({
      routeId: lane.routeId || lane.laneId || `${tier.provider}/${tier.model}`,
      laneId: lane.laneId || lane.routeId || `${tier.provider}/${tier.model}`,
      tierId: tier.id,
      rank: Number(tier.rank),
      provider: lane.provider || tier.provider,
      model: lane.model || tier.model,
      contract: lane.contract || tier.contracts?.[0] || null,
      authoritative: tier.authoritative === true,
      requiresTransmission: tier.provider !== "local",
      admissiblePerMinute: finite(lane.admissiblePerMinute, 0),
      costUsd: finite(lane.costUsd, 0),
      latencyMs: finite(lane.latencyMs, 0),
      qualificationStatus: lane.qualificationStatus,
    });
  }
  candidates.sort(compareRoutes);
  const selected = candidates[0];
  if (!selected) {
    return {
      ok: false,
      reasonCode: "NO_QUALIFIED_CAPABLE_AVAILABLE_LANE",
      requiredCapability: required,
      authoritativeRequired: task.authoritativeRequired !== false,
      candidates: [],
    };
  }
  return {
    ok: true,
    ...selected,
    requiredCapability: required,
    authorityMinted: false,
    transmissionAuthority: null,
    candidates,
  };
}

export function freeFirstCacheIdentity({inputHash, provider, model, contract, schemaVersion = 1, reducerVersion = null} = {}) {
  return [inputHash, provider, model, contract, schemaVersion, reducerVersion].map(value => String(value || "")).join("|");
}
