import { baseInput, digest, hashField, isObject, nonEmptyArray, requireSucceeded } from "../../S08/media-provider-preflight/media_common.mjs";

export const MEDIA_PLAN_SCHEMA_VERSION = 1;
const COVERAGE_ENTITY_FIELDS = new Set(["entityId", "type", "normalizedLabel", "priority", "evidenceClass", "sourceIds", "claimIds", "allocationIds", "beatIds"]);

export function validateCoverageEntityProjection(projection = {}, allocations = []) {
  const errors = [];
  if (projection.flowId !== "pool-first-v1") errors.push("coverage projection flowId must be pool-first-v1");
  for (const field of ["flowIdentitySha256", "sourcePlanSha256", "sourceLedgerSha256", "coverageEntitiesSha256"]) hashField(projection[field], field, errors);
  if (!Number.isInteger(projection.coverageProjectionVersion) || projection.coverageProjectionVersion < 1) errors.push("coverageProjectionVersion must be a positive integer");
  if (!Array.isArray(projection.coverageEntities) || projection.coverageEntities.length === 0) {
    errors.push("coverageEntities must be a non-empty array");
    return { valid: false, errors };
  }
  if (!Array.isArray(allocations)) errors.push("allocations must be an array when coverageEntities are present");
  const allocationIds = new Set((allocations || []).map(row => row?.id).filter(value => typeof value === "string"));
  const entityIds = new Set();
  let previousEntityId = null;
  for (const [index, entity] of projection.coverageEntities.entries()) {
    if (!isObject(entity)) { errors.push(`coverageEntities[${index}] must be an object`); continue; }
    const extra = Object.keys(entity).find(field => !COVERAGE_ENTITY_FIELDS.has(field));
    if (extra) errors.push(`coverageEntities[${index}] has unsupported field ${extra}`);
    for (const field of ["entityId", "type", "normalizedLabel", "evidenceClass"]) {
      if (typeof entity[field] !== "string" || !entity[field].trim()) errors.push(`coverageEntities[${index}].${field} must be non-empty`);
    }
    if (!Number.isInteger(entity.priority) || entity.priority <= 0) errors.push(`coverageEntities[${index}].priority must be a positive integer`);
    if (!Array.isArray(entity.beatIds) || entity.beatIds.length === 0) errors.push(`coverageEntities[${index}].beatIds must be non-empty`);
    for (const field of ["sourceIds", "claimIds", "allocationIds", "beatIds"]) {
      const values = entity[field];
      if (!Array.isArray(values) || values.some(value => typeof value !== "string" || !value.trim())) {
        errors.push(`coverageEntities[${index}].${field} must contain non-empty strings`);
        continue;
      }
      if (new Set(values).size !== values.length || values.some((value, valueIndex) => valueIndex > 0 && values[valueIndex - 1] >= value)) errors.push(`coverageEntities[${index}].${field} must be unique and sorted`);
    }
    if (!Array.isArray(entity.allocationIds) || entity.allocationIds.length === 0) errors.push(`coverageEntities[${index}].allocationIds must be non-empty`);
    else for (const allocationId of entity.allocationIds) if (!allocationIds.has(allocationId)) errors.push(`coverageEntities[${index}] references unknown allocation ${allocationId}`);
    if (typeof entity.entityId === "string") {
      if (entityIds.has(entity.entityId)) errors.push(`coverageEntities repeats entityId ${entity.entityId}`);
      if (previousEntityId !== null && entity.entityId <= previousEntityId) errors.push("coverageEntities must be sorted by entityId");
      entityIds.add(entity.entityId);
      previousEntityId = entity.entityId;
    }
  }
  if (projection.coverageEntitiesSha256 !== digest(projection.coverageEntities)) errors.push("coverageEntitiesSha256 does not match canonical coverageEntities");
  return { valid: errors.length === 0, errors };
}

export function validateMediaPlanInput(input = {}) {
  const errors = [];
  baseInput(input, "S09", errors);
  requireSucceeded(input.preflight, "S08", "preflight", errors);
  if (typeof input.durationMs !== "number" || !Number.isFinite(input.durationMs) || input.durationMs <= 0) errors.push("durationMs must be positive");
  if (!nonEmptyArray(input.allocations, "allocations", errors)) return { valid: errors.length === 0, errors };
  input.allocations.forEach((allocation, index) => {
    if (!isObject(allocation)) { errors.push(`allocations[${index}] must be an object`); return; }
    if (typeof allocation.id !== "string" || allocation.id.trim() === "") errors.push(`allocations[${index}].id is required`);
    if (!Number.isFinite(allocation.startMs) || !Number.isFinite(allocation.endMs) || allocation.endMs <= allocation.startMs) errors.push(`allocations[${index}] must have a positive start/end interval`);
    if (allocation.startMs < 0 || allocation.endMs > input.durationMs) errors.push(`allocations[${index}] must fit within durationMs`);
    if (typeof allocation.intent !== "string" || allocation.intent.trim() === "") errors.push(`allocations[${index}].intent is required`);
  });
  if (input.terminalSelections !== undefined) {
    if (!Array.isArray(input.terminalSelections)) errors.push("terminalSelections must be an array when supplied");
    else {
      const allocationIds = new Set(input.allocations.map(row => row?.id).filter(value => typeof value === "string"));
      const seen = new Set();
      for (const [index, row] of input.terminalSelections.entries()) {
        if (!isObject(row)) { errors.push(`terminalSelections[${index}] must be an object`); continue; }
        if (row.outcome !== "designed-selected" || !["designed-scene", "evidence-card"].includes(row.tier)) errors.push(`terminalSelections[${index}] must be a selected designed-scene or evidence-card rung`);
        if (typeof row.allocationId !== "string" || !allocationIds.has(row.allocationId)) errors.push(`terminalSelections[${index}] references an unknown allocation`);
        else if (seen.has(row.allocationId)) errors.push(`terminalSelections repeats allocation ${row.allocationId}`);
        else seen.add(row.allocationId);
        if (typeof row.name !== "string" || !row.name.trim()) errors.push(`terminalSelections[${index}].name is required`);
        if (typeof row.treatmentId !== "string" || !row.treatmentId.trim()) errors.push(`terminalSelections[${index}].treatmentId is required`);
        if (row.tier === "evidence-card" && row.assignmentResolution !== "evidence-card") errors.push(`terminalSelections[${index}] evidence-card requires assignmentResolution=evidence-card`);
      }
    }
  }
  return { valid: errors.length === 0, errors };
}

export function validateMediaPlanOutput(output = {}) {
  const errors = [];
  if (!isObject(output)) return { valid: false, errors: ["output must be an object"] };
  if (output.schemaVersion !== MEDIA_PLAN_SCHEMA_VERSION) errors.push("schemaVersion mismatch");
  if (output.stageId !== "S09") errors.push("stageId must be S09");
  if (output.status !== "succeeded") errors.push("status must be succeeded");
  if (!Array.isArray(output.allocations)) errors.push("allocations must be an array");
  hashField(output.planHash, "planHash", errors);
  const projection = isObject(output.plan) ? output.plan : output;
  const coverageFields = ["flowIdentitySha256", "sourcePlanSha256", "sourceLedgerSha256", "coverageProjectionVersion", "coverageEntities", "coverageEntitiesSha256"];
  const hasCoverageFields = coverageFields.some(field => Object.hasOwn(projection, field));
  if (projection.flowId === "legacy-per-slot-v1" && !hasCoverageFields) return { valid: errors.length === 0, errors };
  if (projection.flowId !== undefined || hasCoverageFields) errors.push(...validateCoverageEntityProjection(projection, projection.allocations || output.allocations).errors);
  return { valid: errors.length === 0, errors };
}
