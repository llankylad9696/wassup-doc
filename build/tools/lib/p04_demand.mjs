import fs from "node:fs";
import path from "node:path";
import {readChannelMediaMemory} from "./channel_media_memory.mjs";
import {p03PlannerFields} from "./p_provider_requests.mjs";
import {contentClassFor,providerTierRankForClass} from "./sourcing_query_planner.mjs";
import {assessVisualMix} from "./media_role_policy.mjs";
import {classifyVisualFill} from "./visual_fill_priority.mjs";

const nonempty = value => typeof value === "string" && value.trim().length > 0;
const idOf = row => row?.opportunityId || row?.requirementId || row?.id;
const mediaClass = row => row?.mediaType || row?.requestedMediaType || row?.inventoryQuery?.mediaKind || row?.context?.mediaType || "visual";
const tierClass = row => contentClassFor({...p03PlannerFields(row),...row,visualRole:row?.visualRole||row?.visualPlan?.visualRole});
const SUBJECT_TIER_CLASSES = new Set(["historical", "named-landmark", "modern-landmark", "people-events", "maps-documents"]);
const LAST_RESORT_TIER = 4;
const KINDS = Object.freeze(["footage","still","designed","generated"]);
const visualKind = candidate => {
  const selectedMediaType=({"open-video":"video","open-photo":"image",still:"image",map:"image",document:"image",diagram:"image"})[candidate.mediaType]||candidate.mediaType;
  const fill = classifyVisualFill({selectedMediaType,visualClass:candidate.visualClass,outcome:candidate.outcome,treatmentId:candidate.treatmentId});
  return ({"real-footage":"footage","reviewed-still":"still","catalog-treatment":"designed","generated-illustration":"generated"})[fill];
};
const requiredKind = row => [row?.mediaType,row?.requestedMediaType,row?.inventoryQuery?.mediaKind,row?.context?.mediaType].some(value=>["video","open-video","footage"].includes(value)) ? "footage" : null;
const emptyCounts = () => Object.fromEntries(KINDS.map(kind=>[kind,0]));
const slotsFor = row => row.shotSlots ?? row.slotCount ?? row.shotCount ?? (Array.isArray(row.shots) ? row.shots.length : 1);

export function loadP04DemandConfig(root) {
  const config = JSON.parse(fs.readFileSync(path.join(root, "build/config/p04_demand.json"), "utf8"));
  if (config.schemaVersion !== "P04DemandV1" || !(config.defaultAcceptRate > 0 && config.defaultAcceptRate <= 1) || !(config.minimumHistoricalAcceptRate > 0 && config.minimumHistoricalAcceptRate <= 1) || !Number.isSafeInteger(config.spareCandidates) || config.spareCandidates < 0 || !Number.isSafeInteger(config.seedCandidatesPerSlot) || config.seedCandidatesPerSlot < 1 || !nonempty(config.seedBasis) || !Number.isSafeInteger(config.maxPagesPerQuery) || config.maxPagesPerQuery < 1 || !(Number.isFinite(config.expectedAcceptsPerSlot) && config.expectedAcceptsPerSlot >= 1) || !(Number.isFinite(config.providerPriorWeight) && config.providerPriorWeight > 0)) throw new TypeError("P04 demand config is malformed");
  return config;
}

function classVerdicts(memory, contentClass) {
  if (!nonempty(contentClass)) throw new TypeError("P04 content class is missing");
  const verdicts = new Map();
  for (const row of memory?.decisions || []) {
    const sameClass=row.contentClass===contentClass || contentClass==="visual" && ["image","video","still","open-video","open-photo"].includes(row.contentClass);
    if (!sameClass || !["ACCEPT", "REJECT"].includes(row.verdict)) continue;
    const key = [row.providerId, row.contentClass, row.episodeId, row.itemId].join("\0");
    if (!verdicts.has(key) || row.verdict === "ACCEPT") verdicts.set(key, {providerId: row.providerId, verdict: row.verdict});
  }
  return verdicts;
}

export function acceptRateForClass(memory, contentClass, config) {
  const verdicts = new Map([...classVerdicts(memory, contentClass)].map(([key, row]) => [key, row.verdict]));
  if (!verdicts.size) return {rate: config.defaultAcceptRate, source: "declared-default", accepted: 0, rejected: 0};
  const accepted = [...verdicts.values()].filter(value => value === "ACCEPT").length;
  return {rate: Math.max(config.minimumHistoricalAcceptRate, accepted / verdicts.size), source: "channel-p05-ledger", accepted, rejected: verdicts.size - accepted};
}

// W617 (EP001 2026-10-16): one pooled rate let 2785 Pexels candidates (0 P05 accepts) close requirements before any archive was
// queried. Each provider's measured rate is smoothed toward the class rate with config.providerPriorWeight pseudo-verdicts, so an
// unmeasured provider counts at the class rate and a provider that keeps failing a class sinks toward its real yield. No floor here:
// the class floor (minimumHistoricalAcceptRate) only sizes the candidate count (need).
export function providerAcceptRates(memory, contentClass, config) {
  const prior = acceptRateForClass(memory, contentClass, config).rate, stats = new Map();
  for (const row of classVerdicts(memory, contentClass).values()) {
    const value = stats.get(row.providerId) || {accepted: 0, total: 0};
    value.total++; if (row.verdict === "ACCEPT") value.accepted++;
    stats.set(row.providerId, value);
  }
  return {prior, rate(providerId) { const value = stats.get(providerId); return value ? (value.accepted + prior * config.providerPriorWeight) / (value.total + config.providerPriorWeight) : prior; }};
}

export function needForRequirement(requirement, memory, config) {
  const requirementId = idOf(requirement);
  if (!nonempty(requirementId)) throw new TypeError("P04 requirement has no identity");
  const slots = slotsFor(requirement);
  if (!Number.isSafeInteger(slots) || slots < 1) throw new TypeError(`P04 requirement ${requirementId} has invalid shot slots`);
  const contentClass = mediaClass(requirement), history = acceptRateForClass(memory, contentClass, config);
  return {requirementId, contentClass, tierClass: tierClass(requirement), slots, need: slots * config.seedCandidatesPerSlot, acceptRate: history.rate, acceptRateSource: history.source, accepted: history.accepted, rejected: history.rejected};
}

export function canonicalAssetIdentity(candidate) {
  if (nonempty(candidate?.contentHash)) return `hash:${candidate.contentHash}`;
  if (nonempty(candidate?.providerId) && nonempty(candidate?.providerItemId)) return `provider:${candidate.providerId}:${candidate.providerItemId}`;
  if (nonempty(candidate?.providerId) && nonempty(candidate?.candidateId)) return `candidate:${candidate.providerId}:${candidate.candidateId}`;
  return null;
}

export function reviewableCandidate(candidate, requirement) {
  if (!candidate || candidate.rights?.status !== "KNOWN" || !nonempty(candidate.rights.evidenceUri) || !canonicalAssetIdentity(candidate)) return false;
  if (!nonempty(candidate.directUrl) && !nonempty(candidate.sourceUrl)) return false;
  const requested = mediaClass(requirement), actual = candidate.mediaType;
  const aliases = {still: "image", "open-photo": "image", "open-video": "video", map: "image", document: "image", diagram: "image"};
  const resolved=aliases[actual]||actual;
  if(["image","video"].includes(requested)?!["image","video"].includes(resolved):requested==="audio"&&resolved!=="audio")return false;
  const tech = candidate.technical || {};
  for (const key of ["bytes", "width", "height", "durationMs"]) if (tech[key] != null && (!Number.isFinite(tech[key]) || tech[key] <= 0)) return false;
  return true;
}

export function demandSnapshot(requirements, frontier, memory, config) {
  const byId = new Map(requirements.map(row => [idOf(row), row]));
  if (byId.size !== requirements.length) throw new TypeError("P04 requirement identities are missing or duplicated");
  const records = new Map((frontier.candidateRecords || []).map(row => [`${row.providerId}\0${row.candidateId}`, row]));
  const completePages=Array.isArray(frontier.queryLedger)?new Set(frontier.queryLedger.filter(row=>row.status==="completed").map(row=>`${row.requirementId}\0${row.providerId}\0${row.pageKey}`)):null;
  const identities = new Map([...byId.keys()].map(id => [id, new Map()]));
  for (const row of frontier.candidateLedger || []) {
    if (row.status !== "completed") continue;
    if (completePages && !completePages.has(`${row.requirementId}\0${row.providerId}\0${row.pageKey}`)) continue;
    const requirement = byId.get(row.requirementId);
    if (!requirement) throw new TypeError(`P04 candidate references unknown requirement ${row.requirementId}`);
    for (const candidateId of row.candidateIds || []) {
      const candidate = records.get(`${row.providerId}\0${candidateId}`);
      if (!candidate) throw new TypeError(`P04 completed candidate ${candidateId} lacks its record`);
      if (reviewableCandidate(candidate, requirement)) identities.get(row.requirementId).set(canonicalAssetIdentity(candidate),candidate);
    }
  }
  const rates = new Map();
  return requirements.map(row => {
    const need = needForRequirement(row, memory, config), candidates=[...identities.get(need.requirementId).values()];
    if (!rates.has(need.contentClass)) rates.set(need.contentClass, providerAcceptRates(memory, need.contentClass, config));
    const counts=emptyCounts();for(const candidate of candidates)counts[visualKind(candidate)]++;
    const kind=requiredKind(row),have=candidates.length,rate=rates.get(need.contentClass);
    const expectedAccepts=Math.round(candidates.reduce((sum,candidate)=>sum+(SUBJECT_TIER_CLASSES.has(need.tierClass)&&providerTierRankForClass(candidate.providerId,need.tierClass)>=LAST_RESORT_TIER?0:rate.rate(candidate.providerId)),0)*1e6)/1e6;
    // P04 is a seed search: observed P05 acceptance is decided downstream, not forecast here. A subject beat's seed counts only
    // non-last-resort providers, so a stock-only seed never stops the archive search for a primary subject (W617).
    const seedable=candidates.filter(candidate=>!(SUBJECT_TIER_CLASSES.has(need.tierClass)&&providerTierRankForClass(candidate.providerId,need.tierClass)>=LAST_RESORT_TIER)).length;
    return {...need,have,expectedAccepts,counts,requiredKind:kind,met:seedable>=need.slots*config.seedCandidatesPerSlot&&(!kind||counts[kind]>=need.slots)};
  });
}

const normalizeSearchText = value => String(value || "").normalize("NFKC").replace(/\s+/gu, " ").trim().toLocaleLowerCase();
const variantOf = value => value?.queryVariant || value;
/** Per-option source coverage, derived from the same query/page ledger and candidate edges used by the P04 gate. */
export function optionCoverageReport(requirements, queries, frontier) {
  if (!Array.isArray(requirements) || !Array.isArray(queries) || !Array.isArray(frontier?.queryLedger) || !Array.isArray(frontier?.candidateLedger)) throw new TypeError("option coverage needs requirements, planned queries and the current P04 frontier");
  const ledgerByVariant = new Map(), candidatesByVariant = new Map();
  for (const row of frontier.queryLedger) {
    const key = `${row.requirementId}\0${row.queryVariantId}`;
    if (!ledgerByVariant.has(key)) ledgerByVariant.set(key, []);
    ledgerByVariant.get(key).push(row);
  }
  for (const row of frontier.candidateLedger) {
    const key = `${row.requirementId}\0${row.queryVariantId}`;
    if (!candidatesByVariant.has(key)) candidatesByVariant.set(key, new Set());
    for (const id of row.candidateIds || []) candidatesByVariant.get(key).add(id);
  }
  const plannedByRequirement = new Map();
  for (const value of queries) {
    const variant = variantOf(value);
    if (!variant?.requirementId || !variant?.variantId) continue;
    if (!plannedByRequirement.has(variant.requirementId)) plannedByRequirement.set(variant.requirementId, []);
    plannedByRequirement.get(variant.requirementId).push(variant);
  }
  const rows = [];
  for (const requirement of requirements) {
    const requirementId = idOf(requirement), plan = requirement?.visualPlan;
    if (!requirementId || plan?.schemaVersion !== "VisualPlanV2") continue;
    const variants = plannedByRequirement.get(requirementId) || [];
    for (const option of plan.options) {
      const sourceTerms = Object.values(option.sourceNeed?.searchSet || {}).map(normalizeSearchText).filter(Boolean);
      const matching = variants.filter(variant => {
        const query = normalizeSearchText(variant.query);
        return sourceTerms.some(term => query === term || query.includes(term) || term.includes(query));
      });
      const states = matching.flatMap(variant => ledgerByVariant.get(`${requirementId}\0${variant.variantId}`) || []);
      const candidateIds = new Set(matching.flatMap(variant => [...(candidatesByVariant.get(`${requirementId}\0${variant.variantId}`) || [])]));
      const completed = states.some(row => row.status === "completed");
      const deferred = states.some(row => row.status === "deferred" || row.status === "running");
      rows.push({requirementId, optionRank: option.rank, treatmentIntent: option.treatmentIntent, sourceNeed: option.sourceNeed,
        queryCount: matching.length, completedQueryCount: new Set(states.filter(row => row.status === "completed").map(row => row.queryVariantId)).size,
        candidateCount: candidateIds.size, status: candidateIds.size ? "sourced" : completed ? "searched-empty" : deferred ? "deferred" : matching.length ? "not-searched" : "not-routed"});
    }
  }
  return rows.sort((a, b) => a.requirementId.localeCompare(b.requirementId) || a.optionRank - b.optionRank);
}

/** The persisted handoff must contain every distinct reviewable asset counted during search. */
export function assertDemandHandoffEdges({requirements, snapshot, frontier, memory, config}) {
  if (!Array.isArray(snapshot) || snapshot.length !== requirements.length) {
    throw Object.assign(new Error("P04 demand snapshot is missing or incomplete"), {code:"STALE_CHECKPOINT"});
  }
  const persisted = demandSnapshot(requirements, frontier, memory, config);
  const counted = new Map(snapshot.map(row => [row.requirementId, row.have]));
  if (counted.size !== snapshot.length) throw Object.assign(new Error("P04 demand snapshot has duplicate requirements"), {code:"STALE_CHECKPOINT"});
  const lost = persisted.filter(row => !Number.isSafeInteger(counted.get(row.requirementId)) || row.have < counted.get(row.requirementId));
  if (lost.length) {
    const error = new Error(`P04 persisted candidate edges fall below demand for ${lost.length} requirements`);
    error.code = "STALE_CHECKPOINT";
    error.requirementGaps = lost.map(row => ({requirementId:row.requirementId,have:row.have,demandHave:counted.get(row.requirementId)}));
    throw error;
  }
  return persisted;
}

/** Project one best reviewable visual per primary slot (shared S18 classification) against the locked channel targets. */
export function projectP04VisualMix(requirements, frontier, targets) {
  if(!targets||typeof targets!=="object")throw new TypeError("P04 visual mix needs the resolved channel targets");
  const primary=requirements.some(row=>row.kind==="base")?requirements.filter(row=>row.kind==="base"):requirements;
  const byId=new Map(primary.map(row=>[idOf(row),row]));
  const records=new Map((frontier.candidateRecords||[]).map(row=>[`${row.providerId}\0${row.candidateId}`,row]));
  const pages=new Set((frontier.queryLedger||[]).filter(row=>row.status==="completed").map(row=>`${row.requirementId}\0${row.providerId}\0${row.pageKey}`));
  const options=new Map([...byId.keys()].map(id=>[id,new Map()]));
  for(const row of frontier.candidateLedger||[]){
    if(row.status!=="completed"||!byId.has(row.requirementId)||!pages.has(`${row.requirementId}\0${row.providerId}\0${row.pageKey}`))continue;
    for(const candidateId of row.candidateIds||[]){
      const candidate=records.get(`${row.providerId}\0${candidateId}`);
      if(!candidate)throw new TypeError(`P04 completed candidate ${candidateId} lacks its record`);
      if(reviewableCandidate(candidate,byId.get(row.requirementId)))options.get(row.requirementId).set(canonicalAssetIdentity(candidate),candidate);
    }
  }
  const order={footage:0,still:1,designed:2,generated:3};
  const rows=[],slotKinds=new Map();
  for(const requirement of primary){
    const id=idOf(requirement),slots=slotsFor(requirement);
    if(!Number.isSafeInteger(slots)||slots<1)throw new TypeError(`P04 requirement ${id} has invalid shot slots`);
    const candidates=[...options.get(id).values()].filter(candidate=>!requiredKind(requirement)||visualKind(candidate)==="footage").sort((a,b)=>order[visualKind(a)]-order[visualKind(b)]||Number(b.relevance?.score||0)-Number(a.relevance?.score||0));
    const kinds=[];
    for(let slot=0;slot<slots;slot++){
      const candidate=candidates[slot],kind=candidate?visualKind(candidate):"held";
      kinds.push(kind);rows.push({visualClass:({footage:"footage",still:"still-motion",designed:"designed",generated:"generated",held:"held"})[kind]});
    }
    slotKinds.set(id,kinds);
  }
  const assessment=assessVisualMix(rows,targets);
  const total=rows.length;
  const shares={...assessment.shares,real:total?(assessment.counts.footage+assessment.counts.stillMotion)/total:0};
  const shortfalls={
    minimumRealVisualShare:Math.max(0,Math.ceil(targets.minimumRealVisualShare*total-1e-9)-assessment.counts.footage-assessment.counts.stillMotion),
    minimumMovingFootageShare:Math.max(0,Math.ceil(targets.minimumMovingFootageShare*total-1e-9)-assessment.counts.footage),
    maximumDesignedShare:Math.max(0,assessment.counts.designedTreatment-Math.floor(targets.maximumDesignedShare*total+1e-9)),
    maximumGeneratedShare:Math.max(0,assessment.counts.generated-Math.floor(targets.maximumGeneratedShare*total+1e-9)),
  };
  return {targets,shares,counts:assessment.counts,total,shortfalls,met:Object.values(shortfalls).every(value=>value===0),slotKinds};
}

export function mixPriority(requirement,snapshot,mix){
  const id=idOf(requirement),kinds=mix.slotKinds.get(id)||[];
  if(snapshot?.requiredKind==="footage"&&snapshot.counts.footage<snapshot.slots)return 3;
  if(mix.shortfalls.minimumMovingFootageShare&&kinds.some(kind=>kind!=="footage"))return 2;
  if(mix.shortfalls.minimumRealVisualShare&&kinds.some(kind=>!["footage","still"].includes(kind)))return 1;
  if((mix.shortfalls.maximumDesignedShare||mix.shortfalls.maximumGeneratedShare)&&kinds.some(kind=>!["footage","still"].includes(kind)))return 1;
  return 0;
}

export function orderMixDrivenStages(stages,requirements,snapshot,mix){
  const byId=new Map(requirements.map(row=>[idOf(row),row]));
  const state=new Map(snapshot.map(row=>[row.requirementId,row]));
  const priority=stage=>Math.max(0,...stage.queries.map(value=>{
    const query=value.queryVariant||value,row=byId.get(query.requirementId),current=state.get(query.requirementId);
    const need=row&&current?mixPriority(row,current,mix):0;
    const requested=value.resolvedRequest?.mediaType||query.filters?.find?.(filter=>filter.name==="mediaType")?.value||query.mediaType;
    return need>0&&["video","open-video"].includes(requested)?need+1:need;
  }));
  return [...stages].sort((a,b)=>a.tier-b.tier||priority(b)-priority(a)||a.page-b.page||a.variantIndex-b.variantIndex||a.providerId.localeCompare(b.providerId));
}

export function orderDemandQueries(requirements, queries, capabilities, config) {
  const reqById = new Map(requirements.map(row => [idOf(row), row]));
  const providers = capabilities?.mediaProviders?.profiles || capabilities?.providers || {};
  const byReq = new Map([...reqById.keys()].map(id => [id, []]));
  for (const [index, value] of queries.entries()) {
    const query = value?.queryVariant || value, requirement = reqById.get(query.requirementId);
    if (!requirement) throw new TypeError("P04 query references unknown requirement");
    const tier = providers[query.providerId]?.tierOrder?.[tierClass(requirement)];
    byReq.get(query.requirementId).push({value, query, index, tier: Number.isSafeInteger(tier) && tier > 0 ? tier : Number.MAX_SAFE_INTEGER});
  }
  const stages = new Map();
  for (const [requirementId, rows] of byReq) {
    const perProvider = new Map();
    for (const row of rows) {
      const count = perProvider.get(row.query.providerId) || 0;
      row.variantIndex = count;
      perProvider.set(row.query.providerId, count + 1);
    }
    for (const row of rows) for (let page = 1; page <= config.maxPagesPerQuery; page++) {
      const key = `${row.tier}\0${row.query.providerId}\0${page}\0${row.variantIndex}`;
      if (!stages.has(key)) stages.set(key, {tier: row.tier, providerId: row.query.providerId, page, variantIndex: row.variantIndex, queries: []});
      stages.get(key).queries.push(row.value);
    }
  }
  return [...stages.values()].sort((a, b) => a.tier - b.tier || a.page - b.page || a.variantIndex - b.variantIndex || a.providerId.localeCompare(b.providerId));
}

export function demandHandoff({requirements, snapshot, frontier, queries, reason, mix = null}) {
  const met = new Set(snapshot.filter(row => row.met).map(row => row.requirementId));
  const stillNeeded = new Set(mix ? requirements.filter(row=>{const state=snapshot.find(item=>item.requirementId===idOf(row));return state&&mixPriority(row,state,mix)>0;}).map(idOf) : []);
  const completed = new Set((frontier.queryLedger || []).filter(row => row.status === "completed").map(row => `${row.requirementId}\0${row.providerId}\0${row.queryVariantId}`));
  const notNeeded = queries.map(value => value?.queryVariant || value).filter(row => met.has(row.requirementId) && !stillNeeded.has(row.requirementId) && !completed.has(`${row.requirementId}\0${row.providerId}\0${row.variantId}`)).map(row => ({requirementId: row.requirementId, providerId: row.providerId, queryVariantId: row.variantId, status: "not-needed", reason: "requirement-met"}));
  for (const row of frontier.queryLedger || []) if (met.has(row.requirementId) && !stillNeeded.has(row.requirementId) && (["deferred", "running"].includes(row.status) || row.status === "completed" && row.nextCursor !== null))
    notNeeded.push({requirementId:row.requirementId,providerId:row.providerId,queryVariantId:row.queryVariantId,pageKey:row.pageKey,status:"not-needed",reason:"requirement-met",priorStatus:row.status});
  const gaps = snapshot.filter(row => !row.met).map(row => ({code: "P04_REQUIREMENT_GAP", requirementId: row.requirementId, need: row.need, have: row.have, reason}));
  if(mix)for(const [target,shortfall] of Object.entries(mix.shortfalls))if(shortfall>0)gaps.push({code:"P04_MIX_GAP",target,shortfall,actual:mix.shares[({minimumRealVisualShare:"real",minimumMovingFootageShare:"footage",maximumDesignedShare:"designed",maximumGeneratedShare:"generated"})[target]]??null,required:mix.targets[target],reason});
  const deferred = (frontier.queryLedger || []).filter(row => (!met.has(row.requirementId)||stillNeeded.has(row.requirementId)) && ["deferred", "running"].includes(row.status));
  return {notNeeded, gaps, deferred, met: met.size, unmet: snapshot.length-met.size,mix};
}

export function readP04DemandMemory(root) { return readChannelMediaMemory(root); }

export function p04DemandArtifact({episodeId,runId,demand}) {
  const expectedMixGaps=demand?.mix?Object.entries(demand.mix.shortfalls).filter(([,value])=>value>0).map(([target])=>target):[];
  const actualMixGaps=demand?.gaps?.filter(row=>row.code==="P04_MIX_GAP").map(row=>row.target)||[];
  if (!nonempty(episodeId) || !nonempty(runId) || !demand || demand.snapshot.length !== demand.met + demand.unmet || demand.gaps.filter(row=>row.code==="P04_REQUIREMENT_GAP").length !== demand.unmet || JSON.stringify(expectedMixGaps.sort())!==JSON.stringify(actualMixGaps.sort()) || !/^sha256:[a-f0-9]{64}$/.test(demand.budgetIdentity||"") || !Number.isFinite(demand.budgetSpentMs) || demand.budgetSpentMs<0 || !Number.isFinite(demand.priorSpentMs) || demand.priorSpentMs<0 || demand.priorSpentMs>demand.budgetSpentMs || !Number.isFinite(demand.budgetRemainingMs) || demand.budgetRemainingMs<0) throw new TypeError("P04 demand handoff is incomplete");
  return {
    schemaVersion:"P04DemandSetV1",episodeId,runId,
    summary:{met:demand.met,unmet:demand.unmet,notNeeded:demand.notNeeded.length,requests:demand.requests,elapsedMs:demand.elapsedMs,budgetSpentMs:demand.budgetSpentMs,priorSpentMs:demand.priorSpentMs,budgetRemainingMs:demand.budgetRemainingMs,budgetIdentity:demand.budgetIdentity},
    requirements:demand.snapshot,gaps:demand.gaps,notNeeded:demand.notNeeded,
    deferred:demand.deferred.map(row=>({requirementId:row.requirementId,providerId:row.providerId,queryVariantId:row.queryVariantId,pageKey:row.pageKey,status:row.status,reason:"deferred-at-handoff"})),
  };
}
