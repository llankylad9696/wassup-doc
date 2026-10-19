import {mixPriority} from "./p04_demand.mjs";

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
    if (rounds >= maxRounds || maxSteps === 0) continue;
    const untried = [];
    for (const [stageIndex, stage] of stages.entries()) for (const [queryIndex, value] of (stage.queries || []).entries()) {
      const query = queryOf(value);
      if (query?.requirementId !== requirementId) continue;
      const key = stepKey({requirementId, providerId:query.providerId, queryVariantId:query.variantId, page:stage.page});
      if (attemptedKeys.has(key)) continue;
      untried.push({requirementId, providerId:query.providerId, queryVariantId:query.variantId, page:stage.page, tier:stage.tier, stageIndex, queryIndex, query:value});
    }
    untried.sort((a, b) => a.tier - b.tier ||
      measuredAcceptRate(stats, b.providerId, contentClassOf(requirementId), {prior, weight}) - measuredAcceptRate(stats, a.providerId, contentClassOf(requirementId), {prior, weight}) ||
      a.page - b.page || a.stageIndex - b.stageIndex || a.queryIndex - b.queryIndex || a.providerId.localeCompare(b.providerId));
    rows.push(...untried.slice(0, maxSteps));
  }
  return rows;
}

const normalized = value => typeof value === "string" ? value.normalize("NFKC").trim().toLocaleLowerCase("en") : "";
export function anchorOverlap(a, b) {
  const names = requirement => new Set([
    ...(requirement?.context?.entities || []).map(row => normalized(row?.name)),
    ...(requirement?.context?.places || []).map(row => normalized(row?.label)),
  ].filter(Boolean));
  const left = names(a);
  for (const value of names(b)) if (left.has(value)) return true;
  return false;
}
