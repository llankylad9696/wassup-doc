#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawn as nodeSpawn} from "node:child_process";
import {runLocalLunaTask, LOCAL_LUNA_CONTRACT, LOCAL_LUNA_PROVIDER_ID} from "./lib/local_luna_worker_adapter.mjs";
import {runS06LocalLunaExecutor, validateS06LocalLunaExecution} from "./s06_local_luna_executor.mjs";
import {runS06LocalLunaBridge} from "./s06_local_luna_bridge.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "s06-local-luna-qualification-"));
const workspace = path.join(root, "isolated-staging");
fs.mkdirSync(workspace, {recursive: true});
const admission = {
  schemaVersion: 1,
  provider: LOCAL_LUNA_PROVIDER_ID,
  adapter: LOCAL_LUNA_PROVIDER_ID,
  model: "gpt-5.6-luna",
  contract: LOCAL_LUNA_CONTRACT,
  status: "qualified",
  available: true,
  healthy: true,
  transmission: "none",
  capabilities: ["text"],
};
const task = {stage: "S06", workflowStep: "author-script-evidence", workerModel: "gpt-5.6-luna", requiredCapabilities: ["text"], outputSchema: {type: "object", required: ["artifacts"]}};
const hooks = {
  lease: () => ({ok: true, leaseId: "lease-s06-fixture", owner: "qualification-owner"}),
  fence: () => ({ok: true, fenceToken: "fence-s06-fixture"}),
  provenance: () => ({ok: true, repoTreeHash: "fixture-tree", inputHashes: {source: "fixture"}}),
  validator: ({stdout}) => ({ok: stdout.includes("validated"), reason: "fixture validator"}),
};
const providerBoundary = {configuredProvider: "codex-local", verifiedProviderOrigin: "codex-local", providerOriginEvidence: "fixture-provider-boundary"};

let result = validateS06LocalLunaExecution({task, executable: "codex", backend: "codex-local", workspace: {path: workspace, isolated: true, staging: true}, networkAllowed: false, prompt: "prompt", hooks, enabled: true, providerBoundary: {configuredProvider: "agent-space", verifiedProviderOrigin: "agent-space", providerOriginEvidence: "remote-config"}});
assert.equal(result.classification, "LOCAL_LUNA_PROVIDER_REMOTE");
result = validateS06LocalLunaExecution({task, executable: "codex", backend: "codex-local", workspace: {path: workspace, isolated: true, staging: true}, networkAllowed: false, prompt: "prompt", hooks, enabled: true, providerBoundary: {configuredProvider: "codex-local"}});
assert.equal(result.classification, "LOCAL_LUNA_PROVIDER_ORIGIN_UNVERIFIED");

result = validateS06LocalLunaExecution({task, executable: "codex", backend: "codex-local", workspace: {path: workspace, isolated: true, staging: true}, networkAllowed: false, prompt: "prompt", hooks, enabled: false, providerBoundary});
assert.equal(result.ok, false);
assert.equal(result.classification, "LOCAL_LUNA_EXPLICIT_OPT_IN_REQUIRED");
result = validateS06LocalLunaExecution({task, executable: "codex", backend: "agent-space", workspace: {path: workspace, isolated: true, staging: true}, networkAllowed: false, prompt: "prompt", hooks, enabled: true, providerBoundary});
assert.equal(result.classification, "LOCAL_LUNA_BACKEND_INVALID");
result = validateS06LocalLunaExecution({task, executable: "codex", backend: "codex-local", workspace: {path: workspace, isolated: true, staging: true}, networkAllowed: true, prompt: "prompt", hooks, enabled: true, providerBoundary});
assert.equal(result.classification, "LOCAL_LUNA_NETWORK_DENIAL_REQUIRED");

let spawnCalls = [];

// Use a real local Node process with a data-only script to exercise the exact phase35 argument
// shape while keeping the test hermetic and provider-free.
result = await runS06LocalLunaExecutor({task, executable: process.execPath, backend: "codex-local", workspace: {path: workspace, isolated: true, staging: true}, networkAllowed: false, prompt: "Return bounded JSON.", hooks, enabled: true, providerBoundary, spawnImpl: (file, args, options) => {
  spawnCalls.push({file, args, options});
  return nodeSpawn(file, ["--input-type=module", "-e", "process.stdin.resume();process.stdin.on('end',()=>process.stdout.write('validated\\n'))"], options);
}});
assert.equal(result.ok, true);
assert.equal(result.status, "completed");
assert.deepEqual(spawnCalls[0].args, ["exec", "--ephemeral", "--skip-git-repo-check", "-m", "gpt-5.6-luna", "-s", "workspace-write"]);
assert.equal(spawnCalls[0].options.env.S06_LOCAL_LUNA_NETWORK_ALLOWED, "0");
assert.equal(spawnCalls[0].options.cwd, workspace);

// The bridge may parse a structured local proposal, but only after the same explicit
// admission/control hooks and network-denied subprocess boundary have succeeded.
const structuredChildCode = "process.stdin.resume();process.stdin.on('end',()=>process.stdout.write(JSON.stringify({artifacts:[],marker:'validated'})+'\\n'))";
result = await runS06LocalLunaBridge({root, task, admission, executable: process.execPath, backend: "codex-local", workspace: {path: workspace, isolated: true, staging: true}, networkAllowed: false, prompt: "Return the bounded artifact object.", hooks, enabled: true, providerBoundary, spawnImpl: (file, args, options) => {
  spawnCalls.push({file, args, options});
  return nodeSpawn(file, ["--input-type=module", "-e", structuredChildCode], options);
}});
assert.equal(result.ok, true);
assert.equal(result.status, "completed");
assert.deepEqual(result.local.value, {artifacts: [], marker: "validated"});
assert.equal(result.local.providerCalls, 0);
assert.equal(result.local.networkRequests, 0);

result = await runLocalLunaBridgeNoConfig();
assert.equal(result.ok, false);
assert.equal(result.fallback.provider, "agent-space");
assert.equal(result.fallback.invoked, false);
assert.equal(result.local.classification, "LOCAL_LUNA_ADMISSION_MISSING");

async function runLocalLunaBridgeNoConfig() {
  return runS06LocalLunaBridge({root, task, networkAllowed: false});
}

const before = fs.readdirSync(root, {withFileTypes: true}).map(entry => entry.name).sort();
result = await runLocalLunaTask({root, task, admission, invoke: () => ({ok: true, value: {artifacts: []}})});
assert.equal(result.ok, true, "adapter-compatible direct invocation remains available for a supplied local test harness");
assert.equal(result.providerCalls, 0);
assert.equal(result.networkRequests, 0);
const after = fs.readdirSync(root, {withFileTypes: true}).map(entry => entry.name).sort();
assert.deepEqual(after, before, "adapter/executor qualification paths do not write runtime evidence");

fs.rmSync(root, {recursive: true, force: true});
console.log("s06_local_luna_qualification: PASS (explicit opt-in, exact subprocess shape, required controls, network denial, typed fallback metadata)");
