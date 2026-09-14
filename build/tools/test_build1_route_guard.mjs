#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {execFileSync, spawnSync} from "node:child_process";
import {isBuild1LikeTask, normalizeBuild1Envelope} from "./lib/build1_sol_authority.mjs";
import {syncWorkflowWorkOrders, loadWorkOrderStore, WorkOrderState} from "./lib/work_orders.mjs";
import {AutopilotSupervisor, hasDuplicateBuild1WorkflowRows, reasoningSidecarPaths, taskFor} from "./lib/autopilot_supervisor.mjs";
import {createReasoningAdapter} from "./autopilot.mjs";

const sourceRoot = process.cwd();
const root = fs.mkdtempSync(path.join(os.tmpdir(), "build1-route-guard-"));
fs.mkdirSync(path.join(root, "build", "config"), {recursive: true});
fs.mkdirSync(path.join(root, "build", "runtime"), {recursive: true});
fs.copyFileSync(path.join(sourceRoot, "build", "config", "worker_orchestration.json"), path.join(root, "build", "config", "worker_orchestration.json"));
fs.writeFileSync(path.join(root, "build", "runtime", "build_delegation.json"), JSON.stringify({
  schemaVersion: 1, status: "active", authority: "delegated-by-user", authorizedBy: "user",
  delegationId: "build1-route-test-delegation", capabilities: ["architecture-orchestration"],
}));
const inputPath = path.join(root, "inputs", "task.json");
fs.mkdirSync(path.dirname(inputPath), {recursive: true});
fs.writeFileSync(inputPath, JSON.stringify({task: "route-guard"}));
execFileSync("git", ["init", "-q"], {cwd: root});
execFileSync("git", ["-c", "user.name=Build1 Route Test", "-c", "user.email=build1-route@example.invalid", "add", "."], {cwd: root});
execFileSync("git", ["-c", "user.name=Build1 Route Test", "-c", "user.email=build1-route@example.invalid", "commit", "-qm", "fixture"], {cwd: root});
const repoTreeHash = execFileSync("git", ["rev-parse", "HEAD"], {cwd: root, encoding: "utf8"}).trim();
const inputHashes = {"inputs/task.json": crypto.createHash("sha256").update(fs.readFileSync(inputPath)).digest("hex")};
const orderId = "WO-EP742-S06-BUILD1";
const authority = {
  schemaVersion: 1, authority_id: "astra-route-guard-001", issuer: "Astra", authority: "delegated-by-user", authorizedBy: "user",
  delegationId: "build1-route-test-delegation", responseId: "resp_build1_route_guard_001", scope: "Build-1",
  target: {workorder_id: orderId}, repo_tree_hash: repoTreeHash, input_hashes: inputHashes,
  issued_at: "2026-09-08T00:00:00.000Z", expires_at: "2099-09-08T00:00:00.000Z", nonce: "route-guard-nonce-001", status: "APPROVED",
  route: {provider: "agent-space", route: "gpt-6-astra", model: "gpt-6-astra", credential: "AGENT_SPACE_API_KEY", telemetry: {provider: {status: "complete"}, projectKey: {status: "complete"}}},
  signature: {scheme: "user-delegation", keyId: "build1-route-test-delegation", value: "state-bound"},
};

assert.equal(isBuild1LikeTask({stage: "S06", workflowStep: "author-grocery-research-queries", executionOnly: true}), true);
assert.equal(isBuild1LikeTask({stage: "S06", workflowStep: "author-grocery-research-queries"}), false, "legacy unscoped S06 remains generic");
assert.equal(isBuild1LikeTask({stage: "S06", inputs: {executionOnly: true}}), true, "nested execution marker is Build-1-like");
assert.equal(isBuild1LikeTask({stage: "S06", workerOrchestration: {provider: "agent-space"}}), true, "orchestration provider marker is Build-1-like");
assert.equal(isBuild1LikeTask({stage: "S06", workerOrchestration: {adapter: "agent-space"}}), true, "orchestration adapter marker is Build-1-like");
assert.equal(isBuild1LikeTask({stage: "S06", model: {provider: "agent-space"}}), true, "model provider marker is Build-1-like");
assert.equal(isBuild1LikeTask({stage: "S06", inputs: {model: {adapter: "agent-space"}}}), true, "nested model adapter marker is Build-1-like");
assert.equal(isBuild1LikeTask({stage: "S06", build1WorkerModel: "gpt-5.6-luna"}), true, "dedicated worker declaration is Build-1-like");
assert.throws(() => syncWorkflowWorkOrders({
  root, episode: "EP742", jobId: "missing-authority", stage: "S06",
  workflow: [{id: "author-grocery-research-queries", kind: "author", executionOnly: true}],
}), error => error.code === "BUILD1_AUTHORITY_MISSING");
assert.throws(() => syncWorkflowWorkOrders({
  root, episode: "EP742", jobId: "marker-parent", stage: "S06", build1Marker: true,
  workflow: [{id: "author-grocery-research-queries", kind: "author"}],
}), error => error.code === "BUILD1_AUTHORITY_MISSING");
assert.throws(() => syncWorkflowWorkOrders({
  root, episode: "EP742", jobId: "downgrade", stage: "S06", buildScope: "Build-1", build1AuthorityRequired: true, build1Authority: authority,
  workflow: [{id: "author-grocery-research-queries", kind: "author", workOrderId: orderId, buildScope: "legacy"}],
}), error => error.code === "BUILD1_SCOPE_CONFLICT");
assert.throws(() => syncWorkflowWorkOrders({
  root, episode: "EP742", jobId: "nested-downgrade", stage: "S06", build_scope: "Build-1", build1_authority_required: true, build1_authority: authority,
  workflow: [{id: "author-grocery-research-queries", kind: "author", workOrderId: orderId, inputs: {build_scope: "legacy"}}],
}), error => error.code === "BUILD1_SCOPE_CONFLICT");
assert.throws(() => syncWorkflowWorkOrders({
  root, episode: "EP742", jobId: "duplicate-target", stage: "S06",
  workflow: [
    {id: "author-one", kind: "author", workOrderId: orderId, buildScope: "Build-1", build1AuthorityRequired: true, build1Authority: authority, inputHashes},
    {id: "author-two", kind: "author", workOrderId: orderId, buildScope: "Build-1", build1AuthorityRequired: true, build1Authority: authority, inputHashes},
  ],
}), error => error.code === "BUILD1_AUTHORITY_TARGET");
const authorityWithoutScope = {...authority};
delete authorityWithoutScope.scope;
assert.throws(() => syncWorkflowWorkOrders({
  root, episode: "EP742", jobId: "multi-missing-scope", stage: "S06", build1Authority: authorityWithoutScope,
  workflow: [{id: "author-one", kind: "author"}, {id: "author-two", kind: "author"}],
}), error => error.code === "BUILD1_AUTHORITY_MISSING", "multi-step authority-bearing workflows cannot synthesize a missing scope");
assert.throws(() => syncWorkflowWorkOrders({
  root, episode: "EP742", jobId: "multi-missing-authority", stage: "S06", buildScope: "Build-1", build1AuthorityRequired: true,
  workflow: [{id: "author-one", kind: "author"}, {id: "author-two", kind: "author"}],
}), error => error.code === "BUILD1_AUTHORITY_MISSING", "multi-step Build-1 workflows require per-step authority");
assert.throws(() => syncWorkflowWorkOrders({
  root, episode: "EP742", jobId: "multi-parent-authority", stage: "S06", buildScope: "Build-1", build1AuthorityRequired: true, build1Authority: authority,
  workflow: [{id: "author-one", kind: "author", buildScope: "Build-1", build1AuthorityRequired: true, build1Authority: authority}, {id: "author-two", kind: "author", buildScope: "Build-1", build1AuthorityRequired: true, build1Authority: authority}],
}), error => error.code === "BUILD1_AUTHORITY_TARGET", "multi-step Build-1 workflows reject one inherited target-bound parent authority");
assert.throws(() => syncWorkflowWorkOrders({
  root, episode: "EP742", jobId: "parent-worker-only", stage: "S06", build1WorkerModel: "gpt-5.6-luna",
  workflow: [{id: "author-one", kind: "author"}],
}), error => error.code === "BUILD1_AUTHORITY_MISSING", "parent-only worker declarations cannot bypass scope and authority checks");
const malformedAliases = [
  [{buildScope: "Build-1", build_scope: ""}, "BUILD1_SCOPE_CONFLICT", "empty competing scope"],
  [{buildScope: "Build-1", build1AuthorityRequired: "yes"}, "BUILD1_SCOPE_CONFLICT", "wrong-type authority requirement"],
  [{buildScope: "Build-1", build1AuthorityRequired: true, build1Authority: "not-an-envelope"}, "BUILD1_SCOPE_CONFLICT", "wrong-type authority"],
  [{buildScope: "Build-1", build1AuthorityRequired: true, build1Authority: authority, build1WorkerModel: ""}, "BUILD1_SCOPE_CONFLICT", "empty worker"],
  [{buildScope: "Build-1", build1AuthorityRequired: true, build1Authority: authority, provider: "agent-space", adapter: ""}, "BUILD1_SCOPE_CONFLICT", "empty provider alias"],
  [{buildScope: "Build-1", build1AuthorityRequired: true, build1Authority: authority, workOrderId: ""}, "BUILD1_AUTHORITY_TARGET", "empty work-order id"],
  [{buildScope: "Build-1", build1AuthorityRequired: true, build1Authority: authority, inputs: {build_scope: ""}}, "BUILD1_SCOPE_CONFLICT", "empty nested scope"],
  [{buildScope: "Build-1", build1AuthorityRequired: true, build1Authority: authority, inputs: {adapter: ""}}, "BUILD1_SCOPE_CONFLICT", "empty nested provider alias"],
  [{buildScope: "Build-1", build1AuthorityRequired: true, build1Authority: authority, workerOrchestration: {build1WorkerModel: ""}}, "BUILD1_SCOPE_CONFLICT", "empty orchestration worker"],
  [{buildScope: "Build-1", build1AuthorityRequired: true, build1Authority: authority, model: {provider: ""}}, "BUILD1_SCOPE_CONFLICT", "empty model provider alias"],
  [{buildScope: "Build-1", build1AuthorityRequired: true, build1Authority: authority, inputs: {workorder_id: ""}}, "BUILD1_AUTHORITY_TARGET", "empty nested work-order id"],
];
for (const [metadata, code, label] of malformedAliases) {
  const normalized = normalizeBuild1Envelope(metadata);
  assert(Object.values(normalized.malformedAliases).some(values => values.length), `${label} is recorded as malformed`);
  assert.throws(() => syncWorkflowWorkOrders({root, episode: "EP742", jobId: `malformed-${label.replaceAll(/[^a-z]+/gi, "-")}`, stage: "S06", workflow: [{id: "malformed", kind: "author", ...metadata}]}), error => error.code === code, `${label} is rejected before durable projection`);
}

// Parent aliases must be validated before coalescing.  A malformed sibling may not be
// discarded merely because the canonical alias happens to be valid.
const malformedParentAliases = [
  [{buildScope: "Build-1", build1AuthorityRequired: true, build1_authority_required: "yes", build1Authority: authority}, "BUILD1_SCOPE_CONFLICT", "wrong-type parent authority requirement"],
  [{buildScope: "Build-1", build1AuthorityRequired: true, build1Authority: authority, build1_authority: null}, "BUILD1_SCOPE_CONFLICT", "null competing parent authority"],
  [{buildScope: "Build-1", build1AuthorityRequired: true, build1Authority: authority, build1WorkerModel: "gpt-5.6-luna", build1_worker_model: null}, "BUILD1_SCOPE_CONFLICT", "null competing parent worker"],
];
for (const [metadata, code, label] of malformedParentAliases) {
  const jobId = `malformed-parent-${label.replaceAll(/[^a-z]+/gi, "-")}`;
  assert.throws(() => syncWorkflowWorkOrders({
    root, episode: "EP742", jobId, stage: "S06", ...metadata,
    workflow: [{id: "parent-malformed", kind: "author", workOrderId: orderId, buildScope: "Build-1", build1AuthorityRequired: true, build1Authority: authority}],
  }), error => error.code === code, `${label} is rejected before parent alias coalescing`);
  assert.equal(fs.existsSync(path.join(root, "production", "jobs", jobId, "work_orders.json")), false, `${label} publishes no runnable store`);
}

const store = syncWorkflowWorkOrders({
  root, episode: "EP742", jobId: "valid-authority", stage: "S06",
  workflow: [{id: "author-grocery-research-queries", kind: "author", workOrderId: orderId, buildScope: "Build-1", build1AuthorityRequired: true, build1Authority: authority, build1WorkerModel: "gpt-5.6-luna", inputHashes}],
});
const persisted = store.orders[orderId];
assert.equal(persisted.status, WorkOrderState.READY);
assert.equal(persisted.buildScope, "Build-1");
assert.equal(persisted.build1WorkerModel, "gpt-5.6-luna");
assert.equal(persisted.build1Authority.target.workorder_id, orderId);
assert.deepEqual(persisted.inputHashes, inputHashes);
assert.equal(loadWorkOrderStore({root, episode: "EP742", jobId: "valid-authority"}).orders[orderId].status, WorkOrderState.READY);
const snakeStore = syncWorkflowWorkOrders({
  root, episode: "EP742", jobId: "snake-authority", stage: "S06", build_scope: "Build-1", build1_authority_required: true, build1_authority: authority, build1_worker_model: "gpt-5.6-luna",
  workflow: [{id: "snake-author", kind: "author", workorder_id: orderId}],
});
assert.equal(snakeStore.orders[orderId].build1Authority.authority_id, authority.authority_id, "snake-case authority survives sync planning");
assert.equal(snakeStore.orders[orderId].build1Authority.target.workorder_id, orderId, "snake-case authority remains target-bound");
assert.equal(snakeStore.orders[orderId].build1WorkerModel, "gpt-5.6-luna", "snake-case worker survives sync planning");

const authorityTwo = {...authority, authority_id: "astra-route-guard-002", target: {workorder_id: "WO-EP742-S06-BUILD1-2"}, nonce: "route-guard-nonce-002"};
const multiStore = syncWorkflowWorkOrders({
  root, episode: "EP742", jobId: "multi-authority", stage: "S06",
  workflow: [
    {id: "author-one", kind: "author", workOrderId: orderId, buildScope: "Build-1", build1AuthorityRequired: true, build1Authority: authority, inputHashes},
    {id: "author-two", kind: "author", workOrderId: "WO-EP742-S06-BUILD1-2", buildScope: "Build-1", build1AuthorityRequired: true, build1Authority: authorityTwo, inputHashes},
  ],
});
assert.equal(multiStore.orders[orderId].build1Authority.authority_id, authority.authority_id);
assert.equal(multiStore.orders["WO-EP742-S06-BUILD1-2"].build1Authority.authority_id, authorityTwo.authority_id);

const task = taskFor(
  {id: "author-grocery-research-queries", kind: "author", workOrderId: orderId, buildScope: "Build-1", build1AuthorityRequired: true, build1Authority: authority, build1WorkerModel: "gpt-5.6-luna", inputs: ["inputs/task.json"], artifacts: ["outputs/query.json"]},
  {id: "S06"}, {episode: "EP742", jobId: "valid-authority"}, root, {adapter: "opencode-go", model: "ox-alpha-free"}, root,
);
assert.equal(task.model.adapter, "agent-space");
assert.equal(task.model.model, "gpt-5.6-luna");
assert.equal(task.build1AuthorityCheck.ok, true);
const nestedTask = taskFor(
  {id: "author-grocery-research-queries", kind: "author", inputs: ["inputs/task.json"], artifacts: ["outputs/query.json"]},
  {id: "S06", inputs: {build_scope: "Build-1", build1_authority_required: true, build1_authority: authority, build1_worker_model: "gpt-5.6-luna", workorder_id: orderId}}, {episode: "EP742", jobId: "valid-authority"}, root, {adapter: "opencode-go", model: "ox-alpha-free"}, root,
);
assert.equal(nestedTask.model.adapter, "agent-space");
assert.equal(nestedTask.workOrderId, orderId);
assert.throws(() => taskFor({id: "author-grocery-research-queries", kind: "author", inputs: ["inputs/task.json"], artifacts: ["outputs/query.json"]}, {id: "S06", executionOnly: true}, {episode: "EP742", jobId: "missing"}, root, {adapter: "opencode-go", model: "ox-alpha-free"}, root), error => error.code === "BUILD1_AUTHORITY_MISSING");
assert.throws(() => taskFor({id: "author-grocery-research-queries", kind: "author", buildScope: "legacy", inputs: ["inputs/task.json"], artifacts: ["outputs/query.json"]}, {id: "S06", buildScope: "Build-1", build1AuthorityRequired: true, build1Authority: authority}, {episode: "EP742", jobId: "valid-authority"}, root, {adapter: "opencode-go", model: "ox-alpha-free"}, root), error => error.code === "BUILD1_SCOPE_CONFLICT");
assert.throws(() => taskFor(
  {id: "author-grocery-research-queries", kind: "author", workOrderId: "WO-other", buildScope: "Build-1", build1AuthorityRequired: true, build1Authority: authority, build1WorkerModel: "gpt-5.6-luna", inputs: ["inputs/task.json"], artifacts: ["outputs/query.json"]},
  {id: "S06"}, {episode: "EP742", jobId: "valid-authority"}, root, {adapter: "opencode-go", model: "ox-alpha-free"}, root,
), error => error.code === "BUILD1_AUTHORITY_TARGET");
assert.throws(() => taskFor(
  {id: "author-grocery-research-queries", kind: "author", workOrderId: orderId, inputs: {workorder_id: "WO-other"}, buildScope: "Build-1", build1AuthorityRequired: true, build1Authority: authority, build1WorkerModel: "gpt-5.6-luna", artifacts: ["outputs/query.json"]},
  {id: "S06"}, {episode: "EP742", jobId: "valid-authority"}, root, {adapter: "opencode-go", model: "ox-alpha-free"}, root,
), error => error.code === "BUILD1_AUTHORITY_TARGET", "top-level and nested work-order aliases must not be silently preferred");
assert.throws(() => taskFor({id: "author-grocery-research-queries", kind: "author", executionOnly: true}, {id: "S06"}, {episode: "EP742", jobId: "missing"}, root, {adapter: "opencode-go", model: "ox-alpha-free"}, root), error => error.code === "BUILD1_AUTHORITY_MISSING");
assert.throws(() => taskFor({id: "author-grocery-research-queries", kind: "author"}, {id: "S06", executionOnly: true}, {episode: "EP742", jobId: "suppressed", executionOnly: false}, root, {adapter: "opencode-go", model: "ox-alpha-free"}, root), error => error.code === "BUILD1_AUTHORITY_MISSING", "a stage marker must not be suppressed by a false job marker");
assert.throws(() => taskFor({id: "author-grocery-research-queries", kind: "author"}, {id: "S06", buildScope: "Build-1", inputs: {build_scope: "legacy"}}, {episode: "EP742", jobId: "parent-conflict"}, root, {adapter: "opencode-go", model: "ox-alpha-free"}, root), error => error.code === "BUILD1_SCOPE_CONFLICT", "conflicting parent scope aliases must fail before merge");
assert.throws(() => taskFor({id: "author-grocery-research-queries", kind: "author", buildScope: null}, {id: "S06", buildScope: "Build-1"}, {episode: "EP742", jobId: "empty-child-scope"}, root, {adapter: "opencode-go", model: "ox-alpha-free"}, root), error => error.code === "BUILD1_SCOPE_CONFLICT", "an empty child scope cannot erase inherited Build-1 scope");
assert.throws(() => taskFor({id: "author-grocery-research-queries", kind: "author"}, {id: "S06", buildScope: null, executionOnly: true}, {episode: "EP742", jobId: "empty-stage-scope"}, root, {adapter: "opencode-go", model: "ox-alpha-free"}, root), error => error.code === "BUILD1_SCOPE_CONFLICT", "an empty stage scope is rejected before dispatch");
assert.throws(() => taskFor({id: "author-grocery-research-queries", kind: "author"}, {id: "S06"}, {episode: "EP742", jobId: "empty-job-scope", buildScope: null, build1AuthorityRequired: true}, root, {adapter: "opencode-go", model: "ox-alpha-free"}, root), error => error.code === "BUILD1_SCOPE_CONFLICT", "an empty job scope is rejected before dispatch");
assert.throws(() => taskFor({id: "author-grocery-research-queries", kind: "author", buildScope: "Build-1", build1AuthorityRequired: true, build1Authority: authority, build1_authority: {...authority, authority_id: "competing-generic"}, workOrderId: orderId}, {id: "S06"}, {episode: "EP742", jobId: "authority-alias-conflict"}, root, {adapter: "opencode-go", model: "ox-alpha-free"}, root), error => error.code === "BUILD1_SCOPE_CONFLICT", "generic and canonical authority aliases must agree");
assert.throws(() => taskFor({id: "author-grocery-research-queries", kind: "author", buildScope: "Build-1", build1AuthorityRequired: true, build1Authority: authority, build1_authority: {...authority, nonce: "changed-content"}, workOrderId: orderId}, {id: "S06"}, {episode: "EP742", jobId: "authority-content-conflict"}, root, {adapter: "opencode-go", model: "ox-alpha-free"}, root), error => error.code === "BUILD1_SCOPE_CONFLICT", "same-ID authorities with changed content must not be silently accepted");
assert.throws(() => taskFor({id: "author-grocery-research-queries", kind: "author", build1WorkerModel: "gpt-5.6-luna"}, {id: "S06"}, {episode: "EP742", jobId: "worker-only"}, root, {adapter: "opencode-go", model: "ox-alpha-free"}, root), error => error.code === "BUILD1_AUTHORITY_MISSING" || error.code === "BUILD1_SCOPE_CONFLICT", "worker-only Build-1 declarations cannot fall through to a generic route");
assert.throws(() => taskFor(
  {id: "stage-downgrade-step", kind: "author"},
  {id: "S06", build1AuthorityRequired: false},
  {episode: "EP742", jobId: "scoped-job", buildScope: "Build-1", build1AuthorityRequired: true, build1Authority: authority, build1WorkerModel: "gpt-5.6-luna"},
  root, {adapter: "opencode-go", model: "ox-alpha-free"}, root,
), error => error.code === "BUILD1_SCOPE_CONFLICT", "a stage cannot disable authority inherited from a scoped job");
{
  const jobId = "scoped-job-stage-downgrade", episode = "EP742", jobDir = path.join(root, "production", "jobs", jobId);
  fs.writeFileSync(path.join(root, "build", "config", "llm_routing.json"), JSON.stringify({ceilings: {productionCeiling: "cheap"}}));
  fs.mkdirSync(jobDir, {recursive: true});
  fs.writeFileSync(path.join(jobDir, "job.json"), JSON.stringify({jobId, episode, inputs: {audio: "inputs/task.json", script: "inputs/task.json"}, state: {status: "claimed", startupComplete: true}}));
  let providerCalls = 0;
  const supervisor = new AutopilotSupervisor({root, executor: {}, reasoningAdapter: {run: () => { providerCalls += 1; return {ok: true}; }}, instanceId: "scoped-job-stage-downgrade", processId: 99108, now: () => Date.now(), isProcessAlive: () => false});
  const job = {jobId, episode, buildScope: "Build-1", build1AuthorityRequired: true, build1Authority: authority, build1WorkerModel: "gpt-5.6-luna", state: {}};
  const stage = {id: "S06", build1AuthorityRequired: false, outerSupervisor: {workflow: [{id: "downgrade-step", kind: "author", artifact: "outputs/downgrade.json"}]}};
  assert.equal(supervisor.acquireLease(jobDir, job, {reasoning: {tier: "cheap", codexModel: "fixture-cheap-model"}, costPolicy: "build/config/llm_routing.json"}), true);
  const result = supervisor.executeWorkflow(stage, job, jobDir, {reasoning: {tier: "cheap", codexModel: "fixture-cheap-model"}, costPolicy: "build/config/llm_routing.json"});
  assert.equal(result.code, "BUILD1_SCOPE_CONFLICT", "outer supervisor rejects a stage-level authority downgrade");
  assert.equal(providerCalls, 0, "stage downgrade is rejected before provider dispatch");
  assert.equal(fs.existsSync(path.join(jobDir, "work_orders.json")), false, "stage downgrade publishes no runnable work orders");
}

// Every supported worker alias participates in Build-1 routing.  A forbidden generic
// declaration cannot be ignored in favour of a Luna default or a child refinement.
const forbiddenWorkerCases = [
  [{workerModel: "ox-alpha-free"}, "job.generic"],
  [{worker: "ox-alpha-free"}, "stage.generic"],
  [{inputs: {workerModel: "ox-alpha-free"}}, "step.nested"],
  [{model: {model: "ox-alpha-free"}}, "step.model"],
  [{workerOrchestration: {workerModel: "ox-alpha-free"}}, "stage.orchestration"],
];
for (const [level, label] of forbiddenWorkerCases) {
  const baseStep = {id: `forbidden-${label.replaceAll(/[^a-z]+/gi, "-")}`, kind: "author", workOrderId: orderId, buildScope: "Build-1", build1AuthorityRequired: true, build1Authority: authority, build1WorkerModel: "gpt-5.6-luna", inputHashes};
  const stageLevel = label.startsWith("stage") ? {...level} : {id: "S06"};
  const jobLevel = label.startsWith("job") ? {episode: "EP742", jobId: `forbidden-${label}`, ...level} : {episode: "EP742", jobId: `forbidden-${label}`};
  const stepLevel = label.startsWith("step") ? {...baseStep, ...level} : baseStep;
  assert.throws(() => taskFor(stepLevel, stageLevel, jobLevel, root, {adapter: "opencode-go", model: "ox-alpha-free"}, root), error => error.code === "BUILD1_WORKER_FORBIDDEN", `${label} is rejected before provider dispatch`);
}

const taskFile = path.join(root, "task.json"), outputFile = path.join(root, "result.json");
fs.writeFileSync(taskFile, JSON.stringify({runId: "guard-run", episode: "EP742", stage: "S06", workflowStep: "author-grocery-research-queries", executionOnly: true, allowedArtifacts: ["outputs/query.json"], model: {adapter: "opencode-go", model: "ox-alpha-free"}}));
const bridge = spawnSync(process.execPath, [path.join(sourceRoot, "build", "tools", "episode_worker_bridge.mjs"), "--task", taskFile, "--output", outputFile], {cwd: root, encoding: "utf8"});
assert.equal(bridge.status, 2, "Build-1-like bridge task must stop before provider invocation");
const bridgeResult = JSON.parse(fs.readFileSync(outputFile, "utf8"));
assert.equal(bridgeResult.classification, "build1-authority-invalid");
assert.equal(bridgeResult.code, "BUILD1_AUTHORITY_MISSING");
assert.equal(bridgeResult.providerCalls, 0);

const bridgeTask = {runId: "scoped-guard-run", episode: "EP742", stage: "S06", workflowStep: "author-grocery-research-queries", buildScope: "Build-1", build1AuthorityRequired: true, build1Authority: authority, build1WorkerModel: "gpt-5.6-luna", allowedArtifacts: ["outputs/query.json"], inputEvidence: [{path: "inputs/task.json", sha256: inputHashes["inputs/task.json"], exists: true}], model: {adapter: "agent-space", model: "gpt-5.6-luna"}};
fs.writeFileSync(taskFile, JSON.stringify({...bridgeTask, inputEvidence: {path: "inputs/task.json"}}));
const malformedEvidence = spawnSync(process.execPath, [path.join(sourceRoot, "build", "tools", "episode_worker_bridge.mjs"), "--task", taskFile, "--output", outputFile], {cwd: root, encoding: "utf8"});
assert.equal(malformedEvidence.status, 2);
const malformedEvidenceResult = JSON.parse(fs.readFileSync(outputFile, "utf8"));
assert.equal(malformedEvidenceResult.code, "BUILD1_INPUT_EVIDENCE");
assert.equal(malformedEvidenceResult.providerCalls, 0);
fs.writeFileSync(taskFile, JSON.stringify({...bridgeTask, inputEvidence: [{path: "inputs\\task.json", sha256: inputHashes["inputs/task.json"]}, {path: "inputs/task.json", sha256: inputHashes["inputs/task.json"]}]}));
const duplicateEvidence = spawnSync(process.execPath, [path.join(sourceRoot, "build", "tools", "episode_worker_bridge.mjs"), "--task", taskFile, "--output", outputFile], {cwd: root, encoding: "utf8"});
assert.equal(duplicateEvidence.status, 2);
const duplicateEvidenceResult = JSON.parse(fs.readFileSync(outputFile, "utf8"));
assert.equal(duplicateEvidenceResult.code, "BUILD1_INPUT_EVIDENCE");
assert.equal(duplicateEvidenceResult.providerCalls, 0);
fs.writeFileSync(taskFile, JSON.stringify(bridgeTask));
const missingTarget = spawnSync(process.execPath, [path.join(sourceRoot, "build", "tools", "episode_worker_bridge.mjs"), "--task", taskFile, "--output", outputFile], {cwd: root, encoding: "utf8"});
assert.equal(missingTarget.status, 2);
const missingTargetResult = JSON.parse(fs.readFileSync(outputFile, "utf8"));
assert.equal(missingTargetResult.code, "BUILD1_AUTHORITY_TARGET");
assert.equal(missingTargetResult.providerCalls, 0);
fs.writeFileSync(taskFile, JSON.stringify({...bridgeTask, workOrderId: "WO-other"}));
const mismatchedTarget = spawnSync(process.execPath, [path.join(sourceRoot, "build", "tools", "episode_worker_bridge.mjs"), "--task", taskFile, "--output", outputFile], {cwd: root, encoding: "utf8"});
assert.equal(mismatchedTarget.status, 2);
const mismatchedTargetResult = JSON.parse(fs.readFileSync(outputFile, "utf8"));
assert.equal(mismatchedTargetResult.code, "BUILD1_AUTHORITY_TARGET");
assert.equal(mismatchedTargetResult.providerCalls, 0);
fs.writeFileSync(taskFile, JSON.stringify({...bridgeTask, inputs: {workorder_id: "WO-other"}}));
const nestedMismatchedTarget = spawnSync(process.execPath, [path.join(sourceRoot, "build", "tools", "episode_worker_bridge.mjs"), "--task", taskFile, "--output", outputFile], {cwd: root, encoding: "utf8"});
assert.equal(nestedMismatchedTarget.status, 2);
const nestedMismatchedTargetResult = JSON.parse(fs.readFileSync(outputFile, "utf8"));
assert.equal(nestedMismatchedTargetResult.code, "BUILD1_AUTHORITY_TARGET");
assert.equal(nestedMismatchedTargetResult.providerCalls, 0);
fs.writeFileSync(taskFile, JSON.stringify({...bridgeTask, workOrderId: orderId, inputs: {workorder_id: "WO-other"}}));
const conflictingTarget = spawnSync(process.execPath, [path.join(sourceRoot, "build", "tools", "episode_worker_bridge.mjs"), "--task", taskFile, "--output", outputFile], {cwd: root, encoding: "utf8"});
assert.equal(conflictingTarget.status, 2);
const conflictingTargetResult = JSON.parse(fs.readFileSync(outputFile, "utf8"));
assert.equal(conflictingTargetResult.code, "BUILD1_AUTHORITY_TARGET");
assert.equal(conflictingTargetResult.providerCalls, 0);
fs.writeFileSync(taskFile, JSON.stringify({...bridgeTask, workOrderId: orderId, authority: {...authority, authority_id: "competing-generic"}}));
const conflictingAuthority = spawnSync(process.execPath, [path.join(sourceRoot, "build", "tools", "episode_worker_bridge.mjs"), "--task", taskFile, "--output", outputFile], {cwd: root, encoding: "utf8"});
assert.equal(conflictingAuthority.status, 2);
const conflictingAuthorityResult = JSON.parse(fs.readFileSync(outputFile, "utf8"));
assert.equal(conflictingAuthorityResult.code, "BUILD1_SCOPE_CONFLICT");
assert.equal(conflictingAuthorityResult.providerCalls, 0);
fs.writeFileSync(taskFile, JSON.stringify({...bridgeTask, workOrderId: orderId, model: {adapter: "opencode-go", model: "ox-alpha-free"}}));
const conflictingProvider = spawnSync(process.execPath, [path.join(sourceRoot, "build", "tools", "episode_worker_bridge.mjs"), "--task", taskFile, "--output", outputFile], {cwd: root, encoding: "utf8"});
assert.equal(conflictingProvider.status, 2);
const conflictingProviderResult = JSON.parse(fs.readFileSync(outputFile, "utf8"));
assert.equal(conflictingProviderResult.code, "BUILD1_SCOPE_CONFLICT");
assert.equal(conflictingProviderResult.providerCalls, 0);
fs.writeFileSync(taskFile, JSON.stringify({...bridgeTask, workOrderId: orderId, deterministic: true, operation: "deterministic-validate"}));
const deterministicBridge = spawnSync(process.execPath, [path.join(sourceRoot, "build", "tools", "episode_worker_bridge.mjs"), "--task", taskFile, "--output", outputFile], {cwd: root, encoding: "utf8"});
assert.equal(deterministicBridge.status, 0, "a valid deterministic Build-1 task can complete without provider dispatch");
const deterministicResult = JSON.parse(fs.readFileSync(outputFile, "utf8"));
assert.equal(deterministicResult.ok, true);
assert.equal(deterministicResult.providerCalls, 0);
const legacyPlan = syncWorkflowWorkOrders({root, episode: "EP742", jobId: "legacy-alias", stage: "S19", workflow: [{id: "legacy", kind: "audio-worker", workOrderId: "LEGACY-DECLARED-ID"}]});
const legacyOrder = Object.values(legacyPlan.orders).find(order => order.inputs?.stepId === "legacy");
assert(legacyOrder && legacyOrder.id !== "LEGACY-DECLARED-ID", "unscoped legacy work-order aliases retain generated durable identity");
const legacyTask = taskFor({id: "legacy", kind: "audio-worker", workOrderId: "LEGACY-STEP-ID"}, {id: "S19", workOrderId: "LEGACY-STAGE-ID"}, {episode: "EP742", jobId: "legacy-task", workOrderId: "LEGACY-JOB-ID"}, root, {adapter: "opencode-go", model: "ox-alpha-free"}, root);
assert.equal(Object.hasOwn(legacyTask, "workOrderId"), false, "unscoped legacy task construction does not adopt Build-1 target binding");
const legacyAliasInputs = ["inputs/task.json"]; legacyAliasInputs.workorder_id = "LEGACY-B";
const legacyAliasTask = taskFor({id: "legacy", kind: "audio-worker", workOrderId: "LEGACY-A", inputs: legacyAliasInputs}, {id: "S19"}, {episode: "EP742", jobId: "legacy-alias-task"}, root, {adapter: "opencode-go", model: "ox-alpha-free"}, root);
assert.equal(Object.hasOwn(legacyAliasTask, "workOrderId"), false, "unscoped within-envelope ID aliases remain compatible");
assert.equal(hasDuplicateBuild1WorkflowRows([{inputs: {stepId: "legacy"}}, {inputs: {stepId: "legacy"}}]), false, "legacy duplicate recovery rows remain compatible");
assert.equal(hasDuplicateBuild1WorkflowRows([{inputs: {stepId: "build1"}, buildScope: "Build-1"}, {inputs: {stepId: "build1"}, buildScope: "Build-1"}]), true, "Build-1 duplicate rows remain an authority-target ambiguity");

// An authority-bearing workflow may be structurally valid at planning time while still
// missing its required Luna worker at claim time.  The supervisor must turn that claim
// rejection into a durable terminal row and typed parent-visible result; a restart must
// observe the BLOCKED checkpoint and must not invoke a provider or retry the same unit.
{
  fs.writeFileSync(path.join(root, "build", "config", "llm_routing.json"), JSON.stringify({ceilings: {productionCeiling: "cheap"}}));
  const jobId = "authority-lifecycle", episode = "EP742", jobDir = path.join(root, "production", "jobs", jobId);
  fs.mkdirSync(jobDir, {recursive: true});
  fs.writeFileSync(path.join(jobDir, "job.json"), JSON.stringify({jobId, episode, inputs: {audio: "inputs/task.json", script: "inputs/task.json"}, state: {status: "claimed", startupComplete: true}}));
  const policy = {reasoning: {tier: "cheap", codexModel: "fixture-cheap-model"}, costPolicy: "build/config/llm_routing.json"};
  const job = {jobId, episode, state: {}};
  const stage = {
    id: "S06",
    buildScope: "Build-1",
    build1AuthorityRequired: true,
    build1Authority: authority,
    inputHashes,
    outerSupervisor: {workflow: [{id: "authority-lifecycle-step", kind: "author", workOrderId: orderId, artifact: "outputs/query.json"}]},
  };
  let providerCalls = 0, clock = Date.now();
  const supervisor = new AutopilotSupervisor({
    root,
    executor: {},
    reasoningAdapter: {run: () => { providerCalls += 1; return {ok: true}; }},
    instanceId: "authority-lifecycle-owner",
    processId: 99101,
    now: () => clock,
    isProcessAlive: () => false,
  });
  assert.equal(supervisor.acquireLease(jobDir, job, policy), true, "authority lifecycle fixture owns its supervisor lease");
  const rejected = supervisor.executeWorkflow(stage, job, jobDir, policy);
  assert.equal(rejected.ok, false, "missing Build-1 worker returns a typed workflow rejection");
  assert.equal(rejected.classification, "build1-authority-invalid");
  assert.equal(rejected.code, "BUILD1_WORKER_FORBIDDEN");
  assert.equal(rejected.providerCalls, 0);
  assert.equal(providerCalls, 0, "claim-time authority rejection never invokes the reasoning provider");
  const blockedStore = loadWorkOrderStore({root, episode, jobId});
  const blocked = blockedStore.orders[orderId];
  assert.equal(blocked.status, WorkOrderState.BLOCKED, "claim-time authority rejection is durable as BLOCKED");
  assert.equal(blocked.failure.code, "BUILD1_WORKER_FORBIDDEN");
  assert(blockedStore.history.some(event => event.event === "build1-authority-blocked" && event.orderId === orderId), "blocked authority lifecycle is present in durable history");
  clock += 120000;
  const restarted = new AutopilotSupervisor({root, executor: {}, reasoningAdapter: {run: () => { providerCalls += 1; return {ok: true}; }}, instanceId: "authority-lifecycle-restart", processId: 99102, now: () => clock, isProcessAlive: () => false});
  assert.equal(restarted.acquireLease(jobDir, job, policy), true, "restart fixture can inspect the same job after the owner exits");
  const resumed = restarted.executeWorkflow(stage, job, jobDir, policy);
  assert.equal(resumed.ok, false);
  assert.equal(resumed.classification, "blocked-work-order", "restart observes the durable blocked row instead of retrying it");
  assert.equal(providerCalls, 0, "restart of a blocked authority row makes no provider call");
}

// A positive authorized reasoning order must traverse the durable work-order claim, task
// construction, and Luna route without touching the generic OpenCode executor.  The adapter
// is instrumented and network-free; its sidecars are the same provenance seam used by the
// production bridge, so this proves route selection without spending a provider call.
{
  const jobId = "authority-positive", episode = "EP742", jobDir = path.join(root, "production", "jobs", jobId);
  fs.mkdirSync(jobDir, {recursive: true});
  fs.writeFileSync(path.join(jobDir, "job.json"), JSON.stringify({jobId, episode, inputs: {audio: "inputs/task.json", script: "inputs/task.json"}, state: {status: "claimed", startupComplete: true}}));
  const policy = {reasoning: {tier: "cheap", codexModel: "fixture-cheap-model"}, costPolicy: "build/config/llm_routing.json"};
  const job = {jobId, episode, state: {}};
  const stage = {
    id: "S06",
    buildScope: "Build-1",
    build1AuthorityRequired: true,
    build1Authority: authority,
    build1WorkerModel: "gpt-5.6-luna",
    inputHashes,
    outerSupervisor: {workflow: [{id: "authority-positive-step", kind: "author", workOrderId: orderId, artifact: "outputs/query.json"}]},
  };
  const observed = [], genericCalls = [];
  const adapter = {run: task => {
    observed.push(task);
    fs.mkdirSync(path.join(root, "outputs"), {recursive: true});
    fs.writeFileSync(path.join(root, "outputs", "query.json"), JSON.stringify({episode, route: task.model?.adapter, worker: task.model?.model}));
    const [taskRelative, resultRelative] = reasoningSidecarPaths(task, root);
    const taskFile = path.join(root, taskRelative), resultFile = path.join(root, resultRelative);
    fs.mkdirSync(path.dirname(taskFile), {recursive: true});
    fs.writeFileSync(taskFile, JSON.stringify(task));
    const result = {ok: true, runId: task.runId, taskFile: taskRelative, resultFile: resultRelative, model: task.model?.model};
    fs.writeFileSync(resultFile, JSON.stringify(result));
    return result;
  }};
  const supervisor = new AutopilotSupervisor({
    root,
    executor: {runPackage: () => {genericCalls.push("opencode"); throw new Error("generic OpenCode route must not be invoked");}},
    reasoningAdapter: adapter,
    instanceId: "authority-positive-owner",
    processId: 99104,
    now: () => Date.now(),
    isProcessAlive: () => false,
  });
  assert.equal(supervisor.acquireLease(jobDir, job, policy), true, "positive route fixture owns its supervisor lease");
  const result = supervisor.executeWorkflow(stage, job, jobDir, policy);
  assert.equal(result.ok, true, "authorized reasoning order reaches the instrumented route");
  assert.equal(observed.length, 1, "authorized reasoning dispatch occurs exactly once");
  assert.equal(observed[0].model.adapter, "agent-space");
  assert.equal(observed[0].model.provider, "agent-space");
  assert.equal(observed[0].model.model, "gpt-5.6-luna");
  assert.deepEqual(genericCalls, [], "generic OpenCode executor and fallback are never touched");
  const positiveStore = loadWorkOrderStore({root, episode, jobId});
assert.equal(positiveStore.orders[orderId].status, WorkOrderState.COMPLETED, "authorized route completion is durable");
}

// Production-shaped four-step S06 traversal through the actual createReasoningAdapter ->
// episode_worker_bridge launch seam.  The spawn boundary is instrumented and network-free;
// it writes only declared artifacts and returns a bridge result, proving Agent.Space/Luna
// selection while the generic OpenCode executor remains untouched.
{
  const jobId = "authority-four-step", episode = "EP742", jobDir = path.join(root, "production", "jobs", jobId);
  fs.mkdirSync(jobDir, {recursive: true});
  fs.writeFileSync(path.join(jobDir, "job.json"), JSON.stringify({jobId, episode, inputs: {audio: "inputs/task.json", script: "inputs/task.json"}, state: {status: "claimed", startupComplete: true}}));
  const policy = {reasoning: {tier: "cheap", codexModel: "fixture-cheap-model"}, costPolicy: "build/config/llm_routing.json"};
  const job = {jobId, episode, state: {}};
  const ids = [1, 2, 3, 4].map(index => `WO-EP742-S06-BUILD1-${index}`);
  const steps = ids.map((id, index) => ({
    id: ["query-author", "remote-producer", "evidence-author", "validation"][index],
    kind: ["author", "remote-producer", "author", "deterministic-validator"][index],
    workOrderId: id,
    buildScope: "Build-1",
    build1AuthorityRequired: true,
    build1Authority: {...authority, authority_id: `astra-four-step-${index + 1}`, responseId: `resp_four_step_${index + 1}`, target: {workorder_id: id}, nonce: `four-step-nonce-${index + 1}`},
    build1WorkerModel: "gpt-5.6-luna",
    inputHashes,
    artifact: `outputs/four-step-${index + 1}.json`,
    ...(index === 1 || index === 3 ? {packageScript: index === 1 ? "fixture:remote-producer" : "fixture:validate", args: []} : {}),
    ...(index === 2 ? {inputs: ["inputs/task.json"]} : {}),
  }));
  const stage = {id: "S06", buildScope: "Build-1", build1AuthorityRequired: true, build1WorkerModel: "gpt-5.6-luna", inputHashes, outerSupervisor: {workflow: steps}};
  const bridgeCalls = [], packageCalls = [], genericCalls = [];
  const spawn = (_executable, args) => {
    bridgeCalls.push(args.slice());
    const taskFile = args[args.indexOf("--task") + 1], resultFile = args[args.indexOf("--output") + 1];
    const task = JSON.parse(fs.readFileSync(taskFile, "utf8"));
    for (const relative of task.allowedArtifacts || []) {
      const file = path.join(root, relative);
      fs.mkdirSync(path.dirname(file), {recursive: true});
      fs.writeFileSync(file, JSON.stringify({episode, step: task.workflowStep, route: task.model?.adapter, worker: task.model?.model}));
    }
    fs.mkdirSync(path.dirname(resultFile), {recursive: true});
    fs.writeFileSync(resultFile, JSON.stringify({ok: true, model: task.model?.model, selectedModels: [task.model?.model], networkRequests: 0}));
    return {status: 0, stdout: "", stderr: ""};
  };
  const adapter = createReasoningAdapter({root, env: {...process.env, PRODUCTION_AGENT: "codex-supervisor"}, spawn});
  const supervisor = new AutopilotSupervisor({
    root,
    executor: {
      runPackage: ({step}) => {
        packageCalls.push(step.id);
        for (const relative of step.artifact ? [step.artifact] : []) {
          const file = path.join(root, relative);
          fs.mkdirSync(path.dirname(file), {recursive: true});
          fs.writeFileSync(file, JSON.stringify({episode, step: step.id, package: step.packageScript}));
        }
        return {ok: true, result: {status: 0, packageScript: step.packageScript}};
      },
      runOpenCode: () => {genericCalls.push("opencode"); throw new Error("generic OpenCode route must not be invoked");},
    },
    reasoningAdapter: adapter,
    instanceId: "authority-four-step-owner",
    processId: 99107,
    now: () => Date.now(),
    isProcessAlive: () => false,
  });
  assert.equal(supervisor.acquireLease(jobDir, job, policy), true, "four-step fixture owns its supervisor lease");
  const result = supervisor.executeWorkflow(stage, job, jobDir, policy);
  assert.equal(result.ok, true, `four-step authorized route completes: ${JSON.stringify(result)}`);
  assert.equal(bridgeCalls.length, 2, "each reasoning step crosses the episode bridge exactly once");
  assert.deepEqual(packageCalls, ["remote-producer", "validation"], "package producer and validation steps use the deterministic package branch");
  assert(bridgeCalls.every(args => args.includes("--task") && args.includes("--output")), "bridge launch arguments are complete");
  assert.deepEqual(genericCalls, [], "four-step route never invokes generic OpenCode");
  const fourStore = loadWorkOrderStore({root, episode, jobId});
  for (const id of ids) assert.equal(fourStore.orders[id].status, WorkOrderState.COMPLETED, `four-step order ${id} is durably complete`);
}

// Planning/synchronization failures happen before a work-order row can be created.  They
// must still be returned as typed parent-visible failures and must not leave a partial store
// that a restart could mistake for runnable work.
{
  const jobId = "authority-planning", episode = "EP742", jobDir = path.join(root, "production", "jobs", jobId);
  fs.mkdirSync(jobDir, {recursive: true});
  fs.writeFileSync(path.join(jobDir, "job.json"), JSON.stringify({jobId, episode, inputs: {audio: "inputs/task.json", script: "inputs/task.json"}, state: {status: "claimed", startupComplete: true}}));
  const policy = {reasoning: {tier: "cheap", codexModel: "fixture-cheap-model"}, costPolicy: "build/config/llm_routing.json"};
  const job = {jobId, episode, state: {}};
  const stage = {id: "S06", buildScope: "Build-1", build1AuthorityRequired: true, outerSupervisor: {workflow: [{id: "planning-step", kind: "author", artifact: "outputs/query.json"}]}};
  const supervisor = new AutopilotSupervisor({root, executor: {}, reasoningAdapter: {run: () => { throw new Error("planning failure must precede provider dispatch"); }}, instanceId: "authority-planning-owner", processId: 99103, now: () => Date.now(), isProcessAlive: () => false});
  assert.equal(supervisor.acquireLease(jobDir, job, policy), true, "planning fixture owns its supervisor lease");
  const planned = supervisor.executeWorkflow(stage, job, jobDir, policy);
  assert.equal(planned.ok, false);
  assert.equal(planned.classification, "build1-authority-invalid");
  assert.equal(planned.code, "BUILD1_AUTHORITY_MISSING");
  assert.equal(planned.providerCalls, 0);
  assert.equal(fs.existsSync(path.join(jobDir, "work_orders.json")), false, "planning rejection does not publish a partial runnable store");
  const plannedAgain = supervisor.executeWorkflow(stage, job, jobDir, policy);
  assert.equal(plannedAgain.code, "BUILD1_AUTHORITY_MISSING", "restart repeats only the typed planning boundary");
  assert.equal(fs.existsSync(path.join(jobDir, "work_orders.json")), false);

  // Exercise the outer `run()` entry point as well: the typed planning result must become a
  // durable failed-nonretryable parent state, and a subsequent run must stop at that exact
  // boundary instead of trying to reconstruct or retry a missing authority.
  fs.mkdirSync(path.join(root, "production", "run-inbox", "authority-planning-run"), {recursive: true});
  fs.writeFileSync(path.join(root, "production", "run-inbox", "authority-planning-run", "audio.mp3"), "audio");
  fs.writeFileSync(path.join(root, "production", "run-inbox", "authority-planning-run", "script.md"), "script");
  fs.writeFileSync(path.join(root, "production", "run-inbox", "authority-planning-run", "job.json"), JSON.stringify({jobId: "authority-planning-run", episode: "EP743", inputs: {audio: "audio.mp3", script: "script.md"}, state: {status: "claimed", startupComplete: true, lastProgressStage: "S05"}}));
  fs.writeFileSync(path.join(root, "production", "SUPERVISOR_POLICY.json"), JSON.stringify({schemaVersion: 1, productionMode: "codex-only", intakeRoot: "production/run-inbox", activeRoot: "production/run-active", completedRoot: "production/run-completed", retryLimit: 3, noProgressLimit: 2, leaseTimeoutSeconds: 30, costPolicy: "build/config/llm_routing.json", reasoning: {tier: "cheap", codexModel: "fixture-cheap-model"}}));
  fs.writeFileSync(path.join(root, "production", "EXECUTION_MAP.json"), JSON.stringify({stages: []}));
  const runStage = {id: "S06", buildScope: "Build-1", build1AuthorityRequired: true, outerSupervisor: {workflow: [{id: "planning-run-step", kind: "author", artifact: "outputs/query.json"}]}};
  const runSupervisor = new AutopilotSupervisor({root, executor: {resolve: () => runStage}, reasoningAdapter: {run: () => { throw new Error("planning rejection must precede provider dispatch"); }}, instanceId: "authority-planning-run-owner", processId: 99105, now: () => Date.now(), isProcessAlive: () => false});
  const runResult = runSupervisor.run({episode: "EP743", jobId: "authority-planning-run"});
  assert.equal(runResult.status, "failed-nonretryable", `outer supervisor turns planning rejection into terminal parent state: ${JSON.stringify(runResult)}`);
  const activeRunDir = path.join(root, "production", "run-active", "authority-planning-run");
  assert(fs.existsSync(activeRunDir), `outer supervisor kept an active job directory: ${JSON.stringify({runResult})}`);
  const activeRun = JSON.parse(fs.readFileSync(path.join(activeRunDir, "job.json"), "utf8"));
  assert.equal(activeRun.state.status, "failed-nonretryable");
  assert.equal(activeRun.state.failure.classification, "build1-authority-invalid");
  assert.equal(activeRun.state.failure.code, "BUILD1_AUTHORITY_MISSING");
  assert.equal(fs.existsSync(path.join(activeRunDir, "work_orders.json")), false, "planning failure does not publish a partial durable work-order store");
  const restartSupervisor = new AutopilotSupervisor({root, executor: {resolve: () => runStage}, reasoningAdapter: {run: () => { throw new Error("terminal planning state must not retry"); }}, instanceId: "authority-planning-run-restart", processId: 99106, now: () => Date.now(), isProcessAlive: () => false});
  const restartResult = restartSupervisor.run({episode: "EP743", jobId: "authority-planning-run"});
  assert.equal(restartResult.status, "failed-nonretryable", "restart observes the durable terminal parent boundary");
}

console.log("test_build1_route_guard: PASS (explicit Astra envelope propagation, exact work-order target binding, pre-provider authority rejection, and legacy S06 compatibility)");
