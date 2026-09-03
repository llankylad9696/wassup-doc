#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  createOperatorUiServer,
  operatorUiHtml,
  projectOperatorUiState,
} from "./lib/operator_ui.mjs";
import {
  OPERATOR_UI_ACCEPTANCE_RECEIPT,
  OPERATOR_UI_EVIDENCE_PATHS,
  recordOperatorUiAdoption,
  validateOperatorUiAdoptionReceipt,
} from "./lib/operator_ui_adoption.mjs";
import {validateBuild1AcceptanceReceipt} from "./lib/build1_goal_completion.mjs";

const SNAPSHOT = "1".repeat(64);
const HEAD = "a".repeat(40);
const TEST_EPISODE = ["EP", "101"].join("");
const NEXT_TEST_EPISODE = ["EP", "102"].join("");
const fakeOperatorSnapshot = {
  schemaVersion: 1,
  kind: "operator-durable-state-projection",
  snapshotSha256: SNAPSHOT,
  jobs: [
    {location: "active", jobId: "job-a", episode: TEST_EPISODE, channel: "Alpha", status: "claimed", lastProgressStage: "S12", failure: null, lease: {state: "active"}},
    {location: "inbox", jobId: "job-b", episode: NEXT_TEST_EPISODE, channel: "Beta", status: "queued", lastProgressStage: null, failure: {classification: "provider-deferred"}, lease: {state: null}},
  ],
  channel: {
    profilePack: {valid: true, channelId: "alpha", packId: "pack-alpha", packSha256: "2".repeat(64)},
    performance: {status: "MEASURED_SAMPLE", sample: {videos: 4, matureVideos: 3}},
  },
  realProductionAcceptance: {status: "NOT_YET_PROVEN", eligible: false, episode: "EP002", channel: "Grocery Verdict", currentEngine: null, passed: null, failures: ["need Grocery Verdict EP002 exact-engine proof"]},
};

const composed = projectOperatorUiState({
  root: process.cwd(),
  operatorProjector: () => fakeOperatorSnapshot,
  goalEvaluator: () => ({status: "INCOMPLETE", complete: false, firstUnmet: "real-ep002-s0-s30", currentHead: HEAD, rows: [
    {id: "real-ep002-s0-s30", ok: false, detail: "Grocery Verdict EP002 exact-engine proof missing"},
    {id: "operator-ui-usable-end-state", ok: false, detail: "adoption missing"},
  ]}),
  profileCanaryEvaluator: () => ({status: "NOT_YET_PROVEN", eligible: false, failures: ["no real canary"]}),
  adoptionValidator: () => ({ok: false, failures: ["adoption missing"]}),
});
assert.equal(composed.snapshot.jobs.length, 2, "UI projection must expose every canonical job row rather than filesystem-first single-job state");
assert.equal(composed.goal.firstUnmet, "real-ep002-s0-s30");
assert.deepEqual(composed.goal.blockers.map(row => row.id), ["real-ep002-s0-s30", "operator-ui-usable-end-state"]);
assert.equal(composed.profilePack.workspace.channelId, "alpha");
assert.equal(composed.profilePack.realCanary.status, "NOT_YET_PROVEN");
assert.equal(composed.performanceLearning.status, "MEASURED_SAMPLE");
assert.equal(composed.actions.enabled, false, "Grocery Verdict EP002 exact-engine proof remains the mutation activation gate");
assert.match(composed.actions.reason, /Grocery Verdict EP002.*exact current protected engine/i);
const portableSnapshot = {...fakeOperatorSnapshot, realProductionAcceptance: {...fakeOperatorSnapshot.realProductionAcceptance, episode: TEST_EPISODE, channel: "Documentary Alpha"}};
const portableProjection = projectOperatorUiState({
  root: process.cwd(),
  operatorProjector: () => portableSnapshot,
  goalEvaluator: () => ({status: "INCOMPLETE", complete: false, firstUnmet: "real-canary", currentHead: HEAD, rows: []}),
  profileCanaryEvaluator: () => ({status: "NOT_YET_PROVEN", eligible: false, failures: []}),
  adoptionValidator: () => ({ok: false, failures: ["adoption missing"]}),
});
assert.match(portableProjection.actions.reason, /Documentary Alpha EP101.*exact current protected engine/i, "reusable UI copy must project the configured canary identity instead of inheriting Grocery wording");
assert.equal(composed.actions.expectedSnapshotSha256, SNAPSHOT, "guarded actions expose the optimistic canonical snapshot token");

const liveProjection = projectOperatorUiState({root: process.cwd()});
assert.equal(liveProjection.kind, "operator-ui-canonical-projection", "real workspace must be projectable through the same UI composition path");
assert.ok(Array.isArray(liveProjection.snapshot.jobs), "real UI projection must expose canonical multi-job state as an array");
assert.ok(Array.isArray(liveProjection.goal.blockers), "real UI projection must expose whole-goal blockers even when none remain");
assert.equal(liveProjection.adoption.productionProven, false, "live UI status must never derive production-proven authority from adoption");

const html = operatorUiHtml();
for (const required of ["Wassup Doc Operator", "Canonical jobs", "Blockers", "ProfilePack / channel context", "Performance learning", "Guarded actions", "/api/state", "/api/command", "/api/adopt", "expectedSnapshotSha256:state.snapshot.snapshotSha256"]) {
  assert.ok(html.includes(required), `operator HTML must expose ${required}`);
}
assert.ok(!html.includes("localStorage") && !html.includes("indexedDB"), "browser UI must not create a shadow durable state store");

let capturedCommand = null, capturedAdoption = null;
const runtime = createOperatorUiServer({
  root: process.cwd(),
  host: "127.0.0.1",
  port: 0,
  stateProvider: () => composed,
  commandExecutor: ({request}) => { capturedCommand = request; return {ok: true, command: request.command, snapshotSha256: request.expectedSnapshotSha256}; },
  adoptionRecorder: args => { capturedAdoption = args; return {schemaVersion: 1, status: "PASS", adoption: {productionProven: false}}; },
});
try {
  const listening = await runtime.listen();
  const page = await fetch(listening.url);
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-security-policy") || "", /frame-ancestors 'none'/);
  assert.match(await page.text(), /Wassup Doc Operator/);
  const stateResponse = await fetch(`${listening.url}api/state`, {cache: "no-store"});
  assert.equal(stateResponse.status, 200);
  const state = await stateResponse.json();
  assert.equal(state.snapshot.jobs.length, 2);
  assert.equal(state.goal.firstUnmet, "real-ep002-s0-s30");

  const command = {schemaVersion: 1, command: "run-once", expectedSnapshotSha256: SNAPSHOT, jobId: "job-a", episode: TEST_EPISODE};
  const commandResponse = await fetch(`${listening.url}api/command`, {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(command)});
  assert.equal(commandResponse.status, 200);
  assert.deepEqual(capturedCommand, command, "HTTP command surface must pass the optimistic request unchanged to existing operator_control authority");

  const adoptionResponse = await fetch(`${listening.url}api/adopt`, {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify({expectedSnapshotSha256: SNAPSHOT, activated: true})});
  assert.equal(adoptionResponse.status, 200);
  assert.equal(capturedAdoption.expectedSnapshotSha256, SNAPSHOT);
  assert.equal(capturedAdoption.pageControlActivated, true);
  assert.match(capturedAdoption.serverInstanceId, /^operator-ui-/);

  const wrongType = await fetch(`${listening.url}api/command`, {method: "POST", headers: {"Content-Type": "text/plain"}, body: "{}"});
  assert.equal(wrongType.status, 415, "command endpoint refuses simple cross-origin form/text posts and accepts JSON only");
} finally {
  await runtime.close();
}

assert.throws(() => createOperatorUiServer({host: "0.0.0.0"}), /loopback/i, "operator UI may never bind to a LAN/WAN interface");

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "wassup-operator-ui-adoption-"));
try {
  for (const relative of OPERATOR_UI_EVIDENCE_PATHS) {
    const file = path.join(temp, ...relative.split("/"));
    fs.mkdirSync(path.dirname(file), {recursive: true});
    fs.writeFileSync(file, `${relative}\n`);
  }
  const receipt = recordOperatorUiAdoption({
    root: temp,
    expectedSnapshotSha256: SNAPSHOT,
    serverInstanceId: "operator-ui-test-instance",
    pageControlActivated: true,
    headlessAcceptance: {
      protocol: "puppeteer-core-hyperframes-chrome-v1",
      renderedCanonicalSections: true,
      refreshRoundTrip: true,
      adoptionHttpRoundTrip: true,
      runOnceClicked: false,
      productionEligibleAtAcceptance: false,
      browserExecutableSha256: "3".repeat(64),
      browserVersion: "HeadlessChrome/152.0.0.0",
      browserSource: "unit-test",
    },
    now: () => "2026-09-02T19:50:00.000Z",
    snapshotProvider: () => ({snapshotSha256: SNAPSHOT}),
    head: HEAD,
    requireHeadAlignment: false,
  });
  assert.equal(receipt.adoption.productionProven, false, "adoption receipt must be structurally incapable of declaring production-proven state");
  assert.equal(validateOperatorUiAdoptionReceipt({root: temp, receipt, head: HEAD}).ok, true);
  assert.equal(validateBuild1AcceptanceReceipt(temp, OPERATOR_UI_ACCEPTANCE_RECEIPT, {kind: "operator-ui-usable-end-state", head: HEAD}).ok, true, "whole-goal gate may recognize a hash-bound adopted UI only through its registered deterministic verifier");

  const unitOnly = JSON.parse(JSON.stringify(receipt));
  delete unitOnly.adoption.protocol;
  assert.equal(validateOperatorUiAdoptionReceipt({root: temp, receipt: unitOnly, head: HEAD}).ok, false, "generic PASS/check hashes without the runtime adoption protocol are not UI acceptance");
  const falseProduction = JSON.parse(JSON.stringify(receipt));
  falseProduction.adoption.productionProven = true;
  assert.equal(validateOperatorUiAdoptionReceipt({root: temp, receipt: falseProduction, head: HEAD}).ok, false, "unit or caller edits can never upgrade UI adoption to production-proven");
} finally {
  fs.rmSync(temp, {recursive: true, force: true});
}

const serverSource = fs.readFileSync(new URL("./lib/operator_ui.mjs", import.meta.url), "utf8");
assert.doesNotMatch(serverSource, /writeFileSync|renameSync|production\/jobs|gate_manifest|productionProof\s*=/, "UI HTTP surface must not write canonical job/gate/proof state directly");
const adoptionSource = fs.readFileSync(new URL("./lib/operator_ui_adoption.mjs", import.meta.url), "utf8");
assert.doesNotMatch(adoptionSource, /production\/jobs|gate_manifest|state\.productionProof/, "adoption receipt mechanism may write only its acceptance envelope, never production authority");

console.log("test_operator_ui: PASS (loopback canonical projection, multi-job/blocker/status rendering, optimistic guarded commands, non-production adoption receipt)");
