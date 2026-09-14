#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  LOCAL_LUNA_CONTRACT,
  LOCAL_LUNA_PROVIDER_ID,
  LOCAL_LUNA_STATUS,
  admitLocalLuna,
  isLocalLunaModel,
  normalizeLocalLunaModel,
  runLocalLunaTask,
} from "./local_luna_worker_adapter.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "local-luna-s06-adapter-"));
const admissionFile = "build/runtime/local_luna_qualification.json";
const writeAdmission = value => {
  const file = path.join(root, admissionFile);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, JSON.stringify(value, null, 2));
};
const base = {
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
const task = {
  taskId: "s06-local-test",
  role: "author-script-evidence",
  requiredCapabilities: ["text"],
  workerModel: "gpt-5.6-luna",
  outputSchema: {type: "object", required: ["artifacts"]},
};

assert.equal(normalizeLocalLunaModel("local/luna"), "gpt-5.6-luna");
assert.equal(normalizeLocalLunaModel("luna-xhigh"), "gpt-5.6-luna-xhigh");
assert.equal(normalizeLocalLunaModel("agent-space/gpt-5.6-luna"), null);
assert.equal(normalizeLocalLunaModel("opencode-go/gpt-5.6-luna"), null);
assert.equal(isLocalLunaModel("gpt-5.6-luna"), true);
assert.equal(isLocalLunaModel("gpt-5.6-sol"), false);

let result = admitLocalLuna({root, task, admissionFile});
assert.equal(result.ok, false);
assert.equal(result.status, LOCAL_LUNA_STATUS.UNQUALIFIED);
assert.equal(result.classification, "LOCAL_LUNA_ADMISSION_MISSING");

writeAdmission({...base, available: false});
result = admitLocalLuna({root, task, admissionFile});
assert.equal(result.status, LOCAL_LUNA_STATUS.UNAVAILABLE);

writeAdmission({...base, status: "unqualified"});
result = admitLocalLuna({root, task, admissionFile});
assert.equal(result.status, LOCAL_LUNA_STATUS.UNQUALIFIED);

writeAdmission({...base, healthy: false});
result = admitLocalLuna({root, task, admissionFile});
assert.equal(result.status, LOCAL_LUNA_STATUS.UNHEALTHY);

writeAdmission({...base, nextEligibleAt: new Date(Date.now() + 60_000).toISOString()});
result = admitLocalLuna({root, task, admissionFile});
assert.equal(result.status, LOCAL_LUNA_STATUS.DEFERRED);
assert.match(result.nextEligibleAt, /^20/);

writeAdmission(base);
result = await runLocalLunaTask({root, task, admissionFile});
assert.equal(result.status, LOCAL_LUNA_STATUS.UNAVAILABLE);
assert.equal(result.classification, "LOCAL_LUNA_ADAPTER_UNWIRED");

let invocationContext = null;
result = await runLocalLunaTask({
  root,
  task,
  admissionFile,
  invoke: context => {
    invocationContext = context;
    return {ok: true, value: {artifacts: [{path: "scripts/fixture/beats.json", content: "bound"}]}};
  },
});
assert.equal(result.ok, true);
assert.equal(result.status, LOCAL_LUNA_STATUS.COMPLETED);
assert.equal(result.provider, LOCAL_LUNA_PROVIDER_ID);
assert.equal(result.providerCalls, 0);
assert.equal(result.networkRequests, 0);
assert.equal(invocationContext.networkAllowed, false);
assert.equal(invocationContext.providerCalls, 0);
assert.equal(invocationContext.networkRequests, 0);

result = await runLocalLunaTask({
  root,
  task,
  admissionFile,
  invoke: () => ({ok: true, value: {wrong: true}}),
});
assert.equal(result.status, LOCAL_LUNA_STATUS.UNHEALTHY);
assert.equal(result.classification, "LOCAL_LUNA_OUTPUT_INVALID");

result = await runLocalLunaTask({
  root,
  task,
  admissionFile,
  invoke: () => ({ok: true, providerCalls: 1, value: {artifacts: []}}),
});
assert.equal(result.status, LOCAL_LUNA_STATUS.UNHEALTHY);
assert.equal(result.classification, "LOCAL_LUNA_SIDE_EFFECT_CONTRACT");

result = await runLocalLunaTask({
  root,
  task: {...task, requiredCapabilities: ["image"]},
  admission: base,
  invoke: () => ({ok: true, value: {artifacts: []}}),
});
assert.equal(result.status, LOCAL_LUNA_STATUS.UNQUALIFIED);
assert.equal(result.classification, "LOCAL_LUNA_CAPABILITY_MISMATCH");

fs.rmSync(root, {recursive: true, force: true});
console.log("local_luna_worker_adapter: PASS (typed admission states, exact local identity, no-network invocation, schema/side-effect rejection)");


