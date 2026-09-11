#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  createOperatorUiServer,
  operatorUiHtml,
  projectOperatorUiState,
} from "./lib/operator_ui.mjs";
import {operatorUiCliExitCode} from "./operator_ui.mjs";
import {
  OPERATOR_UI_ACCEPTANCE_RECEIPT,
  OPERATOR_UI_EVIDENCE_PATHS,
  recordOperatorUiAdoption,
  validateOperatorUiAdoptionReceipt,
} from "./lib/operator_ui_adoption.mjs";
import {validateBuild1AcceptanceReceipt} from "./lib/build1_goal_completion.mjs";

const SNAPSHOT = "1".repeat(64);
const HEAD = "a".repeat(40);
const REAL_EP002_ACCEPTANCE = {
  schemaVersion: 1,
  status: "GROCERY_EP002_EXACT_ENGINE_ELIGIBLE",
  eligible: true,
  episode: "EP002",
  channel: "Grocery Verdict",
  currentEngine: {manifestAligned: true, manifestCommit: HEAD, fingerprint: "e".repeat(64)},
  passed: {jobId: "grocery-ep002", contextId: "c".repeat(64), channel: "Grocery Verdict", engineCommit: HEAD, engineFingerprint: "e".repeat(64), proofSealSha256: "9".repeat(64)},
  failures: [],
};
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
assert.equal(operatorUiCliExitCode("adoption-status", {ok: false}), 2, "adoption-status must fail at process level when deterministic adoption validation is false");
assert.equal(operatorUiCliExitCode("adoption-status", {ok: true}), 0, "valid adoption-status remains shell-successful");

const liveProjection = projectOperatorUiState({root: process.cwd()});
assert.equal(liveProjection.kind, "operator-ui-canonical-projection", "real workspace must be projectable through the same UI composition path");
assert.ok(Array.isArray(liveProjection.snapshot.jobs), "real UI projection must expose canonical multi-job state as an array");
assert.ok(Array.isArray(liveProjection.goal.blockers), "real UI projection must expose whole-goal blockers even when none remain");
assert.equal(liveProjection.adoption.productionProven, false, "live UI status must never derive production-proven authority from adoption");

const html = operatorUiHtml();
for (const required of ["Wassup Doc Operator", "Canonical jobs", "Blockers", "ProfilePack / channel context", "Performance learning", "Guarded actions", "/api/state", "/api/command", "/api/adopt", "expectedSnapshotSha256:state.snapshot.snapshotSha256"]) {
  assert.ok(html.includes(required), `operator HTML must expose ${required}`);
}
assert.match(html, /id="adopt" disabled/, "ordinary interactive UI must not advertise an adoption action that cannot satisfy deterministic acceptance");
assert.match(html, /operator:ui:accept/, "ordinary UI must point to the verified acceptance command");
assert.doesNotMatch(operatorUiHtml({adoptionEnabled: true}), /id="adopt" disabled/, "deterministic acceptance may explicitly arm the adoption control");
assert.ok(!html.includes("localStorage") && !html.includes("indexedDB"), "browser UI must not create a shadow durable state store");

let capturedCommand = null, capturedAdoption = null;
const runtime = createOperatorUiServer({
  root: process.cwd(),
  host: "127.0.0.1",
  port: 0,
  stateProvider: () => composed,
  commandExecutor: ({request}) => { capturedCommand = request; return {ok: true, command: request.command, snapshotSha256: request.expectedSnapshotSha256}; },
  adoptionRecorder: args => { capturedAdoption = args; return {schemaVersion: 1, status: "PASS", adoption: {productionProven: false}}; },
  adoptionEnabled: true,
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

const unarmedRuntime = createOperatorUiServer({
  root: process.cwd(),
  host: "127.0.0.1",
  port: 0,
  stateProvider: () => composed,
  adoptionRecorder: () => { throw new Error("ordinary interactive adoption recorder must not be reached"); },
});
try {
  const listening = await unarmedRuntime.listen();
  const response = await fetch(`${listening.url}api/adopt`, {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify({expectedSnapshotSha256: SNAPSHOT, activated: true})});
  assert.equal(response.status, 409, "ordinary interactive server refuses the dead adoption path");
  assert.match((await response.json()).error, /operator:ui:accept/, "dead-path refusal names the supported verified acceptance command");
} finally {
  await unarmedRuntime.close();
}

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
      productionEligibleAtAcceptance: true,
      browserExecutableSha256: "3".repeat(64),
      browserVersion: "HeadlessChrome/152.0.0.0",
      browserSource: "unit-test",
    },
    now: () => "2026-09-02T19:50:00.000Z",
    snapshotProvider: () => ({snapshotSha256: SNAPSHOT}),
    realAcceptanceEvaluator: () => REAL_EP002_ACCEPTANCE,
    head: HEAD,
    requireHeadAlignment: false,
  });
  assert.equal(receipt.adoption.productionProven, false, "adoption receipt must be structurally incapable of declaring production-proven state");
  assert.equal(receipt.realEp002Prerequisite.jobId, REAL_EP002_ACCEPTANCE.passed.jobId, "adoption receipt must bind the exact completed EP002 job that made acceptance eligible");
  assert.equal(receipt.realEp002Prerequisite.contextId, REAL_EP002_ACCEPTANCE.passed.contextId, "adoption receipt must bind the exact EP002 context identity");
  assert.equal(receipt.realEp002Prerequisite.engineCommit, HEAD, "adoption receipt must bind the exact EP002 protected-engine commit");
  assert.equal(receipt.realEp002Prerequisite.proofSealSha256, REAL_EP002_ACCEPTANCE.passed.proofSealSha256, "adoption receipt must bind the exact EP002 production-proof seal");
  assert.equal(validateOperatorUiAdoptionReceipt({root: temp, receipt, head: HEAD, realAcceptanceEvaluator: () => REAL_EP002_ACCEPTANCE}).ok, true);
  assert.equal(validateBuild1AcceptanceReceipt(temp, OPERATOR_UI_ACCEPTANCE_RECEIPT, {kind: "operator-ui-usable-end-state", head: HEAD}).ok, false, "whole-goal verifier must not trust test-injected EP002 eligibility when no real completed proof exists in the workspace");

  const foreignPrerequisite = JSON.parse(JSON.stringify(receipt));
  foreignPrerequisite.realEp002Prerequisite.jobId = "other-job";
  assert.equal(validateOperatorUiAdoptionReceipt({root: temp, receipt: foreignPrerequisite, head: HEAD, realAcceptanceEvaluator: () => REAL_EP002_ACCEPTANCE}).ok, false, "adoption must fail when its bound EP002 proof identity differs from current exact proof");

  const unitOnly = JSON.parse(JSON.stringify(receipt));
  delete unitOnly.adoption.protocol;
  assert.equal(validateOperatorUiAdoptionReceipt({root: temp, receipt: unitOnly, head: HEAD, realAcceptanceEvaluator: () => REAL_EP002_ACCEPTANCE}).ok, false, "generic PASS/check hashes without the runtime adoption protocol are not UI acceptance");
  const falseProduction = JSON.parse(JSON.stringify(receipt));
  falseProduction.adoption.productionProven = true;
  assert.equal(validateOperatorUiAdoptionReceipt({root: temp, receipt: falseProduction, head: HEAD, realAcceptanceEvaluator: () => REAL_EP002_ACCEPTANCE}).ok, false, "unit or caller edits can never upgrade UI adoption to production-proven");
} finally {
  fs.rmSync(temp, {recursive: true, force: true});
}

// Realistic read-only end-state quality projection: completed media + media-QA are existing authorities.
const qualityTemp = fs.mkdtempSync(path.join(os.tmpdir(), "wassup-operator-quality-"));
try {
  const finalRelative = ["videos", "EP002", "EP002_FINAL.mp4"].join("/");
  const contactRelative = ["build", "media_qa", "EP002", "contact_sheet.jpg"].join("/");
  const finalBytes = Buffer.from("deterministic-final-media");
  const contactBytes = Buffer.from("deterministic-contact-sheet");
  const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
  for (const [relative, bytes] of [[finalRelative, finalBytes], [contactRelative, contactBytes]]) {
    const file = path.join(qualityTemp, ...relative.split("/")); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, bytes);
  }
  const qaFile = path.join(qualityTemp, "build", "media_qa", "EP002", "qa_packet.json"); fs.mkdirSync(path.dirname(qaFile), {recursive: true});
  const dashboardRelative = ["build", "media_qa", "EP002", "index.html"].join("/"), dashboardBytes = Buffer.from("<html>qa</html>");
  fs.writeFileSync(path.join(qualityTemp, ...dashboardRelative.split("/")), dashboardBytes);
  const mixRelative = "build/audio_mix_EP002.json", musicRelative = "assets/audio/music/music_manifest.json", sfxRelative = "assets/audio/sfx/generated_sfx_manifest.json";
  const musicBytes = Buffer.from("music-proof"), sfxBytes = Buffer.from("sfx-proof");
  for (const [relative, bytes] of [[musicRelative, musicBytes], [sfxRelative, sfxBytes]]) { const file=path.join(qualityTemp,...relative.split("/")); fs.mkdirSync(path.dirname(file),{recursive:true}); fs.writeFileSync(file,bytes); }
  const mixDoc = {schemaVersion:1,episode:"EP002",outputSha256:hash(finalBytes),musicManifest:musicRelative,musicManifestSha256:hash(musicBytes),sfxManifest:sfxRelative,sfxManifestSha256:hash(sfxBytes),files:[]};
  const mixFile = path.join(qualityTemp, ...mixRelative.split("/")); fs.mkdirSync(path.dirname(mixFile), {recursive:true}); fs.writeFileSync(mixFile, `${JSON.stringify(mixDoc, null, 2)}\n`);
  const qaDoc = {schemaVersion:1,episode:"EP002",status:"PASS",runId:"quality-run",final:{path:finalRelative,sha256:hash(finalBytes)},probe:{durationSeconds:91.25,formatName:"mov,mp4,m4a,3gp,3g2,mj2",videoStreamCount:1,audioStreamCount:1},audio:{clippingRisk:false,integratedLufs:-18.1,truePeakDbfs:-3.2},visualSamples:{strategy:"nine-evenly-spaced-frames",contactSheet:contactRelative,contactSheetSha256:hash(contactBytes)}};
  fs.writeFileSync(qaFile, `${JSON.stringify(qaDoc, null, 2)}\n`);
  const finalPassFile = path.join(qualityTemp, "build", "final_media_pass.json");
  fs.writeFileSync(finalPassFile, `${JSON.stringify({schemaVersion:1,episode:"EP002",runId:"quality-run",final:finalRelative,finalSha256:hash(finalBytes),audio:{mixAttestation:mixRelative,mixAttestationSha256:hash(fs.readFileSync(mixFile)),musicManifest:musicRelative,musicManifestSha256:hash(musicBytes),sfxManifest:sfxRelative,sfxManifestSha256:hash(sfxBytes)},mediaQa:{packet:"build/media_qa/EP002/qa_packet.json",packetSha256:hash(fs.readFileSync(qaFile)),dashboard:dashboardRelative,dashboardSha256:hash(dashboardBytes),contactSheet:contactRelative,contactSheetSha256:hash(contactBytes)}}, null, 2)}\n`);
  const completedSnapshot = {...fakeOperatorSnapshot, jobs:[{location:"completed",jobId:"grocery-quality",episode:"EP002",channel:"Grocery Verdict",status:"completed",lastProgressStage:"S30",failure:null,retries:{S15:{retries:1,noProgress:0}},lease:{state:"absent"},completion:{completedAt:"2026-09-05T10:00:00.000Z",finalMp4:finalRelative,finalMp4Sha256:hash(finalBytes)},productionProof:null}]};
  const qualityProjection = projectOperatorUiState({root:qualityTemp,operatorProjector:()=>completedSnapshot,goalEvaluator:()=>({status:"INCOMPLETE",complete:false,firstUnmet:"operator-ui-usable-end-state",currentHead:HEAD,rows:[]}),profileCanaryEvaluator:()=>({status:"NOT_YET_PROVEN",eligible:false,failures:[]}),adoptionValidator:()=>({ok:false,failures:["adoption missing"]})});
  assert.equal(qualityProjection.qualityByJob["grocery-quality"].status, "PASS", "operator end-state must expose the existing media-QA verdict");
  assert.equal(qualityProjection.qualityByJob["grocery-quality"].final.path, finalRelative, "operator end-state must expose the bound final-media path");
  assert.equal(qualityProjection.qualityByJob["grocery-quality"].contactSheet.path, contactRelative, "operator end-state must expose a hash-bound visual preview");
  fs.appendFileSync(path.join(qualityTemp, ...finalRelative.split("/")), "stale-final");
  const staleFinalProjection = projectOperatorUiState({root:qualityTemp,operatorProjector:()=>completedSnapshot,goalEvaluator:()=>({status:"INCOMPLETE",complete:false,firstUnmet:"operator-ui-usable-end-state",currentHead:HEAD,rows:[]}),profileCanaryEvaluator:()=>({status:"NOT_YET_PROVEN",eligible:false,failures:[]}),adoptionValidator:()=>({ok:false,failures:["adoption missing"]})});
  assert.equal(staleFinalProjection.qualityByJob["grocery-quality"].status, "INVALID", "operator QA must fail closed when current final bytes no longer match final_media_pass");
  fs.writeFileSync(path.join(qualityTemp, ...finalRelative.split("/")), finalBytes);
  fs.writeFileSync(qaFile, `${JSON.stringify({...qaDoc,audio:{...qaDoc.audio,integratedLufs:99}}, null, 2)}\n`);
  const staleQaProjection = projectOperatorUiState({root:qualityTemp,operatorProjector:()=>completedSnapshot,goalEvaluator:()=>({status:"INCOMPLETE",complete:false,firstUnmet:"operator-ui-usable-end-state",currentHead:HEAD,rows:[]}),profileCanaryEvaluator:()=>({status:"NOT_YET_PROVEN",eligible:false,failures:[]}),adoptionValidator:()=>({ok:false,failures:["adoption missing"]})});
  assert.equal(staleQaProjection.qualityByJob["grocery-quality"].status, "INVALID", "operator QA must fail closed when current QA packet bytes no longer match final_media_pass");
  fs.writeFileSync(qaFile, `${JSON.stringify(qaDoc, null, 2)}\n`);
  fs.appendFileSync(path.join(qualityTemp, ...contactRelative.split("/")), "stale-contact");
  assert.equal(projectOperatorUiState({root:qualityTemp,operatorProjector:()=>completedSnapshot,goalEvaluator:()=>({status:"INCOMPLETE",complete:false,firstUnmet:"operator-ui-usable-end-state",currentHead:HEAD,rows:[]}),profileCanaryEvaluator:()=>({status:"NOT_YET_PROVEN",eligible:false,failures:[]}),adoptionValidator:()=>({ok:false,failures:["adoption missing"]})}).qualityByJob["grocery-quality"].status, "INVALID", "operator QA must fail closed when contact-sheet bytes no longer match final_media_pass");
  fs.writeFileSync(path.join(qualityTemp, ...contactRelative.split("/")), contactBytes);
  fs.appendFileSync(path.join(qualityTemp, ...dashboardRelative.split("/")), "stale-dashboard");
  assert.equal(projectOperatorUiState({root:qualityTemp,operatorProjector:()=>completedSnapshot,goalEvaluator:()=>({status:"INCOMPLETE",complete:false,firstUnmet:"operator-ui-usable-end-state",currentHead:HEAD,rows:[]}),profileCanaryEvaluator:()=>({status:"NOT_YET_PROVEN",eligible:false,failures:[]}),adoptionValidator:()=>({ok:false,failures:["adoption missing"]})}).qualityByJob["grocery-quality"].status, "INVALID", "operator QA must fail closed when dashboard bytes no longer match final_media_pass");
  fs.writeFileSync(path.join(qualityTemp, ...dashboardRelative.split("/")), dashboardBytes);
  fs.appendFileSync(mixFile, "stale-mix");
  assert.equal(projectOperatorUiState({root:qualityTemp,operatorProjector:()=>completedSnapshot,goalEvaluator:()=>({status:"INCOMPLETE",complete:false,firstUnmet:"operator-ui-usable-end-state",currentHead:HEAD,rows:[]}),profileCanaryEvaluator:()=>({status:"NOT_YET_PROVEN",eligible:false,failures:[]}),adoptionValidator:()=>({ok:false,failures:["adoption missing"]})}).qualityByJob["grocery-quality"].status, "INVALID", "operator QA must fail closed when required audio proof bytes no longer match final_media_pass");
  fs.writeFileSync(mixFile, `${JSON.stringify(mixDoc, null, 2)}\n`);
  const qualityRuntime = createOperatorUiServer({root:qualityTemp,host:"127.0.0.1",port:0,stateProvider:()=>qualityProjection});
  try { const listening=await qualityRuntime.listen(); const preview=await fetch(`${listening.url}api/quality-preview?jobId=grocery-quality`); assert.equal(preview.status,200,"hash-bound quality contact sheet must be previewable through loopback UI"); assert.deepEqual(Buffer.from(await preview.arrayBuffer()),contactBytes); fs.appendFileSync(path.join(qualityTemp,...contactRelative.split("/")),"stale"); const stalePreview=await fetch(`${listening.url}api/quality-preview?jobId=grocery-quality`); assert.equal(stalePreview.status,409,"changed preview bytes must fail closed rather than being served as current quality evidence"); }
  finally { await qualityRuntime.close(); }
} finally { fs.rmSync(qualityTemp, {recursive:true, force:true}); }
const serverSource = fs.readFileSync(new URL("./lib/operator_ui.mjs", import.meta.url), "utf8");
assert.match(serverSource, /failure.*stage|stage.*failure/s, "operator job rows must make the actual failed stage visible alongside last accepted progress");
assert.doesNotMatch(serverSource, /writeFileSync|renameSync|production\/jobs|gate_manifest|productionProof\s*=/, "UI HTTP surface must not write canonical job/gate/proof state directly");
const adoptionSource = fs.readFileSync(new URL("./lib/operator_ui_adoption.mjs", import.meta.url), "utf8");
assert.doesNotMatch(adoptionSource, /production\/jobs|gate_manifest|state\.productionProof/, "adoption receipt mechanism may write only its acceptance envelope, never production authority");

console.log("test_operator_ui: PASS (loopback canonical projection, multi-job/blocker/status rendering, optimistic guarded commands, non-production adoption receipt)");
