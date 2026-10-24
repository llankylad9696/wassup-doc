import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {fileURLToPath} from "node:url";
import {validate as validateJsonSchema} from "./schema_check.mjs";
import {validateCandidateV2, isCandidateV2Publishable} from "./candidate_normalizer.mjs";
import {validateCandidateCheck, buildCandidateCheckContext} from "./candidate_checks.mjs";
import {treatmentDataSatisfied, candidateDataKinds} from "./treatment_data.mjs";
import {EVIDENCE_FED_DATA_KINDS} from "./data_source_router.mjs";
import {COORDINATE_TREATMENT_BINDINGS, validateDataValueSet, valueIdFor} from "./p_data_values.mjs";
import {claimLevelOf} from "./p03_visual_plan.mjs";
import {planLadder} from "./fallback_ladder.mjs";
import {DESIGNED_PROVENANCE} from "./designed_candidate.mjs";
import {buildCoverageSections, requirementSpanMs} from "./coverage_sections.mjs";
import {homeUsable, placeShots, shotCapacity} from "./section_borrow.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCHEMAS = path.resolve(HERE, "../../schemas");
const SUMMARY_SCHEMA = JSON.parse(fs.readFileSync(path.join(SCHEMAS, "InventorySummaryV1.schema.json"), "utf8"));
const MATRIX_SCHEMA = JSON.parse(fs.readFileSync(path.join(SCHEMAS, "CoverageMatrixV1.schema.json"), "utf8"));
const GATE_SCHEMA = JSON.parse(fs.readFileSync(path.join(SCHEMAS, "InventoryGateV1.schema.json"), "utf8"));
const HASH = /^[a-f0-9]{64}$/;
const USABLE_CHECKS = new Set(["rights", "technical", "relevance", "capability", "gemini", "adjudication"]);

function canonical(value) {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object") return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}";
  return JSON.stringify(value);
}
function hash(value) { return crypto.createHash("sha256").update(canonical(value)).digest("hex"); }
function object(value) { return value !== null && typeof value === "object" && !Array.isArray(value); }
function id(value) { return typeof value === "string" && value.trim() ? value.trim() : null; }
function sorted(values) { return [...new Set(values)].sort(); }
function schemaErrors(value, schema) { return validateJsonSchema(value, schema); }

function opportunityKind(opportunity) {
  return String(opportunity?.kind ?? opportunity?.type ?? opportunity?.layer ?? "").toLowerCase();
}
function isSignature(opportunity) {
  return opportunityKind(opportunity)==="signature"||opportunity?.signature === true || Boolean(id(opportunity?.signatureRuleId)) ||
    (String(opportunity?.requiredness ?? "").toUpperCase() === "MANDATORY" && Boolean(id(opportunity?.ruleId)));
}
function isOverlay(opportunity) {
  const kind = opportunityKind(opportunity);
  return opportunity?.overlay === true || kind === "overlay" || kind.startsWith("overlay-");
}
function isData(opportunity) {
  // A base, signature or overlay requirement's dataRefs are evidence links (e.g. source-claim), not a data-inventory demand.
  const kind = opportunityKind(opportunity);
  return kind === "data" || (!["base", "signature", "overlay"].includes(kind) && Array.isArray(opportunity?.dataRefs) && opportunity.dataRefs.length > 0);
}
const EVIDENCE_FED = new Set(EVIDENCE_FED_DATA_KINDS);
function isRequired(opportunity) { return ["MANDATORY", "REQUIRED"].includes(String(opportunity?.requiredness ?? "").toUpperCase()); }
function required(opportunity) { return opportunity?.requiredness === "essential" || isRequired(opportunity); }

function checkIndex(checks, checkContexts) {
  if (!Array.isArray(checkContexts)) throw new TypeError("checkContexts must be supplied so rubric identity can be reproduced");
  const contexts = new Map();
  for (const row of checkContexts) {
    if (!object(row) || !row.requirement || !id(row.requirement.opportunityId)) throw new TypeError("checkContexts must bind each original P03 requirement");
    const built = buildCandidateCheckContext(row);
    if (built.contextHash !== row.contextHash) throw new TypeError("stale rubric/check context hash");
    const contextKey=row.requirement.opportunityId+"\0"+row.contextHash;
    if (contexts.has(contextKey)) throw new TypeError("check context pair identities must be unique");
    contexts.set(contextKey, built);
  }
  const indexed = new Map();
  for (const check of checks) {
    if (!object(check) || validateCandidateCheck(check).length) throw new TypeError("checks must contain only valid CandidateCheckV1 records");
    const key = String(check.candidateId) + "\0" + String(check.requirementId);
    const rows = new Map(check.checks.map(row => [row.type, row.status]));
    if (indexed.has(key)) indexed.set(key, null);
    else {
      const context = contexts.get(check.requirementId+"\0"+check.checkContextHash);
      const contextMatches = context && context.contextHash === check.checkContextHash && hash(context.requirement) === check.requirementHash;
      const adjudication = rows.get("adjudication");
      const validAdjudication = adjudication === "PASS" || adjudication === "NOT_APPLICABLE" && check.checks.find(row => row.type === "adjudication")?.reason === "no ambiguity requires editorial adjudication";
      const gemini = check.checks.find(row => row.type === "gemini");
      const validObservation = gemini?.status === "PASS" || gemini?.status === "NOT_APPLICABLE" && gemini.reason === "no mandatory observation route applies";
      indexed.set(key, contextMatches && validAdjudication && check.decision === "ELIGIBLE_FOR_EDITORIAL_REVIEW" &&
        [...USABLE_CHECKS].filter(type => !["adjudication","gemini"].includes(type)).every(type => rows.get(type) === "PASS") && validObservation ? check : null);
    }
  }
  return indexed;
}

function capabilityIndex(snapshot) {
  if (!object(snapshot) || snapshot.schemaVersion !== "CapabilitySnapshotV1" || !HASH.test(String(snapshot.registryHash)) || !Array.isArray(snapshot.treatments)) return null;
  const index = new Map();
  for (const row of snapshot.treatments) {
    if (!object(row) || !id(row.id) || !["enabled", "qualified", "blocked", "deprecated"].includes(row.status) || index.has(row.id) ||
      !Array.isArray(row.qualificationRefs) || !Array.isArray(row.fallbackTreatmentIds) ||
      !(row.requiredDataKinds === null || (Array.isArray(row.requiredDataKinds) && row.requiredDataKinds.every(id))) ||
      !(row.rendererDependencies === null || Array.isArray(row.rendererDependencies))) return null;
    index.set(row.id, row);
  }
  return index;
}

/** Summarize current, schema-valid candidates with current positive checks only. */
export function buildInventorySummary({candidates, checks, opportunities, capabilitySnapshot, checkContexts, dataValues, fallbackLadderPolicy = null} = {}) {
  if (!Array.isArray(candidates) || !Array.isArray(checks) || !Array.isArray(opportunities)) throw new TypeError("candidates, checks, and opportunities must be arrays");
  if (!opportunities.length) throw new TypeError("opportunities must contain the current plan inventory requirements");
  const opportunityIds = new Set();
  for (const opportunity of opportunities) {
    if (!object(opportunity) || !id(opportunity.opportunityId) || opportunityIds.has(opportunity.opportunityId)) throw new TypeError("opportunities must have unique, non-empty opportunityId values");
    opportunityIds.add(opportunity.opportunityId);
    if (Object.hasOwn(opportunity, "candidateTreatmentIds") &&
      (!Array.isArray(opportunity.candidateTreatmentIds) || !opportunity.candidateTreatmentIds.every(id))) throw new TypeError("opportunity candidateTreatmentIds must be non-empty strings");
    if (Object.hasOwn(opportunity, "dataRefs") &&
      (!Array.isArray(opportunity.dataRefs) || !opportunity.dataRefs.every(ref => object(ref) && id(ref.kind)))) throw new TypeError("opportunity dataRefs must contain typed data kinds");
  }
  const capabilities = capabilityIndex(capabilitySnapshot);
  const checkByPair = checkIndex(checks, checkContexts);
  if (dataValues !== undefined) {
    const checked = validateDataValueSet(dataValues);
    if (!checked.ok) throw new TypeError("invalid data value set: " + checked.errors.join("; "));
  }
  const valueRows = new Map((dataValues?.values || []).map(row => [row.valueId, row]));
  const byCandidate = new Map();
  for (const candidate of candidates) {
    if (validateCandidateV2(candidate).length) throw new TypeError("candidates must contain only valid CandidateV2 records");
    if (byCandidate.has(candidate.candidateId)) throw new TypeError("candidate IDs must be unique");
    if (candidate.providerId === "fixture-local" || !isCandidateV2Publishable(candidate)) continue;
    byCandidate.set(candidate.candidateId, candidate);
  }

  const usable = [];
  const usableByOpportunity = new Map();
  for (const opportunity of opportunities) {
    if (!object(opportunity) || !id(opportunity.opportunityId)) continue;
    const treatments = Array.isArray(opportunity.candidateTreatmentIds) ? opportunity.candidateTreatmentIds.filter(id) : [];
    const refs = Array.isArray(opportunity.dataRefs) ? opportunity.dataRefs : [];
    for (const candidateId of sorted(candidates.filter(object).map(row => row.candidateId).filter(id))) {
      const candidate = byCandidate.get(candidateId);
      const evidence = checkByPair.get(candidateId + "\0" + opportunity.opportunityId);
      if (!candidate || !evidence || evidence.candidateHash !== hash(candidate) || evidence.requirementHash !== hash(opportunity) || evidence.checkedPair&&(evidence.checkedPair.contentHash!==candidate.contentHash||evidence.checkedPair.requirementHash!==hash(opportunity)||evidence.checkedPair.sourceHash!==hash(evidence.checkedPair.source))) continue;
      const capCheck = evidence.checks.find(row => row.type === "capability");
      const checkedTreatments = capCheck?.evidenceRef?.sha256 ? treatments : [];
      const applicableTreatments = checkedTreatments.filter(treatmentId => {
        const row = capabilities?.get(treatmentId);
        return row && ["enabled", "qualified"].includes(row.status) &&
          refs.every(ref => object(ref) && id(ref.kind)) && treatmentDataSatisfied(row, candidateDataKinds(opportunity));
      });
      const stateRows = Object.entries(candidate.fieldStates).map(([field, state]) => ({field, state})).sort((a, b) => a.field.localeCompare(b.field));
      const entry = {
        candidateId,
        opportunityId: opportunity.opportunityId,
        kind: candidate.mediaType,
        provenance: candidate.provenance,
        rightsState: candidate.fieldStates.rights,
        technicalState: candidate.fieldStates.mimeType === "VALUE" && candidate.fieldStates.directUrl === "VALUE" ? "VALUE" : "UNKNOWN",
        relevanceState: candidate.relevance.warning === true || (candidate.relevance.score === null && candidate.relevance.coverage === null) ? "UNKNOWN" : "VALUE",
        fieldStates: stateRows,
        durationMs: candidate.technical.durationMs,
        treatmentOptions: sorted(applicableTreatments),
      };
      usable.push(entry);
      if (!usableByOpportunity.has(opportunity.opportunityId)) usableByOpportunity.set(opportunity.opportunityId, []);
      usableByOpportunity.get(opportunity.opportunityId).push(entry);
    }
  }

  // A designed option is generated from current evidence, not from a P05 media candidate.
  // Give it a stable identity so P07 can allocate it without laundering it through a media check.
  const dataFedTreatments = op => {
    const refs = Array.isArray(op.dataRefs) ? op.dataRefs : [];
    if (!refs.length) return [];
    let coordinateCount = 0;
    for (const ref of refs) {
      const refIds = Array.isArray(ref.refIds) ? [...new Set(ref.refIds)] : [];
      if (ref.kind === "media-candidate") continue; // Candidate ids are satisfied by checked inventory rows, never data values.
      if (!refIds.length) return [];
      if (EVIDENCE_FED.has(ref.kind)) continue;
      if (refIds.some(refId => valueRows.get(valueIdFor({opportunityId: op.opportunityId, dataKind: ref.kind, refId}))?.status !== "RESOLVED")) return [];
      if (ref.kind === "coordinates") coordinateCount += refIds.length;
    }
    if (refs.some(ref => ref.kind === "paired-states")) {
      const paired = (op.context?.sources || []).filter(source => source?.sourceRefId && source?.url).slice(0, 2);
      if (!paired.length || !paired.some(source => valueRows.get(valueIdFor({opportunityId: op.opportunityId, dataKind: "paired-media", refId: source.sourceRefId}))?.status === "RESOLVED")) return [];
    }
    const kinds = new Set(refs.map(ref => ref.kind));
    return (op.candidateTreatmentIds || []).filter(treatmentId => {
      const row = capabilities?.get(treatmentId);
      if (!(row?.status === "qualified" && Array.isArray(row.requiredDataKinds) && row.requiredDataKinds.length && treatmentDataSatisfied(row, kinds))) return false;
      if (!row.requiredDataKinds.includes("coordinates")) return true;
      const binding = COORDINATE_TREATMENT_BINDINGS[treatmentId];
      return Boolean(binding && coordinateCount >= binding.minPoints && (binding.maxPoints === null || coordinateCount <= binding.maxPoints));
    });
  };
  for (const op of opportunities) {
    const dataTreatments = dataFedTreatments(op);
    const evidenceCard = (op.candidateTreatmentIds || []).includes("evidence-card") && (op.dataRefs || []).some(ref => ref.kind === "source-claim" && ref.refIds?.length) && capabilities?.get("evidence-card")?.status === "qualified";
    const treatmentOptions = sorted([...dataTreatments, ...(evidenceCard ? ["evidence-card"] : [])]);
    if (!treatmentOptions.length) continue;
    const candidateId = `designed:${hash({opportunityId: op.opportunityId, treatmentIds: treatmentOptions, dataValueSetHash: dataValues?.dataValueSetHash || null}).slice(0, 24)}`;
    const entry = {candidateId, opportunityId: op.opportunityId, kind: "designed", provenance: DESIGNED_PROVENANCE, rightsState: "VALUE", technicalState: "NOT_APPLICABLE", relevanceState: "VALUE", fieldStates: [], durationMs: null, treatmentOptions};
    usable.push(entry);
    if (!usableByOpportunity.has(op.opportunityId)) usableByOpportunity.set(op.opportunityId, []);
    usableByOpportunity.get(op.opportunityId).push(entry);
  }
  const coverage = (predicate, satisfy) => {
    const rows = opportunities.filter(object).filter(predicate).map(opportunity => {
      const entries = usableByOpportunity.get(opportunity.opportunityId) || [];
      const covered = satisfy(opportunity, entries);
      const isReq = required(opportunity);
      return {opportunityId: opportunity.opportunityId, required: isReq, status: covered ? "COVERED" : isReq ? "GAP" : "OMITTED", candidateIds: sorted(entries.map(entry => entry.candidateId)), ...(!covered && !isReq ? {omissionEligible: true} : {})};
    });
    return {covered: rows.filter(row => row.status === "COVERED").length, total: rows.length, opportunities: rows};
  };
  // A data requirement is fed when every evidence kind carries retained refIds and every other kind is RESOLVED in the P04
  // data values; coordinate treatments also need a binding with enough resolved points.
  const abstractDataFed = op => claimLevelOf(op) === "abstract" && dataFedTreatments(op).length > 0;
  const baseCoverage = coverage(op => opportunityKind(op) === "base" || !isSignature(op) && !isOverlay(op) && !isData(op), (op, rows) => rows.length > 0 || abstractDataFed(op));
  const signatureCoverage = coverage(isSignature, (_op, rows) => rows.some(row => row.treatmentOptions.length > 0));
  const overlayCoverage = coverage(isOverlay, (_op, rows) => rows.some(row => row.treatmentOptions.length > 0));
  const dataCoverage = coverage(isData, (op, rows) => {
    if (dataFedTreatments(op).length) return true;
    const wanted = new Set((op.dataRefs || []).map(ref => ref?.candidateId).filter(id));
    return wanted.size > 0 && rows.some(row => wanted.has(row.candidateId));
  });
  const qualifiedTreatmentCoverage = coverage(op => (op.candidateTreatmentIds || []).length > 0,
    (op, rows) => (isData(op) && dataFedTreatments(op).length > 0) || abstractDataFed(op) || rows.some(row => row.treatmentOptions.some(treatmentId => capabilities?.get(treatmentId)?.status === "qualified")));
  const terminalGap = opportunities.filter(object).filter(required).flatMap(op => {
    const entries = usableByOpportunity.get(op.opportunityId) || [];
    const treatmentIds = Array.isArray(op.candidateTreatmentIds) ? op.candidateTreatmentIds : [];
    const qualified = treatmentIds.filter(treatmentId => capabilities?.get(treatmentId)?.status === "qualified" &&
      entries.some(entry => entry.treatmentOptions.includes(treatmentId)));
    const hasData = dataCoverage.opportunities.find(row => row.opportunityId === op.opportunityId)?.status === "COVERED";
    if (isData(op) && dataFedTreatments(op).length) return [];
    // W620: an abstract shot (W619 claim level: numbers, geography) is covered by a qualified data-fed chart or map treatment; it never
    // needs footage. Literal and representative shots are unchanged, and generated media is not involved.
    if (abstractDataFed(op)) return [];
    if (entries.length && (!treatmentIds.length || qualified.length) &&
      (!isSignature(op) && !isOverlay(op) || qualified.length) && (!isData(op) || hasData)) return [];
    const code = !entries.length || (isData(op) && !hasData) ? "NO_VALIDATED_INVENTORY" : !capabilities ? "CAPABILITY_SNAPSHOT_INVALID" : "NO_QUALIFIED_TREATMENT";
    return [{opportunityId: op.opportunityId, code, requiredness: String(op.requiredness ?? "MANDATORY").toUpperCase() === "ESSENTIAL" ? "REQUIRED" : String(op.requiredness ?? "MANDATORY").toUpperCase(), candidateIds: sorted(entries.map(entry => entry.candidateId)), treatmentIds: sorted(treatmentIds.filter(id))}];
  });
  const ladderPending = fallbackLadderPolicy ? terminalGap.filter(gap => {
    if (gap.code === "CAPABILITY_SNAPSHOT_INVALID") return false;
    const opportunity = opportunities.find(row => row.opportunityId === gap.opportunityId);
    const pairChecks = checks.filter(row => row.requirementId === gap.opportunityId);
    if (pairChecks.some(row => row.checks?.some(check => ["rights", "integrity"].includes(check.type) && check.status === "FAIL"))) return false;
    return planLadder(opportunity, fallbackLadderPolicy).some(rung => rung.steps.length);
  }).map(gap => ({...gap, status: "LADDER_PENDING", rungs: planLadder(opportunities.find(row => row.opportunityId === gap.opportunityId), fallbackLadderPolicy).map(rung => rung.id)})) : [];
  const pendingIds = new Set(ladderPending.map(row => row.opportunityId));
  const summary = {
    schemaVersion: "InventorySummaryV1",
    planHash: hash(opportunities),
    candidateHash: dataValues === undefined ? hash({candidates, checks}) : hash({candidates, checks, dataValueSetHash: dataValues.dataValueSetHash}),
    capabilitySnapshotHash: capabilities ? capabilitySnapshot.registryHash : null,
    usableByKind: Object.fromEntries(sorted(usable.map(row => row.kind)).map(kind => [kind, sorted(usable.filter(row => row.kind === kind).map(row => row.candidateId))])),
    usable,
    baseCoverage,
    signatureCoverage,
    overlayCoverage,
    dataCoverage,
    qualifiedTreatmentCoverage,
    ladderPending,
    terminalGap: terminalGap.filter(row => !pendingIds.has(row.opportunityId)),
  };
  const errors = schemaErrors(summary, SUMMARY_SCHEMA);
  if (errors.length) throw new TypeError("invalid inventory summary: " + errors.join("; "));
  return summary;
}

export function buildCoverageMatrix(summary) {
  if (schemaErrors(summary, SUMMARY_SCHEMA).length) throw new TypeError("InventorySummaryV1 is missing or malformed");
  const matrix = {schemaVersion: "CoverageMatrixV1", planHash: summary.planHash, candidateHash: summary.candidateHash,
    baseCoverage: summary.baseCoverage, signatureCoverage: summary.signatureCoverage, overlayCoverage: summary.overlayCoverage,
    dataCoverage: summary.dataCoverage, qualifiedTreatmentCoverage: summary.qualifiedTreatmentCoverage, ladderPending: summary.ladderPending, terminalGap: summary.terminalGap};
  const errors = schemaErrors(matrix, MATRIX_SCHEMA);
  if (errors.length) throw new TypeError("invalid coverage matrix: " + errors.join("; "));
  return matrix;
}

const isRealCandidateRow = row => (row.candidateIds || []).some(candidateId => !candidateId.startsWith("designed:"));
const isDesignedOnlyRow = row => row.status === "COVERED" && (row.candidateIds || []).every(candidateId => candidateId.startsWith("designed:"));

/**
 * Projected visual mix over the required base requirements. With `opportunities` whose every required row has a narration span,
 * shares are weighted by narration time (W710 part C: the viewer experiences seconds, not requirement ids; a 2 s beat and a 12 s
 * beat no longer weigh the same); otherwise by requirement count. designedOnlySpans lists the designed-only spans longest first,
 * so the gap report and recovery name narration time, not ids.
 */
export function projectInventoryMix(summary, targets, {opportunities = null, checks = null, reuseMax = 2} = {}) {
  const requiredRows = (summary?.baseCoverage?.opportunities || []).filter(row => row.required === true);
  const total = requiredRows.length;
  // W715: with the opportunities, a row is real only when the episode-wide placement gives it a shot of its own (a still never
  // twice in a section, no shot beyond its V10 reuse limit); capacities come from the P05 checks' approved moments when given.
  let isRealRow = isRealCandidateRow;
  if (Array.isArray(opportunities) && opportunities.length) {
    const capacity = new Map();
    for (const check of Array.isArray(checks) ? checks : []) if (homeUsable(check)) capacity.set(check.candidateId, Math.max(capacity.get(check.candidateId) || 1, shotCapacity(check)));
    const {sectionOf} = buildCoverageSections(opportunities.filter(object));
    const beats = requiredRows.filter(isRealCandidateRow).map(row => ({id: row.opportunityId,
      edges: row.candidateIds.filter(id => !id.startsWith("designed:")).map(shot => ({shot, capacity: capacity.get(shot) || 1, own: true}))}));
    const placed = placeShots(beats, {sectionOf: id => sectionOf.get(id)?.sectionId, reuseMax});
    isRealRow = row => placed.has(row.opportunityId);
  }
  const real = requiredRows.filter(isRealRow).length;
  const designedOnly = requiredRows.filter(isDesignedOnlyRow).length;
  const round = value => Math.round(value * 10000) / 10000;
  const spanById = new Map((Array.isArray(opportunities) ? opportunities : []).filter(object).map(op => [op.opportunityId, requirementSpanMs(op)]));
  const timed = total > 0 && requiredRows.every(row => spanById.get(row.opportunityId));
  const weight = row => timed ? spanById.get(row.opportunityId).endMs - spanById.get(row.opportunityId).startMs : 1;
  const sum = rows => rows.reduce((acc, row) => acc + weight(row), 0);
  const totalWeight = sum(requiredRows);
  const realShare = totalWeight ? round(sum(requiredRows.filter(isRealRow)) / totalWeight) : 1;
  const designedOnlyShare = totalWeight ? round(sum(requiredRows.filter(isDesignedOnlyRow)) / totalWeight) : 0;
  const violations = [];
  if (targets != null) {
    if (realShare < targets.minimumRealVisualShare) violations.push({key: "minimumRealVisualShare", actual: realShare, target: targets.minimumRealVisualShare});
    if (designedOnlyShare > targets.maximumDesignedShare) violations.push({key: "maximumDesignedShare", actual: designedOnlyShare, target: targets.maximumDesignedShare});
  }
  const projection = {total, real, designedOnly, realShare, designedOnlyShare, violations};
  if (!timed) return projection;
  const designedOnlySpans = requiredRows.filter(isDesignedOnlyRow).map(row => ({opportunityId: row.opportunityId, ...spanById.get(row.opportunityId)}))
    .sort((a, b) => (b.endMs - b.startMs) - (a.endMs - a.startMs) || a.startMs - b.startMs);
  return {...projection, basis: "narration-time", totalMs: totalWeight, designedOnlySpans};
}

const clock = ms => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;

export function validateInventoryGate({summary, coverageMatrix, mixTargets = null, opportunities = null, checks = null} = {}) {
  const errors = [];
  const summaryErrors = schemaErrors(summary, SUMMARY_SCHEMA);
  const matrixErrors = schemaErrors(coverageMatrix, MATRIX_SCHEMA);
  if (summaryErrors.length) errors.push(...summaryErrors.map(error => "summary: " + error));
  if (matrixErrors.length) errors.push(...matrixErrors.map(error => "coverageMatrix: " + error));
  if (!errors.length && (coverageMatrix.planHash !== summary.planHash || coverageMatrix.candidateHash !== summary.candidateHash ||
    ["baseCoverage", "signatureCoverage", "overlayCoverage", "dataCoverage", "qualifiedTreatmentCoverage", "ladderPending", "terminalGap"]
      .some(name => canonical(coverageMatrix[name]) !== canonical(summary[name])))) errors.push("coverage matrix identity does not match inventory summary");
  if (!errors.length) {
    const pending = new Set(summary.ladderPending.map(row => row.opportunityId));
    if (summary.ladderPending.some(row => !row.rungs?.length || row.status !== "LADDER_PENDING") || pending.size !== summary.ladderPending.length) errors.push("ladder-pending inventory rows are malformed or duplicated");
    const coverages = ["baseCoverage", "signatureCoverage", "overlayCoverage", "dataCoverage", "qualifiedTreatmentCoverage"];
    for (const name of coverages) {
      if (summary[name].opportunities.some(row => row.required && row.status !== "COVERED" && !pending.has(row.opportunityId))) errors.push("required " + name + " opportunities remain uncovered");
    }
  }
  if (!errors.length && summary.terminalGap.length) errors.push("required inventory or qualified-treatment opportunities remain unresolved");
  if (mixTargets != null) {
    const projection = projectInventoryMix(summary, mixTargets, {opportunities, checks});
    const spans = (projection.designedOnlySpans || []).slice(0, 5).map(row => `${clock(row.startMs)}-${clock(row.endMs)}`).join(", ");
    for (const violation of projection.violations) {
      errors.push(`projected visual mix misses channel target ${violation.key}: actual ${violation.actual} target ${violation.target}${projection.basis ? ` by ${projection.basis}` : ""}${spans ? `; longest designed-only spans ${spans}` : ""} (P06_MIX_SHORTFALL)`);
    }
  }
  const gate = {schemaVersion: "InventoryGateV1", planHash: summary?.planHash ?? null, candidateHash: summary?.candidateHash ?? null,
    status: errors.length ? "BLOCKED" : "PASS", errors};
  const gateErrors = schemaErrors(gate, GATE_SCHEMA);
  if (gateErrors.length) return {schemaVersion: "InventoryGateV1", planHash: null, candidateHash: null, status: "BLOCKED", errors: errors.concat(gateErrors)};
  return gate;
}
