import crypto from "node:crypto";
import { subjectBboxForShot } from "./lib/adaptive_contract.mjs";
import fs from "node:fs";
import path from "node:path";
import {parsePModelJson} from "./lib/p_model_json.mjs";
import {beatShortlist,engineFallbackChain,validateTreatmentRanking} from "./lib/treatment_ranking.mjs";
import {opportunityUnitKey} from "./lib/shot_units.mjs";
import {reuseValueHash} from "./lib/reuse_identity.mjs";
import {stillDerivationReady, groundingReady} from "./lib/p_still_derivations.mjs";
import {validateAllocationFitsRhythm} from "./lib/edit_rhythm.mjs";
import {scoreTreatmentIntentFit,validateIntentSelection} from "./lib/treatment_editorial_intents.mjs";

export function projectBaseAllocationInputs({inventory,opportunities,wordAlignment,treatmentRanking=null,candidates=[],checks=[],catalogTreatmentChoices={},catalogTreatmentDrops={},catalogRegistryHash=null,catalogSearchEvidence=[]}) {
  const ids=new Set(opportunities.map(row=>row.opportunityId));
  const wordIds=new Set(opportunities.flatMap(row=>row.sourceSpan?.wordIds||row.wordIds||[]));
  const words=wordAlignment.words.filter(row=>wordIds.has(row.wordId));
  const usable=inventory.usable.filter(row=>ids.has(row.opportunityId));
  const candidateIds=new Set(usable.map(row=>row.candidateId));
  const projectedCandidates=candidates.filter(row=>candidateIds.has(row.candidateId));
  const projectedChecks=checks.filter(row=>ids.has(row.requirementId)&&candidateIds.has(row.candidateId));
  const projectedInventory={episodeId:inventory.episodeId,usable,candidateHash:reuseValueHash({usable,candidates:projectedCandidates,checks:projectedChecks}),capabilitySnapshot:inventory.capabilitySnapshot,capabilitySnapshotHash:inventory.capabilitySnapshotHash,terminalGap:inventory.terminalGap||[],qualifiedTreatmentCoverage:{opportunities:(inventory.qualifiedTreatmentCoverage?.opportunities||[]).filter(row=>ids.has(row.opportunityId))}};
  const chapters=(wordAlignment.chapters||[]).filter(ch=>words.some(word=>word.startMs<ch.endMs&&word.endMs>ch.startMs));
  const alignment={episodeId:wordAlignment.episodeId,words,chapters};
  const ranking=treatmentRanking?{rows:treatmentRanking.rows.filter(row=>ids.has(row.opportunityId)),shortlistSize:treatmentRanking.shortlistSize,fallbackDepth:treatmentRanking.fallbackDepth,policyHash:treatmentRanking.policyHash,profileHash:treatmentRanking.profileHash,catalogHash:treatmentRanking.catalogHash}:null;
  const projectChoices=source=>Object.fromEntries(Object.entries(source||{}).filter(([id])=>ids.has(id)));
  return {inventory:projectedInventory,opportunities,wordAlignment:alignment,ranking,candidates:projectedCandidates,checks:projectedChecks,
    catalogTreatmentChoices:projectChoices(catalogTreatmentChoices),catalogTreatmentDrops:projectChoices(catalogTreatmentDrops),catalogRegistryHash,catalogSearchEvidence};
}
import {VARIETY_PROMPT_TEXT,evaluateStoryboardVariety,varietyPromptContext,varietyRepairText,sectionOf} from "./lib/storyboard_variety.mjs";
import {HOLD_PROMPT_TEXT} from "./lib/editorial_shots.mjs";
import {loadTreatmentRegistry} from "./lib/treatment_registry.mjs";
import {fillRequiredEnumParams} from "./lib/treatment_params.mjs";
import {engineOfferBlockers} from "./lib/p10_param_binders.mjs";
import {rankCatalogForBeat} from "./lib/hyperframes_catalog.mjs";
import {catalogPolicyForRoot} from "./lib/catalog_treatments.mjs";
import {skillSections} from "./lib/official_skill_sections.mjs";

// UPSTREAM-DOCS: https://hyperframes.heygen.com/developers/catalog-search and https://hyperframes.heygen.com/packages/cli — P07 orders current qualified items by the pinned CLI query rank.

let registryById=null;
export function fillRequiredEnumParameters(treatmentId,parameterOptions,{registry=null}={}){
  if(!registryById||registry){const rows=(registry||loadTreatmentRegistry()).treatments||[];registryById=new Map(rows.map(row=>[row.id,row]));}
  return fillRequiredEnumParams(registryById.get(treatmentId),parameterOptions);
}
// P07 offers only treatments whose required params the engine can bind at P10 for this candidate (lib/p10_param_binders.mjs): an
// option P10 can never render is not an editorial choice (2026-10-18 rehearsal: 110 of 279 picks degraded to the safety net).
function engineBindable(treatmentId,row,opportunity,derivations={ready:stillDerivationReady().ready,groundingReady:groundingReady()}){
  if(!registryById){const rows=loadTreatmentRegistry().treatments||[];registryById=new Map(rows.map(item=>[item.id,item]));}
  return engineOfferBlockers({treatment:registryById.get(treatmentId),candidateKind:row.kind,opportunities:[opportunity],derivations}).length===0;
}

const TASK = "p07-base-allocation";
const MODEL = "claude-opus-5-5";
const PROVIDER = "claude-local";
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const text = value => typeof value === "string" && value.trim().length > 0;
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const exactKeys = (value, keys) => isObject(value) && Object.keys(value).every(key => keys.includes(key));
function validDecisionReceipt(value,taskName){if(!isObject(value))return false;const evidence=value.routeEvidence;if(!evidence)return exactKeys(value,["provider","model","requestId","budgetReservationId","decisionHash"])&&value.provider===PROVIDER&&value.model===MODEL&&text(value.requestId)&&text(value.budgetReservationId)&&/^[a-f0-9]{64}$/.test(value.decisionHash||"");const pair=`${evidence.provider}/${evidence.selectedModel}`;return exactKeys(value,["provider","model","requestId","budgetReservationId","routeEvidence","decisionHash"])&&value.provider===evidence.provider&&value.model===evidence.selectedModel&&value.requestId===evidence.requestId&&value.budgetReservationId===evidence.budgetReservationId&&evidence.taskName===taskName&&evidence.stageId==="P07"&&["claude-local/claude-opus-5-5","codex-subscription/gpt-6-astra","codex-subscription/gpt-6-sol"].includes(pair)&&text(evidence.sessionId)&&text(evidence.requestId)&&evidence.sessionId!==evidence.requestId&&/^sha256:[a-f0-9]{64}$/.test(evidence.policyHash||"")&&/^sha256:[a-f0-9]{64}$/.test(evidence.executionHash||"")&&/^[a-f0-9]{64}$/.test(value.decisionHash||"");}
const parseJson = result => {
  if (isObject(result) && typeof result.text === "string"||typeof result === "string") return parsePModelJson(result,{taskName:TASK}).value;
  return result;
};
// W583: a transport-class failure of the editorial bridge (timeout, reset, rate limit) surfaces as TRANSPORT_FAILURE with no
// PAUSE action, so classifyPFailure backs off and retries; every other call failure keeps its code and pauses as before.
const TRANSPORT_CLASS=/^(TRANSPORT_FAILURE|RATE_LIMIT|rate-limit|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EPIPE|claude-timeout|transport-failure)$/i;
export const isTransportClass=error=>[error?.code,error?.errorClass,error?.cause?.code].some(value=>typeof value==="string"&&TRANSPORT_CLASS.test(value));
export const editorialCallError=(message,error)=>isTransportClass(error)?Object.assign(new Error(message),{code:"TRANSPORT_FAILURE",cause:error,...(error?.nextEligibleAt?{nextEligibleAt:error.nextEligibleAt}:{})}):Object.assign(new Error(message),{code:error?.code||error?.errorClass||"AUTH_UNAVAILABLE",cause:error,action:error?.action||"PAUSE_CHECKPOINT"});
// W583: an unusable editorial answer (bad JSON, unknown ID, failed validation) is a typed fault of that part: one repair re-ask
// carrying the errors, then a QA_BLOCK naming the part. Route and input defects stay TypeErrors.
export const modelOutputFault=(message,errors=[message])=>Object.assign(new Error(message),{code:"QA_BLOCK",modelOutputFault:true,errors});
export const partRepairBlock=(what,partId,errors)=>Object.assign(new Error(`P07 ${what} rejected after one repair (part ${partId??"episode"}): ${errors.join("; ")}`),{code:"QA_BLOCK",partId:partId??null,errors});
const boundedErrors=errors=>errors.slice(0,20).map(error=>String(error).slice(0,500));
export const VALIDATION_REPAIR_TEXT="Your previous answer was rejected by the engine validator. Return a corrected complete answer in the same strict JSON shape that uses only the supplied beat IDs, opportunity IDs and enumerated options and fixes every listed error.";
export const REVIEW_REPAIR_TEXT="The independent reviewer rejected your previous answer for this part. Return a corrected complete answer in the same strict JSON shape, using only the supplied enumerated options, that resolves every listed finding.";
export const previousBeatsOf=allocation=>allocation.beats.map(({beatId,wordStartMs,candidateId,treatmentId,opportunityIds,parameterOptions,rationale})=>({beatId,wordStartMs,candidateId,treatmentId,opportunityIds,parameterOptions,rationale}));

function capabilityMap(snapshot) {
  return new Map((snapshot?.treatments || []).filter(isObject).map(row => [row.id, row]));
}

function opportunityRows(value) {
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.requirements)) return value.requirements;
  throw new TypeError("opportunities must be an array or a VisualRequirementSetV1");
}

/** Records whether the engine-bindable options for folded essential rules survive P07 selection. */
export function foldedRuleOutcomes({beats = [], requirements, options = []} = {}) {
  const ops = opportunityRows(requirements);
  if (!Array.isArray(beats) || !Array.isArray(options)) throw new TypeError("beats and options must be arrays");
  const rules = new Map();
  for (const op of ops) {
    for (const rule of op.foldedRules || []) {
      if (rule.requiredness !== "essential") continue;
      if (!text(rule.ruleId) || !Number.isInteger(rule.minCount) || !Array.isArray(rule.treatmentIds)) throw new TypeError("folded essential rule is malformed");
      const state = rules.get(rule.ruleId) || {ruleId: rule.ruleId, minCount: 0, shots: new Map()};
      state.minCount = Math.max(state.minCount, rule.minCount);
      const shotKey = opportunityUnitKey(op);
      const offered = options.find(group => group.opportunityIds?.includes(op.opportunityId));
      const selected = beats.find(beat => beat.opportunityIds?.includes(op.opportunityId));
      const shot = state.shots.get(shotKey) || {eligible: false, used: false};
      shot.eligible ||= Boolean(offered?.options?.some(option => rule.treatmentIds.includes(option.treatmentId)));
      shot.used ||= Boolean(selected && rule.treatmentIds.includes(selected.treatmentId));
      state.shots.set(shotKey, shot);
      rules.set(rule.ruleId, state);
    }
  }
  return [...rules.values()].map(rule => {
    const shots = [...rule.shots.values()], eligible = shots.filter(shot => shot.eligible).length;
    const needed = Math.min(rule.minCount, eligible), used = shots.filter(shot => shot.eligible && shot.used).length;
    return {ruleId: rule.ruleId, eligible, needed, used, status: eligible === 0 ? "unavailable-no-verified-pair" : used >= needed ? "met" : "short"};
  }).sort((a, b) => a.ruleId.localeCompare(b.ruleId));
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

// One definition for the allocator and the validator (they drifted: the allocator also accepted op.qualifiedTreatmentIds, so every
// engine-computed fallbackChain "differed from the engine ranking" in validation, 2026-10-17 rehearsal).
function treatmentQualifiedFor({treatment, opportunity, coverage, treatmentId}) {
  return treatment?.status === "qualified" || Boolean(opportunity.qualifiedTreatmentIds?.includes(treatmentId)) || Boolean(coverage && opportunity.candidateTreatmentIds?.includes(treatmentId));
}
const catalogChoiceRows = (choices, opportunityId) => Array.isArray(choices?.[opportunityId]) ? choices[opportunityId] : [];
const isCatalogTreatmentId = value => typeof value === "string" && value.startsWith("catalog:");
const isRetiredCardTreatment = value => ["evidence-card", "text-card"].includes(String(value || "").trim().toLowerCase());
const isStillMediaType = value => /^(?:image|still|photo|document|archival-image|archival-still)$/.test(String(value || "").trim().toLowerCase());
const isStillCandidate = row => isStillMediaType(row?.mediaType) || isStillMediaType(row?.kind) || isStillMediaType(row?.assetClass);
const isRegisteredImageTreatment = treatmentId => {
  if (!registryById) { const rows=loadTreatmentRegistry().treatments||[]; registryById=new Map(rows.map(item=>[item.id,item])); }
  return (registryById.get(treatmentId)?.assetClasses||[]).some(value=>/^(?:image|still|photo|archival-image|archival-still)$/i.test(String(value||"").trim()));
};
const isCatalogImageTreatment = choice => (choice?.assetClasses || choice?.catalogTreatment?.assetClasses || [])
  .some(value => /^(?:image|still|photo|archival-image|archival-still)$/i.test(String(value || "").trim()));
function availableForOpportunity(inventory, opportunity, capabilities, catalogTreatmentChoices = {}) {
  const rows = inventory.usable.filter(row => isObject(row) && row.opportunityId === opportunity.opportunityId);
  const coverage = inventory.qualifiedTreatmentCoverage?.opportunities?.find(item => item.opportunityId === opportunity.opportunityId)?.status === "COVERED";
  const engineOptions = rows.flatMap(row => row.treatmentOptions.filter(id => !isRetiredCardTreatment(id) && (!isStillCandidate(row) || isRegisteredImageTreatment(id)) && treatmentQualifiedFor({treatment: capabilities.get(id), opportunity, coverage, treatmentId: id}) && engineBindable(id, row, opportunity))
    .flatMap(treatmentId => {
      const subjectBbox = treatmentId === "camera-dolly-zoom" ? subjectBboxForShot({ ...opportunity, ...row }) : null;
      if (treatmentId === "camera-dolly-zoom" && !subjectBbox) return [];
      return [{candidateId: row.candidateId, treatmentId, ...(subjectBbox ? {subjectBbox} : {})}];
    }));
  const catalogOptions = rows.flatMap(row => catalogChoiceRows(catalogTreatmentChoices, opportunity.opportunityId)
    .filter(choice => !isRetiredCardTreatment(choice.treatmentId) && (!isStillCandidate(row) || isCatalogImageTreatment(choice)))
    .map(choice => ({candidateId: row.candidateId, treatmentId: choice.treatmentId, catalogItemId: choice.catalogItemId})));
  return [...engineOptions, ...catalogOptions];
}

function normalizedFact(row, fallbackName = "") {
  if (!isObject(row)) return null;
  const sourceId = row.sourceId || row.source_id || row.source?.sourceId || row.source?.id || row.sourceRef?.sourceId || row.evidence?.sourceId || null;
  const name = row.slot || row.name || row.key || row.field || row.factId || row.fact_id || fallbackName;
  let value = own(row, "value") ? row.value : own(row, "text") ? row.text : own(row, "amount") ? row.amount : undefined;
  if (value === undefined && own(row, "date")) value = row.date;
  if (value === undefined && own(row, "entity")) value = row.entity;
  return text(String(name || "")) && text(String(sourceId || "")) && value !== undefined ? {name: String(name), sourceId: String(sourceId), value} : null;
}

function sourceBoundFactsFor(beat) {
  const facts = [];
  for (const key of ["sourceBoundFacts", "source_bound_facts", "boundFacts", "sourceFacts", "claims", "facts"]) {
    const source = beat?.[key];
    if (Array.isArray(source)) for (const row of source) { const fact = normalizedFact(row); if (fact) facts.push(fact); }
    else if (isObject(source)) for (const [name, row] of Object.entries(source)) { const fact = normalizedFact(row, name); if (fact) facts.push(fact); }
  }
  return facts;
}

function catalogSlotName(treatment, slot, index) {
  const canonical = treatment?.slotNames?.[String(index)];
  if (canonical) return canonical;
  return String(slot?.name || slot?.id || slot?.key || slot?.field || slot?.type || `slot-${index + 1}`).replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-|-$/g, "") || `slot-${index + 1}`;
}

/** A required visible catalog slot is offered only when its value has current source-bound provenance. */
export function bindCatalogTreatmentSlots(treatment, beat = {}) {
  const facts = sourceBoundFactsFor(beat), bindings = {}, sources = {};
  for (const [index, slot] of (treatment?.slots || []).entries()) {
    if (slot?.visible === false || slot?.isVisible === false || slot?.visibility === "hidden") continue;
    const name = catalogSlotName(treatment, slot, index), schema = treatment?.paramsSchema?.properties?.[name];
    if (!schema || !(treatment?.paramsSchema?.required || []).includes(name)) continue;
    const aliases = new Set([name, slot?.name, slot?.id, slot?.key, slot?.field, slot?.label].filter(value => typeof value === "string").map(value => value.toLowerCase()));
    const fact = facts.find(row => aliases.has(row.name.toLowerCase()));
    if (!fact) return {valid: false, bindings, sources, errors: [`required catalog slot ${name} has no source-bound fact on beat ${beat.beatId || beat.opportunityId || "unknown"}`]};
    let value = fact.value;
    if (schema.type === "number" && typeof value !== "number") {
      if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) value = Number(value);
      else return {valid: false, bindings, sources, errors: [`required catalog slot ${name} is not a source-bound number`]};
    }
    if (schema.type === "string" && typeof value !== "string") return {valid: false, bindings, sources, errors: [`required catalog slot ${name} is not source-bound text`]};
    bindings[name] = value;
    sources[name] = fact.sourceId;
  }
  return {valid: true, bindings, sources, errors: []};
}

export function catalogHistoryCapReason(treatment, beat, history = {}) {
  const id = treatment.catalogItemId || treatment.catalogItem?.id;
  const caps = treatment.variationCaps || {};
  const itemCount = Number(history.itemCounts?.[id] ?? history.itemCounts?.[treatment.id] ?? 0);
  const sectionId = beat.sectionId || beat.sectionName || beat.section || null;
  const sectionCount = Number(history.sectionCounts?.[sectionId]?.[id] ?? 0);
  if (Number.isInteger(caps.maxPerEpisode) && itemCount >= caps.maxPerEpisode) return `catalog item reached maxPerEpisode (${caps.maxPerEpisode})`;
  if (Number.isInteger(caps.maxPerSection) && sectionCount >= caps.maxPerSection) return `catalog item reached maxPerSection (${caps.maxPerSection}) in ${sectionId || "this section"}`;
  const previous = history.previousItemIds || [];
  let consecutive = 0;
  for (let index = previous.length - 1; index >= 0 && previous[index] === id; index--) consecutive++;
  if (consecutive >= Number(caps.maxConsecutive || 1)) return `catalog item reached maxConsecutive (${caps.maxConsecutive || 1})`;
  const currentSec = Number(beat.startSec ?? beat.wordStartMs / 1000);
  const lastUse = Number(history.lastUseSecByItem?.[id]);
  if (Number.isFinite(currentSec) && Number.isFinite(lastUse) && currentSec - lastUse < Number(caps.minSpacingSec || 0)) return `catalog item is inside minSpacingSec (${caps.minSpacingSec})`;
  const totalUnits = Number(history.totalUnits);
  if (totalUnits > 1 && itemCount > 0 && (itemCount + 1) / totalUnits > Number(caps.maxEpisodeShare || 1)) return `catalog item reached maxEpisodeShare (${caps.maxEpisodeShare})`;
  return null;
}

export function catalogHistoryFromRows(rows = [], catalogTreatments = []) {
  const itemCounts = {}, familyCounts = {}, sectionCounts = {}, lastUseSecByItem = {}, previousItemIds = [];
  const treatmentById = new Map(catalogTreatments.map(row => [row.id, row]));
  const ordered = [...rows].filter(row => typeof row?.treatmentId === "string").sort((a, b) => Number(a.wordStartMs || 0) - Number(b.wordStartMs || 0));
  for (const row of ordered) {
    if (!isCatalogTreatmentId(row.treatmentId)) { previousItemIds.push(null); continue; }
    const treatment = treatmentById.get(row.treatmentId), id = treatment?.catalogItemId || row.treatmentId.slice("catalog:".length), family = treatment?.family || row.catalogFamily || row.family || "";
    itemCounts[id] = (itemCounts[id] || 0) + 1;
    if (family) familyCounts[family] = (familyCounts[family] || 0) + 1;
    const section = row.sectionId || "";
    if (section) { sectionCounts[section] ||= {}; sectionCounts[section][id] = (sectionCounts[section][id] || 0) + 1; }
    if (Number.isFinite(Number(row.wordStartMs))) lastUseSecByItem[id] = Number(row.wordStartMs) / 1000;
    previousItemIds.push(id);
  }
  return {itemCounts, familyCounts, sectionCounts, lastUseSecByItem, previousItemIds: previousItemIds.slice(-8), totalUnits: rows.length};
}

/** Rank current qualified catalog treatments for one beat, enforce history caps, and drop unbindable slots with a reason. */
export function rankCatalogTreatmentsForBeat({root = process.cwd(), beat = {}, catalogTreatments = [], profile = null, history = {}, topK = 24, searchCatalogFn} = {}) {
  const limit = Math.max(0, Math.min(24, Number.isInteger(topK) ? topK : 24));
  const rows = (catalogTreatments || []).filter(row => row?.kind === "catalog-generic" && row?.catalogItem?.id);
  if (!rows.length || !limit) return {items: [], dropped: [], searchEvidence: []};
  const policy = catalogPolicyForRoot({root, profile});
  const byItemId = new Map(rows.map(row => [String(row.catalogItem.id).toLowerCase(), row]));
  const intent = [beat.visualIntent, beat.visual_intent, beat.cue, beat.assetClass, beat.asset_class]
    .flatMap(value => Array.isArray(value) ? value : [value]).filter(value => typeof value === "string" && value.trim());
  const scoringBeat = {...beat, cue: [...new Set([...(typeof beat.cue === "string" ? [beat.cue] : []), ...intent])].join(" ")};
  const ranking = rankCatalogForBeat({items: rows.map(row => row.catalogItem)}, {root,profile: {catalogPolicy: policy}, beat: scoringBeat, history,...(searchCatalogFn?{searchCatalogFn}:{})});
  const items = [], dropped = [];
  const top = ranking.filter(row => row.allowed && byItemId.has(String(row.id).toLowerCase())).slice(0, limit);
  for (const ranked of top) {
    const treatment = byItemId.get(String(ranked.id).toLowerCase());
    if (!treatment) continue;
    const capReason = catalogHistoryCapReason(treatment, beat, history);
    if (capReason) { dropped.push({treatmentId: treatment.id, catalogItemId: treatment.catalogItemId, code: "CATALOG_HISTORY_CAP", reason: capReason}); continue; }
    const bound = bindCatalogTreatmentSlots(treatment, beat);
    if (!bound.valid) { dropped.push({treatmentId: treatment.id, catalogItemId: treatment.catalogItemId, code: "CATALOG_SLOT_BINDING_FAILED", reason: bound.errors.join("; ")}); continue; }
    items.push({treatmentId: treatment.id, catalogItemId: treatment.catalogItemId, family: treatment.family, rank: items.length + 1, rankScore: ranked.rankScore, rankSource: ranked.rankSource,
      ...(ranked.catalogCliRank?{catalogCliRank:ranked.catalogCliRank}:{}),
      whenToUse: treatment.description || treatment.title || treatment.id, slots: structuredClone(treatment.slots || []), assetClasses: [...(treatment.assetClasses || [])], variationCaps: {...(treatment.variationCaps || {})},
      slotBindings: bound.bindings, slotBindingSources: bound.sources});
    if (items.length >= limit) break;
  }
  return {items, dropped, searchEvidence: ranking.searchEvidence || []};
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
    for (const pair of availableForOpportunity(context.inventory, opportunity, cap, context.catalogTreatmentChoices)) candidateTreatmentPairs.add(`${opportunity.opportunityId}\0${pair.candidateId}\0${pair.treatmentId}`);
  }
  const ranking = context.treatmentRanking || null;
  if (ranking) { const rankingCheck = validateTreatmentRanking(ranking); if (!rankingCheck.ok) errors.push(...rankingCheck.errors.map(issue => `treatment ranking: ${issue}`)); }
  const beatOptions = ids => [...new Set([...candidateTreatmentPairs].map(key => key.split("\0")).filter(([opportunityId]) => ids.includes(opportunityId)).map(([, candidateId, treatmentId]) => `${candidateId}\0${treatmentId}`))].filter(key => ids.every(id => candidateTreatmentPairs.has(`${id}\0${key}`))).map(key => {const [candidateId,treatmentId]=key.split("\0");return {candidateId,treatmentId};});
  let words;
  try { words = alignmentMap(context.wordAlignment); } catch (error) { errors.push(error.message); words = new Map(); }
  const rows = value?.beats;
  if (!Array.isArray(rows) || !rows.length) return {ok: false, errors: [...errors, "beats must be a non-empty array"]};
  if (!exactKeys(value, ["schemaVersion", "episodeId", "allocationId", "beats", "opusDecisionReceipt", "foldedRuleOutcomes"]) || !["schemaVersion", "episodeId", "allocationId", "beats", "opusDecisionReceipt"].every(key => own(value, key))) errors.push("allocation contains unexpected or missing top-level fields");
  const seenBeats = new Set();
  const selectedOpportunities = new Set();
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i], label = `beats[${i}]`;
    if (!isObject(row)) { errors.push(`${label} must be an object`); continue; }
    if (!exactKeys(row, ["beatId", "wordStartMs", "wordEndMs", "candidateId", "treatmentId", "opportunityIds", "rationale", "fallbackChain", "parameterOptions", "opusDecisionReceipt"])) errors.push(`${label} contains unexpected fields`);
    const unitKey = `${row.beatId}\u0000${row.wordStartMs}`;
    if (!text(row.beatId) || seenBeats.has(unitKey)) errors.push(`${label}.beatId is missing or duplicated`);
    seenBeats.add(unitKey);
    if (!text(row.candidateId) || !text(row.treatmentId)) errors.push(`${label} requires candidateId and treatmentId`);
    if (!Array.isArray(row.opportunityIds) || !row.opportunityIds.length || row.opportunityIds.some(id => !opById.has(id))) errors.push(`${label} has missing or unknown opportunityIds`);
    else {
      for (const id of row.opportunityIds) {
        const op = opById.get(id);
        if (op.beatId !== row.beatId) errors.push(`${label} opportunity ${id} belongs to a different beat`);
        if (!candidateTreatmentPairs.has(`${id}\0${row.candidateId}\0${row.treatmentId}`)) errors.push(`${label} selects a stale or unqualified candidate/treatment pair`);
        selectedOpportunities.add(id);
      }
      if (new Set(row.opportunityIds.map(id => opportunityUnitKey(opById.get(id)))).size > 1) errors.push(`${label} merges opportunities of different shots`);
    }
    if (!Number.isInteger(row.wordStartMs) || !Number.isInteger(row.wordEndMs) || row.wordStartMs < 0 || row.wordEndMs <= row.wordStartMs) errors.push(`${label} word timing is invalid`);
    const rowWordIds = (Array.isArray(row.opportunityIds) ? row.opportunityIds : []).flatMap(id => opById.get(id)?.sourceSpan?.wordIds || opById.get(id)?.wordIds || []);
    if (rowWordIds.length) {
      const aligned = [...new Set(rowWordIds)].map(id => words.get(id));
      if (aligned.some(word => !word)) errors.push(`${label} refers to a word absent from current alignment`);
      else {
        const sortedAligned = [...aligned].sort((a,b)=>a.startMs-b.startMs||a.endMs-b.endMs);
        const opportunityKey = JSON.stringify([...new Set(row.opportunityIds)].sort());
        const splitRows = rows.filter(other=>isObject(other)&&other.beatId===row.beatId&&Array.isArray(other.opportunityIds)&&JSON.stringify([...new Set(other.opportunityIds)].sort())===opportunityKey);
        if(splitRows.length===1){
          if(row.wordStartMs!==sortedAligned[0].startMs||row.wordEndMs!==sortedAligned.at(-1).endMs)errors.push(`${label} timing does not match its aligned word range`);
        }else{
          const ordered=[...splitRows].sort((a,b)=>a.wordStartMs-b.wordStartMs||a.wordEndMs-b.wordEndMs);
          if(row===ordered[0]){
            let cursor=sortedAligned[0].startMs,covered=0,valid=true;
            for(const subrow of ordered){
              const subWords=sortedAligned.filter(word=>word.startMs>=subrow.wordStartMs&&word.endMs<=subrow.wordEndMs);
              if(!subWords.length||(subrow===ordered[0]?subrow.wordStartMs!==cursor:subrow.wordStartMs<cursor)||subWords[0].startMs!==subrow.wordStartMs||subWords.at(-1).endMs!==subrow.wordEndMs){valid=false;break;}
              covered+=subWords.length;cursor=subrow.wordEndMs;
            }
            if(!valid||covered!==sortedAligned.length||cursor!==sortedAligned.at(-1).endMs)errors.push(`${label} timing does not match its split aligned word ranges or complete coverage`);
          }
        }
      }
    }
    if (!text(row.rationale)) errors.push(`${label}.rationale is required`);
    if (!validDecisionReceipt(row.opusDecisionReceipt,"p07-base-allocation")) errors.push(`${label} requires its policy-validated editorial decision and budget receipt`);
    if (!Array.isArray(row.fallbackChain) || row.fallbackChain.some(item => !exactKeys(item, ["treatmentId", "candidateId"]) || !text(item.treatmentId) || !text(item.candidateId) || !row.opportunityIds?.every(id => candidateTreatmentPairs.has(`${id}\0${item.candidateId}\0${item.treatmentId}`)))) errors.push(`${label}.fallbackChain contains a stale or unqualified option`);
    if (ranking && Array.isArray(row.opportunityIds)) {
      if (ranking.episodeId !== value?.episodeId) errors.push(`${label} treatment ranking belongs to another episode`);
      const options = beatOptions(row.opportunityIds);
      if (!isCatalogTreatmentId(row.treatmentId) && !beatShortlist({ranking, opportunityIds: row.opportunityIds, options}).some(item => item.treatmentId === row.treatmentId)) errors.push(`${label} selects a treatment outside the ranked shortlist`);
      if (JSON.stringify(row.fallbackChain) !== JSON.stringify(engineFallbackChain({ranking, opportunityIds: row.opportunityIds, options, selected: {treatmentId: row.treatmentId, candidateId: row.candidateId}}))) errors.push(`${label}.fallbackChain differs from the engine ranking`);
    }
    if (!Array.isArray(row.parameterOptions) || row.parameterOptions.some(item => !exactKeys(item, ["name", "value"]) || !text(item.name))) errors.push(`${label}.parameterOptions must be an array of named values`);
    const params = Object.fromEntries((row.parameterOptions || []).filter(item => isObject(item) && text(item.name)).map(item => [item.name, item.value]));
    if (isCatalogTreatmentId(row.treatmentId)) {
      const sources = params.catalogSlotBindingSources;
      if (sources !== undefined && (!isObject(sources) || !Object.keys(sources).length || Object.entries(sources).some(([slot, sourceId]) => !text(sourceId) || !Object.hasOwn(params, slot) || slot === "catalogSlotBindingSources")))
        errors.push(`${label}.parameterOptions catalog source IDs must bind non-empty selected slot values`);
      else if (sources !== undefined) {
        const matching = (row.opportunityIds || []).map(id => catalogChoiceRows(context.catalogTreatmentChoices, id).some(choice =>
          choice.treatmentId === row.treatmentId && JSON.stringify(choice.slotBindingSources || {}) === JSON.stringify(sources) &&
          Object.entries(choice.slotBindings || {}).every(([name, value]) => JSON.stringify(params[name]) === JSON.stringify(value)) &&
          Object.keys(choice.slotBindings || {}).every(name => Object.hasOwn(params, name))));
        if (matching.some(ok => !ok)) errors.push(`${label} catalog slot bindings differ from the selected checked source option`);
      }
    } else if (Object.hasOwn(params, "catalogSlotBindingSources")) errors.push(`${label} carries catalog source bindings for a non-catalog treatment`);
  }
  const rowsByBeat = new Map();
  for (const row of rows) if (isObject(row) && text(row.beatId) && Number.isInteger(row.wordStartMs) && Number.isInteger(row.wordEndMs)) { if (!rowsByBeat.has(row.beatId)) rowsByBeat.set(row.beatId, []); rowsByBeat.get(row.beatId).push(row); }
  for (const [beatId, list] of rowsByBeat) { const sorted = [...list].sort((a, b) => a.wordStartMs - b.wordStartMs); for (let i = 1; i < sorted.length; i++) if (sorted[i].wordStartMs < sorted[i - 1].wordEndMs) errors.push(`beat ${beatId} allocation rows overlap`); }
  for (const op of ops) {
    const requiredSignature = op.signature === true || Boolean(op.signatureRuleId) || op.kind === "signature" || op.type === "signature" || op.layer === "signature" || (String(op.requiredness || "").toUpperCase() === "MANDATORY" && Boolean(op.ruleId));
    if (requiredSignature && !selectedOpportunities.has(op.opportunityId) && !context.inventory.ladderPending?.some(row => row.opportunityId === op.opportunityId)) errors.push(`mandatory signature opportunity ${op.opportunityId} is uncovered`);
  }
  if (!/^EP\d{3}$/.test(value?.episodeId || "") || !text(value?.allocationId)) errors.push("episodeId and allocationId are required and episodeId must be valid");
  const receipt = value?.opusDecisionReceipt;
  if (!validDecisionReceipt(receipt,"p07-base-allocation")) errors.push("a current editorial decision and budget receipt are mandatory");
  return {ok: errors.length === 0, errors};
}

export function validateStoryboardAllocation(value, context) {
  const result = validateContext(value, context);
  const errors = [...result.errors];
  if (value?.schemaVersion !== "StoryboardAllocationV1") errors.push("schemaVersion must be StoryboardAllocationV1");
  for (const outcome of Array.isArray(value?.foldedRuleOutcomes) ? value.foldedRuleOutcomes : []) if (outcome?.status === "short") errors.push(`FOLDED_RULE_SHORT ${outcome.ruleId} needs ${outcome.needed} uses ${outcome.used}`);
  return {ok: errors.length === 0, errors};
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

/** The allocation units one base-allocation call offers (shared by the editor request and the P07 mix-repair planner). */
export function baseAllocationUnits({inventory, opportunities, wordAlignment, candidates = [], checks = [], treatmentRanking = null, pacing = null, catalogTreatmentChoices = {}, catalogTreatmentDrops = {}, treatmentEditorialIntents = null} = {}) {
  const ops = opportunityRows(opportunities);
  if (ops.some(op => !isObject(op) || !text(op.opportunityId) || !text(op.beatId))) throw new TypeError("opportunities contain missing or malformed IDs");
  const candidatesById = new Map(candidates.map(row => [row.candidateId, row]));
  const checksByPair = new Map(checks.map(row => [`${row.requirementId}\0${row.candidateId}`, row]));
  const candidateSummaryFor = (row, op) => {
    const candidate = candidatesById.get(row.candidateId);
    const visual = checksByPair.get(`${op.opportunityId}\0${row.candidateId}`)?.visualAssessment;
    return {caption: visual?.caption ?? null, visualScore: visual?.score ?? null,
      visualVerdict: visual?.verdict ?? null, shotScale: visual?.shotScale ?? null,
      mediaType: candidate?.mediaType ?? row.kind ?? null,
      durationMs: candidate?.technical?.durationMs ?? row.durationMs ?? null,
      providerId: candidate?.providerId ?? null,
      ...(candidate?.priorUse ? {priorUse: candidate.priorUse} : {})};
  };
  const words = alignmentMap(wordAlignment);
  const groups = new Map();
  for (const op of ops) {
    const wordIds = op.sourceSpan?.wordIds || op.wordIds;
    if (!Array.isArray(wordIds) || !wordIds.length || wordIds.some(id => !words.has(id))) throw new TypeError(`opportunity ${op.opportunityId} has stale or missing word timing`);
    const unitKey = opportunityUnitKey(op), existing = groups.get(unitKey) || {beatId: op.beatId, opportunityIds: [], wordIds: [], options: new Map()};
    existing.opportunityIds.push(op.opportunityId);
    existing.wordIds.push(...wordIds);
    for (const row of inventory.usable.filter(item => item.opportunityId === op.opportunityId)) {
      const stillCandidate = isStillCandidate({...row, mediaType: candidateSummaryFor(row, op).mediaType});
      for (const treatmentId of row.treatmentOptions || []) {
        if (isRetiredCardTreatment(treatmentId) || stillCandidate && !isRegisteredImageTreatment(treatmentId)) continue;
        const treatment = inventory.capabilitySnapshot?.treatments?.find(item => item.id === treatmentId);
        const coverage = inventory.qualifiedTreatmentCoverage?.opportunities?.find(item => item.opportunityId === op.opportunityId)?.status === "COVERED";
        const qualified = treatmentQualifiedFor({treatment, opportunity: op, coverage, treatmentId});
        if (qualified && engineBindable(treatmentId, row, op)) {
          const subjectBbox = treatmentId === "camera-dolly-zoom" ? subjectBboxForShot({ ...op, ...row }) : null;
          if (treatmentId !== "camera-dolly-zoom" || subjectBbox) existing.options.set(`${row.candidateId}\0${treatmentId}`, {candidateId: row.candidateId, treatmentId, candidateSummary: candidateSummaryFor(row, op), ...(subjectBbox ? {subjectBbox} : {})});
        }
      }
      for (const choice of catalogChoiceRows(catalogTreatmentChoices, op.opportunityId)) {
        if (isRetiredCardTreatment(choice.treatmentId) || stillCandidate && !isCatalogImageTreatment(choice)) continue;
        existing.options.set(`${row.candidateId}\0${choice.treatmentId}`, {
          candidateId: row.candidateId, treatmentId: choice.treatmentId, catalogItemId: choice.catalogItemId,
          candidateSummary: candidateSummaryFor(row, op), catalogRank: choice.rank,
          catalogTreatment: {id: choice.treatmentId, catalogItemId: choice.catalogItemId, whenToUse: choice.whenToUse, slots: choice.slots, assetClasses: choice.assetClasses || []},
          catalogSlotBindings: choice.slotBindings, catalogSlotBindingSources: choice.slotBindingSources,
        });
      }
    }
    groups.set(unitKey, existing);
  }
  for (const group of groups.values()) {
    group.wordIds = [...new Set(group.wordIds)];
    const aligned = group.wordIds.map(id => words.get(id));
    group.wordStartMs = Math.min(...aligned.map(word => word.startMs));
    group.wordEndMs = Math.max(...aligned.map(word => word.endMs));
    group.options = [...group.options.values()].filter(option => group.opportunityIds.every(id => inventory.usable.some(row => row.opportunityId === id && row.candidateId === option.candidateId && (option.catalogItemId
      ? catalogChoiceRows(catalogTreatmentChoices, id).some(choice => choice.treatmentId === option.treatmentId && choice.catalogItemId === option.catalogItemId)
      : row.treatmentOptions?.includes(option.treatmentId)))));
    if (treatmentEditorialIntents) group.options = group.options.map(option => {
      const opportunity = ops.find(row => group.opportunityIds.includes(row.opportunityId));
      const treatment = inventory.capabilitySnapshot?.treatments?.find(row => row.id === option.treatmentId) || option.catalogTreatment || {id: option.treatmentId};
      return {...option, intentFit: scoreTreatmentIntentFit({shotPlan: opportunity?.visualPlan, candidate: option.candidateSummary, treatment, map: treatmentEditorialIntents})};
    });
    if (!group.options.length) throw Object.assign(new Error(`beat ${group.beatId} has no common qualified candidate/treatment option for opportunities ${group.opportunityIds.join(", ")}`),{code:"COVERAGE_BLOCK",opportunityIds:group.opportunityIds});
    group.allOptions = group.options;
    if (treatmentRanking) {
      const engineOptions = group.options.filter(option => !option.catalogItemId);
      const catalogOptions = group.options.filter(option => option.catalogItemId);
      const shortlist = beatShortlist({ranking: treatmentRanking, opportunityIds: group.opportunityIds, options: engineOptions});
      group.options = [
        ...engineOptions.filter(option => shortlist.some(item => item.treatmentId === option.treatmentId)).map(option => ({...option, treatmentRank: shortlist.find(item => item.treatmentId === option.treatmentId).rank})),
        ...catalogOptions,
      ];
      if (!group.options.length) throw new TypeError(`beat ${group.beatId} has no ranked shortlist option`);
    }
    group.catalogTreatmentDrops = [...new Map(group.opportunityIds.flatMap(id => catalogChoiceRows(catalogTreatmentDrops, id)).map(row => [`${row.treatmentId}\0${row.code}\0${row.reason}`, row])).values()];
  }
  if(!pacing)return {ops,words,groups};
  if(!Number.isFinite(pacing.episodeDurationMs)||pacing.episodeDurationMs<=0||!pacing.bands||typeof pacing.bands!=="object")throw new TypeError("pacing requires bands and a positive episodeDurationMs");
  const pacedGroups=new Map();
  for(const [unitKey,group] of groups){
    const section=sectionOf(group.wordStartMs,pacing.episodeDurationMs),band=pacing.bands[section];
    if(!band||!Number.isFinite(band.targetShotMs)||band.targetShotMs<=0||!Number.isFinite(band.maxShotMs)||band.maxShotMs<=0)throw new TypeError(`pacing bands are missing valid ${section} limits`);
    const spanMs=group.wordEndMs-group.wordStartMs;
    if(spanMs<=band.maxShotMs){pacedGroups.set(unitKey,group);continue;}
    const shotCount=Math.ceil(spanMs/band.targetShotMs),aligned=group.wordIds.map(id=>words.get(id)).sort((a,b)=>a.startMs-b.startMs||a.endMs-b.endMs);
    if(shotCount<2||shotCount>aligned.length)throw new TypeError(`beat ${group.beatId} cannot be split into ${shotCount} word-boundary shots`);
    const chunks=[];let startIndex=0;
    for(let part=1;part<=shotCount;part++){
      const remaining=shotCount-part;
      if(remaining===0){chunks.push(aligned.slice(startIndex));break;}
      const targetEnd=group.wordStartMs+(spanMs*part)/shotCount,maxEnd=aligned.length-remaining;
      let endIndex=startIndex+1;
      for(let candidate=endIndex+1;candidate<=maxEnd;candidate++)if(Math.abs(aligned[candidate-1].endMs-targetEnd)<Math.abs(aligned[endIndex-1].endMs-targetEnd))endIndex=candidate;
      chunks.push(aligned.slice(startIndex,endIndex));startIndex=endIndex;
    }
    if(chunks.length!==shotCount||chunks.some(chunk=>!chunk.length))throw new TypeError(`beat ${group.beatId} cannot be partitioned at word boundaries`);
    for(let index=0;index<chunks.length;index++){
      const chunk=chunks[index],wordStartMs=chunk[0].startMs,wordEndMs=chunk.at(-1).endMs,subUnitKey=`${unitKey}#${index+1}`;
      if(index&&chunks[index-1].at(-1).endMs>wordStartMs)throw new TypeError(`beat ${group.beatId} has overlapping paced shots`);
      if(wordEndMs-wordStartMs>band.maxShotMs)throw new TypeError(`beat ${group.beatId} cannot meet the ${section} maxShotMs at word boundaries`);
      pacedGroups.set(subUnitKey,{...group,unitKey:subUnitKey,wordIds:chunk.map(word=>word.wordId),wordStartMs,wordEndMs});
    }
  }
  return {ops,words,groups:pacedGroups};
}

export async function allocateBaseAndSignature({root=process.cwd(),episodeId = null, inventory, opportunities, wordAlignment, candidates = [], checks = [], opusClient, opusBudget, treatmentRanking = null,variety=null,rhythmPlan=null,rhythmPolicy=null,treatmentCategories={},visualMixTargets=null,platformCompliance=null,designedOverlay=null,partId=null,repair:initialRepair=null,repairBudget=null,catalogTreatmentChoices={},catalogTreatmentDrops={},catalogSearchEvidence=[],officialSkillSections=null,treatmentEditorialIntents=null} = {}) {
  if (!isObject(inventory) || !Array.isArray(inventory.usable)) throw new TypeError("validated inventory.usable is required");
  if (inventory.terminalGap?.length) throw new TypeError("inventory has terminal gaps; allocation is blocked");
  const {ops, words, groups} = baseAllocationUnits({inventory, opportunities, wordAlignment, candidates, checks, treatmentRanking, pacing:variety?.pacing||null,catalogTreatmentChoices,catalogTreatmentDrops,treatmentEditorialIntents});
  if (!groups.size) throw new TypeError("no beat opportunities to allocate");
  if (typeof opusClient !== "function" && typeof opusClient?.complete !== "function") throw new TypeError("opusClient must be callable or provide complete(request)");
  const estimatedUsd = Number(opusBudget?.estimatedUsd ?? 0.25);
  const managedEditorial=Boolean(opusClient?.managedEditorialBudget);
  // compactOptions is the prompt payload (shortlisted options only); fullGroups keeps every qualified option for the engine fallbackChain,
  // which the validator recomputes from all options (the chain was computed from the compact unit's missing allOptions -> always []).
  const fullGroups = [...groups.values()];
  // A unit that will carry an essential designed overlay (same containment rule as the visual-mix gate) already counts as designed.
  const holdSectionOf = group => { const ids = [...new Set(group.opportunityIds.map(id => variety.holds.sectionOf[id]).filter(Boolean))]; return ids.length === 1 ? ids[0] : null; };
  const carries = group => (designedOverlay?.spans || []).some(span => group.wordStartMs <= span.wordStartMs && span.wordEndMs <= group.wordEndMs);
  const compactOptions = fullGroups.map(group => {
    const visibleOptions = group.options.map(({catalogSlotBindings: _bindings, catalogSlotBindingSources: _sources, ...option}) => option);
    const engineTreatments = [...new Set(visibleOptions.filter(option => !option.catalogItemId).map(option => option.treatmentId))].map(id => ({id}));
    const catalogTreatments = [...new Map(visibleOptions.filter(option => option.catalogItemId).map(option => [option.catalogItemId, {
      id: option.treatmentId, catalogItemId: option.catalogItemId, treatmentId: option.treatmentId, whenToUse: option.catalogTreatment.whenToUse,
      slots: option.catalogTreatment.slots, rank: option.catalogRank,
    }])).values()];
    return {beatId: group.beatId, opportunityIds: group.opportunityIds, wordStartMs: group.wordStartMs, wordEndMs: group.wordEndMs, wordIds: group.wordIds,
      options: visibleOptions, treatments: {engine: engineTreatments, catalog: catalogTreatments}, catalogTreatmentDrops: group.catalogTreatmentDrops,
      ...(group.unitKey?{unitKey:group.unitKey}:{}), ...(carries(group) ? {carriesDesignedOverlay: true} : {}), ...(variety?.holds ? {sectionId: holdSectionOf(group)} : {})};
  });
  const designedBudget = designedOverlay && visualMixTargets ? (() => { const units = Number.isInteger(designedOverlay.carryingUnits) ? designedOverlay.carryingUnits : 0, share = Math.min(1, units / Math.max(1, designedOverlay.episodeUnits)); return {episodeUnits: designedOverlay.episodeUnits, unitsCarryingDesignedOverlay: units, designedOverlayShare: Number(share.toFixed(4)), designedShareLeftForOtherUnits: Number(Math.max(0, visualMixTargets.maximumDesignedShare - share).toFixed(4))}; })() : null;
  const payloadOpportunities = ops.map(({visualPlan,...op}) => ({...op, visualRole: visualPlan?.visualRole ?? null, idealShot: visualPlan?.idealShot ?? null,
    ...(visualPlan ? {visualPlan: {schemaVersion: visualPlan.schemaVersion, visualRole: visualPlan.visualRole, idealShot: visualPlan.idealShot, intent: visualPlan.intent || null, options: visualPlan.options || []}} : {})}));
  // availabilityHeroes (user 2026-10-17): named only when this part offers such an asset, so parts without one keep their request identity.
  const heroMediaTypes = [...new Set((visualMixTargets?.availabilityHeroes || []).map(row => row.mediaType).filter(type => compactOptions.some(group => [...(group.options?.values?.() || group.options || [])].some(option => option?.candidateSummary?.mediaType === type))))].sort();
  if(!rhythmPlan||rhythmPlan.schemaVersion!=="EditRhythmPlanV1")throw Object.assign(new Error("P07 base allocation requires an EditRhythmPlanV1"),{code:"SCHEMA_MISMATCH"});
  const rhythmConstraint={heroBeatIds:rhythmPlan.heroBeatIds,sections:rhythmPlan.sections.map(section=>({sectionId:section.sectionId,startMs:section.startMs,endMs:section.endMs,heroBeatIds:section.heroBeatIds,restWindows:section.restWindows,graphicsBudget:section.graphicsBudget}))};
  const officialSkills=officialSkillSections||skillSections("P07",{root});
  const catalogTiers=[...new Set(catalogSearchEvidence.map(row=>row?.tier).filter(tier=>tier==="words"||tier==="on-device"))].sort();
  const catalogTierLine=catalogTiers.length===1?catalogTiers[0]:catalogTiers.length?`mixed (${catalogTiers.join(", ")})`:catalogSearchEvidence.some(row=>row?.tier==="unavailable")?"unavailable":"skipped";
  const requestId = `p07-${hash(JSON.stringify({inventory: inventory.candidateHash, opportunities: payloadOpportunities, options: compactOptions, words: wordAlignment.words.map(word => [word.wordId, word.startMs, word.endMs]),rhythmConstraint,officialSkillHash:officialSkills.hash,catalogSearchEvidence,...(visualMixTargets?{visualMixTargets}:{}),...(platformCompliance?{platformCompliance}:{}),...(designedBudget?{designedBudget}:{})})).slice(0, 24)}`;
  const splitBeats = compactOptions.some(group => compactOptions.filter(other => other.beatId === group.beatId).length > 1), unitWordIds = new Set(compactOptions.flatMap(group => group.wordIds));
  const systemText = [
    officialSkills.text,
    "Allocate every beat from the supplied enumerated candidate and qualified treatment options.",
    `Catalog shortlist ranked by the official HyperFrames catalog search, tier: ${catalogTierLine}`,
    "A designed candidate is a data-driven graphic with no source media. Its map, chart, or stat-callout parameters must come from bound evidence; never invent facts or a source image.",
    "Return strict JSON only: {\"beats\":[{\"beatId\":\"...\",\"candidateId\":\"...\",\"treatmentId\":\"...\",\"opportunityIds\":[\"...\"],\"rationale\":\"...\",\"intentServed\":1,\"whyNotOthers\":[{\"rank\":1,\"reason\":\"...\"}],\"fallbackChain\":[],\"parameterOptions\":[]}]}.",
    "For a VisualPlanV2 beat, intentServed is the rank of the source option this candidate+treatment serves. whyNotOthers must address every higher-ranked option that has a reviewed candidate+treatment pair; a pass-over reason must cite a concrete source limitation (such as illegibility, wrong provenance, or failure to support the quoted words), not a generic style preference. If this base alone does not serve the strongest option but a checked overlay can complete it, set pairedWithOverlay=true and pairedTreatmentIntent to that option's treatmentIntent; P07 validates the pair after overlay selection.",
    "Cover every mandatory signature opportunity. Never invent IDs or timing. fallbackChain entries use candidateId and treatmentId. parameterOptions is an array of {name,value}.",
    "Choose the candidate whose caption best shows the shot's idealShot for its visualRole; prefer visualVerdict MATCH over PARTIAL; vary shotScale across consecutive shots; when candidateSummary.priorUse is present the channel already used that media in an earlier episode, so choose a fresh comparable candidate unless it is clearly the better shot; never choose a candidate whose caption contradicts the narration.",
    ...(treatmentRanking ? ["Each option carries treatmentRank (1 is the best fit for this beat after channel style, novelty and exploration). Use treatmentRank only to break a tie between options inside the supplied comparable-fit band; it cannot override a stronger editorial intent fit. Return fallbackChain as []; the engine computes it from the ranking."] : []),
    ...(treatmentEditorialIntents ? ["Each candidate+treatment option includes intentFit: a mapped editorial score against the ranked shot options. Choose the strongest available intent fit first. The fill ladder and treatmentRank may only break a tie within the supplied comparable-fit band."] : []),
    ...(compactOptions.some(group => group.treatments.catalog.length) ? ["Catalog options follow the official HyperFrames search rank. Channel preferItems remains ahead of the CLI rank; word-overlap is a labelled tie-break and fallback only. Deterministic current qualification, policy, history-cap, rights, and slot-binding gates remain in force after ranking. Each listed treatment is current PASS and already verified against required source-bound visible slots; compare whenToUse and slots with the visual intent, and never invent text for a slot or choose an item listed in catalogTreatmentDrops."] : []),
    ...(splitBeats ? ["Some beats are split into consecutive shots. Each options entry is one allocation unit (a whole beat or one shot): return exactly one row per options entry whose opportunityIds come only from that entry. Cut to a different candidate or treatment for consecutive shots of one beat only when the narration or the shot gives a reason to (see the hold rule)."] : []),
    ...(variety ? [VARIETY_PROMPT_TEXT] : []),
    ...(variety?.holds ? [HOLD_PROMPT_TEXT(variety.holds.policy)] : []),
    "Edit rhythm constraints: signature and heavy treatments may be used only on supplied heroBeatIds; respect each section's graphicsBudget; use no graphic or animated overlay in a declared restWindow; preserve the hook plan. The engine rejects allocations that exceed these bounds.",
    ...(visualMixTargets ? ["Use the supplied locked channel visual mix targets to balance the full episode. Preserve real source evidence and rotate qualified map, three-dimensional, data, and real-media annotation treatments where the options fit. A chapter batch is part of the episode, so use priorRows to avoid overusing a treatment; never invent a source or treatment to meet a target."] : []),
    ...(platformCompliance ? [`Every third-party run longer than ${platformCompliance.maxThirdPartyRunMs} ms needs an original element (qualified catalog treatment, map, chart/data, 3D, annotation, callout, lower third, or treatment over reviewed media).`] : []),
    ...(heroMediaTypes.length ? [`Every offered option whose mediaType is one of ${heroMediaTypes.join(", ")} is a reviewed real hero asset (e.g. a 3D model of the subject): give each such candidate at least one unit as its base in that asset class treatment (e.g. object-3d with a highlight and annotation) at the moment it is the subject. Never leave one unused.`] : []),
    ...(designedBudget ? ["A unit marked carriesDesignedOverlay will receive an essential map, chart or 3D overlay after this allocation, so it already counts as designed in maximumDesignedShare: give it real footage or a real still with motion as its base. designedBudget.designedShareLeftForOtherUnits is the designed share left for every other unit across the episode; keep designed base treatments within it."] : []),
  ].join("\n");
  const userPayload = {episodeId:opportunities?.episodeId||inventory.episodeId||wordAlignment.episodeId,inventoryHash:inventory.candidateHash||null,opportunities:payloadOpportunities,alignment:{...wordAlignment,words:wordAlignment.words.filter(word=>unitWordIds.has(word.wordId))},options:compactOptions,rhythmPlan:rhythmConstraint,...(variety?{variety:varietyPromptContext({profile:variety.profile,priorRows:variety.priorRows||[],chapters:variety.chapters||[],options:compactOptions,fairUseCandidateIds:variety.fairUseCandidateIds||[]})}:{}),...(visualMixTargets?{visualMixTargets}:{}),...(platformCompliance?{platformCompliance}:{}),...(designedBudget?{designedBudget}:{})};
  const decide=async({attempt=0,repair=null}={})=>{
  const budgetReceipt=managedEditorial?{reservationId:null,amountUsd:0}:reservation(opusBudget,estimatedUsd);
  const userText=JSON.stringify(repair?{...userPayload,repair}:userPayload);
  let response;
  try {
    const call = typeof opusClient === "function" ? opusClient : opusClient.complete.bind(opusClient);
    const request={task:TASK,...(!managedEditorial?{provider:PROVIDER,model:MODEL,budgetReservation:{...budgetReceipt,estimatedUsd}}:{}),systemText,userText,jsonMode:true,requestedOutputTokens:4000,reasoningEffort:"high"};
    if(typeof opusClient==="function")request.requestId=attempt?`${requestId}-r${attempt}`:requestId;
    response = await call(request);
  } catch (error) {
    throw editorialCallError(`P07a editorial allocation deferred: ${error?.message}`,error);
  }
  if ((response?.transportStatus && response.transportStatus !== "complete") || response?.errorClass || response?.error) throw editorialCallError("Opus allocation transport failed; P07a paused",{code:response.code,errorClass:response.errorClass||"AUTH_UNAVAILABLE",nextEligibleAt:response.nextEligibleAt});
  const provider = response?.provider || response?.authoredBy?.provider;
  const model = response?.model || response?.authoredBy?.model;
  if(response?.routeEvidence){if(response.routeEvidence.taskName!==TASK||![["claude-local","claude-opus-5-5"],["codex-subscription","gpt-6-astra"],["codex-subscription","gpt-6-sol"]].some(([p,m])=>p===provider&&m===model))throw new TypeError("allocation response has invalid configured editorial route evidence");}else if (provider !== PROVIDER || model !== MODEL) throw new TypeError("allocation response did not come from the configured production Opus route");
  const responseRequestId=response.requestId||response.authoredBy?.requestId;
  if(!text(responseRequestId))throw new TypeError("allocation response is missing its authentic request identity");
  let decision;
  try { decision = parseJson(response); } catch { throw modelOutputFault("Opus allocation response is not valid JSON"); }
  if (!Array.isArray(decision?.beats)) throw modelOutputFault("Opus allocation response has no beats array");
  const usedPacedUnits=new Set();
  const unitFor = row => { const same = compactOptions.filter(group => group.beatId === row?.beatId); if (same.length <= 1) return same[0]; const matching=same.filter(group=>Array.isArray(row?.opportunityIds)&&row.opportunityIds.length>0&&row.opportunityIds.every(id=>group.opportunityIds.includes(id))),paced=matching.filter(group=>group.unitKey);if(paced.length)return paced.find(group=>!usedPacedUnits.has(group.unitKey))||null;return matching[0]; };
  const beats = decision.beats.map(row => {
    const group = unitFor(row);
    if (!group) throw modelOutputFault(`Opus returned unknown beat ID ${row?.beatId}`);
    if(group.unitKey)usedPacedUnits.add(group.unitKey);
    const selectedOption = group.options.find(option => option.candidateId === row.candidateId && option.treatmentId === row.treatmentId);
    const groupOpportunity = ops.find(opportunity => group.opportunityIds.includes(opportunity.opportunityId));
    if (groupOpportunity?.visualPlan?.schemaVersion === "VisualPlanV2") {
      const intentCheck = validateIntentSelection({decision: row, shotPlan: groupOpportunity.visualPlan, offeredOptions: group.options, map: treatmentEditorialIntents});
      if (!intentCheck.ok) throw modelOutputFault(`Opus intent selection rejected for beat ${row.beatId}: ${intentCheck.errors.join("; ")}`, intentCheck.errors);
    }
    const parameterOptions = Array.isArray(row.parameterOptions) ? [...row.parameterOptions] : [];
    if (isCatalogTreatmentId(row.treatmentId)) {
      if (!selectedOption?.catalogItemId) throw modelOutputFault(`Opus selected a catalog treatment outside this beat's qualified, slot-bound options: ${row.treatmentId}`);
      const boundSlots = selectedOption.catalogSlotBindings || {};
      const boundNames = new Set(Object.keys(boundSlots));
      parameterOptions.splice(0, parameterOptions.length, ...parameterOptions.filter(option => !boundNames.has(option?.name) && option?.name !== "catalogSlotBindingSources"));
      for (const [name, value] of Object.entries(boundSlots)) parameterOptions.push({name, value});
      if (Object.keys(selectedOption.catalogSlotBindingSources || {}).length)
        parameterOptions.push({name: "catalogSlotBindingSources", value: structuredClone(selectedOption.catalogSlotBindingSources)});
    }
    if (row.treatmentId === "camera-dolly-zoom") {
      parameterOptions.splice(0, parameterOptions.length, ...parameterOptions.filter(option => option?.name !== "target"));
      if (!selectedOption) throw modelOutputFault(`Opus selected an unknown camera-dolly-zoom option for beat ${row.beatId}`);
      parameterOptions.push({name: "target", value: selectedOption.subjectBbox});
    }
    const filledParams = fillRequiredEnumParameters(row.treatmentId, parameterOptions);
    parameterOptions.splice(0, parameterOptions.length, ...filledParams.parameterOptions);
    const intentNote = Number.isInteger(row.intentServed) ? ` [editorial intent option ${row.intentServed}; passed options: ${(row.whyNotOthers || []).map(item => `${item.rank}=${String(item.reason || "").slice(0, 160)}`).join(" | ") || "none"}${row.pairedWithOverlay===true?`; paired overlay intent ${String(row.pairedTreatmentIntent||"").slice(0,80)}`:""}]` : "";
    const rationale = `${row.rationale}${intentNote}${filledParams.filled.length ? ` [engine default: ${filledParams.filled.map(item => `${item.name}=${item.value}`).join(", ")}]` : ""}`;
    const beatReceipt = {provider, model, requestId: responseRequestId,
      budgetReservationId: response?.budgetReservationId||budgetReceipt.reservationId, ...(response?.routeEvidence?{routeEvidence:response.routeEvidence}:{}), decisionHash: hash(JSON.stringify(row))};
    return {beatId: row.beatId, wordStartMs: group.wordStartMs, wordEndMs: group.wordEndMs, candidateId: row.candidateId,
      treatmentId: row.treatmentId, opportunityIds: group.unitKey?group.opportunityIds:row.opportunityIds, rationale, fallbackChain: treatmentRanking ? engineFallbackChain({ranking: treatmentRanking, opportunityIds: group.opportunityIds, options: fullGroups[compactOptions.indexOf(group)].allOptions, selected: {treatmentId: row.treatmentId, candidateId: row.candidateId}}) : (row.fallbackChain || []), parameterOptions,
      opusDecisionReceipt: beatReceipt};
  });
  const outcomes = foldedRuleOutcomes({beats, requirements: ops, options: compactOptions});
  const allocation = {schemaVersion: "StoryboardAllocationV1", episodeId: episodeId || opportunities?.episodeId || inventory.episodeId || wordAlignment.episodeId,
    allocationId: `alloc-v1-${requestId.slice(4)}`, beats, ...(outcomes.length ? {foldedRuleOutcomes: outcomes} : {}),
    opusDecisionReceipt: {provider, model, requestId: responseRequestId,
      budgetReservationId: response?.budgetReservationId||budgetReceipt.reservationId, ...(response?.routeEvidence?{routeEvidence:response.routeEvidence}:{}), decisionHash: hash(JSON.stringify(decision))}};
  const checked = validateStoryboardAllocation(allocation, {inventory, opportunities, wordAlignment, capabilitySnapshot: inventory.capabilitySnapshot, treatmentRanking,catalogTreatmentChoices});
  if (!checked.ok) throw modelOutputFault(`Opus allocation rejected: ${checked.errors.join("; ")}`,checked.errors);
  const rhythmErrors=validateAllocationFitsRhythm({allocation,rhythmPlan,requirements:ops,treatmentCategories,policy:rhythmPolicy});
  if(rhythmErrors.length)throw modelOutputFault(`Opus allocation violates the edit rhythm plan: ${rhythmErrors.join("; ")}`,rhythmErrors);
  return allocation;
  };
  // W583: one repair re-ask per part in total (validation, variety and the caller's reviewer repair share repairBudget).
  const repairs=repairBudget||{left:1};
  const decideOrBlock=async request=>{try{return await decide(request);}catch(error){if(error?.modelOutputFault)throw partRepairBlock("base allocation",partId,error.errors);throw error;}};
  let allocation;
  if(initialRepair)allocation=await decideOrBlock({attempt:1,repair:initialRepair});
  else try{allocation=await decide();}catch(error){
    if(!error?.modelOutputFault)throw error;
    if(repairs.left<1)throw partRepairBlock("base allocation",partId,error.errors);
    repairs.left--;allocation=await decideOrBlock({attempt:1,repair:{instruction:VALIDATION_REPAIR_TEXT,errors:boundedErrors(error.errors)}});
  }
  if(!variety)return allocation;
  const alternatives=new Map(compactOptions.map(group=>[`${group.beatId}@${group.wordStartMs}`,group.options.map(option=>({candidateId:option.candidateId,treatmentId:option.treatmentId}))]));
  const evaluate=value=>evaluateStoryboardVariety({holds:variety.holds||null,rows:value.beats,priorRows:variety.priorRows||[],chapters:variety.chapters||[],profile:variety.profile,signatureOpportunityIds:variety.signatureOpportunityIds||[],fairUseCandidateIds:variety.fairUseCandidateIds||[],alternatives,assetUse:variety.assetUse||null,bands:variety.pacing?.bands||null,episodeDurationMs:variety.pacing?.episodeDurationMs||null});
  let evaluation=evaluate(allocation);if(evaluation.ok)return allocation;
  if(!initialRepair&&repairs.left>0){repairs.left--;allocation=await decideOrBlock({attempt:1,repair:{instruction:varietyRepairText(evaluation.violations),violations:evaluation.violations,previousBeats:previousBeatsOf(allocation)}});evaluation=evaluate(allocation);}
  if(!evaluation.ok)throw Object.assign(new Error(`P07 storyboard variety rejected after one repair: ${evaluation.violations.map(row=>`${row.code} ${row.unitKeys.join(",")}${row.message?` (${String(row.message).slice(0,200)})`:""}`).join("; ")}`),{code:"QA_BLOCK",partId,violations:evaluation.violations});
  return allocation;
}
