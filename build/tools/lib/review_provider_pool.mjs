import fs from "node:fs";
import crypto from "node:crypto";
import {renameWithRetry} from "./files.mjs";
import path from "node:path";
import {callReviewGateway, classifyGatewayError, isOpaqueModelId} from "./openai_review_gateway.mjs";
import {admitOutputBudget, normalizeStructuredContract, typedFailure, validateLlmCompletion} from "./llm_limits.mjs";
import {benchmarkEvidenceIsCurrent} from "./review_gateway_qualification.mjs";
import {mediaReviewTransmissionAuthority} from "./build_delegation.mjs";
import {validateS15ProviderDispatchBoundary, validateS15ResolvedProvider} from "./s15_provider_dispatch_boundary.mjs";
import {prepareOmniRouteRequest, touchOmniRouteLease} from "./omniroute_lifecycle.mjs";

// This module is the provider-pool boundary for image-capable independent review.  It deliberately
// does not know about S15 candidate names, selection graphs, or work-order persistence.  Callers give
// it a scoped purpose plus media and receive only explicitly qualified, currently healthy lanes.
// S15 remains the evidence/assignment authority; this module only chooses where an independent unit
// of review may run.

// Keep every configured OpenAI-compatible gateway in the pool's discovery boundary.  Qualification,
// exact transmission authority, and lane health remain the activation gates; a credential that is
// currently AUTH_FAILED (such as AgentRouter on this workstation) is still excluded without making
// a future credential repair require another source change.
export const REVIEW_GATEWAY_IDS = Object.freeze(["agentrouter", "bluesminds", "omniroute", "orcarouter"]);
export const ACTIVE_ROUTE_STATES = Object.freeze(["ACTIVE_FUNDED", "ACTIVE_FREE", "ACTIVE_UNKNOWN_BILLING"]);
const HEALTH_SCHEMA_VERSION = 1;
const HEALTH_FILE = path.join("build", "runtime", "review_gateway_health.json");
const METRICS_FILE = path.join("build", "analytics", "review_gateway_metrics.jsonl");
const OMNIROUTE_FREE_INVENTORY_FILE = path.join("build", "runtime", "maintenance", "omniroute_free_lane_inventory.json");
const HEALTH_LOCK_WAIT_MS = 15_000;
const INVALID_RESPONSE_COOLDOWN_MS = 30_000;
const INVALID_RESPONSE_CIRCUIT_MS = 5 * 60_000;
const TRANSPORT_COOLDOWN_MS = 60_000;
const MAX_ADMISSIBILITY_OBSERVATIONS = 64;
const SHA256 = /^[a-f0-9]{64}$/i;

const nowIso = () => new Date().toISOString();
const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const safeLaneId = value => String(value || "").replace(/[^a-z0-9._:/-]+/gi, "_").slice(0, 180);

function readJson(file, fallback = null) {
  // W541 and W450 DECISIONS: absence of optional provider evidence is declared; malformed evidence fails typed.
  if (!fs.existsSync(file)) return fallback;
  try { return JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (cause) { const error = new Error(`review provider decision input is unreadable or malformed: ${file}: ${cause?.message || cause}`); error.code = "REVIEW_PROVIDER_INPUT_INVALID"; throw error; }
}

function recordOptionalProviderSkip(root, event) {
  // W450 DECISIONS row Provider availability: optional input absence is a durable, named skip.
  const file = path.join(root, "build", "runtime", "review_gateway_decisions.jsonl");
  try {
    fs.mkdirSync(path.dirname(file), {recursive:true});
    fs.appendFileSync(file, `${JSON.stringify({schemaVersion:1, at:nowIso(), ...event})}\n`);
  } catch (cause) { throw Object.assign(new Error(`optional review provider skip cannot be recorded: ${cause?.message || cause}`), {code:"REVIEW_PROVIDER_SKIP_EVIDENCE_FAILED",cause}); }
}

function atomicWrite(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temp = `${file}.${process.pid}.${cryptoRandom()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, {encoding: "utf8"});
  renameWithRetry(temp, file, {removeSourceOnFailure:true});
}

function cryptoRandom() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function withLock(file, fn) {
  const lock = `${file}.lock`;
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const deadline = Date.now() + HEALTH_LOCK_WAIT_MS;
  const owner = {pid: process.pid, acquiredAt: new Date().toISOString(), lockId: crypto.randomUUID()};
  for (;;) {
    try {
      fs.mkdirSync(lock);
      try { fs.writeFileSync(path.join(lock, "owner.json"), `${JSON.stringify(owner)}\n`, {flag: "wx"}); }
      catch (error) { fs.rmSync(lock, {recursive: true, force: true}); throw error; }
      break;
    }
    catch (error) {
      if (error.code !== "EEXIST") throw error;
      if (Date.now() > deadline) throw new Error("review gateway health lock held past 15s");
      sleep(10);
    }
  }
  try { return fn(); }
  finally {
    try {
      const ownerFile = path.join(lock, "owner.json"), current = JSON.parse(fs.readFileSync(ownerFile, "utf8"));
      if (current.pid === owner.pid && current.lockId === owner.lockId) { fs.unlinkSync(ownerFile); fs.rmdirSync(lock); }
    } catch { /* W541-declared: DECISIONS row Hardwired behaviour; preserve a lock whose ownership cannot be proven. */ }
  }
}

function healthFile(root) { return path.join(root, HEALTH_FILE); }
function metricsFile(root) { return path.join(root, METRICS_FILE); }

function emptyHealth() {
  return {
    schemaVersion: HEALTH_SCHEMA_VERSION,
    updatedAt: nowIso(),
    lanes: {},
  };
}

function emptyLane(laneId) {
  return {
    laneId,
    transport: {
      state: "healthy",
      successes: 0,
      failures: 0,
      consecutiveFailures: 0,
      cooldownUntil: null,
      lastSuccessAt: null,
      lastFailureAt: null,
      lastFailureClass: null,
    },
    admissibility: {
      state: "healthy",
      parsedResponses: 0,
      admittedResponses: 0,
      rejectedResponses: 0,
      consecutiveRejected: 0,
      cooldownUntil: null,
      lastAdmittedAt: null,
      lastRejectedAt: null,
      lastRejectedClass: null,
      observations: [],
    },
  };
}

export function loadReviewGatewayHealth(root = process.cwd()) {
  const value = readJson(healthFile(root), null);
  if (!value) return {...emptyHealth(), stateResolution:{event:"optional-review-health-absent", reason:"no-persisted-health"}}; // W541-declared: DECISIONS row Provider availability.
  if (value.schemaVersion !== HEALTH_SCHEMA_VERSION || !value.lanes || typeof value.lanes !== "object") { const error = new Error("review gateway health input is malformed"); error.code = "REVIEW_PROVIDER_HEALTH_INVALID"; throw error; }
  return value;
}

function laneHealth(doc, laneId) {
  const prior = doc.lanes?.[laneId];
  const defaults = emptyLane(laneId);
  const admissibility = {...defaults.admissibility, ...(prior?.admissibility || {})};
  // Health files written before candidate-level observations were introduced remain readable,
  // while malformed persisted values fail closed to an empty audit list instead of being treated
  // as proof that a unit was observed.
  admissibility.observations = Array.isArray(admissibility.observations) ? admissibility.observations : [];
  return {
    ...defaults,
    ...(prior || {}),
    transport: {...defaults.transport, ...(prior?.transport || {})},
    admissibility,
  };
}

function cooldownActive(value, at = Date.now()) {
  const parsed = Date.parse(String(value || ""));
  return Number.isFinite(parsed) && parsed > at;
}

export function laneHealthy(health, at = Date.now()) {
  const transport = health?.transport || {};
  const admissibility = health?.admissibility || {};
  return !["quarantined", "open"].includes(String(transport.state || "").toLowerCase())
    && !["quarantined", "open"].includes(String(admissibility.state || "").toLowerCase())
    && !cooldownActive(transport.cooldownUntil, at)
    && !cooldownActive(admissibility.cooldownUntil, at);
}

function gatewayCapabilityFile(root) {
  return path.join(root, "build", "runtime", "maintenance", "review_gateway_capabilities.json");
}

export function gatewayQualificationStatus(root = process.cwd(), gatewayId, {
  capabilities = readJson(gatewayCapabilityFile(root), null),
  requireCurrentEvidence = true,
} = {}) {
  const row = capabilities?.gateways?.[gatewayId];
  const reasons = [];
  if (!capabilities) recordOptionalProviderSkip(root, {event:"optional-review-provider-skip", gatewayId, reason:"qualification-input-absent"});
  if (!row) reasons.push("qualification-state-missing");
  if (row && row.credentialPresent !== true) reasons.push("credential-not-present");
  if (row && !ACTIVE_ROUTE_STATES.includes(String(row.routeState || ""))) reasons.push(`route-state-${row.routeState || "unknown"}`);
  if (row && (!String(row.selectedModel || "").trim() || isOpaqueModelId(row.selectedModel))) reasons.push("explicit-model-missing");
  if (row && row.actualModelStable !== true) reasons.push("actual-model-unstable");
  if (row && !String(row.actualModel || "").trim()) reasons.push("actual-model-missing");
  if (row && row.benchmarkQualified !== true) reasons.push("benchmark-not-qualified");
  if (row && row.checks?.strictReviewSchema !== true) reasons.push("strict-review-schema-not-passed");
  if (row && row.checks?.benchmark !== true) reasons.push("benchmark-check-not-passed");
  if (row && requireCurrentEvidence) {
    let current = false;
    try { current = benchmarkEvidenceIsCurrent(row.benchmarkEvidence, {root, gatewayId, model: row.selectedModel}); } catch { // W541-declared: DECISIONS row Hardwired behaviour; unverified qualification is rejected below.
      current = false;
    }
    if (!current) reasons.push("qualification-evidence-stale");
  }
  return {qualified: reasons.length === 0, gatewayId, row: row || null, reasons};
}

export function isImageReviewMedia(media = []) {
  return Array.isArray(media) && media.length > 0 && media.every(item => /^image\/(?:jpeg|png|webp|gif)$/i.test(String(item?.mimeType || "")));
}

/**
 * Project read-only OmniRoute free discovery into an executable image lane only after every
 * authority seam is already present. Discovery alone never opens a route: the inventory must be
 * explicitly transmission-open, the exact selected gateway model must match, and the promoted
 * candidate must carry the S15 image contract plus hash-bound qualification/provenance.
 */
export function eligibleOmniRouteFreeImageLanes(root = process.cwd(), {
  gatewayStatus = null,
  contract = "s15-image-semantic-v1",
} = {}) {
  const inventory = readJson(path.join(root, OMNIROUTE_FREE_INVENTORY_FILE), null);
  if (!inventory) { recordOptionalProviderSkip(root, {event:"optional-review-provider-skip", gatewayId:"omniroute", reason:"free-inventory-absent"}); return []; } // W541-declared: DECISIONS row Provider availability.
  if (inventory.schemaVersion !== 2 || !Array.isArray(inventory.freeCandidates)) { const error = new Error("OmniRoute free inventory is malformed"); error.code = "REVIEW_PROVIDER_INVENTORY_INVALID"; throw error; }
  if (inventory.transmissionOpened !== true || inventory.routingMutation === true || inventory.health?.status !== "healthy") return [];
  const selectedModel = String(gatewayStatus?.row?.selectedModel || "").trim();
  if (!selectedModel) return [];
  return (Array.isArray(inventory.freeCandidates) ? inventory.freeCandidates : [])
    .filter(candidate => String(candidate?.modelId || "").trim() === selectedModel)
    .filter(candidate => candidate?.enabled === true && candidate?.qualificationStatus === "qualified")
    .filter(candidate => Array.isArray(candidate?.modality) && candidate.modality.map(value => String(value).toLowerCase()).includes("image"))
    .filter(candidate => String(candidate?.contract || candidate?.adapterContractVersion || "").trim() === String(contract))
    .filter(candidate => candidate?.transmissionAuthorized === true)
    .filter(candidate => String(candidate?.qualificationFingerprint || "").trim() && String(candidate?.providerProjectKeyBucket || "").trim())
    .map(candidate => ({
      laneId: `omniroute/free/${String(candidate.modelId).replace(/[^a-z0-9._:/-]+/gi, "_")}`,
      kind: "review-gateway",
      gatewayId: "omniroute",
      model: String(candidate.modelId),
      actualModel: String(candidate.actualResolvedModel || candidate.modelId),
      providerMaxOutputTokens: candidate.providerMaxOutputTokens ?? candidate.maxOutputTokens ?? null,
      providerContextWindow: candidate.providerContextWindow ?? candidate.contextWindow ?? candidate.context ?? null,
      freeInventory: true,
      freeInventoryGeneratedAt: inventory.generatedAt || null,
      freeTier: candidate.claimedFreeTier || null,
      contract: String(candidate.contract || candidate.adapterContractVersion),
      qualificationFingerprint: String(candidate.qualificationFingerprint),
      providerProjectKeyBucket: String(candidate.providerProjectKeyBucket),
      actualProvider: String(candidate.actualResolvedProvider || candidate.provider || ""),
      sourceUrls: Array.isArray(candidate.sourceUrls) ? candidate.sourceUrls.slice() : [],
    }));
}

export function eligibleReviewGatewayLanes(root = process.cwd(), {
  episode,
  purpose = "candidate-review",
  media = [],
  capabilities = undefined,
  requireCurrentEvidence = true,
  transmissionAuthority = mediaReviewTransmissionAuthority,
} = {}) {
  if (!isImageReviewMedia(media)) return [];
  const health = loadReviewGatewayHealth(root);
  const lanes = [];
  for (const gatewayId of REVIEW_GATEWAY_IDS) {
    const status = gatewayQualificationStatus(root, gatewayId, {capabilities, requireCurrentEvidence});
    if (!status.qualified) continue;
    const authority = transmissionAuthority(root, {episode, purpose, provider: gatewayId});
    if (!authority) continue;
    const laneId = `${gatewayId}/${status.row.selectedModel}`;
    const currentHealth = laneHealth(health, laneId);
    if (!laneHealthy(currentHealth)) continue;
    lanes.push({
      laneId,
      kind: "review-gateway",
      gatewayId,
      model: status.row.selectedModel,
      actualModel: status.row.actualModel,
      providerMaxOutputTokens: status.row.providerMaxOutputTokens ?? status.row.maxOutputTokens ?? null,
      providerContextWindow: status.row.providerContextWindow ?? status.row.contextWindow ?? status.row.context ?? null,
      fundingState: status.row.fundingState || null,
      authority,
      health: currentHealth,
    });
    if (gatewayId === "omniroute") {
      for (const freeLane of eligibleOmniRouteFreeImageLanes(root, {gatewayStatus: status})) {
        const freeHealth = laneHealth(health, freeLane.laneId);
        if (!laneHealthy(freeHealth)) continue;
        lanes.push({...freeLane, authority, health: freeHealth});
      }
    }
  }
  return lanes.sort((a, b) => a.laneId.localeCompare(b.laneId));
}

const laneCursors = new Map();
export function workConservingLaneOrder(lanes = [], key = "review") {
  const available = Array.isArray(lanes) ? lanes.filter(Boolean) : [];
  if (available.length < 2) return available.slice();
  const ordered = available.slice().sort((a, b) => String(a.laneId || "").localeCompare(String(b.laneId || "")));
  const prior = Number(laneCursors.get(key) || 0);
  const offset = prior % ordered.length;
  laneCursors.set(key, prior + 1);
  return [...ordered.slice(offset), ...ordered.slice(0, offset)];
}

function appendMetric(root, row) {
  try {
    const file = metricsFile(root);
    fs.mkdirSync(path.dirname(file), {recursive: true});
    fs.appendFileSync(file, `${JSON.stringify({schemaVersion: 1, at: nowIso(), ...row})}\n`, {encoding: "utf8"});
  } catch { /* W541-declared: DECISIONS row Provider availability; metrics never grant authority and never stop evidence production. */ }
}

function updateHealth(root, laneId, updater) {
  const file = healthFile(root);
  return withLock(file, () => {
    const doc = loadReviewGatewayHealth(root);
    const current = laneHealth(doc, laneId);
    const next = updater(current) || current;
    doc.lanes[laneId] = next;
    doc.updatedAt = nowIso();
    atomicWrite(file, doc);
    return next;
  });
}

function retryAfterIso(ms) {
  return new Date(Date.now() + Math.max(1_000, Number(ms) || TRANSPORT_COOLDOWN_MS)).toISOString();
}

function normalizedGatewayError(value) {
  const key = String(value || "").toUpperCase();
  if (key === "COOLDOWN") return "rate-limit";
  if (key === "QUOTA_EXHAUSTED" || key === "CREDIT_EXHAUSTED") return "quota";
  if (key === "AUTH_FAILED") return "auth";
  if (key === "PROVIDER_UNAVAILABLE") return "provider-unavailable";
  if (key === "TRANSPORT_DEGRADED") return "network";
  return key ? key.toLowerCase() : "provider-error";
}

function normalizedFailureClass(value) {
  return String(value || "")
    .trim()
    .replace(/[\s.-]+/g, "_")
    .replace(/[^A-Z0-9_]+/gi, "")
    .toUpperCase();
}

/**
 * Semantic misses are valid candidate-level judgements. They retire the exact review unit, but
 * are not evidence that a reviewer lane is malformed or contract-broken. Keeping this classifier
 * in the pool boundary prevents a caller that only has a reason string from accidentally opening
 * a provider/model circuit on two unrelated, correctly parsed negative judgements.
 */
export function isCandidateLevelReviewMiss({reason = "", failureClass = ""} = {}) {
  return normalizedFailureClass(failureClass || reason) === "SEMANTIC_MISS";
}

function reviewUnitIdentity({reviewUnit = null, allocationId = null, candidateId = null, artifactHash = null, reviewInputSha256 = null, reviewInputHash = null, inputHash = null, sourceWorkId = null, reviewContract = null} = {}) {
  const source = reviewUnit?.identity && typeof reviewUnit.identity === "object"
    ? reviewUnit.identity
    : (reviewUnit && typeof reviewUnit === "object" ? reviewUnit : {});
  const pick = (direct, ...fallbacks) => {
    if (direct != null && String(direct).trim()) return direct;
    return fallbacks.find(value => value != null && String(value).trim()) ?? null;
  };
  const artifact = String(pick(artifactHash, source.artifactHash, source.contentHash) || "").trim().toLowerCase();
  const input = String(pick(reviewInputSha256, source.reviewInputSha256, reviewInputHash, source.reviewInputHash, inputHash, source.inputHash) || "").trim().toLowerCase();
  const out = {
    allocationId: String(pick(allocationId, source.allocationId, source.allocation) || "").trim(),
    candidateId: String(pick(candidateId, source.candidateId, source.id) || "").trim(),
    artifactHash: artifact || null,
    reviewInputSha256: input || null,
    sourceWorkId: String(pick(sourceWorkId, source.sourceWorkId) || "").trim() || null,
    reviewContract: String(pick(reviewContract, source.reviewContract) || "").trim() || null,
  };
  out.identityComplete = Boolean(
    out.allocationId
    && out.candidateId
    && SHA256.test(out.artifactHash || "")
    && SHA256.test(out.reviewInputSha256 || "")
    && out.reviewContract,
  );
  return out;
}

function appendAdmissibilityObservation(admissibility, observation) {
  const prior = Array.isArray(admissibility.observations) ? admissibility.observations : [];
  admissibility.observations = [...prior, observation].slice(-MAX_ADMISSIBILITY_OBSERVATIONS);
}

export function recordReviewGatewayTransport(root = process.cwd(), lane, response) {
  if (!lane?.laneId) return null;
  const gatewayError = response?.ok ? null : String(response?.errorClass || classifyGatewayError(response || {}));
  const next = updateHealth(root, lane.laneId, current => {
    if (response?.ok === true) {
      current.transport.successes += 1;
      current.transport.consecutiveFailures = 0;
      current.transport.state = "healthy";
      current.transport.cooldownUntil = null;
      current.transport.lastSuccessAt = nowIso();
      current.transport.lastFailureClass = null;
      return current;
    }
    const errorClass = String(gatewayError || "REQUEST_FAILED").toUpperCase();
    current.transport.failures += 1;
    current.transport.consecutiveFailures += 1;
    current.transport.lastFailureAt = nowIso();
    current.transport.lastFailureClass = errorClass;
    if (["AUTH_FAILED", "CREDIT_EXHAUSTED"].includes(errorClass)) {
      current.transport.state = "quarantined";
      current.transport.cooldownUntil = null;
    } else {
      current.transport.state = "cooldown";
      current.transport.cooldownUntil = retryAfterIso(response?.retryAfterMs || (errorClass === "COOLDOWN" ? 90_000 : TRANSPORT_COOLDOWN_MS));
    }
    return current;
  });
  appendMetric(root, {
    laneId: lane.laneId,
    gatewayId: lane.gatewayId,
    model: lane.model,
    actualModel: response?.actualModel || null,
    outcome: response?.ok === true ? "transport-success" : "transport-failure",
    errorClass: gatewayError,
    latencyMs: Number(response?.latencyMs || 0) || null,
    usage: response?.usage || null,
    costUsd: response?.actualCostUsd ?? null,
    costKnown: response?.actualCostUsd != null,
  });
  return next;
}

export function recordReviewGatewayAdmissibility(root = process.cwd(), laneOrResult, {
  admissible = false,
  reason = "schema-invalid",
  failureClass = null,
  reviewUnit = null,
  allocationId = null,
  candidateId = null,
  artifactHash = null,
  reviewInputSha256 = null,
  reviewInputHash = null,
  inputHash = null,
  sourceWorkId = null,
  reviewContract = null,
} = {}) {
  const lane = laneOrResult?.reviewLane || laneOrResult;
  if (!lane?.laneId) return null;
  const rejectedClass = String(reason || "schema-invalid").replace(/[^a-z0-9._-]+/gi, "_").slice(0, 80);
  const normalizedClass = normalizedFailureClass(failureClass || reason);
  const candidateLevel = !admissible && isCandidateLevelReviewMiss({reason, failureClass});
  const identity = reviewUnitIdentity({reviewUnit, allocationId, candidateId, artifactHash, reviewInputSha256, reviewInputHash, inputHash, sourceWorkId, reviewContract});
  const next = updateHealth(root, lane.laneId, current => {
    if (admissible) {
      current.admissibility.parsedResponses += 1;
      current.admissibility.admittedResponses += 1;
      current.admissibility.consecutiveRejected = 0;
      current.admissibility.state = "healthy";
      current.admissibility.cooldownUntil = null;
      current.admissibility.lastAdmittedAt = nowIso();
      current.admissibility.lastRejectedClass = null;
      appendAdmissibilityObservation(current.admissibility, {
        recordedAt: nowIso(),
        verdict: "ADMISSIBLE",
        failureClass: null,
        candidateLevel: false,
        countsTowardLaneCircuit: false,
        ...identity,
      });
      return current;
    }
    current.admissibility.parsedResponses += 1;
    current.admissibility.rejectedResponses += 1;
    current.admissibility.lastRejectedAt = nowIso();
    current.admissibility.lastRejectedClass = rejectedClass;
    appendAdmissibilityObservation(current.admissibility, {
      recordedAt: nowIso(),
      verdict: candidateLevel ? "SEMANTIC_MISS" : "INADMISSIBLE",
      failureClass: normalizedClass || null,
      candidateLevel,
      countsTowardLaneCircuit: !candidateLevel,
      ...identity,
    });
    // A valid semantic negative is evidence about this exact candidate/unit. It must be retired by
    // the S15 candidate/exclusion owner, but it must not consume the reviewer-lane failure budget.
    // Leave an already-open technical circuit untouched; otherwise a semantic miss on a healthy
    // lane remains healthy and independent exact candidates can still be considered.
    if (!candidateLevel) {
      current.admissibility.consecutiveRejected += 1;
      if (current.admissibility.consecutiveRejected >= 2) {
        current.admissibility.state = "open";
        current.admissibility.cooldownUntil = retryAfterIso(INVALID_RESPONSE_CIRCUIT_MS);
      } else {
        current.admissibility.state = "cooldown";
        current.admissibility.cooldownUntil = retryAfterIso(INVALID_RESPONSE_COOLDOWN_MS);
      }
    }
    return current;
  });
  appendMetric(root, {
    laneId: lane.laneId,
    gatewayId: lane.gatewayId,
    model: lane.model,
    outcome: admissible ? "schema-admitted" : "schema-rejected",
    admissibility: admissible ? "admissible" : "inadmissible",
    reason: rejectedClass,
    failureClass: normalizedClass || null,
    verdict: admissible ? "ADMISSIBLE" : (candidateLevel ? "SEMANTIC_MISS" : "INADMISSIBLE"),
    candidateLevel,
    countsTowardLaneCircuit: !admissible && !candidateLevel,
    ...(identity.identityComplete || identity.allocationId || identity.candidateId ? {reviewUnit: identity} : {}),
  });
  return next;
}

function stripJsonFence(text) {
  // Structured output is parsed strictly at the provider boundary.  Do not repair fences or
  // extract a JSON substring after validation; doing so would make malformed/trailing material
  // appear authoritative downstream.
  return String(text || "").trim();
}

function rawJsonObject(text) {
  try {
    const value = JSON.parse(String(text || ""));
    return Boolean(value && typeof value === "object" && !Array.isArray(value));
  } catch { // W541-declared: DECISIONS row Hardwired behaviour; malformed provider output is rejected by this predicate.
    return false;
  }
}

export async function dispatchReviewGatewayLane({
  root = process.cwd(),
  lane,
  episode = "",
  purpose = "candidate-review",
  systemText = "",
  userText = "",
  media = [],
  jsonMode = true,
  responseFormat = null,
  responseJsonSchema = null,
  maxTokens = 4000,
  routeProvenance = null,
  transmissionAuthority = mediaReviewTransmissionAuthority,
  callReviewGatewayImpl = callReviewGateway,
} = {}) {
  if (!lane?.gatewayId || !lane?.model) return typedFailure({errorClass: "lane-invalid", reason: "review gateway lane requires gatewayId and explicit model", completionStatus: "rejected-before-dispatch"});
  let authority = null;
  try { authority = transmissionAuthority(root, {episode, purpose, provider: lane.gatewayId}); } catch { authority = null; }
  if (!authority) {
    appendMetric(root, {
      laneId: lane.laneId,
      gatewayId: lane.gatewayId,
      model: lane.model,
      outcome: "transmission-denied",
      purpose: String(purpose || "").toLowerCase() || null,
      reason: "exact episode/purpose/provider transmission authority is not active",
      costUsd: 0,
      costKnown: true,
    });
    return typedFailure({
      errorClass: "authorization-required",
      reason: `${lane.gatewayId} media transmission denied for the exact episode, purpose, and provider scope`,
      completionStatus: "rejected-before-dispatch",
      provider: lane.gatewayId,
      model: lane.model,
      authorizationRequired: true,
      reviewLane: {laneId: lane.laneId, gatewayId: lane.gatewayId, model: lane.model},
    });
  }
  // This is deliberately after the scoped authority check and immediately before the
  // gateway/cache/provider boundary.  The summary, candidate bytes, selected route and
  // complete sourceWorkId-bound unit are all re-read here; upstream checks are advisory and
  // may race a restart or another materializer.
  const dispatchBoundary = validateS15ProviderDispatchBoundary({root, routeProvenance});
  if (!dispatchBoundary.ok) {
    return typedFailure({errorClass: dispatchBoundary.errorClass, reason: dispatchBoundary.reason, provider: lane.gatewayId, model: lane.model, reviewLane: {laneId: lane.laneId, gatewayId: lane.gatewayId, model: lane.model}});
  }
  const requestedResponseFormat = responseFormat || (jsonMode
    ? (responseJsonSchema && typeof responseJsonSchema === "object"
      ? {type: "json_schema", json_schema: {name: "s15_media_review", strict: true, schema: responseJsonSchema}}
      : {type: "json_object"})
    : null);
  const structured = normalizeStructuredContract({jsonMode, responseFormat: requestedResponseFormat, responseJsonSchema});
  if (!structured.ok) {
    return typedFailure({errorClass: structured.errorClass, reason: structured.reason, provider: lane.gatewayId, model: lane.model, reviewLane: {laneId: lane.laneId, gatewayId: lane.gatewayId, model: lane.model}});
  }
  const outputBudget = admitOutputBudget({
    requestedOutputTokens: maxTokens,
    providerMaxOutputTokens: lane.providerMaxOutputTokens || routeProvenance?.providerMaxOutputTokens || null,
    contextWindow: lane.providerContextWindow || routeProvenance?.providerContextWindow || null,
    provider: lane.gatewayId,
    model: lane.model,
    reservationControl: "max_tokens",
    capacitySource: lane.providerMaxOutputTokens != null
      ? "lane-metadata"
      : routeProvenance?.providerMaxOutputTokens != null
        ? "sealed-route-authoritative"
        : null,
  });
  if (!outputBudget.ok) {
    return typedFailure({errorClass: outputBudget.errorClass, reason: outputBudget.reason, completionStatus: "rejected-before-dispatch", provider: lane.gatewayId, model: lane.model, outputBudget: outputBudget.budget, reviewLane: {laneId: lane.laneId, gatewayId: lane.gatewayId, model: lane.model}});
  }
  let response;
  try {
    const realOmniRouteCall = lane.gatewayId === "omniroute" && callReviewGatewayImpl === callReviewGateway;
    if (realOmniRouteCall) {
      await prepareOmniRouteRequest({root, base: "http://localhost:20128/v1"});
    }
    response = await callReviewGatewayImpl({
      root,
      gatewayId: lane.gatewayId,
      model: lane.model,
      systemText,
      userText,
      media,
      temperature: 0,
      maxTokens: outputBudget.providerOutputTokens,
      responseFormat: structured.responseFormat,
      responseJsonSchema: structured.schema,
      providerMaxOutputTokens: outputBudget.providerMaxOutputTokens,
    });
    if (realOmniRouteCall) touchOmniRouteLease(root);
  } catch (error) {
    response = {
      ok: false,
      errorClass: error?.errorClass || error?.code || classifyGatewayError(error),
      error: String(error?.message || error || "review gateway request failed"),
      retryAfterMs: error?.retryAfterMs || null,
      outputBudget: outputBudget.budget,
      completionTelemetry: error?.completionTelemetry || null,
    };
  }
  recordReviewGatewayTransport(root, lane, response);
  if (!response?.ok) {
    return typedFailure({
      reason: `${lane.gatewayId} call failed`,
      errorClass: normalizedGatewayError(response?.errorClass),
      retryable: !["AUTH_FAILED", "CREDIT_EXHAUSTED"].includes(String(response?.errorClass || "").toUpperCase()),
      provider: lane.gatewayId,
      model: lane.model,
      retryAfterMs: response?.retryAfterMs || undefined,
      reviewLane: {laneId: lane.laneId, gatewayId: lane.gatewayId, model: lane.model},
      outputBudget: response?.outputBudget || outputBudget.budget,
      completionTelemetry: response?.completionTelemetry || null,
    });
  }
  const completion = validateLlmCompletion({
    response,
    provider: response.actualResolvedProvider || response.actualProvider || lane.gatewayId,
    model: response.actualResolvedModel || response.actualModel || lane.model,
    budget: response.outputBudget || outputBudget.budget,
    strictJson: Boolean(structured.responseFormat),
    responseFormat: structured.responseFormat,
  });
  if (!completion.ok) {
    const rejected = {reviewLane: {laneId: lane.laneId, gatewayId: lane.gatewayId, model: lane.model}};
    const sealedUnit = Array.isArray(routeProvenance?.reviewUnits) && routeProvenance.reviewUnits.length === 1
      ? routeProvenance.reviewUnits[0]
      : routeProvenance?.reviewUnit || null;
    recordReviewGatewayAdmissibility(root, rejected, {admissible: false, reason: completion.errorClass, failureClass: completion.errorClass, reviewUnit: sealedUnit});
    return typedFailure({errorClass: completion.errorClass, reason: completion.reason, provider: lane.gatewayId, model: lane.model, outputBudget: completion.telemetry.budget, completionTelemetry: completion.telemetry, reviewLane: {laneId: lane.laneId, gatewayId: lane.gatewayId, model: lane.model}});
  }
  // Preserve the requested gateway/combo separately from resolved telemetry.  OmniRoute may
  // resolve to a provider/model behind the selected combo; authored evidence must never relabel
  // that requested route as the actual provider when the response exposes a different identity.
  const actualProvider = response.actualResolvedProvider || response.actualProvider || response.routeProvenance?.actualResolvedProvider || lane.actualResolvedProvider || lane.actualProvider || lane.gatewayId;
  const actualModel = response.actualResolvedModel || response.actualModel || response.routeProvenance?.actualResolvedModel || lane.actualResolvedModel || lane.actualModel || lane.model;
  const actualFingerprint = response.actualQualificationFingerprint || response.qualificationFingerprint || response.routeProvenance?.actualQualificationFingerprint || response.routeProvenance?.qualificationFingerprint || lane.actualQualificationFingerprint || lane.qualificationFingerprint;
  const actualBucket = response.actualProviderProjectKeyBucket || response.providerProjectKeyBucket || response.routeProvenance?.actualProviderProjectKeyBucket || response.routeProvenance?.providerProjectKeyBucket || lane.actualProviderProjectKeyBucket || lane.providerProjectKeyBucket;
  // Adapter contract telemetry follows the same provenance precedence as the
  // resolved provider/model fields, with the sealed route/qualified lane as
  // the local fallback.  The response value is intentionally passed through
  // validation instead of being trusted: a foreign response contract must
  // fail closed after transport and before any authored evidence is returned.
  const actualAdapterContractVersion = response.adapterContractVersion
    || response.routeProvenance?.adapterContractVersion
    || routeProvenance?.adapterContractVersion
    || lane.adapterContractVersion
    || lane.contract
    || null;
  const resolved = validateS15ResolvedProvider({
    boundary: dispatchBoundary,
    actual: {
      actualResolvedProvider: actualProvider,
      actualResolvedModel: actualModel,
      providerProjectKeyBucket: actualBucket,
      qualificationFingerprint: actualFingerprint,
      adapterContractVersion: actualAdapterContractVersion,
      routeProvenance: response.routeProvenance || null,
    },
  });
  if (!resolved.ok) {
    return typedFailure({errorClass: resolved.errorClass, reason: resolved.reason, provider: lane.gatewayId, model: lane.model, reviewLane: {laneId: lane.laneId, gatewayId: lane.gatewayId, model: lane.model}});
  }
  const result = {
    text: stripJsonFence(completion.text),
    finishReason: completion.finishReason,
    usage: response.usage || {},
    costUsd: response.actualCostUsd == null ? 0 : Number(response.actualCostUsd || 0),
    authoredBy: {
      provider: actualProvider,
      model: actualModel,
      requestedModel: routeProvenance?.requestedModel || lane.model,
      requestedProvider: routeProvenance?.requestedProvider || lane.gatewayId,
      requestedRoute: routeProvenance?.routeId || routeProvenance?.route || lane.gatewayId,
      actualProvider,
      resolvedModel: response.resolvedModel || null,
      actualResolvedProvider: actualProvider,
      actualResolvedModel: actualModel,
      actualQualificationFingerprint: actualFingerprint || null,
      actualProviderProjectKeyBucket: actualBucket || null,
      providerProjectKeyBucket: actualBucket || null,
      adapterContractVersion: actualAdapterContractVersion,
      routeProvenance: {
        ...(routeProvenance && typeof routeProvenance === "object" ? routeProvenance : {}),
        requestedCapability: routeProvenance?.requestedCapability || "image-semantic",
        requestedProvider: routeProvenance?.requestedProvider || lane.gatewayId,
        requestedModel: routeProvenance?.requestedModel || lane.model,
        adapterContractVersion: actualAdapterContractVersion,
        qualificationFingerprint: routeProvenance?.qualificationFingerprint || lane.qualificationFingerprint || null,
        actualResolvedProvider: actualProvider || null,
        actualResolvedModel: actualModel || null,
        actualQualificationFingerprint: actualFingerprint || null,
        actualProviderProjectKeyBucket: actualBucket || null,
        providerProjectKeyBucket: actualBucket || null,
        gateway: lane.gatewayId,
        gatewayRoute: response.routeProvenance || null,
      },
      requestId: response.requestId || "",
      priced: response.actualCostUsd != null,
      transmissionAuthority: authority,
      outputBudget: completion.telemetry.budget,
      completionTelemetry: completion.telemetry,
    },
    cacheHit: false,
    outputBudget: completion.telemetry.budget,
    completionTelemetry: completion.telemetry,
    reviewLane: {laneId: lane.laneId, gatewayId: lane.gatewayId, model: lane.model, actualModel},
  };
  if (structured.schema?.type === "object" && !rawJsonObject(result.text)) {
    const sealedUnit = Array.isArray(routeProvenance?.reviewUnits) && routeProvenance.reviewUnits.length === 1
      ? routeProvenance.reviewUnits[0]
      : routeProvenance?.reviewUnit || null;
    recordReviewGatewayAdmissibility(root, result, {
      admissible: false,
      reason: "invalid-json-object",
      failureClass: "MALFORMED_OUTPUT",
      reviewUnit: sealedUnit,
    });
  }
  return result;
}

export function gatewayPoolHealthSummary(root = process.cwd()) {
  const doc = loadReviewGatewayHealth(root);
  return Object.fromEntries(Object.entries(doc.lanes).map(([laneId, row]) => [laneId, {
    transport: {state: row.transport?.state, successes: row.transport?.successes || 0, failures: row.transport?.failures || 0, cooldownUntil: row.transport?.cooldownUntil || null},
    admissibility: {state: row.admissibility?.state, parsedResponses: row.admissibility?.parsedResponses || 0, admittedResponses: row.admissibility?.admittedResponses || 0, rejectedResponses: row.admissibility?.rejectedResponses || 0, cooldownUntil: row.admissibility?.cooldownUntil || null},
  }]));
}
