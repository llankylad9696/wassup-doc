import fs from "node:fs";
import path from "node:path";
import {EDITORIAL_INTENTS, TREATMENT_INTENTS} from "./p03_visual_plan.mjs";

const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const text = value => typeof value === "string" && value.trim() ? value.trim() : null;

export function loadTreatmentEditorialIntents(root = process.cwd()) {
  const file = path.join(root, "build/config/treatment_editorial_intents.json");
  const value = JSON.parse(fs.readFileSync(file, "utf8"));
  const errors = [];
  if (value?.schemaVersion !== "TreatmentEditorialIntentsV1") errors.push("schemaVersion must be TreatmentEditorialIntentsV1");
  for (const key of ["treatments", "catalogItems", "families", "treatmentIntents"]) if (!Array.isArray(value[key])) errors.push(`${key} must be an array`);
  const checkRows = (rows, key) => {
    const seen = new Set();
    for (const [index, row] of (rows || []).entries()) {
      const identity = ["treatments", "catalogItems"].includes(key) ? row?.id : key === "families" ? row?.family : row?.treatmentIntent;
      if (!text(identity) || seen.has(identity)) errors.push(`${key}[${index}] has a missing or duplicate key`);
      else seen.add(identity);
      if (!Array.isArray(row?.intents) || !row.intents.length || row.intents.some(intent => !EDITORIAL_INTENTS.includes(intent))) errors.push(`${key}[${index}].intents must name known editorial intents`);
      if (typeof row?.basis !== "string" || row.basis.trim().length < 16) errors.push(`${key}[${index}].basis is required`);
      if (key !== "families" && row?.treatmentIntents !== undefined && (!Array.isArray(row.treatmentIntents) || row.treatmentIntents.some(intent => !TREATMENT_INTENTS.includes(intent)))) errors.push(`${key}[${index}].treatmentIntents are invalid`);
    }
  };
  checkRows(value.treatments, "treatments");
  checkRows(value.catalogItems, "catalogItems");
  checkRows(value.families, "families");
  checkRows(value.treatmentIntents, "treatmentIntents");
  for (const key of ["comparableFitBand", "editorialReviewSampleSize"]) {
    const policy = value[key];
    if (!isObject(policy) || !Number.isFinite(policy.value) || policy.value < 0 || !text(policy.basis) || policy.provisional !== true) errors.push(`${key} needs a non-negative provisional value and basis`);
  }
  if (value.comparableFitBand?.value > 100 || !Number.isInteger(value.editorialReviewSampleSize?.value) || value.editorialReviewSampleSize?.value < 1 || value.editorialReviewSampleSize?.value > 100) errors.push("editorial intent policy values are outside their safe bounds");
  if (errors.length) throw new TypeError(`treatment editorial-intent map is invalid: ${errors.join("; ")}`);
  return value;
}

function maps(map) {
  return {
    byId: new Map([...map.treatments, ...map.catalogItems].map(row => [row.id, row])),
    byFamily: new Map(map.families.map(row => [row.family, row])),
    byTreatmentIntent: new Map(map.treatmentIntents.map(row => [row.treatmentIntent, row])),
  };
}

export function mappedTreatmentIntents({treatment, map} = {}) {
  if (!map || !isObject(treatment)) return null;
  const lookup = maps(map), id = text(treatment.catalogItemId || treatment.id || treatment.treatmentId), family = text(treatment.family || treatment.editorialFamily);
  return (id && lookup.byId.get(id)) || (family && lookup.byFamily.get(family)) || null;
}

const sourceTypeText = candidate => [candidate?.mediaType, candidate?.kind, candidate?.visualClass, candidate?.caption, candidate?.title, candidate?.description, candidate?.candidateSummary?.mediaType].filter(Boolean).join(" ").toLowerCase();
function sourceNeedFit(sourceNeed, candidate) {
  const source = sourceTypeText(candidate), role = String(sourceNeed?.role || "").toLowerCase();
  if (["document", "archival", "evidence"].includes(role)) return /document|image|still|photo|scan|archive|newspaper|paper|record/.test(source) ? 1 : 0;
  if (["establishing", "location", "person", "process"].includes(role)) return /video|footage|clip|moving/.test(source) ? 1 : /image|still|photo/.test(source) ? 0.6 : 0.3;
  if (role === "map") return /map|geo|location/.test(source) ? 1 : 0;
  if (role === "data") return /data|chart|table|stat/.test(source) ? 1 : 0;
  return 0.5;
}

export function scoreTreatmentIntentFit({shotPlan, candidate, treatment, map} = {}) {
  const plan = shotPlan?.visualPlan || shotPlan;
  if (plan?.schemaVersion !== "VisualPlanV2" || !Array.isArray(plan.options)) return {score: 0, optionRank: null, intentServed: null, mapped: Boolean(mappedTreatmentIntents({treatment, map})), reason: "no VisualPlanV2 options"};
  const mapped = mappedTreatmentIntents({treatment, map});
  if (!mapped) return {score: 0, optionRank: null, intentServed: null, mapped: false, reason: "qualified treatment has no editorial-intent mapping"};
  const lookup = maps(map);
  const scores = plan.options.map(option => {
    const requested = lookup.byTreatmentIntent.get(option.treatmentIntent), treatmentId = treatment?.catalogItemId || treatment?.id || treatment?.treatmentId, requestFamilyHit = requested && (requested.treatmentIds || []).includes(treatmentId) || requested && (requested.families || []).includes(treatment?.family || treatment?.editorialFamily || mapped.family);
    const servesIntent = mapped.intents.includes(plan.intent);
    const sourceFit = sourceNeedFit(option.sourceNeed, candidate);
    const score = servesIntent ? Math.round(55 + (requestFamilyHit ? 25 : 0) + sourceFit * 20 - (option.rank - 1) * 4) : 0;
    return {score, optionRank: option.rank, intentServed: plan.intent, treatmentIntent: option.treatmentIntent, sourceFit, requestFamilyHit: Boolean(requestFamilyHit)};
  }).sort((a, b) => b.score - a.score || a.optionRank - b.optionRank);
  const best = scores[0];
  return {...best, mapped: true, reason: best.score ? `serves ${plan.intent}${best.requestFamilyHit ? ` through ${best.treatmentIntent}` : ""}` : `does not serve ${plan.intent}`};
}

function convincingReason(value) {
  if (!text(value) || value.trim().length < 32) return false;
  return /illegible|unreadable|cannot read|can't read|does not support|doesn't support|no quote|wrong|contradict|irrelevant|misattribut|misleading|not legible|fails to|rights|license|duplicate|out of date|not the named|source mismatch|not the same|paired|inset|overlay/i.test(value);
}

/** Validate P07's structured editorial choice against all offered candidate+treatment pairs. */
export function validateIntentSelection({decision, shotPlan, offeredOptions, map} = {}) {
  const plan = shotPlan?.visualPlan || shotPlan, errors = [];
  if (plan?.schemaVersion !== "VisualPlanV2") return {ok: true, errors: [], bestFit: null};
  if (!Number.isInteger(decision?.intentServed) || !Array.isArray(decision?.whyNotOthers)) return {ok: false, errors: ["intentServed rank and whyNotOthers array are required for VisualPlanV2"]};
  const selected = (offeredOptions || []).find(option => option.candidateId === decision.candidateId && option.treatmentId === decision.treatmentId);
  if (!selected) return {ok: false, errors: ["selected candidate/treatment pair is not among the offered options"]};
  const fit = scoreTreatmentIntentFit({shotPlan: plan, candidate: selected.candidateSummary || selected.candidate, treatment: selected.treatment || selected.catalogTreatment || {id: selected.treatmentId, catalogItemId: selected.catalogItemId, family: selected.family}, map});
  const selectedRank = decision.intentServed;
  const chosenOption = plan.options.find(option => option.rank === selectedRank);
  if (!chosenOption) errors.push("intentServed must name a ranked source option");
  const explicitlyPaired = decision.pairedWithOverlay === true && decision.pairedTreatmentIntent === chosenOption?.treatmentIntent;
  if (fit.score > 0 && fit.optionRank !== selectedRank && !explicitlyPaired) errors.push(`selected treatment fits ranked option ${fit.optionRank}, not intentServed ${selectedRank}; a base+overlay decision must explicitly declare its paired treatment intent`);
  if (fit.score === 0 && !explicitlyPaired) errors.push("selected candidate+treatment does not serve a declared editorial intent or declare a pending paired overlay");
  const reasons = new Map(decision.whyNotOthers.filter(isObject).map(row => [row.rank, row.reason]));
  for (const option of plan.options) {
    const hasCandidateFit = (offeredOptions || []).some(candidateOption => {
      const score = scoreTreatmentIntentFit({shotPlan: plan, candidate: candidateOption.candidateSummary || candidateOption.candidate,
        treatment: candidateOption.treatment || candidateOption.catalogTreatment || {id: candidateOption.treatmentId, catalogItemId: candidateOption.catalogItemId, family: candidateOption.family}, map});
      return score.score > 0 && (score.optionRank === option.rank || option.rank === 1 && score.optionRank === 1);
    });
    if (option.rank >= selectedRank || !hasCandidateFit) continue;
    if (!convincingReason(reasons.get(option.rank))) errors.push(`whyNotOthers needs a concrete source or editorial reason for passing over ranked option ${option.rank}`);
  }
  for (const row of decision.whyNotOthers) if (!isObject(row) || !Number.isInteger(row.rank) || !plan.options.some(option => option.rank === row.rank) || !convincingReason(row.reason)) errors.push("whyNotOthers entries must name a ranked option and give a concrete evidence-based reason");
  return {ok: errors.length === 0, errors, bestFit: fit.optionRank, selectedFit: fit};
}

export function validateIntentPair({shotPlan, intentServed, base, overlay = null, map} = {}) {
  const plan = shotPlan?.visualPlan || shotPlan;
  if (plan?.schemaVersion !== "VisualPlanV2") return {ok: true, errors: [], fit: null};
  const candidates = [base, overlay].filter(Boolean).map(option => scoreTreatmentIntentFit({shotPlan: plan,
    candidate: option.candidateSummary || option.candidate, treatment: option.treatment || option.catalogTreatment || {id: option.treatmentId, catalogItemId: option.catalogItemId, family: option.family}, map}));
  const fit = candidates.sort((a, b) => b.score - a.score || a.optionRank - b.optionRank)[0] || {score: 0, optionRank: null};
  const errors = [];
  if (!Number.isInteger(intentServed) || !plan.options.some(option => option.rank === intentServed)) errors.push("paired intent decision must name a ranked source option");
  if (fit.score <= 0) errors.push("selected base+overlay pair does not serve a mapped editorial intent");
  if (fit.score > 0 && fit.optionRank !== intentServed) errors.push(`selected base+overlay pair serves option ${fit.optionRank}, not intentServed ${intentServed}`);
  return {ok: errors.length === 0, errors, fit};
}

export function findUnmappedQualifiedTreatments({treatments = [], catalogOptions = [], map} = {}) {
  const rows = [...treatments, ...catalogOptions], seen = new Set(), unmapped = [];
  for (const row of rows) {
    const qualified = row?.status === "qualified" || row?.status === "QUALIFIED" || row?.qualified === true || row?.qualificationStatus === "QUALIFIED";
    if (!qualified) continue;
    const id = text(row.id || row.treatmentId || row.catalogItemId);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    if (!mappedTreatmentIntents({treatment: {id, family: row.family || row.editorialFamily}, map})) unmapped.push({id, family: row.family || row.editorialFamily || null});
  }
  return unmapped.sort((a, b) => a.id.localeCompare(b.id));
}
