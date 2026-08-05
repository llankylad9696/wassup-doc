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
import { relevantProviders, minimumComparisons } from "./sourcing_policy.mjs";

function readJsonSafe(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; }
}

/**
 * @param {object} args
 * @param {object} args.registry - parsed provider_registry.json
 * @param {object|null} args.plan - parsed build/media_plan.json, or null if it doesn't exist yet
 * @param {object|null} args.priorCandidates - parsed assets/history/_review/candidates.json, or null
 * @returns {{essential:Set<string>, reasons:Map<string,string[]>}} reasons maps a non-essential
 *   provider id it was ASKED about to the item names that made it safe to drop, for diagnostics.
 */
export function computeEssentialProviders({ registry, plan, priorCandidates }) {
  const requiredIds = new Set(registry.providers.filter(p => p.enabled === true && p.required === true).map(p => p.id));

  // No plan yet at all: no coverage data exists to reason from. Fail closed -- every required
  // provider stays essential (today's unchanged strict behavior).
  if (!plan || !Array.isArray(plan.items) || !plan.items.length) {
    return { essential: new Set(requiredIds), reasons: new Map(), blockedBy: new Map() };
  }

  const priorItems = priorCandidates?.items || {};
  const priorMatchesPlan = priorCandidates && plan.planSha256 && priorCandidates.planSha256 === plan.planSha256;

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

  return { essential, reasons: safeBecause, blockedBy };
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
