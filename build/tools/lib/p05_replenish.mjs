import {mixPriority} from "./p04_demand.mjs";
import {requirementAnchorNames} from "./coverage_sections.mjs";

const idOf = row => row?.opportunityId || row?.requirementId || row?.id;
const lookup = (source, id) => source instanceof Map ? source.get(id) : source?.[id];
const stepKey = ({requirementId, providerId, queryVariantId, page}) => `${requirementId}\0${providerId}\0${queryVariantId}\0${page}`;
const queryOf = value => value?.queryVariant || value;

export function measuredAcceptRate(stats, providerId, contentClass, {prior = 0, weight = 0} = {}) {
  const row = stats?.get(`${providerId}\0${contentClass}`) || {reviewed:0, accepted:0};
  const reviewed = Number.isFinite(row.reviewed) ? row.reviewed : 0;
  const accepted = Number.isFinite(row.accepted) ? row.accepted : 0;
  const denominator = reviewed + weight;
  return denominator > 0 ? (accepted + prior * weight) / denominator : 0;
}

export function orderOpenBeats({states = [], requirementsById = new Map(), mix = {slotKinds:new Map(),shortfalls:{}}, attemptedCount = new Map()} = {}) {
  return [...states].sort((a, b) => {
    const aId = idOf(a), bId = idOf(b), aRequirement = lookup(requirementsById, aId), bRequirement = lookup(requirementsById, bId);
    const aMix = mixPriority(aRequirement, a, mix) > 0 ? 0 : 1;
    const bMix = mixPriority(bRequirement, b, mix) > 0 ? 0 : 1;
    const requiredness = value => value === "essential" || value === "required" ? 0 : value === "optional" ? 1 : 2;
    return aMix - bMix || requiredness(aRequirement?.requiredness) - requiredness(bRequirement?.requiredness) ||
      (lookup(attemptedCount, aId) || 0) - (lookup(attemptedCount, bId) || 0) ||
      (a.accepted || 0) - (b.accepted || 0) || String(aId).localeCompare(String(bId));
  }).map(idOf);
}

export function nextSearchSteps({order = [], stages = [], attempted = new Set(), stats = new Map(), contentClassOf = () => "visual", config = {}} = {}) {
  const maxRounds = config.replenish?.maxRoundsPerBeat;
  const maxSteps = config.replenish?.maxStepsPerRound;
  if (!Number.isSafeInteger(maxRounds) || maxRounds < 0 || !Number.isSafeInteger(maxSteps) || maxSteps < 0) throw new TypeError("P05 replenish limits are malformed");
  const prior = config.replenish?.priorAcceptRate, weight = config.replenish?.priorWeight;
  if (!(Number.isFinite(prior) && prior >= 0 && prior <= 1) || !(Number.isFinite(weight) && weight >= 0)) throw new TypeError("P05 replenish priorAcceptRate/priorWeight are malformed");
  const attemptedKeys = attempted instanceof Set ? attempted : new Set(attempted || []);
  const attemptedCounts = new Map();
  for (const key of attemptedKeys) {
    const requirementId = String(key).split("\0", 1)[0];
    attemptedCounts.set(requirementId, (attemptedCounts.get(requirementId) || 0) + 1);
  }
  const rows = [];
  for (const requirementId of order) {
    const seedCount = Number(lookup(attempted?.seedCounts, requirementId)) || 0;
    const rounds = Number.isSafeInteger(lookup(attempted?.roundCounts, requirementId))
      ? lookup(attempted.roundCounts, requirementId)
      : Math.ceil(Math.max(0, (attemptedCounts.get(requirementId) || 0) - seedCount) / Math.max(1, maxSteps));
    if (maxSteps === 0) continue;
    const untried = [], planned = new Set(), providerRank = new Map(), rankOf = new Map();
    for (const [stageIndex, stage] of stages.entries()) for (const [queryIndex, value] of (stage.queries || []).entries()) {
      const query = queryOf(value);
      if (query?.requirementId !== requirementId) continue;
      planned.add(query.providerId);
      // W741: a provider's variants rank in stage order, counting the ones already asked (see below).
      const rankKey = `${stage.page}\0${query.providerId}`, rank = providerRank.get(rankKey) || 0;
      providerRank.set(rankKey, rank + 1);
      const key = stepKey({requirementId, providerId:query.providerId, queryVariantId:query.variantId, page:stage.page});
      if (attemptedKeys.has(key)) continue;
      const step = {requirementId, providerId:query.providerId, queryVariantId:query.variantId, page:stage.page, tier:stage.tier, stageIndex, queryIndex, query:value};
      rankOf.set(step, rank); untried.push(step);
    }
    // W741: a beat's rounds cover page 1 of every planned provider (+2 rounds for deeper pages); the config value is the floor.
    if (rounds >= Math.max(maxRounds, Math.ceil(planned.size / maxSteps) + 2)) continue;
    // W740 (EP001 P05 2026-10-25): tier-first spent a beat's whole budget (rounds x steps = 12) on its top-ranked providers' pages
    // 1-3 (DPLA and Internet Archive for historical beats), so 100 of 133 open beats ended options-exhausted without ever asking
    // Wikimedia, NARA, Europeana or Smithsonian, which the plan held. Breadth first: page 1 of every relevant provider, best-ranked
    // first, before any provider's page 2. W741 (EP001 coverage matrix 2026-10-25: 528 of 1,432 planned beat/provider pairs
    // asked; web-discovery and openverse never): a provider's second query variant waits until every provider's first ran. A
    // provider's variants keep stage order, which carries the mix priority (video first while the footage floor is unmet).
    untried.sort((a, b) => a.page - b.page || rankOf.get(a) - rankOf.get(b) || a.tier - b.tier ||
      measuredAcceptRate(stats, b.providerId, contentClassOf(requirementId), {prior, weight}) - measuredAcceptRate(stats, a.providerId, contentClassOf(requirementId), {prior, weight}) ||
      a.stageIndex - b.stageIndex || a.queryIndex - b.queryIndex || a.providerId.localeCompare(b.providerId));
    rows.push(...untried.slice(0, maxSteps));
  }
  return rows;
}

export function anchorOverlap(a, b) {
  const left = requirementAnchorNames(a);
  for (const value of requirementAnchorNames(b)) if (left.has(value)) return true;
  return false;
}
