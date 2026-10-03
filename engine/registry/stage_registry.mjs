import registryDocument from "./stage_registry.json" with { type: "json" };
import { createStageContract, serializeDeterministic, validateStageContract } from "../contracts/stage_contract.mjs";

export const STAGE_REGISTRY_SCHEMA_VERSION = registryDocument.schemaVersion;
export const STAGE_REGISTRY_ID = registryDocument.registryId;
export const STAGE_REGISTRY = Object.freeze(
  registryDocument.stages.map((stage) => Object.freeze(stage))
);
// Historical contracts remain readable by direct legacy tests. Production must
// always select the independently validated P registry through the active map.
export const LEGACY_STAGE_REGISTRY = STAGE_REGISTRY;

export function loadProductionStageRegistry({root = process.cwd()} = {}) {
  // Lazy import avoids making the historical registry depend on build tooling.
  return import("../../build/tools/execution_map.mjs").then(({loadExecutionMap}) => {
    const map = loadExecutionMap(root);
    return Object.freeze(map.stages.map(stage => Object.freeze({...stage})));
  });
}

const STAGE_ID = /^S(?:0[1-9]|[12][0-9]|30)$/;

function dependencyStageId(dependency) {
  if (typeof dependency !== "string") return null;
  const match = dependency.match(/^(S(?:0[1-9]|[12][0-9]|30))(?:$|:)/);
  return match?.[1] ?? null;
}

/** Validate only registry shape and references; no stage execution is performed. */
export function validateStageRegistry(registry = STAGE_REGISTRY) {
  const errors = [];
  if (!Array.isArray(registry)) return { valid: false, errors: ["registry must be an array"] };
  if (registry.length !== 30) errors.push("registry must contain exactly 30 stages");
  const ids = new Set();
  const ownerPaths = new Set();
  for (const stage of registry) {
    if (!stage || typeof stage !== "object") {
      errors.push("registry contains a non-object stage");
      continue;
    }
    if (!STAGE_ID.test(stage.id ?? "")) errors.push(`invalid stage id: ${stage.id}`);
    if (ids.has(stage.id)) errors.push(`duplicate stage id: ${stage.id}`);
    ids.add(stage.id);
    const paths = stage.pathOwnership?.ownedPaths ?? [];
    for (const path of paths) {
      if (ownerPaths.has(path)) errors.push(`duplicate owned path: ${path}`);
      ownerPaths.add(path);
    }
    const contractResult = validateStageContract({
      schemaVersion: 1,
      stageId: stage.id,
      stageName: stage.name,
      status: "pending",
      inputs: stage.inputs,
      outputs: stage.outputs,
      dependencies: stage.dependencies,
      ownerPath: stage.ownerPath,
      owner: stage.owner,
      pathOwnership: stage.pathOwnership,
      verificationHooks: stage.verificationHooks,
      acceptanceGate: stage.acceptanceGate
    });
    if (!contractResult.valid) errors.push(`${stage.id}: ${contractResult.errors.join(", ")}`);
  }
  for (let index = 1; index <= 30; index += 1) {
    const expected = `S${String(index).padStart(2, "0")}`;
    if (!ids.has(expected)) errors.push(`missing stage id: ${expected}`);
  }
  for (const stage of registry) {
    for (const dependency of stage.dependencies ?? []) {
      const id = dependencyStageId(dependency);
      if (id && !ids.has(id)) errors.push(`${stage.id} references missing dependency ${id}`);
    }
  }
  return { valid: errors.length === 0, errors };
}

export function listStages() {
  return STAGE_REGISTRY.map((stage) => stage);
}

export function getStage(stageId) {
  return STAGE_REGISTRY.find((stage) => stage.id === stageId);
}

export function stageContract(stageId, bindings = {}) {
  const stage = getStage(stageId);
  if (!stage) throw new RangeError(`unknown stage: ${stageId}`);
  return createStageContract(stage, bindings);
}

export function registryFingerprint() {
  return serializeDeterministic({
    schemaVersion: STAGE_REGISTRY_SCHEMA_VERSION,
    registryId: STAGE_REGISTRY_ID,
    stages: STAGE_REGISTRY
  });
}

const initialValidation = validateStageRegistry();
if (!initialValidation.valid) {
  throw new Error(`invalid stage registry: ${initialValidation.errors.join("; ")}`);
}
