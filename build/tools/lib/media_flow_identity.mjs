/*
 * Frozen pool-flow interface for W102, W103, and W104-A.
 *
 * Flow IDs are immutable contract names: legacy-per-slot-v1 and pool-first-v1. The selector
 * base selector defaults to legacy-per-slot-v1; episode routing is data-driven, and pool-first-v1 requires a passed W103
 * cutover gate (all six checks plus the canonical S10/S16 gate) with hash-bound evidence. The
 * pool-first is refused unless the current W103 evidence bundle and fresh engine tree both validate.
 *
 * Flow identity binds flowId, episode, channelId, strategyId, profileSha256, schemaVersion, and
 * flowContractSha256. Artifact sets must share both flowId and flowIdentitySha256; mixed identities fail closed.
 * Canonical hashes use SHA-256 over recursively key-sorted JSON; array order is preserved.
 * Common hash names are flowIdentitySha256, sourcePlanSha256, coverageEntitiesSha256, poolHash,
 * rightsSnapshotSha256, placementHash, and sliceSha256. An absent placement uses the fixed hash
 * of {schemaVersion:"placement-advisory.v1", proposals:[], gaps:[]}.
 *
 * Pool items use poolItemId-asc-v1 order, 1..250 unique items per slice; slices and overflow rows
 * also have frozen tuple orderings. Hashes bind the ordered item/content/rights references. More
 * than 250 items require additional slices; they are never truncated.
 * overflowGaps preserve the distinct omitted-by-cap, true-empty, rights-blocked,
 * transport-deferred, semantic-miss, and unavailable-source reasons plus a bounded next frontier.
 * The W102 boundary retains S09 schema-v3 slots and adds coverageEntities; W103 owns the hard
 * metadata-only library/cutover gate; W104-A binds the common flow, plan, pool, rights, placement,
 * ordered-slice, and overflow identities into batch/checkpoint/journal hashes.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {computeCurrentEngineTreeHash} from "./engine_tree.mjs";

const SHA256 = /^[a-f0-9]{64}$/;
const MODULE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

function currentEngineRootForFlowGate() {
  const override = process.env.W190_SHADOW_ENGINE_ROOT;
  const moduleIsCopiedChannel = fs.existsSync(path.join(MODULE_ROOT, "build", "channel_project.json"));
  const moduleParts = MODULE_ROOT.split(path.sep).map(part => part.toLowerCase());
  if (!override || !moduleIsCopiedChannel || !moduleParts.includes(".tmp") || !moduleParts.includes("shadow")) return MODULE_ROOT;
  const engineRoot = path.resolve(override);
  if (fs.existsSync(path.join(engineRoot, "build", "channel_project.json"))) return MODULE_ROOT;
  return engineRoot;
}
export const FLOW_INTERFACE_ID = "pool-flow-interface.v1";
export const POOL_INDEX_SCHEMA_ID = "pool-index.v1";
export const PLACEMENT_ADVISORY_SCHEMA_ID = "placement-advisory.v1";
const EMPTY_PLACEMENT_ADVISORY = Object.freeze({
  schemaVersion: PLACEMENT_ADVISORY_SCHEMA_ID,
  proposals: Object.freeze([]),
  gaps: Object.freeze([]),
});

function deepFreeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

export const FLOW_IDS = deepFreeze({
  LEGACY: "legacy-per-slot-v1",
  POOL_FIRST: "pool-first-v1",
});

export const FLOW_CONTRACTS = deepFreeze({
  [FLOW_IDS.LEGACY]: {
    interfaceId: FLOW_INTERFACE_ID,
    flowId: FLOW_IDS.LEGACY,
    version: 1,
    acquisitionModel: "allocation-per-slot",
    allocationAliases: "native",
    poolIndexRequired: false,
    placementAdvisory: "optional-advisory-only",
  },
  [FLOW_IDS.POOL_FIRST]: {
    interfaceId: FLOW_INTERFACE_ID,
    flowId: FLOW_IDS.POOL_FIRST,
    version: 1,
    acquisitionModel: "coverage-entity-pool",
    allocationAliases: "required-for-downstream-slots",
    poolIndexSchema: "pool-index.v1",
    placementAdvisory: "advisory-only",
    requiredCutoverGate: "W103",
  },
});

export const MEDIA_FLOW_CONFIG = deepFreeze(JSON.parse(fs.readFileSync(new URL("../../config/media_flow.json", import.meta.url), "utf8")));
const DEFAULT_MEDIA_FLOW_SELECTION = deepFreeze(JSON.parse(fs.readFileSync(new URL("../../config/media_flow_selection.json", import.meta.url), "utf8")));
export const MAX_ITEMS_PER_SLICE = 250;
export const MAX_ITEMS_PER_REQUEST = 250;
export const SLICE_ORDERING = "poolItemId-asc-v1";
export const SLICE_SET_ORDERING = "entityId-asc-sliceId-asc-v1";
export const OVERFLOW_CANDIDATE_ORDERING = "candidateId-asc-v1";
export const OVERFLOW_LEDGER_ORDERING = "entityId-asc-mediaType-asc-reason-asc-frontierId-asc-v1";
export const W103_REQUIRED_CHECKS = deepFreeze([
  "metadata-only-library",
  "rebuildable-index",
  "metadata-only-apply-registration",
  "unavailable-unverified-rights",
  "atomic-pointer-updates",
  "lifecycle-and-channel-isolation",
]);
if (MEDIA_FLOW_CONFIG.interfaceId !== FLOW_INTERFACE_ID || MEDIA_FLOW_CONFIG.slice?.maxItems !== MAX_ITEMS_PER_SLICE || MEDIA_FLOW_CONFIG.slice?.ordering !== SLICE_ORDERING || MEDIA_FLOW_CONFIG.slice?.setOrdering !== SLICE_SET_ORDERING
  || MEDIA_FLOW_CONFIG.providerRequest?.maxItems !== MAX_ITEMS_PER_REQUEST || MEDIA_FLOW_CONFIG.overflowCandidateOrdering !== OVERFLOW_CANDIDATE_ORDERING
  || MEDIA_FLOW_CONFIG.overflowLedger?.ordering !== OVERFLOW_LEDGER_ORDERING) {
  throw new Error("media_flow.json pool slice/request limits or ordering do not match the frozen interface");
}
if (MEDIA_FLOW_CONFIG.poolFirst?.flowId !== FLOW_IDS.POOL_FIRST || MEDIA_FLOW_CONFIG.poolFirst?.explicitSelectionRequired !== true
  || MEDIA_FLOW_CONFIG.poolFirst?.cutoverGate?.id !== "W103"
  || !Array.isArray(MEDIA_FLOW_CONFIG.poolFirst?.cutoverGate?.requiredChecks)
  || MEDIA_FLOW_CONFIG.poolFirst.cutoverGate.requiredChecks.length !== W103_REQUIRED_CHECKS.length
  || MEDIA_FLOW_CONFIG.poolFirst.cutoverGate.requiredChecks.some((check, index) => check !== W103_REQUIRED_CHECKS[index])) {
  throw new Error("media_flow.json W103 cutover requirements do not match the frozen interface");
}
export const OVERFLOW_REASONS = deepFreeze([
  "omitted-by-cap",
  "true-empty",
  "rights-blocked",
  "transport-deferred",
  "semantic-miss",
  "unavailable-source",
]);
export const NEXT_FRONTIER_KINDS = deepFreeze([
  "resume-page",
  "rights-recheck",
  "provider-retry",
  "query-revision",
  "source-escalation",
  "none",
]);
export const COMMON_HASH_FIELDS = deepFreeze([
  "flowIdentitySha256",
  "sourcePlanSha256",
  "coverageEntitiesSha256",
  "sourceLedgerSha256",
  "poolHash",
  "rightsSnapshotSha256",
  "placementHash",
  "sliceSha256",
]);

function canonicalValue(value, path = "$", ancestors = new Set()) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError(`non-finite number at ${path}`);
    return value;
  }
  if (Array.isArray(value)) {
    if (ancestors.has(value)) throw new TypeError(`cyclic value at ${path}`);
    if (Object.getOwnPropertySymbols(value).length || Object.keys(value).some((key) => !/^(0|[1-9]\d*)$/.test(key) || Number(key) >= value.length)) {
      throw new TypeError(`unsupported array property at ${path}`);
    }
    ancestors.add(value);
    const result = [];
    for (let index = 0; index < value.length; index += 1) {
      if (!Object.hasOwn(value, index)) throw new TypeError(`sparse array at ${path}[${index}]`);
      result.push(canonicalValue(value[index], `${path}[${index}]`, ancestors));
    }
    ancestors.delete(value);
    return result;
  }
  if (typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) {
    throw new TypeError(`unsupported canonical value at ${path}`);
  }
  if (ancestors.has(value)) throw new TypeError(`cyclic value at ${path}`);
  if (Object.getOwnPropertySymbols(value).length) throw new TypeError(`symbol key at ${path}`);
  ancestors.add(value);
  const result = {};
  for (const key of Object.keys(value).sort((a, b) => a < b ? -1 : a > b ? 1 : 0)) {
    result[key] = canonicalValue(value[key], `${path}.${key}`, ancestors);
  }
  ancestors.delete(value);
  return result;
}

/** Return canonical JSON with sorted object keys and preserved array order. */
export function canonicalJson(value) {
  return JSON.stringify(canonicalValue(value));
}

/** Hash canonical JSON using lowercase SHA-256 hex. */
export function hashCanonical(value) {
  const digest = crypto.createHash("sha256");
  const update = current => {
    if (current === null || typeof current !== "object") { digest.update(JSON.stringify(current), "utf8"); return; }
    if (Array.isArray(current)) {
      digest.update("[");
      for (let index = 0; index < current.length; index += 1) {
        if (index) digest.update(",");
        update(current[index]);
      }
      digest.update("]");
      return;
    }
    digest.update("{");
    const keys = Object.keys(current);
    for (let index = 0; index < keys.length; index += 1) {
      if (index) digest.update(",");
      digest.update(JSON.stringify(keys[index]), "utf8");
      digest.update(":");
      update(current[keys[index]]);
    }
    digest.update("}");
  };
  update(canonicalValue(value));
  return digest.digest("hex");
}

export const EMPTY_PLACEMENT_HASH = hashCanonical(EMPTY_PLACEMENT_ADVISORY);
if (MEDIA_FLOW_CONFIG.emptyPlacementHash !== EMPTY_PLACEMENT_HASH) {
  throw new Error("media_flow.json emptyPlacementHash does not match the canonical empty placement identity");
}

function nonEmptyText(value, name) {
  if (typeof value !== "string" || !value.trim()) throw new TypeError(`${name} must be a non-empty string`);
  return value;
}

function requireSha256(value, name) {
  if (typeof value !== "string" || !SHA256.test(value)) throw new TypeError(`${name} must be lowercase SHA-256 hex`);
  return value;
}

function selectorFailure(code, requestedFlowId, reasonCode, reason, extra = {}) {
  return Object.freeze({
    ok: false,
    code,
    requestedFlowId: requestedFlowId ?? null,
    reason: Object.freeze({code: reasonCode, message: reason, ...extra}),
  });
}

function currentMediaFlowConfig(root) {
  const shadowConfig = process.env.W190_SHADOW_MEDIA_FLOW_CONFIG;
  const absoluteRoot = path.resolve(root);
  const parts = absoluteRoot.split(path.sep).map(part => part.toLowerCase());
  const expectedShadowConfig = path.join(absoluteRoot, "build", "runtime", "maintenance", "w190-shadow-w103", "build", "config", "media_flow.json");
  if (shadowConfig && process.env.W190_SHADOW_ENGINE_ROOT && fs.existsSync(path.join(absoluteRoot, "build", "channel_project.json"))
    && parts.includes(".tmp") && parts.includes("shadow") && path.resolve(shadowConfig) === path.resolve(expectedShadowConfig)) {
    return JSON.parse(fs.readFileSync(expectedShadowConfig, "utf8"));
  }
  return JSON.parse(fs.readFileSync(path.join(root, "build", "config", "media_flow.json"), "utf8"));
}

/** Resolve a flow; offlineDryRun skips only comparing the current tree to the validated tree. */
export function resolveMediaFlow({requestedFlowId, root = process.cwd(), offlineDryRun = false} = {}) {
  const explicit = Object.hasOwn(arguments[0] || {}, "requestedFlowId");
  let config;
  try { config = currentMediaFlowConfig(root); } catch {
    return selectorFailure("MEDIA_FLOW_CONFIG_INVALID", requestedFlowId, "INVALID_SELECTOR_CONFIG", "Flow selector configuration is missing or unreadable; legacy default cannot be established.");
  }
  if (!config || config.schemaVersion !== 1 || config.interfaceId !== FLOW_INTERFACE_ID || config.defaultFlowId !== FLOW_IDS.LEGACY) {
    return selectorFailure("MEDIA_FLOW_CONFIG_INVALID", requestedFlowId, "INVALID_SELECTOR_CONFIG", "Flow selector configuration is invalid; legacy default cannot be established.");
  }
  const selectedFlowId = explicit ? requestedFlowId : config.defaultFlowId;
  if (!Object.values(FLOW_IDS).includes(selectedFlowId)) {
    return selectorFailure("UNKNOWN_FLOW_ID", requestedFlowId, "UNKNOWN_FLOW_ID", "Requested flowId is not part of the frozen interface.", {allowedFlowIds: Object.freeze(Object.values(FLOW_IDS))});
  }
  if (selectedFlowId === FLOW_IDS.LEGACY) {
    return Object.freeze({ok: true, flowId: selectedFlowId, explicitlySelected: explicit, flowContractSha256: hashCanonical(FLOW_CONTRACTS[selectedFlowId])});
  }
  if (!explicit) {
    return selectorFailure("POOL_FIRST_NOT_SELECTABLE", selectedFlowId, "POOL_FIRST_EXPLICIT_SELECTION_REQUIRED", "Pool-first requires an explicit flowId selection.", {requiredGate: "W103"});
  }
  const gate = config.poolFirst?.cutoverGate;
  const gatePassed = config.poolFirst?.flowId === FLOW_IDS.POOL_FIRST
    && config.poolFirst?.explicitSelectionRequired === true
    && config.poolFirst?.selectable === true
    && gate?.id === "W103"
    && gate?.status === "passed"
    && typeof gate?.evidenceSha256 === "string"
    && SHA256.test(gate.evidenceSha256)
    && Array.isArray(gate.requiredChecks)
    && gate.requiredChecks.length === W103_REQUIRED_CHECKS.length
    && gate.requiredChecks.every((check, index) => check === W103_REQUIRED_CHECKS[index])
    && gate.canonicalS10S16Gate?.status === "passed"
    && typeof gate.canonicalS10S16Gate?.evidenceSha256 === "string"
    && SHA256.test(gate.canonicalS10S16Gate.evidenceSha256)
    && gate.canonicalS10S16Gate?.engineTreeSha256 === gate.evidenceBundle?.engineTreeSha256
    && gate.evidenceBundle?.schemaVersion === 1
    && typeof gate.evidenceBundle.engineTreeSha256 === "string"
    && SHA256.test(gate.evidenceBundle.engineTreeSha256)
    && typeof gate.evidenceBundle.s10S16IdentityProof === "object"
    && gate.evidenceBundle.s10S16IdentityProof !== null
    && typeof gate.evidenceBundle.testOutputs?.metadataLibraryRights?.stdoutSha256 === "string"
    && SHA256.test(gate.evidenceBundle.testOutputs.metadataLibraryRights.stdoutSha256)
    && gate.evidenceSha256 === hashCanonical(gate.evidenceBundle)
    && gate.canonicalS10S16Gate.evidenceSha256 === hashCanonical({
      engineTreeSha256: gate.evidenceBundle.engineTreeSha256,
      identityProof: gate.evidenceBundle.s10S16IdentityProof,
      metadataRightsOutputSha256: gate.evidenceBundle.testOutputs.metadataLibraryRights.stdoutSha256,
    });
  if (!gatePassed) {
    return selectorFailure("POOL_FIRST_NOT_SELECTABLE", selectedFlowId, "W103_CUTOVER_GATE_NOT_PASSED", "Pool-first remains unavailable until the W103 metadata-only library and rights cutover gate passes.", {
      requiredGate: "W103",
      gateStatus: gate?.status === "passed" ? "passed-without-valid-evidence" : (gate?.status || "missing"),
      canonicalS10S16GateStatus: gate?.canonicalS10S16Gate?.status || "missing",
      selectable: config.poolFirst?.selectable === true,
    });
  }
  let freshTreeHash = gate.evidenceBundle.engineTreeSha256;
  if (offlineDryRun !== true) {
    try { freshTreeHash = computeCurrentEngineTreeHash(currentEngineRootForFlowGate()).hash; } catch {
      return selectorFailure("POOL_FIRST_NOT_SELECTABLE", selectedFlowId, "W103_EVIDENCE_STALE", "The current engine tree cannot be verified against W103 evidence.", {requiredGate: "W103", selectable: false});
    }
    if (freshTreeHash !== gate.evidenceBundle.engineTreeSha256) {
      return selectorFailure("POOL_FIRST_NOT_SELECTABLE", selectedFlowId, "W103_EVIDENCE_STALE", "The current engine tree differs from the tree validated by W103; republish the gate.", {
        requiredGate: "W103", selectable: false,
        evidenceEngineTreeSha256: gate.evidenceBundle.engineTreeSha256,
        currentEngineTreeSha256: freshTreeHash,
      });
    }
  }
  return Object.freeze({ok: true, flowId: selectedFlowId, explicitlySelected: true, flowContractSha256: hashCanonical(FLOW_CONTRACTS[selectedFlowId]), cutoverGateSha256: gate.evidenceSha256, engineTreeSha256: freshTreeHash});
}

function validateEpisodeFlowSelection(selection, {allowChannelOverrides = true} = {}) {
  if (!selection || selection.schemaVersion !== 1 || !Object.values(FLOW_IDS).includes(selection.defaultFlowId)
    || selection.episodeOrdinalOverrides === null || typeof selection.episodeOrdinalOverrides !== "object"
    || Array.isArray(selection.episodeOrdinalOverrides)) {
    throw new TypeError("media flow episode selection is malformed");
  }
  for (const [ordinal, flowId] of Object.entries(selection.episodeOrdinalOverrides)) {
    if (!/^[1-9]\d{0,2}$/.test(ordinal) || !Object.values(FLOW_IDS).includes(flowId)) {
      throw new TypeError("media flow episode ordinal override is malformed");
    }
  }
  if (Object.hasOwn(selection, "channelOverrides")) {
    if (!allowChannelOverrides || selection.channelOverrides === null || typeof selection.channelOverrides !== "object" || Array.isArray(selection.channelOverrides)) {
      throw new TypeError("media flow channel overrides are malformed");
    }
    for (const [channelId, route] of Object.entries(selection.channelOverrides)) {
      if (!/^[a-z0-9][a-z0-9_-]*$/i.test(channelId)) throw new TypeError("media flow channel override identity is malformed");
      validateEpisodeFlowSelection(route, {allowChannelOverrides: false});
    }
  }
  return selection;
}

/** Resolve the per-episode flow from channel data, falling back to the registered engine default. */
export function resolveEpisodeMediaFlow({episode, root = process.cwd(), channelProfile = null, requestedFlowId, offlineDryRun = false} = {}) {
  const normalizedEpisode = String(episode || "").toUpperCase();
  const match = /^EP(\d{3})$/.exec(normalizedEpisode);
  if (!match) throw new TypeError("episode flow selection requires the active EP### identity");
  if (Number(match[1]) < 1) throw new TypeError("episode flow selection requires a positive ordinal");

  let configured = DEFAULT_MEDIA_FLOW_SELECTION;
  const profile = channelProfile ?? (() => {
    const profileFile = path.join(root, "build", "intelligence", "channel_profile.json");
    if (!fs.existsSync(profileFile)) return null;
    return JSON.parse(fs.readFileSync(profileFile, "utf8"));
  })();
  let selectionSource = "engine-default";
  if (profile?.mediaFlowSelection !== undefined) {
    configured = profile.mediaFlowSelection;
    selectionSource = "channel-profile";
  }
  else {
    const configFile = path.join(root, "build", "config", "media_flow_selection.json");
    if (fs.existsSync(configFile)) configured = JSON.parse(fs.readFileSync(configFile, "utf8"));
    validateEpisodeFlowSelection(configured);
    const channelId = String(profile?.channel_id || profile?.channel_slug || "");
    if (channelId && configured.channelOverrides?.[channelId]) {
      configured = configured.channelOverrides[channelId];
      selectionSource = "channel-config";
    }
  }
  validateEpisodeFlowSelection(configured);

  const ordinal = String(Number(match[1]));
  const dataFlowId = configured.episodeOrdinalOverrides[ordinal] ?? configured.defaultFlowId;
  if (Object.hasOwn(arguments[0] || {}, "requestedFlowId") && requestedFlowId !== dataFlowId) {
    return selectorFailure("MEDIA_FLOW_SELECTION_MISMATCH", requestedFlowId, "EPISODE_FLOW_OVERRIDE_MISMATCH", "Requested flow conflicts with the active episode's configured flow.", {episode: normalizedEpisode, configuredFlowId: dataFlowId});
  }
  const selection = resolveMediaFlow({requestedFlowId: dataFlowId, root, offlineDryRun});
  return Object.freeze({...selection, episode: normalizedEpisode, selectionSource});
}

/** Build the immutable episode/channel/strategy identity bound to one frozen flow contract. */
export function createFlowIdentity({flowId, episode, channelId, strategyId, profileSha256, schemaVersion = 1} = {}) {
  if (!Object.values(FLOW_IDS).includes(flowId)) throw new TypeError("flowId is not part of the frozen interface");
  const selection = resolveMediaFlow({requestedFlowId: flowId});
  if (!selection.ok) {
    const error = new Error(selection.reason.message);
    error.code = selection.code;
    error.reason = selection.reason;
    throw error;
  }
  if (!Number.isInteger(schemaVersion) || schemaVersion < 1) throw new TypeError("schemaVersion must be a positive integer");
  const identity = {
    schemaVersion,
    flowId,
    episode: nonEmptyText(episode, "episode"),
    channelId: nonEmptyText(channelId, "channelId"),
    strategyId: nonEmptyText(strategyId, "strategyId"),
    profileSha256: requireSha256(profileSha256, "profileSha256"),
    flowContractSha256: hashCanonical(FLOW_CONTRACTS[flowId]),
  };
  return deepFreeze({...identity, flowIdentitySha256: hashCanonical(identity)});
}

/** Require a complete artifact list to use one known flow; return that flowId. */
export function assertSameFlow(artifacts, {expectedFlowId, expectedFlowIdentitySha256} = {}) {
  if (!Array.isArray(artifacts) || artifacts.length === 0) throw new TypeError("at least one flow-bound artifact is required");
  const expected = expectedFlowId;
  if (expected !== undefined && !Object.values(FLOW_IDS).includes(expected)) throw new TypeError("expectedFlowId is not part of the frozen interface");
  if (expectedFlowIdentitySha256 !== undefined) requireSha256(expectedFlowIdentitySha256, "expectedFlowIdentitySha256");
  let selected = expected;
  let selectedIdentitySha256 = expectedFlowIdentitySha256;
  for (const [index, artifact] of artifacts.entries()) {
    const flowId = artifact?.flowId;
    if (!Object.values(FLOW_IDS).includes(flowId)) throw new TypeError(`artifact ${index} is missing a valid flowId`);
    const flowIdentitySha256 = requireSha256(artifact?.flowIdentitySha256, `artifact ${index}.flowIdentitySha256`);
    if (selected === undefined) selected = flowId;
    if (flowId !== selected) {
      const error = new Error(`mixed-flow artifacts refused: expected ${selected}, received ${flowId} at index ${index}`);
      error.code = "MIXED_FLOW_ARTIFACTS";
      throw error;
    }
    if (selectedIdentitySha256 === undefined) selectedIdentitySha256 = flowIdentitySha256;
    if (flowIdentitySha256 !== selectedIdentitySha256) {
      const error = new Error(`mixed flow identities refused at artifact ${index}`);
      error.code = "MIXED_FLOW_IDENTITIES";
      throw error;
    }
  }
  return selected;
}

/** Hash the ordered content and current-rights references of a deterministic pool slice. */
export function computeSliceSha256(items) {
  if (!Array.isArray(items) || items.length < 1 || items.length > MAX_ITEMS_PER_SLICE) {
    throw new RangeError(`slice item count must be between 1 and ${MAX_ITEMS_PER_SLICE}; page overflow into another slice`);
  }
  const ids = new Set();
  let previousId = null;
  const references = [];
  for (let index = 0; index < items.length; index += 1) {
    if (!Object.hasOwn(items, index)) throw new TypeError(`sparse pool slice at items[${index}]`);
    const item = items[index];
    const poolItemId = nonEmptyText(item?.poolItemId, `items[${index}].poolItemId`);
    if (ids.has(poolItemId)) throw new TypeError(`duplicate poolItemId in slice: ${poolItemId}`);
    if (previousId !== null && poolItemId < previousId) throw new TypeError(`slice items must follow ${SLICE_ORDERING}`);
    ids.add(poolItemId);
    previousId = poolItemId;
    references.push({
      poolItemId,
      candidateId: nonEmptyText(item.candidateId, `items[${index}].candidateId`),
      contentSha256: requireSha256(item.contentSha256, `items[${index}].contentSha256`),
      rightsStatus: nonEmptyText(item.rightsStatus, `items[${index}].rightsStatus`),
      rightsEvidenceSha256: requireSha256(item.rightsEvidenceSha256, `items[${index}].rightsEvidenceSha256`),
      rightsSnapshotSha256: requireSha256(item.rightsSnapshotSha256, `items[${index}].rightsSnapshotSha256`),
    });
  }
  return hashCanonical({ordering: SLICE_ORDERING, items: references});
}

/** Hash ordered slice references and the complete typed overflow ledger into one pool identity. */
export function computePoolHash({slices, overflowGaps} = {}) {
  if (!Array.isArray(slices) || !Array.isArray(overflowGaps)) throw new TypeError("slices and overflowGaps arrays are required");
  const seen = new Set();
  const compareTuple = (left, right) => {
    for (let index = 0; index < Math.min(left.length, right.length); index += 1) {
      if (left[index] < right[index]) return -1;
      if (left[index] > right[index]) return 1;
    }
    return left.length - right.length;
  };
  let previousSliceOrder = null;
  const orderedSlices = [];
  for (let index = 0; index < slices.length; index += 1) {
    if (!Object.hasOwn(slices, index)) throw new TypeError(`sparse pool slice list at slices[${index}]`);
    const slice = slices[index];
    const entityId = nonEmptyText(slice?.entityId, `slices[${index}].entityId`);
    const sliceId = nonEmptyText(slice.sliceId, `slices[${index}].sliceId`);
    const key = JSON.stringify([entityId, sliceId]);
    if (seen.has(key)) throw new TypeError(`duplicate pool slice identity: ${entityId}/${sliceId}`);
    seen.add(key);
    if (slice.ordering !== SLICE_ORDERING) throw new TypeError(`slices[${index}].ordering must be ${SLICE_ORDERING}`);
    if (!Number.isInteger(slice.itemCount) || slice.itemCount < 1 || slice.itemCount > MAX_ITEMS_PER_SLICE) throw new RangeError(`slices[${index}].itemCount is outside the slice limit`);
    if (!Array.isArray(slice.items) || slice.itemCount !== slice.items.length) throw new TypeError(`slices[${index}].itemCount must match items`);
    const sliceSha256 = requireSha256(slice.sliceSha256, `slices[${index}].sliceSha256`);
    if (computeSliceSha256(slice.items) !== sliceSha256) throw new TypeError(`slices[${index}].sliceSha256 does not match its ordered content/rights references`);
    const tuple = [entityId, sliceId];
    if (previousSliceOrder && compareTuple(tuple, previousSliceOrder) <= 0) throw new TypeError(`slices must follow ${SLICE_SET_ORDERING}`);
    previousSliceOrder = tuple;
    orderedSlices.push({entityId, sliceId, ordering: slice.ordering, itemCount: slice.itemCount, sliceSha256});
  }
  let previousOverflowOrder = null;
  for (let index = 0; index < overflowGaps.length; index += 1) {
    if (!Object.hasOwn(overflowGaps, index)) throw new TypeError(`sparse overflow ledger at overflowGaps[${index}]`);
    const gap = overflowGaps[index];
    const entityId = nonEmptyText(gap?.entityId, `overflowGaps[${index}].entityId`);
    const mediaType = nonEmptyText(gap?.mediaType, `overflowGaps[${index}].mediaType`);
    requireSha256(gap?.inputPoolSha256, `overflowGaps[${index}].inputPoolSha256`);
    if (!OVERFLOW_REASONS.includes(gap?.reason)) throw new TypeError(`overflowGaps[${index}].reason is not a frozen overflow reason`);
    if (gap?.ordering !== OVERFLOW_CANDIDATE_ORDERING) throw new TypeError(`overflowGaps[${index}].ordering must be ${OVERFLOW_CANDIDATE_ORDERING}`);
    if (!Array.isArray(gap.includedCandidateIds) || !Array.isArray(gap.omittedCandidateIds)) throw new TypeError(`overflowGaps[${index}] must list included and omitted candidate IDs`);
    if (new Set(gap.includedCandidateIds).size !== gap.includedCandidateIds.length || new Set(gap.omittedCandidateIds).size !== gap.omittedCandidateIds.length) throw new TypeError(`overflowGaps[${index}] candidate ID lists must be unique`);
    for (const candidateId of [...gap.includedCandidateIds, ...gap.omittedCandidateIds]) nonEmptyText(candidateId, `overflowGaps[${index}].candidateIds`);
    for (const ids of [gap.includedCandidateIds, gap.omittedCandidateIds]) {
      for (let idIndex = 1; idIndex < ids.length; idIndex += 1) if (ids[idIndex - 1] >= ids[idIndex]) throw new TypeError(`overflowGaps[${index}] candidate IDs must follow ${OVERFLOW_CANDIDATE_ORDERING}`);
    }
    if (gap.includedCandidateIds.some((candidateId) => gap.omittedCandidateIds.includes(candidateId))) throw new TypeError(`overflowGaps[${index}] cannot include and omit the same candidate`);
    if (gap.omittedSetSha256 !== undefined) requireSha256(gap.omittedSetSha256, `overflowGaps[${index}].omittedSetSha256`);
    if (gap.reason === "omitted-by-cap" && gap.omittedCandidateIds.length === 0 && gap.omittedSetSha256 === undefined) throw new TypeError(`overflowGaps[${index}] omitted-by-cap requires omitted IDs or omittedSetSha256`);
    if (gap.reason === "true-empty" && (gap.includedCandidateIds.length > 0 || gap.omittedCandidateIds.length > 0 || gap.omittedSetSha256 !== undefined)) throw new TypeError(`overflowGaps[${index}] true-empty cannot contain candidate IDs or an omitted-set hash`);
    if (!gap?.nextFrontier || typeof gap.nextFrontier !== "object" || Array.isArray(gap.nextFrontier)) throw new TypeError(`overflowGaps[${index}].nextFrontier is required`);
    const frontierId = nonEmptyText(gap.nextFrontier.frontierId, `overflowGaps[${index}].nextFrontier.frontierId`);
    if (!NEXT_FRONTIER_KINDS.includes(gap.nextFrontier.kind)) throw new TypeError(`overflowGaps[${index}].nextFrontier.kind is not a frozen frontier kind`);
    const allowedGapFields = new Set(["entityId", "mediaType", "inputPoolSha256", "includedCandidateIds", "omittedCandidateIds", "omittedSetSha256", "ordering", "reason", "nextFrontier"]);
    const extraGapField = Object.keys(gap).find((field) => !allowedGapFields.has(field));
    if (extraGapField) throw new TypeError(`overflowGaps[${index}] has unsupported field ${extraGapField}`);
    const extraFrontierField = Object.keys(gap.nextFrontier).find((field) => !["frontierId", "kind"].includes(field));
    if (extraFrontierField) throw new TypeError(`overflowGaps[${index}].nextFrontier has unsupported field ${extraFrontierField}`);
    const tuple = [entityId, mediaType, gap.reason, frontierId];
    if (previousOverflowOrder && compareTuple(tuple, previousOverflowOrder) <= 0) throw new TypeError(`overflowGaps must follow ${OVERFLOW_LEDGER_ORDERING}`);
    previousOverflowOrder = tuple;
  }
  return hashCanonical({schemaVersion: POOL_INDEX_SCHEMA_ID, slices: orderedSlices, overflowGaps});
}

/** Hash a current advisory, or return the fixed identity for an absent advisory. */
export function computePlacementHash(advisory) {
  if (advisory === undefined || advisory === null) return EMPTY_PLACEMENT_HASH;
  if (typeof advisory !== "object" || Array.isArray(advisory)) throw new TypeError("placement advisory must be an object");
  if (Object.hasOwn(advisory, "placementHash")) throw new TypeError("placementHash must hash advisory content before the hash is attached");
  return hashCanonical(advisory);
}
