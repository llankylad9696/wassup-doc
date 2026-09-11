#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {
  authoritySigningBytes,
  build1ExecutionMetadata,
  isLocalSolModel,
  validateBuild1Authority,
  validateBuild1Task,
} from "./lib/build1_sol_authority.mjs";
import {WorkOrderState, claimWorkOrder, ensureWorkOrders, makeWorkOrder, planWorkOrderRoute} from "./lib/work_orders.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "build1-sol-authority-"));
fs.mkdirSync(path.join(root, "build", "config"), {recursive: true});
fs.copyFileSync(path.join(process.cwd(), "build", "config", "free_first_routing.json"), path.join(root, "build", "config", "free_first_routing.json"));
const workerPolicy = JSON.parse(fs.readFileSync(path.join(process.cwd(), "build", "config", "worker_orchestration.json"), "utf8"));
assert.equal(workerPolicy.build1Authority?.localSolForbidden, true, "Build-1 execution must continue to refuse local/native Sol");
assert.equal(workerPolicy.build1Authority?.internalSolPlanning?.enabled, true, "temporary internal Sol exception must be explicit");
assert.equal(workerPolicy.build1Authority?.internalSolPlanning?.userDirected, true, "internal Sol planning must remain user-directed");
assert.equal(workerPolicy.build1Authority?.internalSolPlanning?.executionForbidden, true, "internal Sol exception must never execute Build-1 orders");
assert.deepEqual(workerPolicy.build1Authority?.internalSolPlanning?.allowedScopes, ["project-analysis", "architecture-decision", "work-order-planning"], "internal Sol exception must stay planning-scoped");
const inputPath = path.join(root, "inputs", "task.json");
fs.mkdirSync(path.dirname(inputPath), {recursive: true});
fs.writeFileSync(inputPath, JSON.stringify({task: "current"}));
execFileSync("git", ["init", "-q"], {cwd: root});
execFileSync("git", ["-c", "user.name=Build1 Test", "-c", "user.email=build1-test@example.invalid", "add", "."], {cwd: root});
execFileSync("git", ["-c", "user.name=Build1 Test", "-c", "user.email=build1-test@example.invalid", "commit", "-qm", "fixture"], {cwd: root});
const repoTreeHash = execFileSync("git", ["rev-parse", "HEAD"], {cwd: root, encoding: "utf8"}).trim();
const inputHashes = {"inputs/task.json": crypto.createHash("sha256").update(fs.readFileSync(inputPath)).digest("hex")};
const {privateKey, publicKey} = crypto.generateKeyPairSync("ed25519");
const publicKeyDer = publicKey.export({format: "der", type: "spki"}).toString("base64");
const orderId = "WO-EP742-S15-BUILD1";
const baseAuthority = {
  schemaVersion: 1,
  authority_id: "sol-build1-test-001",
  issuer: "Sol",
  scope: "Build-1",
  target: {workorder_id: orderId},
  repo_tree_hash: repoTreeHash,
  input_hashes: inputHashes,
  issued_at: "2026-09-08T00:00:00.000Z",
  expires_at: "2099-09-08T00:00:00.000Z",
  nonce: "nonce-build1-test-001",
  status: "APPROVED",
  route: {
    provider: "omniroute",
    route: "bluesminds/gpt-5.6-sol",
    model: "gpt-5.6-sol",
    credential: "OMNIROUTE_KEY",
    telemetry: {provider: {status: "complete"}, projectKey: {status: "complete"}},
  },
  signature: {scheme: "ed25519", keyId: "test-key", value: "pending"},
};
const authority = {...baseAuthority, signature: {...baseAuthority.signature, value: crypto.sign(null, authoritySigningBytes(baseAuthority), privateKey).toString("base64")}};
const validate = extra => validateBuild1Authority({root, authority, trustedPublicKeys: {"test-key": publicKeyDer}, expectedInputHashes: inputHashes, expectedWorkOrderId: orderId, requireWorker: true, workerModel: "gpt-5.6-luna", ...extra});

assert.equal(validate().ok, true, "a current signed Sol authority must validate for Luna execution");
assert.equal(validate({workerModel: "gpt-5.6-sol"}).code, "BUILD1_WORKER_FORBIDDEN", "native/local Sol must never execute a Build-1 order");
assert.equal(validate({expectedWorkOrderId: "WO-other"}).code, "BUILD1_AUTHORITY_TARGET", "authority target must bind the exact work order");
assert.equal(validate({now: "2100-01-01T00:00:00.000Z"}).code, "BUILD1_AUTHORITY_EXPIRED", "expired authority must fail closed");
const delegatedUnsigned = {...authority, route: {...authority.route, route: "another-qualified-provider/gpt-5.6-sol"}, signature: {...authority.signature, value: "pending"}};
const delegatedAuthority = {...delegatedUnsigned, signature: {...delegatedUnsigned.signature, value: crypto.sign(null, authoritySigningBytes(delegatedUnsigned), privateKey).toString("base64")}};
assert.equal(validateBuild1Authority({root, authority: delegatedAuthority, trustedPublicKeys: {"test-key": publicKeyDer}, expectedInputHashes: inputHashes, expectedWorkOrderId: orderId, currentRepoTreeHash: repoTreeHash}).ok, true, "a Sol-authorized alternate OmniRoute provider is allowed only by exact model and complete telemetry");
assert.equal(isLocalSolModel("gpt-5.6-sol"), true);
assert.equal(isLocalSolModel("omniroute/bluesminds/gpt-5.6-sol"), false, "external OmniRoute Sol route is not a local Sol worker");
assert.equal(validateBuild1Task({root, task: {buildScope: "Build-1", deterministic: true}}).ok, true, "deterministic Build-1 work remains model-free");
const executionMetadata = build1ExecutionMetadata({authority, workerModel: "gpt-5.6-luna"});
assert.equal(executionMetadata.scope, "Build-1");
assert.equal(executionMetadata.workerModel, "gpt-5.6-luna");
assert.equal(executionMetadata.executionOnly, true);
assert.equal(executionMetadata.localSolForbidden, true);
assert.equal(executionMetadata.authority.authority_id, authority.authority_id);

process.env.BUILD1_SOL_PUBLIC_KEYS_JSON = JSON.stringify({"test-key": publicKeyDer});
const order = makeWorkOrder({root, episode: "EP742", stage: "S15", type: "BUILD1_REVIEW", id: orderId, buildScope: "Build-1", build1AuthorityRequired: true, build1Authority: authority, inputs: {task: "current"}, inputHashes, dependencies: [], allowedCapabilities: ["text"], completionContract: {validation: "build1-test-v1"}, attemptPolicy: {maxAttempts: 1}});
const jobId = "build1-authority-test";
const store = ensureWorkOrders({root, episode: "EP742", jobId, orders: [order]});
assert.equal(store.orders[orderId].status, WorkOrderState.READY, "a valid signed Build-1 order must enter the ready queue");
const routePlan = planWorkOrderRoute({root, order, availableLanes: [{tierId: "local-deterministic", laneId: "local", qualificationStatus: "qualified", healthy: true}]});
assert.equal(routePlan.status, "build1-luna-dispatch-required", "non-deterministic Build-1 work must not be routed to a local fallback lane");
claimWorkOrder({root, episode: "EP742", jobId, id: orderId, owner: "luna-test", workerModel: "gpt-5.6-luna"});

console.log("test_build1_sol_authority: PASS (signed Sol scope, target/hash/expiry/telemetry checks, Luna-only execution, deterministic bypass, and local-route refusal)");
