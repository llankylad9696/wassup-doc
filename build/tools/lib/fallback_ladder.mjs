// W512 P08 fallback ladder. For a shot the storyboard could not cover, walk its visual plan's queries from most literal to
// most general and stop at the first rung that yields an accepted candidate:
//   literal -> location -> era (archives) -> generic stock -> map/data treatments -> generated (mood beats only, <= 5%).
// The facts and narration never change: only which kind of real material answers the shot's search set is widened.
// Every rung is issued through the same provider frontier as P04 and each candidate goes through the P05 pair checks
// (cached by pair identity); this module owns only the order, the bookkeeping and the generated-share rules.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {buildQueryVariants} from "./query_builder.mjs";
import {loadProviderContract} from "./provider_contracts.mjs";
import {contractFamily} from "./query_builders/shared.mjs";
import {validate as validateSchema} from "./schema_check.mjs";

export const LADDER_RUNG_ORDER = Object.freeze(["literal", "location", "era", "generic-stock", "map-data", "generated"]);
export const LADDER_FAMILIES = Object.freeze(["archival", "stock", "map", "data"]);
export const LADDER_QUERY_KEYS = Object.freeze(["literal", "location", "action", "era", "generic"]);
export const GENERATED_SHARE_CEILING = 0.05;
const DEFERRAL_CODES = new Set(["TRANSPORT_FAILURE", "RATE_LIMIT", "AUTH_UNAVAILABLE", "QUOTA_EXHAUSTED", "CAPABILITY_UNAVAILABLE"]);
const ledgerSchema = JSON.parse(fs.readFileSync(new URL("../../schemas/FallbackLadderLedgerV1.schema.json", import.meta.url), "utf8"));
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
export const sha256 = value => crypto.createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
const fail = (code, message) => Object.assign(new Error(message), {code});
const normalize = value => typeof value === "string" ? value.normalize("NFKC").replace(/\s+/gu, " ").trim() : "";

/** Fail-closed policy load: a missing or malformed ladder must stop P08, not silently fall back to one rung. */
export function loadFallbackLadderPolicy(root) {
  let policy;
  try { policy = JSON.parse(fs.readFileSync(path.join(root, "build/config/fallback_ladder.json"), "utf8")); }
  catch (error) { throw fail("SCHEMA_MISMATCH", `fallback ladder policy is unreadable: ${error.message}`); }
  const errors = [];
  if (policy?.schemaVersion !== "FallbackLadderPolicyV1") errors.push("schemaVersion must be FallbackLadderPolicyV1");
  if (!Number.isInteger(policy?.maxQueriesPerGap) || policy.maxQueriesPerGap < 1 || policy.maxQueriesPerGap > 100) errors.push("maxQueriesPerGap must be an integer 1..100");
  if (!(typeof policy?.maxGeneratedShare === "number" && policy.maxGeneratedShare >= 0 && policy.maxGeneratedShare <= GENERATED_SHARE_CEILING)) errors.push(`maxGeneratedShare must be 0..${GENERATED_SHARE_CEILING}`);
  if (!Array.isArray(policy?.generatedVisualRoles) || !policy.generatedVisualRoles.length || policy.generatedVisualRoles.some(role => typeof role !== "string" || !role)) errors.push("generatedVisualRoles must name the mood roles");
  const rungs = Array.isArray(policy?.rungs) ? policy.rungs : [];
  let last = -1;
  for (const rung of rungs) {
    const position = LADDER_RUNG_ORDER.indexOf(rung?.id);
    if (position <= last) errors.push(`rung ${rung?.id} is unknown, duplicated or out of ladder order`);
    last = Math.max(last, position);
    if (rung?.generated === true) { if (rung.id !== "generated") errors.push("only the generated rung may be generated"); continue; }
    if (!Array.isArray(rung?.families) || !rung.families.length || rung.families.some(family => !LADDER_FAMILIES.includes(family))) errors.push(`rung ${rung?.id} has invalid families`);
    if (!Array.isArray(rung?.queryKeys) || !rung.queryKeys.length || rung.queryKeys.some(key => !LADDER_QUERY_KEYS.includes(key))) errors.push(`rung ${rung?.id} has invalid queryKeys`);
  }
  if (rungs.length < 2 || rungs.at(-1)?.id !== "generated" || rungs.at(-1)?.generated !== true) errors.push("the generated rung must be present and last");
  const early = policy?.claimAwareEarlyRungs;
  if (early !== undefined) {
    const ids = new Set(rungs.filter(rung => rung?.generated !== true).map(rung => rung.id));
    if (!early || !Array.isArray(early.rungIds) || !early.rungIds.length || early.rungIds.some(id => !ids.has(id))) errors.push("claimAwareEarlyRungs.rungIds must name non-generated policy rungs");
    for (const key of ["visualRoles", "claimLevels"]) if (!Array.isArray(early?.[key]) || early[key].some(value => typeof value !== "string" || !value)) errors.push(`claimAwareEarlyRungs.${key} must be a string list`);
  }
  if (errors.length) throw fail("SCHEMA_MISMATCH", `fallback ladder policy is invalid: ${errors.join("; ")}`);
  return policy;
}
export const ladderPolicyHash = policy => sha256(policy);

/** Query keys a family actually issues for this plan (mirrors the P04 plan-variant rules so a rung never silently degrades). */
function keysFor(family, plan) {
  const historical = Number.isInteger(plan.era?.toYear) && plan.era.toYear < 2000;
  if (family === "archival") return ["literal", "location", ...(historical ? ["era"] : [])];
  if (family === "stock") return ["generic", "location", ...(plan.visualRole === "process" ? ["action"] : [])];
  return LADDER_QUERY_KEYS;
}

/**
 * Claim-aware rung order (F18, user 2026-10-16): a map/data/location shot or an abstract claim tries the map/data rung right after the
 * archival rungs, before generic stock; a literal shot keeps the policy order (map/data late). Policy: claimAwareEarlyRungs.
 */
export function ladderRungsFor(requirement, policy) {
  const early = policy?.claimAwareEarlyRungs, plan = requirement?.visualPlan;
  const applies = early && requirement?.claimLevel !== "literal" && (early.visualRoles.includes(plan?.visualRole) || early.claimLevels.includes(requirement?.claimLevel));
  if (!applies) return policy.rungs;
  const moved = policy.rungs.filter(rung => early.rungIds.includes(rung.id)), rest = policy.rungs.filter(rung => !early.rungIds.includes(rung.id));
  const lastArchival = rest.map(rung => rung.generated !== true && rung.families.every(family => family === "archival")).lastIndexOf(true);
  return [...rest.slice(0, lastArchival + 1), ...moved, ...rest.slice(lastArchival + 1)];
}

/** Ordered non-generated rungs for a requirement, each with its (family, key, query) steps; empty when it has no plan. */
export function planLadder(requirement, policy) {
  const plan = requirement?.visualPlan;
  if (!["VisualPlanV1", "VisualPlanV2"].includes(plan?.schemaVersion) || !plan.queries || typeof plan.queries !== "object") return [];
  const seen = new Set(), rungs = [];
  for (const rung of ladderRungsFor(requirement, policy)) {
    if (rung.generated) continue;
    const steps = [];
    for (const key of rung.queryKeys) {
      const query = normalize(plan.queries[key]);
      if (!query) continue;
      for (const family of rung.families) {
        if (!keysFor(family, plan).includes(key)) continue;
        const identity = `${family}\0${query.toLocaleLowerCase()}`;
        if (seen.has(identity)) continue;
        seen.add(identity);
        steps.push({key, family, query});
      }
    }
    if (steps.length) rungs.push({id: rung.id, steps});
  }
  return rungs;
}

/** Build the one provider query variant a ladder step stands for, or null when the provider cannot issue it verbatim. */
export function buildLadderVariant({requirement, step, providerId, contract, protectedContext}) {
  const plan = requirement.visualPlan;
  // A rung is one exact shot phrase walked across providers (generic stock B-roll last); W535 profiles shape discovery
  // queries, not this verbatim last-resort walk. Each provider's date-filter choice still applies in native formatting.
  const derived = {...requirement, queryKind: step.family, query: step.query, verbatimLadderStep: true, visualPlan: {...plan, queries: {[step.key]: step.query}}};
  const variants = buildQueryVariants({requirement: derived, providerId, contract, protectedContext});
  const verbatim = step.family === "archival" || step.family === "stock";
  return (verbatim ? variants.filter(variant => variant.query === step.query) : variants)[0] || null;
}

const providerIdsOf = frontier => {
  const providers = frontier?.providers;
  return (providers instanceof Map ? [...providers.keys()] : providers && typeof providers === "object" ? Object.keys(providers) : []).sort();
};

/** Generated media is a last resort for mood beats only, never for evidence/action/named-entity shots, capped at 5%. */
export function generatedEligibility({policy, requirement, allowance}) {
  const plan = requirement?.visualPlan;
  if (!plan) return {eligible: false, reason: "no visual plan, so mood eligibility cannot be established"};
  if (requirement.claimLevel === "literal") return {eligible: false, reason: "a literal claim requires real source evidence"};
  if (!policy.generatedVisualRoles.includes(plan.visualRole)) return {eligible: false, reason: `visual role ${plan.visualRole} is not a mood beat`};
  if (requirement.evidenceRequired === true || requirement.actionRequired === true || requirement.namedEntityRequired === true) return {eligible: false, reason: "the shot requires real evidence, an action or a named entity"};
  if (!(allowance > 0)) return {eligible: false, reason: "the generated share cap leaves no allowance"};
  return {eligible: true, reason: "mood beat within the generated share cap"};
}
export const generatedAllowance = ({policy, totalShots, alreadyGenerated}) => {
  if (!Number.isInteger(totalShots) || totalShots < 0 || !Number.isInteger(alreadyGenerated) || alreadyGenerated < 0) throw new TypeError("generated allowance inputs are invalid");
  return Math.max(0, Math.floor(policy.maxGeneratedShare * totalShots + 1e-9) - alreadyGenerated);
};

/** W583: an engine defect (an uncoded TypeError, ReferenceError, RangeError or SyntaxError) must still throw; it is never one bad candidate. */
export const isEngineDefect = error => !error?.code && (error instanceof TypeError || error instanceof ReferenceError || error instanceof RangeError || error instanceof SyntaxError);
/**
 * W583: run the P05 pair checker for one candidate of a page. A typed failure of that candidate (unusable content, a check
 * reject) closes only it and the rest of the page is still checked; a deferral or an engine defect propagates unchanged.
 */
export async function checkOneCandidate({checker, candidate, requirement, variant, rung, rejectionReasons}) {
  try { return await checker({candidate, requirement, variant, ...(rung ? {rung} : {})}); }
  catch (error) {
    if (DEFERRAL_CODES.has(error?.code) || isEngineDefect(error)) throw error;
    rejectionReasons.push({code: error?.code || "P05_CHECK_FAILED", reason: `candidate ${candidate?.candidateId}: ${String(error?.message || error).slice(0, 300)}`});
    return null;
  }
}
/**
 * Walk the rungs for one gap. Mutates the shared bookkeeping (completed, seenKeys, providersTried, rejectionReasons) the same
 * way the approved-widening loop does, and returns {discovered, trace, acceptedRung, deferred}. Stops at the first rung with
 * an accepted candidate; `discovered` then holds only that rung's options for the editorial choice.
 */
export async function walkFallbackLadder({gap, requirementId, frontier, policy, checker, completed, seenKeys, providersTried, rejectionReasons}) {
  const requirement = gap.originalRequirement, rungs = planLadder(requirement, policy), trace = [], contracts = new Map();
  if (typeof checker !== "function") throw fail("P05_CHECK_REQUIRED", "the fallback ladder needs the P05 pair checker");
  const contractFor = providerId => {
    if (!contracts.has(providerId)) {
      try { const contract = loadProviderContract(frontier.root, providerId); contracts.set(providerId, {contract, family: contractFamily(contract)}); }
      catch (error) { contracts.set(providerId, {error: String(error.message || error).slice(0, 160)}); }
    }
    return contracts.get(providerId);
  };
  const providers = providerIdsOf(frontier);
  let issued = 0;
  for (const rung of rungs) {
    const row = {rung: rung.id, status: "empty", attempts: [], acceptedCandidateIds: []}, accepted = [], acceptedCandidates = {};
    trace.push(row);
    for (const step of rung.steps) {
      const family = providers.map(providerId => ({providerId, ...contractFor(providerId)})).filter(item => item.family === step.family);
      if (!family.length) { row.attempts.push({providerId: "none", family: step.family, key: step.key, query: step.query, variantId: null, outcome: "unavailable", candidates: 0, accepted: 0, detail: "no qualified provider of this family in the frontier"}); continue; }
      for (const {providerId, contract} of family) {
        const attempt = {providerId, family: step.family, key: step.key, query: step.query, variantId: null, outcome: "searched", candidates: 0, accepted: 0};
        row.attempts.push(attempt);
        if (issued >= policy.maxQueriesPerGap) { attempt.outcome = "budget"; attempt.detail = "maxQueriesPerGap reached"; continue; }
        let variant;
        try { variant = buildLadderVariant({requirement, step, providerId, contract, protectedContext: gap.protectedContext}); }
        catch (error) { attempt.outcome = "not-built"; attempt.detail = String(error.message || error).slice(0, 200); rejectionReasons.push({code: error.code || "LADDER_VARIANT_REJECTED", reason: `${rung.id}/${providerId}: ${attempt.detail}`}); continue; }
        if (!variant) { attempt.outcome = "not-built"; attempt.detail = "provider cannot issue this plan query verbatim"; continue; }
        attempt.variantId = variant.variantId;
        if (seenKeys.has(variant.canonicalKey) || frontier.queries.some(queryRow => queryRow.canonicalKey === variant.canonicalKey)) { attempt.outcome = "duplicate"; attempt.detail = "already issued for this shot"; continue; }
        seenKeys.add(variant.canonicalKey);
        providersTried.add(providerId);
        issued++;
        frontier.queries.push({...variant, requirementId, providerId});
        const work = frontier.nextPageWork?.({requirementId, queryVariantId: variant.variantId});
        if (!work || work.query?.canonicalKey !== variant.canonicalKey || !work.adapter?.fn) { attempt.outcome = "unavailable"; attempt.detail = "provider has no ready checkpointed query work"; rejectionReasons.push({code: "CAPABILITY_UNAVAILABLE", reason: `provider ${providerId} has no ready checkpointed query work for ${rung.id}`}); continue; }
        let stage = "provider";
        try {
          const options = {filters: Object.fromEntries(variant.filters.map(filter => [filter.name, filter.value])), cursor: variant.cursor, queryVariant: variant};
          const search = work.adapter.fn;
          const response = search.length === 2 ? await search(variant.query, options) : await search(providerId, variant.query, options);
          const checkpoint = frontier.recordPage(work, response);
          if (!Array.isArray(checkpoint?.pageResponse?.candidateIds)) throw fail("PROVIDER_SHAPE_ERROR", "provider checkpoint is missing normalized candidate IDs");
          const candidates = checkpoint.pageResponse.candidates || [];
          for (const candidate of candidates) frontier.recordCandidate(work, candidate);
          const final = frontier.checkpointStore?.readCheckpoint(work.workUnitId) || checkpoint;
          if (final.status === "deferred" || final.pageEntry?.status === "deferred") throw Object.assign(fail("TRANSPORT_FAILURE", "ladder provider page is deferred"), {derivedDeferral: true});
          if (final.status === "running" || final.pageEntry?.status === "running") throw Object.assign(fail("TRANSPORT_FAILURE", "ladder provider page is incomplete"), {derivedDeferral: true});
          completed.push(variant);
          attempt.candidates = candidates.length;
          stage = "checker";
          for (const candidate of candidates) {
            const checked = await checkOneCandidate({checker, candidate, requirement, variant, rung: rung.id, rejectionReasons});
            if (checked === true || checked?.decision === "ELIGIBLE_FOR_EDITORIAL_REVIEW" && checked.checks?.every(item => ["PASS", "NOT_APPLICABLE"].includes(item.status))) {
              attempt.accepted++;
              accepted.push({candidateId: candidate.candidateId, providerId, variantId: variant.variantId, rung: rung.id});
              acceptedCandidates[candidate.candidateId] = candidate;
            }
          }
          if (!candidates.length) rejectionReasons.push({code: "NO_COVERAGE", reason: `provider ${providerId} returned no candidates for ${rung.id} query ${variant.variantId}`});
        } catch (error) {
          if (stage === "checker" && isEngineDefect(error)) throw error;
          if (DEFERRAL_CODES.has(error?.code)) {
            attempt.outcome = "deferred"; attempt.detail = String(error.message || error).slice(0, 200);
            if (stage === "provider" && error.code !== "CAPABILITY_UNAVAILABLE") frontier.deferFrontier?.(work, error);
            row.status = "deferred";
            return {discovered: [], candidates: {}, trace, acceptedRung: null, deferred: {gapId: gap.gapId, requirementId, providerId, variantId: variant.variantId, code: error.code, nextEligibleAt: error.nextEligibleAt || null}};
          }
          attempt.outcome = "unavailable"; attempt.detail = String(error.message || "provider request failed").slice(0, 200);
          rejectionReasons.push({code: error.code || "PROVIDER_SHAPE_ERROR", reason: String(error.message || "provider request failed")});
        }
      }
    }
    if (accepted.length) {
      row.status = "accepted";
      row.acceptedCandidateIds = [...new Set(accepted.map(item => item.candidateId))];
      return {discovered: accepted, candidates: acceptedCandidates, trace, acceptedRung: rung.id, deferred: null};
    }
    if (!row.attempts.some(attempt => attempt.outcome === "searched")) row.status = "skipped";
  }
  return {discovered: [], candidates: {}, trace, acceptedRung: null, deferred: null};
}

export function buildFallbackLadderLedger({episodeId, runId, policy, rows}) {
  const ledger = {schemaVersion: "FallbackLadderLedgerV1", episodeId, runId, policyHash: ladderPolicyHash(policy), rows: structuredClone(rows)};
  const errors = validateSchema(ledger, ledgerSchema);
  if (errors.length) throw fail("SCHEMA_MISMATCH", `fallback ladder ledger is invalid: ${errors.join("; ")}`);
  return ledger;
}
