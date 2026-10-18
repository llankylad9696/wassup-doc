import fs from "node:fs";
import {validate} from "./schema_check.mjs";
import {validateTreatmentParams} from "./treatment_registry.mjs";
import {fillRequiredEnumParams} from "./treatment_params.mjs";
import {canonicalHash} from "./data_source_router.mjs";

const fail = (code, message, details) => Object.assign(new Error(message), {code, ...(details ? {details} : {})});
const schema = JSON.parse(fs.readFileSync(new URL("../../schemas/TreatmentFallbackReceiptV1.schema.json", import.meta.url), "utf8"));
const hash = value => canonicalHash(value);

export function carryParameters(parameterOptions, registered) {
  const allowed = new Set(Object.keys(registered?.paramsSchema?.properties || {}));
  return (Array.isArray(parameterOptions) ? parameterOptions : []).filter(row => allowed.has(row.name));
}

export async function resolveTreatmentFallbacks({allocation, opportunities, inventory, registry, capabilitySnapshot, episodeId, runId, prepareBeat = beat => beat} = {}) {
  const capability = new Map((capabilitySnapshot?.treatments || []).map(row => [row.id, row]));
  const registered = new Map((registry?.treatments || []).map(row => [row.id, row]));
  const opportunityById = new Map((opportunities || []).map(row => [row.opportunityId, row]));
  const beats = [], rows = [], failures = [];
  for (const beat of allocation?.beats || []) {
    const options = [{treatmentId: beat.treatmentId, candidateId: beat.candidateId, source: "selected"}, ...(beat.fallbackChain || []).map(row => ({treatmentId: row.treatmentId, candidateId: row.candidateId, source: "ranked-fallback"}))];
    const attempts = [];
    const tryOption = async option => {
      const trial = {...beat, treatmentId: option.treatmentId, candidateId: option.candidateId, parameterOptions: option.source === "selected" ? beat.parameterOptions : carryParameters(beat.parameterOptions, registered.get(option.treatmentId))};
      const current = capability.get(option.treatmentId), treatment = registered.get(option.treatmentId);
      if (!current || current.status !== "qualified") { attempts.push({treatmentId: option.treatmentId, candidateId: option.candidateId, source: option.source, outcome: "FAILED", code: "TREATMENT_UNQUALIFIED", reason: `treatment ${option.treatmentId} is not qualified in the current capability snapshot`}); return null; }
      if (!treatment) { attempts.push({treatmentId: option.treatmentId, candidateId: option.candidateId, source: option.source, outcome: "FAILED", code: "TREATMENT_UNREGISTERED", reason: `treatment ${option.treatmentId} is not registered`}); return null; }
      const filledParams = fillRequiredEnumParams(treatment, trial.parameterOptions);
      if (filledParams.filled.length) { trial.parameterOptions = filledParams.parameterOptions; trial.rationale = `${trial.rationale || ""} [engine default: ${filledParams.filled.map(item => `${item.name}=${item.value}`).join(", ")}]`.trim(); }
      let prepared;
      try { prepared = await prepareBeat(trial); } catch (error) { attempts.push({treatmentId: option.treatmentId, candidateId: option.candidateId, source: option.source, outcome: "FAILED", code: "DATA_BINDING_FAILED", reason: String(error?.message || error).slice(0, 500)}); return null; }
      const errors = validateTreatmentParams(treatment, Object.fromEntries((prepared.parameterOptions || []).map(row => [row.name, row.value])));
      if (errors.length) { attempts.push({treatmentId: option.treatmentId, candidateId: option.candidateId, source: option.source, outcome: "FAILED", code: "PARAMS_INVALID", reason: errors.join("; ").slice(0, 500)}); return null; }
      attempts.push({treatmentId: option.treatmentId, candidateId: option.candidateId, source: option.source, outcome: "PASS", code: null, reason: null});
      return {beat: prepared, final: {treatmentId: option.treatmentId, candidateId: option.candidateId, source: option.source}};
    };
    let passed = null;
    for (const option of options) { passed = await tryOption(option); if (passed) break; }
    if (!passed) {
      const ids = beat.opportunityIds || [];
      const affected = ids.map(id => opportunityById.get(id));
      const defaultTreatmentId = registry?.defaultTreatment;
      const defaultQualified = capability.get(defaultTreatmentId)?.status === "qualified";
      const alreadyUsed = options.some(option => option.treatmentId === defaultTreatmentId && option.candidateId === beat.candidateId);
      const allowed = affected.length > 0 && affected.every(op => op && (op.kind === "base" || op.requiredness === "optional")) && defaultQualified && !alreadyUsed && (inventory?.usable || []).some(row => ids.includes(row.opportunityId) && row.candidateId === beat.candidateId && (row.treatmentOptions || []).includes(defaultTreatmentId));
      if (allowed) passed = await tryOption({treatmentId: defaultTreatmentId, candidateId: beat.candidateId, source: "safety-net"});
    }
    // Batch rule: every failing beat is collected in this pass, so one block names the whole set instead of one beat per run.
    if (!passed) { failures.push({beatId: beat.beatId, attempts, message: `P10 beat ${beat.beatId}: every ranked treatment failed (${attempts.map(row => `${row.treatmentId}:${row.code}${row.reason ? ` [${String(row.reason).slice(0, 200)}]` : ""}`).join(", ")}) and no safety net applies`}); continue; }
    beats.push(passed.beat);
    rows.push({beatId: beat.beatId, opportunityIds: [...(beat.opportunityIds || [])], attempts, final: passed.final, safetyNetReason: passed.final.source === "safety-net" ? `every ranked treatment failed P10 validation: ${attempts.filter(row => row.outcome === "FAILED").map(row => row.code).join(", ")}` : null});
  }
  if (failures.length) {
    const byTreatment = {};
    for (const row of failures) for (const attempt of row.attempts) byTreatment[`${attempt.treatmentId}:${attempt.code}`] = (byTreatment[`${attempt.treatmentId}:${attempt.code}`] || 0) + 1;
    throw fail("COVERAGE_BLOCK", `${failures.length} of ${(allocation?.beats || []).length} beats failed: ${failures.slice(0, 3).map(row => row.message).join("; ")}${failures.length > 3 ? ` (+${failures.length - 3} more)` : ""}; failed attempts by treatment ${JSON.stringify(byTreatment)}`, {attempts: failures[0].attempts, beats: failures});
  }
  const nextAllocation = {...allocation, beats};
  const receipt = {schemaVersion: "TreatmentFallbackReceiptV1", episodeId, runId, allocationId: allocation.allocationId, rows};
  receipt.receiptHash = hash(receipt);
  return {allocation: nextAllocation, receipt};
}

export function verifyTreatmentFallbackReceipt({receipt, renderGraph, allocation, episodeId, runId} = {}) {
  const errors = validate(receipt, schema);
  if (receipt?.episodeId !== episodeId || receipt?.runId !== runId || receipt?.allocationId !== allocation?.allocationId) errors.push("fallback receipt identity differs from the current run and allocation");
  const {receiptHash, ...body} = receipt || {};
  if (receiptHash !== hash(body)) errors.push("receiptHash does not recompute");
  if (JSON.stringify(receipt?.rows?.map(row => row.beatId)) !== JSON.stringify(allocation?.beats?.map(row => row.beatId))) errors.push("fallback receipt beats differ from allocation");
  for (const row of receipt?.rows || []) {
    const beat = allocation?.beats?.find(item => item.beatId === row.beatId);
    if (!beat) continue;
    const expected = [{treatmentId: beat.treatmentId, candidateId: beat.candidateId}, ...(beat.fallbackChain || [])];
    const ranked = row.attempts.filter(attempt => attempt.source !== "safety-net");
    if (ranked.length > expected.length || ranked.some((attempt, index) => attempt.treatmentId !== expected[index]?.treatmentId || attempt.candidateId !== expected[index]?.candidateId)) errors.push(`fallback attempts for ${row.beatId} are not a ranked prefix`);
    if (row.attempts.at(-1)?.outcome !== "PASS" || row.attempts.at(-1)?.treatmentId !== row.final?.treatmentId || row.attempts.at(-1)?.candidateId !== row.final?.candidateId || row.attempts.at(-1)?.source !== row.final?.source) errors.push(`fallback final for ${row.beatId} is not the final passing attempt`);
    if (row.final?.source === "selected" && row.attempts.length !== 1) errors.push(`selected treatment ${row.beatId} has unexpected attempts`);
    if (row.final?.source === "ranked-fallback" && row.attempts.length < 2) errors.push(`ranked fallback ${row.beatId} lacks a failed selection`);
    if (row.final?.source === "safety-net" && (ranked.length !== expected.length || ranked.some(attempt => attempt.outcome !== "FAILED") || !row.safetyNetReason)) errors.push(`safety net ${row.beatId} was not reached after every ranked option failed`);
    if (row.final?.source !== "safety-net" && row.safetyNetReason !== null) errors.push(`unexpected safety-net reason for ${row.beatId}`);
    if (!(renderGraph?.nodes || []).some(node => node.kind === "visual" && node.beatId === row.beatId && node.treatmentId === row.final?.treatmentId && node.wordStartMs === beat.wordStartMs)) errors.push(`render graph does not contain the final treatment for ${row.beatId}`);
  }
  return {ok: errors.length === 0, errors};
}
