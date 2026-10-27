#!/usr/bin/env node
import { HYPERFRAMES_VERSION } from "./lib/hyperframes_version.mjs";
// Rules treatment-deterministic-check-gate + treatment-qa-no-legacy-stage-names (W629 wiring, 2026-10-16): both treatment fixtures run
// the deterministic gate over every case, then the semantic review per treatment with the deterministic result, full frames and render
// identity; the live treatment-QA code carries no S-era stage name.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {runEngineOnly} from "./lib/director_tooling.mjs";
import {caseContentSha256, claimFixtureRoot, fixtureEvidenceKey, identityCss, readFixtureEvidence, runTreatmentFixtureQa, writeFixtureEvidence} from "./lib/treatment_fixture_qa.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const frames = id => ["10%", "50%", "90%"].map((label, i) => ({label, file: `${id}-${i}.png`, timeSec: i}));
const cases = [
  {caseId: "map#a", treatmentId: "map", contentSha256: "1".repeat(64), rootSelector: "#s0", startSec: 0, durationSec: 6, motionKind: "motion", params: {a: 1}, frames: frames("a")},
  {caseId: "map#b", treatmentId: "map", contentSha256: "2".repeat(64), rootSelector: "#s1", startSec: 6, durationSec: 6, motionKind: "motion", params: {b: 1}, frames: frames("b")},
  {caseId: "count-up", treatmentId: "count-up", contentSha256: "3".repeat(64), rootSelector: "#s2", startSec: 12, durationSec: 6, family: "data-viz", params: {value: 47}, numeric: {selector: ".v", target: 47}, frames: frames("c")},
];
const treatments = {
  map: {qaProfile: "p", profile: {checks: ["x"]}, rendererModule: "build/tools/lib/treatment_fixture_qa.mjs"},
  "count-up": {qaProfile: "p", profile: {checks: ["x"]}, rendererModule: "build/tools/lib/treatment_fixture_qa.mjs"},
};
const gateCalls = [], reviewCalls = [];
const runGate = async args => { gateCalls.push(args); return {gateVersion: "g1", hyperframesVersion: HYPERFRAMES_VERSION, passed: false, projects: [],
  results: args.treatments.map(t => ({treatmentId: t.id, passed: t.id !== "map#b", summary: t.id === "map#b" ? "FAIL motion_frozen" : "PASS", identitySha256: "a".repeat(64), findings: t.id === "map#b" ? [{code: "motion_frozen"}] : []}))}; };
const runReview = async args => { reviewCalls.push(args); return {treatmentId: args.treatmentId, passed: args.deterministic.passed, verdict: args.deterministic.passed ? "PASS" : "FAIL", deterministic: {passed: args.deterministic.passed, summary: args.deterministic.summary}}; };

const out = await runTreatmentFixtureQa({root, projectDir: root, episode: "EP999", cases, treatments, qaProfileSha256: "b".repeat(64), runGate, runReview});
assert.equal(gateCalls.length, 1, "treatment-deterministic-check-gate: one gate run covers every fixture case");
assert.deepEqual(gateCalls[0].treatments.map(t => t.id), ["map#a", "map#b", "count-up"]);
assert.deepEqual(gateCalls[0].treatments[2].numeric, {selector: ".v", target: 47}, "probe descriptors reach the gate");
assert.equal(reviewCalls.length, 2, "one semantic review per treatment, not per variant");
const map = reviewCalls.find(call => call.treatmentId === "map");
assert.equal(map.deterministic.passed, false, "a treatment fails the deterministic gate when any of its variants fails");
assert.match(map.deterministic.summary, /map#b: FAIL motion_frozen/);
assert.equal(map.frames.length, 6, "the review sees every variant's full-resolution frames");
assert.equal(map.renderIdentity.hyperframesVersion, HYPERFRAMES_VERSION);
assert.deepEqual(map.renderIdentity.sampleTimesSec, [0, 1, 2, 0, 1, 2]);
assert.equal(out.rows.find(row => row.treatmentId === "map").deterministic.findings[0].caseId, "map#b", "findings keep their case id");
assert.equal(out.rows.find(row => row.treatmentId === "count-up").passed, true);

const offline = await runTreatmentFixtureQa({root, projectDir: root, episode: "EP999", cases, treatments, runGate, runReview: () => { throw new Error("no model call offline"); }, skipSemantic: true});
assert(offline.rows.every(row => row.passed === false && row.semantic === "not-run"), "an offline run still gates but never passes without the semantic review");
await assert.rejects(() => runTreatmentFixtureQa({root, projectDir: root, cases: [cases[0], cases[0]], treatments, runGate, runReview}), /duplicated/);

// Rule treatment-qualification-reuse (2026-10-17): the review cache is keyed by what is rendered for a treatment, not the whole
// qualification tree.
assert.notEqual(map.renderIdentity.engineTreeSha256, reviewCalls.find(call => call.treatmentId === "count-up").renderIdentity.engineTreeSha256, "each treatment carries its own content identity");
assert.equal(map.qaProfileSha256, null, "the review hashes the treatment's own profile, not the whole profiles file");
await assert.rejects(() => runTreatmentFixtureQa({root, projectDir: root, cases: [{...cases[2], contentSha256: undefined}], treatments, runGate, runReview}), /no content identity/);
const ordered = await runTreatmentFixtureQa({root, projectDir: root, episode: "EP999", cases, treatments, runGate, reviewConcurrency: 2,
  runReview: async args => { await new Promise(resolve => setTimeout(resolve, args.treatmentId === "map" ? 30 : 1)); return {treatmentId: args.treatmentId, passed: true, deterministic: {}}; }});
assert.deepEqual(ordered.rows.map(row => row.treatmentId), ["map", "count-up"], "concurrent reviews keep the case order");
const sharedCss = "@font-face{font-family:x;src:url(a.woff2)}.shared{color:red}#catalog-a .x{top:0}#catalog-b .y{top:1}#catalog-a .p,#catalog-b .q{left:0}";
const cssA = identityCss(sharedCss, {rootIdPrefix: "#catalog-", ownId: "a"});
assert.ok(cssA.includes(".shared{color:red}") && cssA.includes("#catalog-a .x") && cssA.includes("#catalog-a .p,#catalog-b .q") && cssA.includes("@font-face"));
assert.ok(!cssA.includes("#catalog-b .y"), "a rule that only names another treatment's root does not affect this identity");
assert.ok(!identityCss(sharedCss, {rootIdPrefix: "#catalog-", ownId: "abc"}).includes("#catalog-a .x"), "a prefix of another id is not a match");
const shellSha256 = "f".repeat(64);
const ida = caseContentSha256({markup: "<a/>", timeline: "t", css: cssA, shellSha256});
assert.equal(ida, caseContentSha256({markup: "<a/>", timeline: "t", css: identityCss(sharedCss.replace("top:1", "top:9"), {rootIdPrefix: "#catalog-", ownId: "a"}), shellSha256}), "editing another treatment's rule reuses this one");
assert.notEqual(ida, caseContentSha256({markup: "<a/>", timeline: "t", css: identityCss(sharedCss.replace("color:red", "color:blue"), {rootIdPrefix: "#catalog-", ownId: "a"}), shellSha256}), "a shared rule change invalidates");
assert.throws(() => caseContentSha256({markup: "<a/>", timeline: "t", css: "", assets: [{file: "missing.png"}], assetRoot: root, shellSha256}), /cannot hash asset/);

// Rule treatment-qualification-reuse: a gate PASS is reused for an unchanged case under an unchanged gate tool; failures, changed
// content, a changed gate tool and expired results are re-checked.
{
  const store = fs.mkdtempSync(path.join((await import("node:os")).tmpdir(), "gate-reuse-"));
  const calls = [];
  const gateRun = async args => { calls.push(args.treatments.map(t => t.id)); return runGate(args); };
  const run = (gateToolSha, list = cases) => runTreatmentFixtureQa({root: store, projectDir: store, episode: "EP999", cases: list, treatments, runGate: gateRun, runReview, skipSemantic: true, gateToolSha});
  const first = await run("t1");
  assert.deepEqual(calls.at(-1), ["map#a", "map#b", "count-up"]);
  assert.equal(first.gate.cacheHits, 0);
  const second = await run("t1");
  assert.deepEqual(calls.at(-1), ["map#b"], "only the failed case is re-checked");
  assert.equal(second.gate.cacheHits, 2);
  assert.equal(second.rows.find(row => row.treatmentId === "count-up").deterministic.passed, true, "a reused PASS still passes");
  assert.equal(second.rows.find(row => row.treatmentId === "map").deterministic.passed, false, "a re-checked failure still fails the treatment");
  await run("t1", [cases[0], cases[1], {...cases[2], contentSha256: "4".repeat(64)}]);
  assert.deepEqual(calls.at(-1), ["map#b", "count-up"], "changed content is re-checked");
  await run("t2");
  assert.deepEqual(calls.at(-1), ["map#a", "map#b", "count-up"], "a changed gate tool re-checks everything");
  for (const name of fs.readdirSync(path.join(store, "build/runtime/treatment_gate_results"))) {
    const file = path.join(store, "build/runtime/treatment_gate_results", name), stored = JSON.parse(fs.readFileSync(file, "utf8"));
    fs.writeFileSync(file, JSON.stringify({...stored, storedAt: new Date(Date.now() - 8 * 24 * 3600 * 1000).toISOString()}));
  }
  await run("t2");
  assert.deepEqual(calls.at(-1), ["map#a", "map#b", "count-up"], "a stored PASS older than the 7-day ceiling is re-checked");
  await run(null);
  assert.deepEqual(calls.at(-1), ["map#a", "map#b", "count-up"], "without a gate tool identity nothing is reused");
  fs.rmSync(store, {recursive: true, force: true});
}

// Fixture evidence store: a passed unit's rows are reused only under the same key, with intact files, within the 7-day ceiling.
{
  const store = fs.mkdtempSync(path.join((await import("node:os")).tmpdir(), "fixture-evidence-"));
  const sheet = path.join(store, "sheet.png");
  fs.writeFileSync(sheet, "png-bytes");
  const unitCases = [{caseId: "map#b", contentSha256: "2".repeat(64)}, {caseId: "map#a", contentSha256: "1".repeat(64)}];
  const key = fixtureEvidenceKey({fixture: "treatment", unitId: "map", cases: unitCases, context: {producer: "p1"}});
  assert.equal(key, fixtureEvidenceKey({fixture: "treatment", unitId: "map", cases: [...unitCases].reverse(), context: {producer: "p1"}}), "case order does not change the key");
  assert.notEqual(key, fixtureEvidenceKey({fixture: "treatment", unitId: "map", cases: unitCases, context: {producer: "p2"}}), "a changed producer changes the key");
  assert.notEqual(key, fixtureEvidenceKey({fixture: "treatment", unitId: "map", cases: [unitCases[0], {...unitCases[1], contentSha256: "9".repeat(64)}], context: {producer: "p1"}}));
  assert.throws(() => fixtureEvidenceKey({fixture: "treatment", unitId: "map", cases: [{caseId: "x"}], context: {}}), /content identity/);
  assert.equal(readFixtureEvidence(store, "treatment", "map", key), null, "nothing stored yet");
  writeFixtureEvidence(store, "treatment", "map", key, {rows: [1]}, {"contact-sheet": sheet});
  const stored = readFixtureEvidence(store, "treatment", "map", key);
  assert.deepEqual(stored.payload, {rows: [1]});
  assert.equal(fs.readFileSync(path.join(stored.dir, stored.files["contact-sheet"].name), "utf8"), "png-bytes");
  assert.equal(readFixtureEvidence(store, "treatment", "map", "0".repeat(64)), null, "another key is not reused");
  assert.equal(readFixtureEvidence(store, "treatment", "map", key, {now: Date.now() + 8 * 24 * 3600 * 1000}), null, "expired evidence is not reused");
  fs.writeFileSync(path.join(stored.dir, stored.files["contact-sheet"].name), "tampered");
  assert.equal(readFixtureEvidence(store, "treatment", "map", key), null, "a changed stored file voids the evidence");
  assert.throws(() => writeFixtureEvidence(store, "treatment", "../x", key, {}), /safe name/);
  fs.rmSync(store, {recursive: true, force: true});
}

// Fixture root ownership: a live other owner blocks the wipe; a dead owner is taken over; both fixtures claim before wiping.
{
  const base = fs.mkdtempSync(path.join((await import("node:os")).tmpdir(), "fixture-claim-"));
  const dir = path.join(base, "root");
  fs.writeFileSync(`${dir}.owner.json`, JSON.stringify({pid: process.ppid || 1, startedAt: "x"}));
  assert.throws(() => claimFixtureRoot(dir), /in use by process/, "a live owner blocks the claim");
  fs.writeFileSync(`${dir}.owner.json`, JSON.stringify({pid: 2147483646, startedAt: "x"}));
  assert.equal(JSON.parse(fs.readFileSync(claimFixtureRoot(dir), "utf8")).pid, process.pid, "a dead owner's claim is taken over");
  fs.rmSync(base, {recursive: true, force: true});
  for (const file of ["build/tools/render_catalog_adopted_fixture.mjs", "build/tools/render_treatment_fixture.mjs"]) {
    const source = fs.readFileSync(path.join(root, file), "utf8");
    // The wipe is fs.rmSync or the EPERM-tolerant removeTempDirSafe (f70bcb17a); either must follow the claim.
    const claimAt = source.indexOf("claimFixtureRoot("), wipeFrom = claimAt - 400;
    const wipeAt = Math.min(...["fs.rmSync(", "removeTempDirSafe("].map(call => source.indexOf(call, wipeFrom)).filter(index => index >= 0));
    assert.ok(claimAt > 0 && Number.isFinite(wipeAt) && claimAt < wipeAt, `${file} claims its root before wiping it`);
  }
}

// Both fixtures reuse gate results; the treatment fixture stores and reuses unit evidence; qualification runs it incrementally.
for (const file of ["build/tools/render_catalog_adopted_fixture.mjs", "build/tools/render_treatment_fixture.mjs"]) {
  assert.match(fs.readFileSync(path.join(root, file), "utf8"), /gateToolSha: treatmentGateToolSha\(|gateToolSha\b/, `${file} passes the gate tool identity`);
}
{
  const source = fs.readFileSync(path.join(root, "build/tools/render_treatment_fixture.mjs"), "utf8");
  assert.match(source, /readFixtureEvidence\(/);
  assert.match(source, /writeFixtureEvidence\(/);
  assert.match(source, /composeCase\(item, 0, 0\)/, "case identity is composed at t=0 (position-independent)");
  runEngineOnly(root, "qualify_treatments.sh runs the treatment fixture incrementally", () => assert.match(fs.readFileSync(path.join(root, "plan/tools/qualify_treatments.sh"), "utf8"), /incremental=--incremental/));
}

// Both fixtures call the shared helper (no direct reviewer call that could skip the gate).
for (const file of ["build/tools/render_catalog_adopted_fixture.mjs", "build/tools/render_treatment_fixture.mjs"]) {
  const source = fs.readFileSync(path.join(root, file), "utf8");
  assert.match(source, /runTreatmentFixtureQa\(/, `${file} runs the shared fixture QA`);
  assert.doesNotMatch(source, /reviewTreatmentContactSheet\(/, `${file} never calls the reviewer around the gate`);
}
// treatment-qa-no-legacy-stage-names: the P-system treatment QA code carries no S-era stage name (user 2026-10-16: "s27? we are on the new p system").
for (const file of ["build/tools/lib/treatment_qa_review.mjs", "build/tools/lib/treatment_check_gate.mjs", "build/tools/lib/treatment_fixture_qa.mjs",
  "build/tools/calibrate_treatment_reviewer.mjs", "build/tools/publish_treatment_qualification.mjs", "build/tools/render_catalog_adopted_fixture.mjs",
  "build/tools/render_treatment_fixture.mjs", "build/tools/lib/p_delivery_adapters.mjs"]) {
  assert.doesNotMatch(fs.readFileSync(path.join(root, file), "utf8"), /s27/i, `treatment-qa-no-legacy-stage-names: ${file} names no S-era stage`);
}
runEngineOnly(root, "qualify_treatments.sh names no S-era stage", () => assert.doesNotMatch(fs.readFileSync(path.join(root, "plan/tools/qualify_treatments.sh"), "utf8"), /s27/i, "treatment-qa-no-legacy-stage-names: plan/tools/qualify_treatments.sh names no S-era stage"));
console.log("test_treatment_fixture_qa: PASS");
