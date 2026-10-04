import crypto from "node:crypto";
import { subjectBboxForShot } from "./lib/adaptive_contract.mjs";
import fs from "node:fs";
import path from "node:path";

const TASK = "p07-base-allocation";
const MODEL = "claude-opus-5-5";
const PROVIDER = "claude-local";
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const text = value => typeof value === "string" && value.trim().length > 0;
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const exactKeys = (value, keys) => isObject(value) && Object.keys(value).every(key => keys.includes(key));
const parseJson = result => {
  if (isObject(result) && typeof result.text === "string") return JSON.parse(result.text);
  if (typeof result === "string") return JSON.parse(result);
  return result;
};

function capabilityMap(snapshot) {
  return new Map((snapshot?.treatments || []).filter(isObject).map(row => [row.id, row]));
}

function opportunityRows(value) {
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.requirements)) return value.requirements;
  throw new TypeError("opportunities must be an array or a VisualRequirementSetV1");
}

function alignmentMap(wordAlignment) {
  if (!Array.isArray(wordAlignment?.words)) throw new TypeError("wordAlignment.words is required");
  const words = new Map();
  for (const word of wordAlignment.words) {
    if (!isObject(word) || !text(word.wordId) || !Number.isFinite(word.startMs) || !Number.isFinite(word.endMs) || word.startMs < 0 || word.endMs <= word.startMs || words.has(word.wordId)) {
      throw new TypeError("wordAlignment contains a missing, invalid, or duplicate word row");
    }
    words.set(word.wordId, word);
  }
  return words;
}

function availableForOpportunity(inventory, opportunity, capabilities) {
  const rows = inventory.usable.filter(row => isObject(row) && row.opportunityId === opportunity.opportunityId);
  const coverage = inventory.qualifiedTreatmentCoverage?.opportunities?.find(item => item.opportunityId === opportunity.opportunityId)?.status === "COVERED";
  return rows.flatMap(row => row.treatmentOptions.filter(id => capabilities.get(id)?.status === "qualified" || (coverage && opportunity.candidateTreatmentIds?.includes(id)))
    .flatMap(treatmentId => {
      const subjectBbox = treatmentId === "camera-dolly-zoom" ? subjectBboxForShot({ ...opportunity, ...row }) : null;
      if (treatmentId === "camera-dolly-zoom" && !subjectBbox) return [];
      return [{candidateId: row.candidateId, treatmentId, ...(subjectBbox ? {subjectBbox} : {})}];
    }));
}

function validateContext(value, context) {
  const errors = [];
  if (!isObject(context) || !isObject(context.inventory) || !Array.isArray(context.inventory.usable)) return {ok: false, errors: ["context.inventory.usable is required"]};
  const ops = (() => { try { return opportunityRows(context.opportunities); } catch { return []; } })();
  const opById = new Map(ops.filter(isObject).map(op => [op.opportunityId, op]));
  const cap = capabilityMap(context.capabilitySnapshot);
  if (context.capabilitySnapshot && context.inventory.capabilitySnapshotHash !== context.capabilitySnapshot.registryHash) errors.push("capability snapshot is stale for current inventory");
  const candidateTreatmentPairs = new Set();
  for (const opportunity of ops) {
    for (const pair of availableForOpportunity(context.inventory, opportunity, cap)) candidateTreatmentPairs.add(`${opportunity.opportunityId}\0${pair.candidateId}\0${pair.treatmentId}`);
  }
  let words;
  try { words = alignmentMap(context.wordAlignment); } catch (error) { errors.push(error.message); words = new Map(); }
  const rows = value?.beats;
  if (!Array.isArray(rows) || !rows.length) return {ok: false, errors: [...errors, "beats must be a non-empty array"]};
  if (!exactKeys(value, ["schemaVersion", "episodeId", "allocationId", "beats", "opusDecisionReceipt"])) errors.push("allocation contains unexpected or missing top-level fields");
  const seenBeats = new Set();
  const selectedOpportunities = new Set();
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i], label = `beats[${i}]`;
    if (!isObject(row)) { errors.push(`${label} must be an object`); continue; }
    if (!exactKeys(row, ["beatId", "wordStartMs", "wordEndMs", "candidateId", "treatmentId", "opportunityIds", "rationale", "fallbackChain", "parameterOptions", "opusDecisionReceipt"])) errors.push(`${label} contains unexpected fields`);
    if (!text(row.beatId) || seenBeats.has(row.beatId)) errors.push(`${label}.beatId is missing or duplicated`);
    seenBeats.add(row.beatId);
    if (!text(row.candidateId) || !text(row.treatmentId)) errors.push(`${label} requires candidateId and treatmentId`);
    if (!Array.isArray(row.opportunityIds) || !row.opportunityIds.length || row.opportunityIds.some(id => !opById.has(id))) errors.push(`${label} has missing or unknown opportunityIds`);
    else {
      for (const id of row.opportunityIds) {
        const op = opById.get(id);
        if (op.beatId !== row.beatId) errors.push(`${label} opportunity ${id} belongs to a different beat`);
        if (!candidateTreatmentPairs.has(`${id}\0${row.candidateId}\0${row.treatmentId}`)) errors.push(`${label} selects a stale or unqualified candidate/treatment pair`);
        selectedOpportunities.add(id);
      }
    }
    if (!Number.isInteger(row.wordStartMs) || !Number.isInteger(row.wordEndMs) || row.wordStartMs < 0 || row.wordEndMs <= row.wordStartMs) errors.push(`${label} word timing is invalid`);
    const rowWordIds = (Array.isArray(row.opportunityIds) ? row.opportunityIds : []).flatMap(id => opById.get(id)?.sourceSpan?.wordIds || opById.get(id)?.wordIds || []);
    if (rowWordIds.length) {
      const aligned = [...new Set(rowWordIds)].map(id => words.get(id));
      if (aligned.some(word => !word)) errors.push(`${label} refers to a word absent from current alignment`);
      else if (row.wordStartMs !== Math.min(...aligned.map(word => word.startMs)) || row.wordEndMs !== Math.max(...aligned.map(word => word.endMs))) errors.push(`${label} timing does not match its aligned word range`);
    }
    if (!text(row.rationale)) errors.push(`${label}.rationale is required`);
    if (!exactKeys(row.opusDecisionReceipt, ["provider", "model", "requestId", "budgetReservationId", "decisionHash"]) || row.opusDecisionReceipt.provider !== PROVIDER || row.opusDecisionReceipt.model !== MODEL || !text(row.opusDecisionReceipt.requestId) || !text(row.opusDecisionReceipt.budgetReservationId) || !/^[a-f0-9]{64}$/.test(row.opusDecisionReceipt.decisionHash || "")) errors.push(`${label} requires its Opus decision and budget receipt`);
    if (!Array.isArray(row.fallbackChain) || row.fallbackChain.some(item => !exactKeys(item, ["treatmentId", "candidateId"]) || !text(item.treatmentId) || !text(item.candidateId) || !row.opportunityIds?.every(id => candidateTreatmentPairs.has(`${id}\0${item.candidateId}\0${item.treatmentId}`)))) errors.push(`${label}.fallbackChain contains a stale or unqualified option`);
    if (!Array.isArray(row.parameterOptions) || row.parameterOptions.some(item => !exactKeys(item, ["name", "value"]) || !text(item.name))) errors.push(`${label}.parameterOptions must be an array of named values`);
  }
  for (const op of ops) {
    const requiredSignature = op.signature === true || Boolean(op.signatureRuleId) || op.kind === "signature" || op.type === "signature" || op.layer === "signature" || (String(op.requiredness || "").toUpperCase() === "MANDATORY" && Boolean(op.ruleId));
    if (requiredSignature && !selectedOpportunities.has(op.opportunityId)) errors.push(`mandatory signature opportunity ${op.opportunityId} is uncovered`);
  }
  if (!/^EP\d{3}$/.test(value?.episodeId || "") || !text(value?.allocationId)) errors.push("episodeId and allocationId are required and episodeId must be valid");
  const receipt = value?.opusDecisionReceipt;
  if (!exactKeys(receipt, ["provider", "model", "requestId", "budgetReservationId", "decisionHash"]) || receipt.provider !== PROVIDER || receipt.model !== MODEL || !text(receipt.requestId) || !text(receipt.budgetReservationId) || !/^[a-f0-9]{64}$/.test(receipt.decisionHash || "")) errors.push("a current Opus decision and budget receipt are mandatory");
  return {ok: errors.length === 0, errors};
}

export function validateStoryboardAllocation(value, context) {
  const result = validateContext(value, context);
  if (!result.ok) return result;
  if (value.schemaVersion !== "StoryboardAllocationV1") return {ok: false, errors: ["schemaVersion must be StoryboardAllocationV1"]};
  return {ok: true, errors: []};
}

function reservation(budget, estimatedUsd) {
  if (!isObject(budget)) throw new TypeError("opusBudget is required");
  if (!Number.isFinite(estimatedUsd) || estimatedUsd < 0) throw new TypeError("opusBudget.estimatedUsd must be non-negative and finite");
  if (typeof budget.reserve === "function") {
    const result = budget.reserve({task: TASK, provider: PROVIDER, model: MODEL, estimatedUsd});
    if (!result || result.ok !== true || !text(result.reservationId)) throw Object.assign(new Error("Opus allocation budget is exhausted"), {code: "QUOTA_EXHAUSTED"});
    return {reservationId: result.reservationId, amountUsd: Number(result.amountUsd ?? estimatedUsd)};
  }
  const remaining = Number(budget.remainingUsd);
  if (!Number.isFinite(remaining) || remaining < estimatedUsd) throw Object.assign(new Error("Opus allocation budget is exhausted"), {code: "QUOTA_EXHAUSTED"});
  return {reservationId: text(budget.reservationId) ? budget.reservationId : `opus-budget-${hash(JSON.stringify(budget)).slice(0, 24)}`, amountUsd: estimatedUsd};
}

export async function allocateBaseAndSignature({inventory, opportunities, wordAlignment, opusClient, opusBudget} = {}) {
  if (!isObject(inventory) || !Array.isArray(inventory.usable)) throw new TypeError("validated inventory.usable is required");
  if (inventory.terminalGap?.length) throw new TypeError("inventory has terminal gaps; allocation is blocked");
  const ops = opportunityRows(opportunities);
  if (ops.some(op => !isObject(op) || !text(op.opportunityId) || !text(op.beatId))) throw new TypeError("opportunities contain missing or malformed IDs");
  const words = alignmentMap(wordAlignment);
  const groups = new Map();
  for (const op of ops) {
    const wordIds = op.sourceSpan?.wordIds || op.wordIds;
    if (!Array.isArray(wordIds) || !wordIds.length || wordIds.some(id => !words.has(id))) throw new TypeError(`opportunity ${op.opportunityId} has stale or missing word timing`);
    const existing = groups.get(op.beatId) || {beatId: op.beatId, opportunityIds: [], wordIds: [], options: new Map()};
    existing.opportunityIds.push(op.opportunityId);
    existing.wordIds.push(...wordIds);
    for (const row of inventory.usable.filter(item => item.opportunityId === op.opportunityId)) {
      for (const treatmentId of row.treatmentOptions || []) {
        const treatment = inventory.capabilitySnapshot?.treatments?.find(item => item.id === treatmentId);
        const coverage = inventory.qualifiedTreatmentCoverage?.opportunities?.find(item => item.opportunityId === op.opportunityId)?.status === "COVERED";
        const qualified = treatment?.status === "qualified" || op.qualifiedTreatmentIds?.includes(treatmentId) || (coverage && op.candidateTreatmentIds?.includes(treatmentId));
        if (qualified) {
          const subjectBbox = treatmentId === "camera-dolly-zoom" ? subjectBboxForShot({ ...op, ...row }) : null;
          if (treatmentId !== "camera-dolly-zoom" || subjectBbox) existing.options.set(`${row.candidateId}\0${treatmentId}`, {candidateId: row.candidateId, treatmentId, ...(subjectBbox ? {subjectBbox} : {})});
        }
      }
    }
    groups.set(op.beatId, existing);
  }
  for (const group of groups.values()) {
    group.wordIds = [...new Set(group.wordIds)];
    const aligned = group.wordIds.map(id => words.get(id));
    group.wordStartMs = Math.min(...aligned.map(word => word.startMs));
    group.wordEndMs = Math.max(...aligned.map(word => word.endMs));
    group.options = [...group.options.values()];
    if (!group.options.length) throw new TypeError(`beat ${group.beatId} has no qualified enumerated candidate/treatment option`);
  }
  if (!groups.size) throw new TypeError("no beat opportunities to allocate");
  if (typeof opusClient !== "function" && typeof opusClient?.complete !== "function") throw new TypeError("opusClient must be callable or provide complete(request)");
  const estimatedUsd = Number(opusBudget?.estimatedUsd ?? 0.25);
  const budgetReceipt = reservation(opusBudget, estimatedUsd);
  const requestId = `p07-${hash(JSON.stringify({inventory: inventory.candidateHash, opportunities: ops.map(op => op.opportunityId), words: wordAlignment.words.map(word => [word.wordId, word.startMs, word.endMs])})).slice(0, 24)}`;
  const compactOptions = [...groups.values()].map(group => ({beatId: group.beatId, opportunityIds: group.opportunityIds, wordStartMs: group.wordStartMs, wordEndMs: group.wordEndMs, wordIds: group.wordIds, options: group.options}));
  const systemText = [
    "Allocate every beat from the supplied enumerated candidate and qualified treatment options.",
    "Return strict JSON only: {\"beats\":[{\"beatId\",\"candidateId\",\"treatmentId\",\"opportunityIds\",\"rationale\",\"fallbackChain\",\"parameterOptions\"}]}.",
    "Cover every mandatory signature opportunity. Never invent IDs or timing. fallbackChain entries use candidateId and treatmentId. parameterOptions is an array of {name,value}.",
  ].join("\n");
  const userText = JSON.stringify({episodeId:opportunities?.episodeId||inventory.episodeId||wordAlignment.episodeId,inventoryHash:inventory.candidateHash||null,opportunities:ops,alignment:wordAlignment,options:compactOptions});
  let response;
  try {
    const call = typeof opusClient === "function" ? opusClient : opusClient.complete.bind(opusClient);
    const request={task:TASK,provider:PROVIDER,model:MODEL,systemText,userText,jsonMode:true,requestedOutputTokens:4000,reasoningEffort:"high",budgetReservation:{...budgetReceipt,estimatedUsd}};
    if(typeof opusClient==="function")request.requestId=requestId;
    response = await call(request);
  } catch (error) {
    throw Object.assign(new Error(`Opus allocation unavailable; P07a paused: ${error.message}`), {code: "AUTH_UNAVAILABLE", action: "PAUSE_CHECKPOINT"});
  }
  if ((response?.transportStatus && response.transportStatus !== "complete") || response?.errorClass || response?.error) throw Object.assign(new Error("Opus allocation transport failed; P07a paused"), {code: response.errorClass || "AUTH_UNAVAILABLE", action: "PAUSE_CHECKPOINT"});
  const provider = response?.provider || response?.authoredBy?.provider;
  const model = response?.model || response?.authoredBy?.model;
  if (provider !== PROVIDER || model !== MODEL) throw new TypeError("allocation response did not come from the configured production Opus route");
  const responseRequestId=response.requestId||response.authoredBy?.requestId;
  if(!text(responseRequestId))throw new TypeError("allocation response is missing its authentic request identity");
  let decision;
  try { decision = parseJson(response); } catch { throw new TypeError("Opus allocation response is not valid JSON"); }
  if (!Array.isArray(decision?.beats)) throw new TypeError("Opus allocation response has no beats array");
  const byBeat = new Map(compactOptions.map(group => [group.beatId, group]));
  const beats = decision.beats.map(row => {
    const group = byBeat.get(row.beatId);
    if (!group) throw new TypeError(`Opus returned unknown beat ID ${row.beatId}`);
    const selectedOption = group.options.find(option => option.candidateId === row.candidateId && option.treatmentId === row.treatmentId);
    const parameterOptions = Array.isArray(row.parameterOptions) ? [...row.parameterOptions] : [];
    if (row.treatmentId === "camera-dolly-zoom") {
      parameterOptions.splice(0, parameterOptions.length, ...parameterOptions.filter(option => option?.name !== "target"));
      parameterOptions.push({name: "target", value: selectedOption.subjectBbox});
    }
    const beatReceipt = {provider, model, requestId: responseRequestId,
      budgetReservationId: budgetReceipt.reservationId, decisionHash: hash(JSON.stringify(row))};
    return {beatId: row.beatId, wordStartMs: group.wordStartMs, wordEndMs: group.wordEndMs, candidateId: row.candidateId,
      treatmentId: row.treatmentId, opportunityIds: row.opportunityIds, rationale: row.rationale, fallbackChain: row.fallbackChain || [], parameterOptions, opusDecisionReceipt: beatReceipt};
  });
  const allocation = {schemaVersion: "StoryboardAllocationV1", episodeId: opportunities?.episodeId || inventory.episodeId || wordAlignment.episodeId,
    allocationId: `alloc-v1-${requestId.slice(4)}`, beats,
    opusDecisionReceipt: {provider, model, requestId: responseRequestId,
      budgetReservationId: budgetReceipt.reservationId, decisionHash: hash(JSON.stringify(decision))}};
  const checked = validateStoryboardAllocation(allocation, {inventory, opportunities, wordAlignment, capabilitySnapshot: inventory.capabilitySnapshot});
  if (!checked.ok) throw new TypeError(`Opus allocation rejected: ${checked.errors.join("; ")}`);
  return allocation;
}
