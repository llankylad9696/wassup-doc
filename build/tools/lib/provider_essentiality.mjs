// PROVIDER ESSENTIALITY (2026-07-28, user-directed). Before this file, a live-probe failure on any
// enabled+required provider hard-failed the whole preflight stamp regardless of whether that
// provider's tier/capability was even needed by the current episode's plan -- forcing a manual
// HARDCODED-tier edit to provider_registry.json (enabled:false) + user reapproval for every
// transient outage (DPLA 2026-07-17, AI33 and NARA 2026-07-28), identical ceremony whether the
// provider was structurally dead or just having a bad five minutes.
//
// User's exact directive: "if an api call doesn't work it should be checked to see if it is down
// and then the workflow should continue ... only continue if it is not essential to the workflow
// at that time ... if enough material has already been fetched then a[n] api call wouldn't be
// necessary that should be how the system works not just for [the one flagged provider] but other
// calls to". This file is the general mechanism, applied to all registered providers uniformly --
// nothing here is provider-specific.
//
// A provider is ESSENTIAL for the current preflight run iff removing it would leave at least one
// plan item unable to clear its comparative-candidate floor (lib/sourcing_policy.mjs's
// minimumComparisons). Two proxies, applied in priority order per item:
//   1. Already-fetched: assets/history/_review/candidates.json already exists for the CURRENT plan
//      (same planSha256) and the item's candidates from OTHER providers already meet the floor --
//      this is the literal "enough material has already been fetched" case.
//   2. Redundancy: no candidates exist yet (fresh episode), so essentiality is judged from the
//      registry alone -- non-essential only if every item needing this provider has at least one
//      OTHER enabled+required provider covering the same tier+capability.
// Fail-closed default: no media_plan.json at all yet (earliest bootstrap, zero coverage data to
// reason from) -- every enabled+required provider stays essential, i.e. today's strict behavior,
// unchanged. Per build/tools/CLAUDE.md: "A check that cannot evaluate its input must FAIL, never
// silently continue or report PASS."
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { relevantProviders, minimumComparisons } from "./sourcing_policy.mjs";
import { FLOW_IDS, hashCanonical, resolveMediaFlow } from "./media_flow_identity.mjs";

function readJsonSafe(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; }
}

const NON_SEARCH_TIERS = new Set(["authoring", "generated-last", "deprecated", "geodata-api"]);

export function isMediaSearchProvider(provider) {
  return !NON_SEARCH_TIERS.has(String(provider?.tier || "").toLowerCase());
}

export function mediaSearchRegistry(registry) {
  return {...registry, providers: registry.providers.filter(isMediaSearchProvider)};
}

const POOL_PROJECTION_FIELDS = Object.freeze([
  "flowIdentitySha256", "sourcePlanSha256", "sourceLedgerSha256", "coverageProjectionVersion", "coverageEntities", "coverageEntitiesSha256",
]);
const SHA256 = /^[a-f0-9]{64}$/;

/**
 * Derive pool media classes from the frozen S09 slot aliases. coverageEntities intentionally
 * carry narrative entities and allocation IDs, so the class for each entity comes from the
 * retained schema-v3 items that those allocations reference.
 */
export function poolMediaClassRequirements(plan, registry) {
  if (!plan || plan.flowId !== FLOW_IDS.POOL_FIRST) return [];
  if (!Array.isArray(plan.items) || !Array.isArray(plan.coverageEntities) || plan.coverageEntities.length === 0) {
    throw new Error("pool-first provider preflight requires retained slots and coverageEntities");
  }

  const searchTiers = new Set((registry?.providers || []).filter(isMediaSearchProvider).map(provider => provider.tier));
  const slotsByAllocation = new Map();
  for (const item of plan.items) {
    if (!item || typeof item.allocationId !== "string" || !item.allocationId.trim()) {
      throw new Error("pool-first provider preflight found a slot without allocationId");
    }
    if (!slotsByAllocation.has(item.allocationId)) slotsByAllocation.set(item.allocationId, []);
    slotsByAllocation.get(item.allocationId).push(item);
  }

  const requirements = new Map();
  const seenEntities = new Set();
  for (const entity of plan.coverageEntities) {
    if (!entity || typeof entity.entityId !== "string" || !entity.entityId.trim() || !Array.isArray(entity.allocationIds) || entity.allocationIds.length === 0) {
      throw new Error("pool-first provider preflight found a malformed coverage entity");
    }
    if (seenEntities.has(entity.entityId)) throw new Error(`pool-first provider preflight repeats coverage entity ${entity.entityId}`);
    seenEntities.add(entity.entityId);
    for (const allocationId of entity.allocationIds) {
      const slots = slotsByAllocation.get(allocationId);
      if (!slots?.length) throw new Error(`pool-first coverage entity ${entity.entityId} references unknown allocation ${allocationId}`);
      for (const slot of slots) {
        if (!searchTiers.has(slot.tier)) continue;
        if (typeof slot.mediaType !== "string" || !slot.mediaType.trim()) {
          throw new Error(`pool-first provider preflight slot ${slot.name || allocationId} has no media class`);
        }
        const key = `${entity.entityId}\0${slot.mediaType}`;
        if (!requirements.has(key)) requirements.set(key, {
          name: `pool:${entity.entityId}:${slot.mediaType}`,
          kind: "pool-media-class",
          entityId: entity.entityId,
          mediaType: slot.mediaType,
          allocationIds: new Set(),
          tiers: new Set(),
        });
        const requirement = requirements.get(key);
        requirement.allocationIds.add(allocationId);
        requirement.tiers.add(slot.tier);
      }
    }
  }

  return [...requirements.values()]
    .map(requirement => ({
      ...requirement,
      allocationIds: [...requirement.allocationIds].sort(),
      tiers: [...requirement.tiers].sort(),
      floor: Math.max(...[...requirement.tiers].map(tier => minimumComparisons({tier}))),
    }))
    .sort((a, b) => a.entityId.localeCompare(b.entityId) || a.mediaType.localeCompare(b.mediaType));
}

function poolCandidatesFor(requirement, priorCandidates, priorMatchesPlan) {
  if (!priorMatchesPlan) return [];
  const allocationIds = new Set(requirement.allocationIds);
  const found = new Map();
  for (const record of Object.values(priorCandidates?.items || {})) {
    for (const candidate of record?.candidates || []) {
      if (candidate?.mediaType !== requirement.mediaType || !SHA256.test(String(candidate?.contentSha256 || ""))) continue;
      const aliases = Array.isArray(candidate.allocationAliases)
        ? candidate.allocationAliases
        : Array.isArray(candidate.allocationAliasRefs)
          ? candidate.allocationAliasRefs.map(index => record?.allocationAliases?.[index])
          : record?.allocationAliases;
      if (!Array.isArray(aliases) || !aliases.some(alias => alias?.coverageEntityId === requirement.entityId && allocationIds.has(alias.allocationId))) continue;
      found.set(candidate.contentSha256, candidate);
    }
  }
  return [...found.values()];
}

function addPoolEssentiality({plan, registry, requiredIds, priorCandidates, priorMatchesPlan, essential, blockedBy, safeBecause}) {
  for (const requirement of poolMediaClassRequirements(plan, registry)) {
    const providers = relevantProviders({mediaType: requirement.mediaType}, registry).filter(provider => requiredIds.has(provider.id));
    if (!providers.length) continue;
    const candidates = poolCandidatesFor(requirement, priorCandidates, priorMatchesPlan);
    if (candidates.length >= requirement.floor) {
      for (const provider of providers) {
        if (!safeBecause.has(provider.id)) safeBecause.set(provider.id, []);
        safeBecause.get(provider.id).push(`${requirement.name}: already-fetched (${candidates.length}/${requirement.floor} current-plan pool candidates)`);
      }
      continue;
    }
    for (const provider of providers) {
      const otherCount = candidates.filter(candidate => candidate.provider !== provider.id).length;
      if (otherCount >= requirement.floor) {
        if (!safeBecause.has(provider.id)) safeBecause.set(provider.id, []);
        safeBecause.get(provider.id).push(`${requirement.name}: already-fetched (${otherCount}/${requirement.floor} from other pool providers)`);
        continue;
      }
      const peers = providers.filter(peer => peer.id !== provider.id);
      if (peers.length > 0) {
        if (!safeBecause.has(provider.id)) safeBecause.set(provider.id, []);
        safeBecause.get(provider.id).push(`${requirement.name}: redundant (peer provider(s) ${peers.map(peer => peer.id).join(", ")} cover this pool media class)`);
        continue;
      }
      essential.add(provider.id);
      if (!blockedBy.has(provider.id)) blockedBy.set(provider.id, []);
      blockedBy.get(provider.id).push(requirement.name);
    }
  }
}

/** Bind a pool-first preflight to the currently selectable W101 flow and validated W102 hashes. */
export function createProviderPreflightFlowBinding({plan, planSha256 = null, registry, offlineDryRun = false} = {}) {
  if (!plan || plan.flowId === undefined || plan.flowId === FLOW_IDS.LEGACY) return null;
  if (plan.flowId !== FLOW_IDS.POOL_FIRST) throw new Error(`provider preflight refuses unsupported media flow ${String(plan.flowId)}`);
  const selection = resolveMediaFlow({requestedFlowId: plan.flowId, offlineDryRun});
  if (!selection.ok) throw Object.assign(new Error(selection.reason.message), {code: selection.code});

  for (const field of ["flowIdentitySha256", "sourcePlanSha256", "sourceLedgerSha256", "coverageEntitiesSha256"]) {
    if (!SHA256.test(String(plan[field] || ""))) throw new Error(`pool-first provider preflight requires ${field}`);
  }
  if (!SHA256.test(String(planSha256 || ""))) throw new Error("pool-first provider preflight requires the current raw plan hash");
  if (hashCanonical(plan.coverageEntities) !== plan.coverageEntitiesSha256) {
    throw new Error("pool-first provider preflight coverageEntities hash is stale");
  }
  const sourcePlan = structuredClone(plan);
  for (const field of POOL_PROJECTION_FIELDS) delete sourcePlan[field];
  sourcePlan.flowId = FLOW_IDS.POOL_FIRST;
  if (hashCanonical(sourcePlan) !== plan.sourcePlanSha256) throw new Error("pool-first provider preflight retained slot-plan hash is stale");

  const poolMediaClasses = [...new Set(poolMediaClassRequirements(plan, registry).map(requirement => requirement.mediaType))].sort();
  return Object.freeze({
    flowId: FLOW_IDS.POOL_FIRST,
    flowIdentitySha256: plan.flowIdentitySha256,
    sourcePlanSha256: plan.sourcePlanSha256,
    sourceLedgerSha256: plan.sourceLedgerSha256,
    coverageEntitiesSha256: plan.coverageEntitiesSha256,
    planSha256,
    poolMediaClasses,
    cutoverGateSha256: selection.cutoverGateSha256,
  });
}

function preflightFlowFields(flowBinding) {
  if (!flowBinding) return null;
  return {
    flowId: flowBinding.flowId,
    flowIdentitySha256: flowBinding.flowIdentitySha256,
    sourcePlanSha256: flowBinding.sourcePlanSha256,
    sourceLedgerSha256: flowBinding.sourceLedgerSha256,
    coverageEntitiesSha256: flowBinding.coverageEntitiesSha256,
    planSha256: flowBinding.planSha256,
    poolMediaClasses: [...(flowBinding.poolMediaClasses || [])],
    cutoverGateSha256: flowBinding.cutoverGateSha256,
  };
}

/** The no-binding payload intentionally preserves the legacy provider-lease JSON byte shape. */
export function providerLeaseFingerprint({base, provider, contract, flowBinding = null} = {}) {
  const payload = {base, provider, contract: contract || null};
  if (flowBinding) Object.assign(payload, preflightFlowFields(flowBinding));
  return crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

export function attachProviderPreflightFlowIdentity(payload, flowBinding = null) {
  if (!flowBinding) return payload;
  return {...payload, ...preflightFlowFields(flowBinding)};
}

/** All routes deferring for an uncovered requirement remains a typed provider defer, never a miss. */
export function deferredProvidersForUncoveredCoverage({coverage, providerObservations = []} = {}) {
  const observations = new Map(providerObservations.map(row => [row.provider, row]));
  const deferred = new Map();
  for (const requirement of coverage?.uncovered || []) {
    const providerIds = [...new Set(requirement.providers || [])];
    if (!providerIds.length) continue;
    const rows = providerIds.map(provider => observations.get(provider));
    if (rows.some(row => !row || row.status !== "deferred" || !["rate-limit", "quota", "transport"].includes(row.deferClass) || !Number.isFinite(Date.parse(row.eligibleAt || "")))) continue;
    for (const row of rows) deferred.set(row.provider, {
      provider: row.provider,
      deferClass: row.deferClass,
      eligibleAt: row.eligibleAt,
      error: row.error || "provider preflight deferred",
    });
  }
  return [...deferred.values()].sort((a, b) => a.provider.localeCompare(b.provider));
}

/**
 * @param {object} args
 * @param {object} args.registry - parsed provider_registry.json
 * @param {object|null} args.plan - parsed build/media_plan.json, or null if it doesn't exist yet
 * @param {object|null} args.priorCandidates - parsed assets/history/_review/candidates.json, or null
 * @returns {{essential:Set<string>, reasons:Map<string,string[]>}} reasons maps a non-essential
 *   provider id it was ASKED about to the item names that made it safe to drop, for diagnostics.
 */
export function computeEssentialProviders({ registry, plan, priorCandidates, planSha256 = null }) {
  const requiredIds = new Set(registry.providers.filter(p => p.enabled === true && p.required === true).map(p => p.id));

  // No plan yet at all: no coverage data exists to reason from. Fail closed -- every required
  // provider stays essential (today's unchanged strict behavior).
  if (!plan || !Array.isArray(plan.items) || !plan.items.length) {
    return { essential: new Set(requiredIds), reasons: new Map(), blockedBy: new Map() };
  }

  const priorItems = priorCandidates?.items || {};
  // Candidate batches bind to the raw plan-file hash, while an in-memory plan normally has no
  // planSha256 field.  The caller that owns the plan file supplies that hash; the object field is
  // retained for pure callers/tests that already carry it.
  const currentPlanSha256 = planSha256 || plan.planSha256 || null;
  const priorMatchesPlan = Boolean(priorCandidates && currentPlanSha256 && priorCandidates.planSha256 === currentPlanSha256);

  const essential = new Set();
  const blockedBy = new Map(); // providerId -> [itemName, ...] that still need it
  const safeBecause = new Map(); // providerId -> [itemName: reason, ...] diagnostics for non-essential providers

  for (const item of plan.items) {
    const outcome = item.outcome || "selected";
    if (outcome !== "selected") continue; // a documented-miss item needs no live provider at all
    const itemProviders = relevantProviders(item, registry).filter(p => requiredIds.has(p.id));
    if (!itemProviders.length) continue; // item doesn't use any required provider (library/generated-only, etc.)

    const floor = minimumComparisons(item);
    const priorRecord = priorMatchesPlan ? priorItems[item.name] : null;

    // A current immutable batch that already clears the review-comparison floor covers this item
    // even if every route is presently offline.  Do not reclassify a sufficient on-disk batch as
    // provider-dependent merely because all of its candidates came from the provider currently
    // being considered.
    if ((priorRecord?.candidates || []).length >= floor) {
      for (const provider of itemProviders) {
        if (!safeBecause.has(provider.id)) safeBecause.set(provider.id, []);
        safeBecause.get(provider.id).push(`${item.name}: already-fetched (${priorRecord.candidates.length}/${floor} current-plan candidates)`);
      }
      continue;
    }

    for (const provider of itemProviders) {
      // Proxy 1: already-fetched. Count this item's EXISTING candidates from providers other than
      // the one being evaluated -- if that alone already clears the floor, this provider isn't
      // essential for this item regardless of live status.
      if (priorRecord) {
        const othersCount = (priorRecord.candidates || []).filter(c => c.provider !== provider.id).length;
        if (othersCount >= floor) {
          if (!safeBecause.has(provider.id)) safeBecause.set(provider.id, []);
          safeBecause.get(provider.id).push(`${item.name}: already-fetched (${othersCount}/${floor} from other providers)`);
          continue; // safe: already covered without this provider
        }
      }

      // Proxy 2 (also the fallback when proxy 1 didn't clear it): redundancy. Non-essential only
      // if at least one OTHER required provider shares this item's tier+capability -- a peer MAY
      // supply the shortfall. This is a heuristic (preflight can't know real per-provider yield
      // without actually searching), so it stays conservative: any item with only one required
      // provider serving it is always essential for that provider.
      const peers = itemProviders.filter(p => p.id !== provider.id);
      if (peers.length > 0) {
        if (!safeBecause.has(provider.id)) safeBecause.set(provider.id, []);
        safeBecause.get(provider.id).push(`${item.name}: redundant (peer provider(s) ${peers.map(p => p.id).join(", ")} cover this tier+capability)`);
        continue; // safe: at least one live peer could plausibly cover this item
      }

      // Neither proxy cleared this provider for this item -- essential.
      essential.add(provider.id);
      if (!blockedBy.has(provider.id)) blockedBy.set(provider.id, []);
      blockedBy.get(provider.id).push(item.name);
    }
  }

  if (plan.flowId === FLOW_IDS.POOL_FIRST) {
    addPoolEssentiality({plan, registry, requiredIds, priorCandidates, priorMatchesPlan, essential, blockedBy, safeBecause});
  }

  return { essential, reasons: safeBecause, blockedBy };
}

/**
 * Determine whether every selected API-backed item remains sourceable after the live probes.
 *
 * Essentiality is intentionally per-provider: it can identify a route whose loss is individually
 * fatal.  It cannot prove a coverage SET is live, because two redundant routes can both be down.
 * This companion check evaluates the set after probes complete.  It is pure so callers can test
 * the exact all-routes-down and current-batch cases without performing network I/O.
 */
export function assessProviderCoverage({ registry, plan, priorCandidates, planSha256 = null, liveProviderIds = new Set() }) {
  const live = new Set(liveProviderIds || []);
  const requiredIds = new Set(registry.providers.filter(provider => provider.enabled === true && provider.required === true).map(provider => provider.id));
  const currentPlanSha256 = planSha256 || plan?.planSha256 || null;
  const priorMatchesPlan = Boolean(priorCandidates && currentPlanSha256 && priorCandidates.planSha256 === currentPlanSha256);
  const priorItems = priorMatchesPlan ? priorCandidates.items || {} : {};
  const covered = [], uncovered = [];

  for (const item of plan?.items || []) {
    if ((item.outcome || "selected") !== "selected") continue;
    const providers = relevantProviders(item, registry).filter(provider => requiredIds.has(provider.id));
    if (!providers.length) continue; // designed/owned/generated-only items do not need a live API route.
    const floor = minimumComparisons(item);
    const priorCount = (priorItems[item.name]?.candidates || []).length;
    if (priorCount >= floor) {
      covered.push({ name: item.name, source: "current-prior-candidates", floor, priorCount });
      continue;
    }
    const liveRelevant = providers.map(provider => provider.id).filter(id => live.has(id));
    if (liveRelevant.length) {
      covered.push({ name: item.name, source: "live-provider", providers: liveRelevant, floor, priorCount });
      continue;
    }
    uncovered.push({ name: item.name, floor, priorCount, providers: providers.map(provider => provider.id) });
  }
  if (plan?.flowId === FLOW_IDS.POOL_FIRST) {
    for (const requirement of poolMediaClassRequirements(plan, registry)) {
      const providers = relevantProviders({mediaType: requirement.mediaType}, registry).filter(provider => requiredIds.has(provider.id));
      const priorCount = poolCandidatesFor(requirement, priorCandidates, priorMatchesPlan).length;
      if (priorCount >= requirement.floor) {
        covered.push({name: requirement.name, kind: requirement.kind, floor: requirement.floor, priorCount, source: "current-pool-candidates"});
        continue;
      }
      const liveRelevant = providers.map(provider => provider.id).filter(id => live.has(id));
      if (liveRelevant.length) {
        covered.push({name: requirement.name, kind: requirement.kind, floor: requirement.floor, priorCount, source: "live-provider", providers: liveRelevant});
        continue;
      }
      uncovered.push({name: requirement.name, kind: requirement.kind, entityId: requirement.entityId, mediaType: requirement.mediaType, floor: requirement.floor, priorCount, providers: providers.map(provider => provider.id)});
    }
  }
  return { ok: uncovered.length === 0, covered, uncovered, priorMatchesPlan };
}

// This is intentionally plain JSON rather than an opaque token: both the producer and the
// consumer recompute it from their current inputs, so a stamp cannot claim collective coverage
// for a different episode, plan, prior batch, or live-provider set.
export function coverageStampBinding({ episode, planSha256 = null, priorCandidatesSha256 = null, coverage, liveProviderIds = new Set(), flowBinding = null }) {
  const binding = {
    episode: episode || null,
    planSha256: planSha256 || null,
    priorCandidatesSha256: priorCandidatesSha256 || null,
    liveProviderIds: [...new Set(liveProviderIds || [])].sort(),
    selectedItemCount: (coverage?.covered?.length || 0) + (coverage?.uncovered?.length || 0),
    coveredItemCount: coverage?.covered?.length || 0,
    uncoveredItemCount: coverage?.uncovered?.length || 0,
  };
  if (flowBinding) Object.assign(binding, preflightFlowFields(flowBinding));
  return binding;
}

/** Build the coverage result and its complete stamp binding through one S08/S12 path. */
export function buildProviderCoverageBinding({ episode, plan, planSha256 = null, priorCandidates = null, priorCandidatesSha256 = null, registry, liveProviderIds = new Set(), flowBinding, offlineDryRun = false } = {}) {
  const identity = flowBinding === undefined
    ? createProviderPreflightFlowBinding({plan, planSha256, registry, offlineDryRun})
    : flowBinding;
  const coverage = assessProviderCoverage({registry, plan, priorCandidates, planSha256, liveProviderIds});
  const binding = coverageStampBinding({episode, planSha256, priorCandidatesSha256, coverage, liveProviderIds, flowBinding: identity});
  return {coverage, binding, flowBinding: identity};
}

const STAMP = (root) => path.join(root, "build", "media_preflight_pass.json");

/**
 * Consumer-side helper for fetch_history_media.mjs: read whichever providers the last preflight
 * run classified degraded-and-non-essential, so sourcing doesn't waste real network timeouts
 * retrying a provider preflight already proved unreachable moments ago. Missing/old-format/stale
 * stamp -> empty set (never a reason to skip a provider that hasn't been checked this run).
 */
export function loadDegradedProviderIds(root = process.cwd()) {
  const stamp = readJsonSafe(STAMP(root));
  if (!stamp || stamp.schemaVersion < 3 || !Array.isArray(stamp.degraded)) return new Set();
  // The stamp carries its own TTL (expiresAt, set by preflight_media_sources.mjs); a stale stamp
  // from a resolved past outage must not silently suppress providers for the current run. A stamp
  // with no expiresAt at all (old-format/malformed) is exactly the "old-format" case this
  // function's own contract already promises maps to an empty set -- fail closed instead of
  // treating "can't tell if it's stale" as "not stale, suppress indefinitely."
  if (!stamp.expiresAt || !(Date.now() < Date.parse(stamp.expiresAt))) return new Set();
  return new Set(stamp.degraded.map(d => d?.id).filter(Boolean));
}
