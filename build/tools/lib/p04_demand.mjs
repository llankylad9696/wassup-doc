import fs from "node:fs";
import path from "node:path";
import {readChannelMediaMemory} from "./channel_media_memory.mjs";
import {p03PlannerFields} from "./p_provider_requests.mjs";
import {contentClassFor} from "./sourcing_query_planner.mjs";

const nonempty = value => typeof value === "string" && value.trim().length > 0;
const idOf = row => row?.opportunityId || row?.requirementId || row?.id;
const mediaClass = row => row?.mediaType || row?.requestedMediaType || row?.inventoryQuery?.mediaKind || row?.context?.mediaType || "visual";
const tierClass = row => contentClassFor({...p03PlannerFields(row),...row,visualRole:row?.visualRole||row?.visualPlan?.visualRole});

export function loadP04DemandConfig(root) {
  const config = JSON.parse(fs.readFileSync(path.join(root, "build/config/p04_demand.json"), "utf8"));
  if (config.schemaVersion !== "P04DemandV1" || !(config.defaultAcceptRate > 0 && config.defaultAcceptRate <= 1) || !(config.minimumHistoricalAcceptRate > 0 && config.minimumHistoricalAcceptRate <= 1) || !Number.isSafeInteger(config.spareCandidates) || config.spareCandidates < 0 || !Number.isSafeInteger(config.maxPagesPerQuery) || config.maxPagesPerQuery < 1) throw new TypeError("P04 demand config is malformed");
  return config;
}

export function acceptRateForClass(memory, contentClass, config) {
  if (!nonempty(contentClass)) throw new TypeError("P04 content class is missing");
  const verdicts = new Map();
  for (const row of memory?.decisions || []) {
    const sameClass=row.contentClass===contentClass || contentClass==="visual" && ["image","video","still","open-video","open-photo"].includes(row.contentClass);
    if (!sameClass || !["ACCEPT", "REJECT"].includes(row.verdict)) continue;
    const key = [row.providerId, row.contentClass, row.episodeId, row.itemId].join("\0");
    if (!verdicts.has(key) || row.verdict === "ACCEPT") verdicts.set(key, row.verdict);
  }
  if (!verdicts.size) return {rate: config.defaultAcceptRate, source: "declared-default", accepted: 0, rejected: 0};
  const accepted = [...verdicts.values()].filter(value => value === "ACCEPT").length;
  return {rate: Math.max(config.minimumHistoricalAcceptRate, accepted / verdicts.size), source: "channel-p05-ledger", accepted, rejected: verdicts.size - accepted};
}

export function needForRequirement(requirement, memory, config) {
  const requirementId = idOf(requirement);
  if (!nonempty(requirementId)) throw new TypeError("P04 requirement has no identity");
  const slots = requirement.shotSlots ?? requirement.slotCount ?? requirement.shotCount ?? (Array.isArray(requirement.shots) ? requirement.shots.length : 1);
  if (!Number.isSafeInteger(slots) || slots < 1) throw new TypeError(`P04 requirement ${requirementId} has invalid shot slots`);
  const contentClass = mediaClass(requirement), history = acceptRateForClass(memory, contentClass, config);
  return {requirementId, contentClass, tierClass: tierClass(requirement), slots, need: Math.ceil(slots / history.rate) + config.spareCandidates, acceptRate: history.rate, acceptRateSource: history.source, accepted: history.accepted, rejected: history.rejected};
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
  if (["image", "video", "audio"].includes(requested) && (aliases[actual] || actual) !== requested) return false;
  const tech = candidate.technical || {};
  for (const key of ["bytes", "width", "height", "durationMs"]) if (tech[key] != null && (!Number.isFinite(tech[key]) || tech[key] <= 0)) return false;
  return true;
}

export function demandSnapshot(requirements, frontier, memory, config) {
  const byId = new Map(requirements.map(row => [idOf(row), row]));
  if (byId.size !== requirements.length) throw new TypeError("P04 requirement identities are missing or duplicated");
  const records = new Map((frontier.candidateRecords || []).map(row => [`${row.providerId}\0${row.candidateId}`, row]));
  const completePages=Array.isArray(frontier.queryLedger)?new Set(frontier.queryLedger.filter(row=>row.status==="completed").map(row=>`${row.requirementId}\0${row.providerId}\0${row.pageKey}`)):null;
  const identities = new Map([...byId.keys()].map(id => [id, new Set()]));
  for (const row of frontier.candidateLedger || []) {
    if (row.status !== "completed") continue;
    if (completePages && !completePages.has(`${row.requirementId}\0${row.providerId}\0${row.pageKey}`)) continue;
    const requirement = byId.get(row.requirementId);
    if (!requirement) throw new TypeError(`P04 candidate references unknown requirement ${row.requirementId}`);
    for (const candidateId of row.candidateIds || []) {
      const candidate = records.get(`${row.providerId}\0${candidateId}`);
      if (!candidate) throw new TypeError(`P04 completed candidate ${candidateId} lacks its record`);
      if (reviewableCandidate(candidate, requirement)) identities.get(row.requirementId).add(canonicalAssetIdentity(candidate));
    }
  }
  return requirements.map(row => {
    const need = needForRequirement(row, memory, config), have = identities.get(need.requirementId).size;
    return {...need, have, met: have >= need.need};
  });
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
  return [...stages.values()].sort((a, b) => a.tier - b.tier || a.providerId.localeCompare(b.providerId) || a.page - b.page || a.variantIndex - b.variantIndex);
}

export function demandHandoff({requirements, snapshot, frontier, queries, reason}) {
  const met = new Set(snapshot.filter(row => row.met).map(row => row.requirementId));
  const completed = new Set((frontier.queryLedger || []).filter(row => row.status === "completed").map(row => `${row.requirementId}\0${row.providerId}\0${row.queryVariantId}`));
  const notNeeded = queries.map(value => value?.queryVariant || value).filter(row => met.has(row.requirementId) && !completed.has(`${row.requirementId}\0${row.providerId}\0${row.variantId}`)).map(row => ({requirementId: row.requirementId, providerId: row.providerId, queryVariantId: row.variantId, status: "not-needed", reason: "requirement-met"}));
  for (const row of frontier.queryLedger || []) if (met.has(row.requirementId) && (["deferred", "running"].includes(row.status) || row.status === "completed" && row.nextCursor !== null))
    notNeeded.push({requirementId:row.requirementId,providerId:row.providerId,queryVariantId:row.queryVariantId,pageKey:row.pageKey,status:"not-needed",reason:"requirement-met",priorStatus:row.status});
  const gaps = snapshot.filter(row => !row.met).map(row => ({code: "P04_REQUIREMENT_GAP", requirementId: row.requirementId, need: row.need, have: row.have, reason}));
  const deferred = (frontier.queryLedger || []).filter(row => !met.has(row.requirementId) && ["deferred", "running"].includes(row.status));
  return {notNeeded, gaps, deferred, met: met.size, unmet: gaps.length};
}

export function readP04DemandMemory(root) { return readChannelMediaMemory(root); }

export function p04DemandArtifact({episodeId,runId,demand}) {
  if (!nonempty(episodeId) || !nonempty(runId) || !demand || demand.snapshot.length !== demand.met + demand.unmet || demand.gaps.length !== demand.unmet) throw new TypeError("P04 demand handoff is incomplete");
  return {
    schemaVersion:"P04DemandSetV1",episodeId,runId,
    summary:{met:demand.met,unmet:demand.unmet,notNeeded:demand.notNeeded.length,requests:demand.requests,elapsedMs:demand.elapsedMs},
    requirements:demand.snapshot,gaps:demand.gaps,notNeeded:demand.notNeeded,
    deferred:demand.deferred.map(row=>({requirementId:row.requirementId,providerId:row.providerId,queryVariantId:row.queryVariantId,pageKey:row.pageKey,status:row.status,reason:"deferred-at-handoff"})),
  };
}
