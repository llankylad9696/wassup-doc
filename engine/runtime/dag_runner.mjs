import { createHash } from "node:crypto";

import {
  STAGE_STATUS,
  createStageContract,
  serializeDeterministic,
  validateStageContract
} from "../contracts/stage_contract.mjs";
import {
  STAGE_REGISTRY,
  STAGE_REGISTRY_ID,
  registryFingerprint,
  validateStageRegistry
} from "../registry/stage_registry.mjs";

export const DAG_SCHEMA_VERSION = 1;
export const CHECKPOINT_SCHEMA_VERSION = 1;

export const DAG_ISSUE_TYPE = Object.freeze({
  INVALID_REGISTRY: "invalid_registry",
  INVALID_STAGE: "invalid_stage",
  MISSING_DEPENDENCY: "missing_dependency",
  CYCLE: "cycle_detected",
  INVALID_CHECKPOINT: "invalid_checkpoint",
  CHECKPOINT_MISMATCH: "checkpoint_mismatch",
  INVALID_TRANSITION: "invalid_transition",
  UNKNOWN_STAGE: "unknown_stage"
});

const STAGE_REF = /^(S(?:0[1-9]|[12][0-9]|30))(?:$|:)/;
const STAGE_ID = /^S(?:0[1-9]|[12][0-9]|30)$/;
const SUCCESS_STATUSES = new Set([STAGE_STATUS.SUCCEEDED, STAGE_STATUS.SKIPPED]);
const TERMINAL_STATUSES = new Set([
  STAGE_STATUS.SUCCEEDED,
  STAGE_STATUS.SKIPPED,
  STAGE_STATUS.FAILED,
  STAGE_STATUS.BLOCKED,
  STAGE_STATUS.DEFERRED
]);

function stageNumber(stageId) {
  return Number(stageId.slice(1));
}

function compareStageIds(a, b) {
  return stageNumber(a) - stageNumber(b) || a.localeCompare(b);
}

function dependencyId(value) {
  if (typeof value !== "string") return null;
  return value.match(STAGE_REF)?.[1] ?? null;
}

function clone(value) {
  if (Array.isArray(value)) return value.map(clone);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clone(item)]));
  }
  return value;
}

function issue(type, details = {}) {
  return { type, ...details };
}

function digest(value) {
  return createHash("sha256").update(serializeDeterministic(value)).digest("hex");
}

function validateStageShape(stage) {
  if (!stage || typeof stage !== "object") return ["stage must be an object"];
  const result = validateStageContract({
    schemaVersion: 1,
    stageId: stage.id,
    stageName: stage.name,
    status: STAGE_STATUS.PENDING,
    inputs: stage.inputs,
    outputs: stage.outputs,
    dependencies: stage.dependencies,
    ownerPath: stage.ownerPath,
    owner: stage.owner,
    pathOwnership: stage.pathOwnership,
    verificationHooks: stage.verificationHooks,
    acceptanceGate: stage.acceptanceGate
  });
  return result.valid ? [] : result.errors;
}

/**
 * Build and validate the stage DAG without executing a stage, provider, hook or gate.
 * Dependencies that are not stage references are external prerequisites and are retained
 * in the result but are intentionally not evaluated by this foundation runner.
 */
export function buildDependencyGraph(registry = STAGE_REGISTRY, { strict = true } = {}) {
  const issues = [];
  if (!Array.isArray(registry)) {
    return { schemaVersion: DAG_SCHEMA_VERSION, valid: false, issues: [issue(DAG_ISSUE_TYPE.INVALID_REGISTRY, { message: "registry must be an array" })] };
  }

  if (strict) {
    const result = validateStageRegistry(registry);
    if (!result.valid) issues.push(issue(DAG_ISSUE_TYPE.INVALID_REGISTRY, { errors: result.errors }));
  }

  const byId = new Map();
  for (const stage of registry) {
    const shapeErrors = validateStageShape(stage);
    if (shapeErrors.length > 0) {
      issues.push(issue(DAG_ISSUE_TYPE.INVALID_STAGE, { stageId: stage?.id ?? null, errors: shapeErrors }));
      continue;
    }
    if (byId.has(stage.id)) {
      issues.push(issue(DAG_ISSUE_TYPE.INVALID_STAGE, { stageId: stage.id, errors: ["duplicate stage id"] }));
      continue;
    }
    byId.set(stage.id, stage);
  }

  const nodes = [...byId.keys()].sort(compareStageIds);
  const edges = Object.fromEntries(nodes.map((id) => [id, []]));
  const externalDependencies = Object.fromEntries(nodes.map((id) => [id, []]));
  for (const stageId of nodes) {
    for (const dependency of byId.get(stageId).dependencies ?? []) {
      const dependencyStage = dependencyId(dependency);
      if (!dependencyStage) {
        externalDependencies[stageId].push(dependency);
        continue;
      }
      if (!byId.has(dependencyStage)) {
        issues.push(issue(DAG_ISSUE_TYPE.MISSING_DEPENDENCY, {
          stageId,
          dependency,
          dependencyStage
        }));
        continue;
      }
      edges[dependencyStage].push(stageId);
    }
    edges[stageId].sort(compareStageIds);
    externalDependencies[stageId].sort();
  }

  const indegree = Object.fromEntries(nodes.map((id) => [id, 0]));
  for (const source of nodes) for (const target of edges[source]) indegree[target] += 1;
  const ready = nodes.filter((id) => indegree[id] === 0).sort(compareStageIds);
  const topologicalOrder = [];
  while (ready.length > 0) {
    const current = ready.shift();
    topologicalOrder.push(current);
    for (const target of edges[current]) {
      indegree[target] -= 1;
      if (indegree[target] === 0) {
        ready.push(target);
        ready.sort(compareStageIds);
      }
    }
  }

  if (topologicalOrder.length !== nodes.length) {
    const remaining = nodes.filter((id) => !topologicalOrder.includes(id));
    issues.push(issue(DAG_ISSUE_TYPE.CYCLE, { stages: remaining }));
  }

  return {
    schemaVersion: DAG_SCHEMA_VERSION,
    valid: issues.length === 0,
    issues,
    nodes,
    edges,
    externalDependencies,
    topologicalOrder: issues.some((item) => item.type === DAG_ISSUE_TYPE.CYCLE) ? [] : topologicalOrder,
    registryId: registry === STAGE_REGISTRY ? STAGE_REGISTRY_ID : undefined,
    registryFingerprint: digest(registry)
  };
}

function initialStates(registry, bindings) {
  return Object.fromEntries(
    [...registry].sort((a, b) => compareStageIds(a.id, b.id)).map((stage) => {
      const stageBindings = bindings?.[stage.id] ?? {};
      return [stage.id, {
        stageId: stage.id,
        status: stageBindings.status ?? STAGE_STATUS.PENDING,
        attempt: stageBindings.attempt ?? 0,
        inputBindings: clone(stageBindings.inputBindings ?? []),
        outputBindings: clone(stageBindings.outputBindings ?? []),
        evidenceHash: stageBindings.evidenceHash,
        reason: stageBindings.reason
      }];
    })
  );
}

function dependencyStates(stage, states) {
  return (stage.dependencies ?? [])
    .map(dependencyId)
    .filter(Boolean)
    .map((stageId) => ({ stageId, status: states[stageId]?.status ?? null }));
}

export class DagRunner {
  constructor({
    registry = STAGE_REGISTRY,
    graph = buildDependencyGraph(registry),
    runIdentity,
    projectIdentity,
    episodeIdentity,
    bindings,
    hookAdapter,
    gateAdapter
  } = {}) {
    if (!graph.valid) throw new TypeError(`invalid DAG: ${graph.issues.map((item) => item.type).join(", ")}`);
    if (typeof runIdentity !== "string" || runIdentity.trim() === "") throw new TypeError("runIdentity is required");
    this.registry = [...registry];
    this.graph = graph;
    this.runIdentity = runIdentity;
    this.projectIdentity = projectIdentity;
    this.episodeIdentity = episodeIdentity;
    this.hookAdapter = hookAdapter;
    this.gateAdapter = gateAdapter;
    this.sequence = 0;
    this.states = initialStates(this.registry, bindings);
  }

  stage(stageId) {
    const stage = this.registry.find((item) => item.id === stageId);
    if (!stage) throw new RangeError(`unknown stage: ${stageId}`);
    return stage;
  }

  contracts() {
    return this.graph.topologicalOrder.map((stageId) => {
      const state = this.states[stageId];
      return createStageContract(this.stage(stageId), {
        runIdentity: this.runIdentity,
        projectIdentity: this.projectIdentity,
        episodeIdentity: this.episodeIdentity,
        status: state.status,
        inputBindings: state.inputBindings,
        outputBindings: state.outputBindings,
        evidenceHash: state.evidenceHash
      });
    });
  }

  readyStages() {
    return this.graph.topologicalOrder.filter((stageId) => {
      const state = this.states[stageId];
      if (state.status !== STAGE_STATUS.PENDING && state.status !== STAGE_STATUS.READY) return false;
      const deps = dependencyStates(this.stage(stageId), this.states);
      return deps.every(({ status }) => SUCCESS_STATUSES.has(status));
    });
  }

  status(stageId) {
    if (!this.states[stageId]) throw new RangeError(`unknown stage: ${stageId}`);
    return clone(this.states[stageId]);
  }

  transition(stageId, status, details = {}) {
    if (!this.states[stageId]) return { ok: false, issue: issue(DAG_ISSUE_TYPE.UNKNOWN_STAGE, { stageId }) };
    if (!Object.values(STAGE_STATUS).includes(status)) {
      return { ok: false, issue: issue(DAG_ISSUE_TYPE.INVALID_TRANSITION, { stageId, status, reason: "unknown status" }) };
    }
    const prior = this.states[stageId];
    const allowed = {
      [STAGE_STATUS.PENDING]: new Set([STAGE_STATUS.READY, STAGE_STATUS.RUNNING, STAGE_STATUS.SKIPPED, STAGE_STATUS.BLOCKED, STAGE_STATUS.DEFERRED, STAGE_STATUS.FAILED]),
      [STAGE_STATUS.READY]: new Set([STAGE_STATUS.RUNNING, STAGE_STATUS.SKIPPED, STAGE_STATUS.BLOCKED, STAGE_STATUS.DEFERRED, STAGE_STATUS.FAILED]),
      [STAGE_STATUS.RUNNING]: new Set([STAGE_STATUS.SUCCEEDED, STAGE_STATUS.SKIPPED, STAGE_STATUS.BLOCKED, STAGE_STATUS.DEFERRED, STAGE_STATUS.FAILED]),
      [STAGE_STATUS.SUCCEEDED]: new Set(),
      [STAGE_STATUS.SKIPPED]: new Set(),
      [STAGE_STATUS.DEFERRED]: new Set([STAGE_STATUS.READY, STAGE_STATUS.RUNNING, STAGE_STATUS.DEFERRED]),
      [STAGE_STATUS.BLOCKED]: new Set([STAGE_STATUS.READY, STAGE_STATUS.BLOCKED]),
      [STAGE_STATUS.FAILED]: new Set([STAGE_STATUS.FAILED])
    };
    if (prior.status !== status && !allowed[prior.status].has(status)) {
      return { ok: false, issue: issue(DAG_ISSUE_TYPE.INVALID_TRANSITION, { stageId, from: prior.status, to: status }) };
    }
    this.states[stageId] = {
      ...prior,
      ...clone(details),
      stageId,
      status,
      attempt: status === STAGE_STATUS.RUNNING ? prior.attempt + 1 : prior.attempt
    };
    this.sequence += 1;
    return { ok: true, state: this.status(stageId), sequence: this.sequence };
  }

  /** Execute one caller-supplied stage function; no-op adapters never evaluate gates. */
  async runStage(stageId, execute, { context = {} } = {}) {
    const ready = this.readyStages();
    if (!ready.includes(stageId)) {
      return { ok: false, issue: issue(DAG_ISSUE_TYPE.INVALID_TRANSITION, { stageId, reason: "stage is not ready" }) };
    }
    this.transition(stageId, STAGE_STATUS.RUNNING);
    const contract = createStageContract(this.stage(stageId), {
      runIdentity: this.runIdentity,
      projectIdentity: this.projectIdentity,
      episodeIdentity: this.episodeIdentity,
      status: STAGE_STATUS.RUNNING
    });
    // These observations are intentionally non-authoritative.  A no-op adapter
    // must never turn an unevaluated hook or gate into a passing stage.
    const hookObservation = this.hookAdapter?.evaluate?.(contract, context) ?? null;
    const gateObservation = this.gateAdapter?.evaluate?.(contract, context) ?? null;
    let result;
    try {
      result = await execute(contract, { hookObservation, gateObservation });
    } catch (error) {
      this.transition(stageId, STAGE_STATUS.FAILED, { reason: error?.message ?? String(error) });
      return { ok: false, state: this.status(stageId), error };
    }
    const nextStatus = result?.status ?? STAGE_STATUS.SUCCEEDED;
    const transition = this.transition(stageId, nextStatus, result ?? {});
    return { ...transition, result: clone(result), hookObservation: clone(hookObservation), gateObservation: clone(gateObservation) };
  }

  checkpoint({ recordedAt, metadata } = {}) {
    return createCheckpointEnvelope(this, { recordedAt, metadata });
  }
}

export function createCheckpointEnvelope(runner, { recordedAt, metadata } = {}) {
  if (!(runner instanceof DagRunner)) throw new TypeError("runner must be a DagRunner");
  const envelope = {
    schemaVersion: CHECKPOINT_SCHEMA_VERSION,
    checkpointType: "engine-runtime-dag",
    runIdentity: runner.runIdentity,
    projectIdentity: runner.projectIdentity,
    episodeIdentity: runner.episodeIdentity,
    registryId: runner.graph.registryId ?? null,
    registryFingerprint: runner.graph.registryFingerprint,
    topologicalOrder: [...runner.graph.topologicalOrder],
    sequence: runner.sequence,
    states: clone(runner.states),
    metadata: clone(metadata ?? {}),
    recordedAt: recordedAt ?? null
  };
  return {
    ...envelope,
    envelopeHash: digest(envelope)
  };
}

export function restoreDagRunner(checkpoint, options = {}) {
  const issues = [];
  if (!checkpoint || checkpoint.schemaVersion !== CHECKPOINT_SCHEMA_VERSION || checkpoint.checkpointType !== "engine-runtime-dag") {
    issues.push(issue(DAG_ISSUE_TYPE.INVALID_CHECKPOINT, { reason: "schema or checkpointType mismatch" }));
  }
  if (checkpoint?.envelopeHash) {
    const { envelopeHash, ...body } = checkpoint;
    if (digest(body) !== envelopeHash) issues.push(issue(DAG_ISSUE_TYPE.INVALID_CHECKPOINT, { reason: "envelopeHash mismatch" }));
  }
  const registry = options.registry ?? STAGE_REGISTRY;
  const graph = options.graph ?? buildDependencyGraph(registry);
  if (!graph.valid) issues.push(...graph.issues);
  if (checkpoint?.registryFingerprint && checkpoint.registryFingerprint !== graph.registryFingerprint) {
    issues.push(issue(DAG_ISSUE_TYPE.CHECKPOINT_MISMATCH, { reason: "registry fingerprint mismatch" }));
  }
  if (options.runIdentity && checkpoint?.runIdentity !== options.runIdentity) {
    issues.push(issue(DAG_ISSUE_TYPE.CHECKPOINT_MISMATCH, { reason: "run identity mismatch" }));
  }
  if (issues.length > 0) return { ok: false, issues };
  const runner = new DagRunner({ ...options, registry, graph, runIdentity: checkpoint.runIdentity ?? options.runIdentity, projectIdentity: checkpoint.projectIdentity ?? options.projectIdentity, episodeIdentity: checkpoint.episodeIdentity ?? options.episodeIdentity });
  for (const [stageId, state] of Object.entries(checkpoint.states ?? {})) {
    if (!runner.states[stageId]) return { ok: false, issues: [issue(DAG_ISSUE_TYPE.UNKNOWN_STAGE, { stageId })] };
    runner.states[stageId] = clone(state);
  }
  runner.sequence = Number.isInteger(checkpoint.sequence) && checkpoint.sequence >= 0 ? checkpoint.sequence : 0;
  return { ok: true, runner };
}

export function graphFingerprint(graph) {
  return digest({ nodes: graph.nodes, edges: graph.edges, externalDependencies: graph.externalDependencies });
}
