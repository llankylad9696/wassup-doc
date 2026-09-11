#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {
  build1ExecutionMetadata,
  isLocalSolModel,
  makeAstraBuild1Authority,
  validateBuild1Authority,
  validateBuild1Task,
} from "./lib/build1_sol_authority.mjs";
import {WorkOrderState, claimWorkOrder, ensureWorkOrders, makeWorkOrder, planWorkOrderRoute} from "./lib/work_orders.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "build1-sol-authority-"));
fs.mkdirSync(path.join(root, "build", "config"), {recursive: true});
fs.mkdirSync(path.join(root, "build", "runtime"), {recursive: true});
fs.copyFileSync(path.join(process.cwd(), "build", "config", "free_first_routing.json"), path.join(root, "build", "config", "free_first_routing.json"));
const workerPolicy = JSON.parse(fs.readFileSync(path.join(process.cwd(), "build", "config", "worker_orchestration.json"), "utf8"));
assert.equal(workerPolicy.build1Authority?.localSolForbidden, true, "Build-1 execution must continue to refuse local/native Sol");
assert.equal(workerPolicy.build1Authority?.issuer, "Astra", "Astra must be the active Build-1 authority issuer");
assert.equal(workerPolicy.build1Authority?.agentSpace?.architectureModel, "gpt-6-astra", "Agent.Space Astra route must be explicit");
assert.equal(workerPolicy.build1Authority?.internalSolPlanning?.enabled, false, "native/local Sol planning must remain disabled during Astra takeover");
assert.equal(workerPolicy.build1Authority?.internalSolPlanning?.executionForbidden, true, "internal Sol exception must never execute Build-1 orders");
assert.deepEqual(workerPolicy.build1Authority?.internalSolPlanning?.allowedScopes, [], "native/local Sol must have no active Build-1 scopes");
const delegationState = {
  schemaVersion: 1,
  status: "active",
  authority: "delegated-by-user",
  authorizedBy: "user",
  delegationId: "build1-astra-test-delegation",
  capabilities: ["architecture-orchestration", "production-resume"],
  scope: {kind: "video-agent-development-build", episode: null},
  approvals: [],
};
fs.writeFileSync(path.join(root, "build", "runtime", "build_delegation.json"), JSON.stringify(delegationState));
const inputPath = path.join(root, "inputs", "task.json");
fs.mkdirSync(path.dirname(inputPath), {recursive: true});
fs.writeFileSync(inputPath, JSON.stringify({task: "current"}));
execFileSync("git", ["init", "-q"], {cwd: root});
execFileSync("git", ["-c", "user.name=Build1 Test", "-c", "user.email=build1-test@example.invalid", "add", "."], {cwd: root});
execFileSync("git", ["-c", "user.name=Build1 Test", "-c", "user.email=build1-test@example.invalid", "commit", "-qm", "fixture"], {cwd: root});
const repoTreeHash = execFileSync("git", ["rev-parse", "HEAD"], {cwd: root, encoding: "utf8"}).trim();
const inputHashes = {"inputs/task.json": crypto.createHash("sha256").update(fs.readFileSync(inputPath)).digest("hex")};
const orderId = "WO-EP742-S15-BUILD1";
const baseAuthority = {
  schemaVersion: 1,
  authority_id: "astra-build1-test-001",
  issuer: "Astra",
  authority: "delegated-by-user",
  authorizedBy: "user",
  delegationId: delegationState.delegationId,
  responseId: "resp_build1_astra_test_001",
  scope: "Build-1",
  target: {workorder_id: orderId},
  repo_tree_hash: repoTreeHash,
  input_hashes: inputHashes,
  issued_at: "2026-09-08T00:00:00.000Z",
  expires_at: "2099-09-08T00:00:00.000Z",
  nonce: "nonce-build1-test-001",
  status: "APPROVED",
  route: {
    provider: "agent-space",
    route: "gpt-6-astra",
    model: "gpt-6-astra",
    credential: "AGENT_SPACE_API_KEY",
    telemetry: {provider: {status: "complete"}, projectKey: {status: "complete"}},
  },
  signature: {scheme: "user-delegation", keyId: delegationState.delegationId, value: "state-bound"},
};
const authority = baseAuthority;
const validate = extra => validateBuild1Authority({root, authority, delegationState, expectedInputHashes: inputHashes, expectedWorkOrderId: orderId, requireWorker: true, workerModel: "gpt-5.6-luna", ...extra});

assert.equal(validate().ok, true, "a current state-bound Astra authority must validate for Luna execution");
assert.equal(validate({workerModel: "gpt-5.6-sol"}).code, "BUILD1_WORKER_FORBIDDEN", "native/local Sol must never execute a Build-1 order");
assert.equal(validate({expectedWorkOrderId: "WO-other"}).code, "BUILD1_AUTHORITY_TARGET", "authority target must bind the exact work order");
assert.equal(validate({now: "2100-01-01T00:00:00.000Z"}).code, "BUILD1_AUTHORITY_EXPIRED", "expired authority must fail closed");
const legacySolAuthority = {...authority, issuer: "Sol", authority_id: "sol-legacy-authority-001"};
assert.equal(validateBuild1Authority({root, authority: legacySolAuthority, delegationState, expectedInputHashes: inputHashes, expectedWorkOrderId: orderId}).code, "BUILD1_AUTHORITY_ISSUER", "legacy Sol authority must be rejected after Astra takeover");
const wrongRouteAuthority = {...authority, route: {...authority.route, provider: "omniroute", route: "bluesminds/gpt-5.6-sol", model: "gpt-5.6-sol", credential: "OMNIROUTE_KEY"}};
assert.equal(validateBuild1Authority({root, authority: wrongRouteAuthority, delegationState, expectedInputHashes: inputHashes, expectedWorkOrderId: orderId}).code, "BUILD1_AUTHORITY_ROUTE", "legacy Sol route must be rejected even with Astra provenance");
assert.equal(isLocalSolModel("gpt-5.6-sol"), true);
assert.equal(isLocalSolModel("omniroute/bluesminds/gpt-5.6-sol"), false, "external OmniRoute Sol route is not a local Sol worker");
assert.equal(validateBuild1Task({root, task: {buildScope: "Build-1", deterministic: true}}).ok, true, "deterministic Build-1 work remains model-free");
const executionMetadata = build1ExecutionMetadata({authority, workerModel: "gpt-5.6-luna"});
assert.equal(executionMetadata.scope, "Build-1");
assert.equal(executionMetadata.workerModel, "gpt-5.6-luna");
assert.equal(executionMetadata.authorityIssuer, "Astra");
assert.equal(executionMetadata.executionOnly, true);
assert.equal(executionMetadata.localSolForbidden, true);
assert.equal(executionMetadata.authority.authority_id, authority.authority_id);

const order = makeWorkOrder({root, episode: "EP742", stage: "S15", type: "BUILD1_REVIEW", id: orderId, buildScope: "Build-1", build1AuthorityRequired: true, build1Authority: authority, inputs: {task: "current"}, inputHashes, dependencies: [], allowedCapabilities: ["text"], completionContract: {validation: "build1-test-v1"}, attemptPolicy: {maxAttempts: 1}});
const jobId = "build1-authority-test";
const store = ensureWorkOrders({root, episode: "EP742", jobId, orders: [order]});
assert.equal(store.orders[orderId].status, WorkOrderState.READY, "a valid signed Build-1 order must enter the ready queue");
const routePlan = planWorkOrderRoute({root, order, availableLanes: [{tierId: "local-deterministic", laneId: "local", qualificationStatus: "qualified", healthy: true}]});
assert.equal(routePlan.status, "build1-luna-dispatch-required", "non-deterministic Build-1 work must not be routed to a local fallback lane");
claimWorkOrder({root, episode: "EP742", jobId, id: orderId, owner: "luna-test", workerModel: "gpt-5.6-luna"});

const generatedAuthority = makeAstraBuild1Authority({root, workOrderId: "WO-generated", repoTreeHash, inputHashes, responseId: "resp_generated_astra_test_001", telemetry: {provider: {status: "complete"}, projectKey: {status: "complete"}}});
assert.equal(generatedAuthority.issuer, "Astra");
assert.equal(generatedAuthority.delegationId, delegationState.delegationId);
assert.equal(validateBuild1Authority({root, authority: generatedAuthority, expectedInputHashes: inputHashes, expectedWorkOrderId: "WO-generated", currentRepoTreeHash: repoTreeHash, requireWorker: true, workerModel: "gpt-5.6-luna"}).ok, true, "state-bound Astra envelope helper must produce a valid Luna order");

console.log("test_build1_sol_authority: PASS (state-bound Astra scope, target/hash/expiry/telemetry checks, Luna-only execution, deterministic bypass, legacy-Sol refusal, and local-route refusal)");
