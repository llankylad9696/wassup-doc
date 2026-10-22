import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {test} from "node:test";
import {recordAdoptionReplayReuse} from "./lib/provider_qualification_release.mjs";
import {readReuseLedger} from "./lib/reuse_ledger.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";
import {assertFixtureEpisode,FIXTURE_RANGE_LABEL} from "./lib/fixture_episode.mjs";

test("adoption replay hits only after complete current evidence was validated",()=>{
  const root=makeTestTempDir("adopt-replay-reuse-");
  try {
    const series=FIXTURE_RANGE_LABEL.match(/^EP(\d)/)?.[1];
    const targetEpisode=assertFixtureEpisode(`EP${series}00`,"test adoption replay identity");
    const nextEpisode=assertFixtureEpisode(`EP${series}01`,"test changed adoption replay identity");
    const input={root,releaseTag:"engine-release-fixture",engineTreeHash:"a".repeat(64),qualificationProjectionDigest:"b".repeat(64),targetChannel:"fixture-channel",targetEpisode,adoptionManifest:{schemaVersion:2,releaseIdentityHash:"c".repeat(64)},command:["node","production_mode.mjs","--adopt-release","--episode",targetEpisode]};
    assert.equal(recordAdoptionReplayReuse({...input,validatedEvidence:true}).outcome,"ran");
    assert.equal(recordAdoptionReplayReuse({...input,validatedEvidence:true}).outcome,"hit");
    const rows=readReuseLedger({ledgerPath:path.join(root,"build/runtime/reuse_ledger.jsonl")});
    assert.deepEqual(rows.map(row=>row.outcome),["ran","hit"]);
    assert.equal(recordAdoptionReplayReuse({...input,targetEpisode:nextEpisode,validatedEvidence:false}).missReason,"no-record");
  } finally {removeTempDirSafe(root);}
});

test("uncached adoption replay of the critical suite has room for the release-train test",async()=>{
  const {ADOPTION_REPLAY_TIMEOUT_MS}=await import("./lib/../protected_validation_evidence.mjs");
  const {testTimeoutMs}=await import("./lib/test_timeouts.mjs");
  assert(ADOPTION_REPLAY_TIMEOUT_MS>=2*testTimeoutMs("test_engine_release_train.mjs"),"ship 40 adoption timed out: the whole-suite bound must exceed the release-train test's own bound with headroom");
});

test("adoption restores only release-recorded ignored test directories", async () => {
  const {materializeRecordedReplayDirectories, sha256} = await import("./protected_validation_evidence.mjs");
  const root = makeTestTempDir("adopt-replay-dirs-");
  try {
    materializeRecordedReplayDirectories(root, {testPlan: {inputs: [
      {path: "@probe/.tmp", sha256: sha256("dir")},
      {path: "@probe/.tmp/t", sha256: sha256("dir")},
      {path: "@probe/.tmp/other", sha256: sha256("dir")},
    ]}});
    assert(fs.statSync(path.join(root, ".tmp/t")).isDirectory());
    assert.equal(fs.existsSync(path.join(root, ".tmp/other")), false);
    const absent = makeTestTempDir("adopt-replay-no-dirs-");
    try {
      materializeRecordedReplayDirectories(absent, {testPlan: {inputs: [{path: "@probe/.tmp", sha256: sha256("absent")}]}});
      assert.equal(fs.existsSync(path.join(absent, ".tmp")), false);
    } finally { removeTempDirSafe(absent); }
  } finally { removeTempDirSafe(root); }
});

test("failed adoption replay keeps redacted output and accepts only a solo pass with the release ledger", async () => {
  const {verifyProtectedCriticalSuite, protectedSuiteOutputEvidence} = await import("./protected_validation_evidence.mjs");
  const root = makeTestTempDir("adopt-flaky-");
  const oldSecret = process.env.TEST_API_KEY;
  process.env.TEST_API_KEY = "fixture-secret-value";
  try {
    fs.mkdirSync(path.join(root, "build/config"), {recursive: true});
    fs.writeFileSync(path.join(root, "build/config/engine_release_policy.json"), JSON.stringify({suites: {critical: ["--critical"]}}));
    const expected = protectedSuiteOutputEvidence("PASS test_one.mjs\nPASS test_two.mjs\n");
    const evidence = {sourceCommit: "a".repeat(40), suites: [{mode: "critical", ...expected}],
      testPlan: {suites: {critical: ["build/tools/test_one.mjs", "build/tools/test_two.mjs"]}}};
    const isolate = () => ({dir: root, cleanup() {}});
    const replay = {status: 1, stdout: "PASS test_one.mjs\nFAIL test_two.mjs\nHARDENING_SUMMARY mode=critical total=2 failed=1\nFAILED_TESTS=test_two.mjs\n", stderr: "api_key=fixture-secret-value\n"};
    let calls = 0;
    const run = (_exe, args) => { calls += 1; if (calls === 1) return replay;
      assert(args.some(arg => arg.endsWith("test_two.mjs"))); return {status: 0, stdout: "solo pass\n", stderr: ""}; };
    const passed = verifyProtectedCriticalSuite(root, evidence, {run, isolate, reuse: () => null, status: () => ""});
    assert.equal(calls, 2);
    assert.deepEqual(passed.flakyUnderLoad, ["test_two.mjs"]);
    assert.equal(passed.outputSha256, expected.outputSha256);
    const log = fs.readFileSync(path.join(root, passed.replayLog), "utf8");
    assert.match(log, /FAIL test_two\.mjs/);
    assert.match(log, /\[REDACTED\]/);
    assert.doesNotMatch(log, /fixture-secret-value/);
    calls = 0;
    assert.throws(() => verifyProtectedCriticalSuite(root, evidence, {run: () => { calls += 1; return calls === 1 ? replay : {status: 1, stdout: "", stderr: ""}; }, isolate, reuse: () => null, status: () => ""}), /failing: test_two\.mjs.*replay log:/);
    assert.equal(calls, 2);
    calls = 0;
    const wrong = {...evidence, suites: [{mode: "critical", ...protectedSuiteOutputEvidence("PASS test_two.mjs\nPASS test_one.mjs\n")}]};
    assert.throws(() => verifyProtectedCriticalSuite(root, wrong, {run, isolate, reuse: () => null, status: () => ""}), /did not pass during adoption.*replay log:/);
  } finally {
    if (oldSecret === undefined) delete process.env.TEST_API_KEY; else process.env.TEST_API_KEY = oldSecret;
    removeTempDirSafe(root);
  }
});

test("adoption checks the release source checkout and skips an identical critical replay", async () => {
  const {verifyProtectedCriticalSuite, protectedSuiteOutputEvidence} = await import("./protected_validation_evidence.mjs");
  const root = makeTestTempDir("adopt-source-reuse-");
  try {
    fs.mkdirSync(path.join(root, "build/config"), {recursive: true});
    fs.writeFileSync(path.join(root, "build/config/engine_release_policy.json"), JSON.stringify({suites: {critical: ["--critical"]}}));
    const expected = protectedSuiteOutputEvidence("PASS test_fixture.mjs\n"), sourceCommit = "a".repeat(40);
    const evidence = {sourceCommit, suites: [{mode: "critical", ...expected}]};
    let isolatedAt = null, cleaned = false, launched = false;
    const result = verifyProtectedCriticalSuite(root, evidence, {
      isolate: (checkoutRoot, options) => { assert.equal(checkoutRoot, root); isolatedAt = options.sourceCommit; return {dir: root, cleanup() { cleaned = true; }}; },
      reuse: () => ({status: "passed", outputSha256: expected.outputSha256, outputLineCount: expected.outputLineCount}),
      run: () => { launched = true; throw new Error("critical suite was replayed"); },
    });
    assert.equal(isolatedAt, sourceCommit);
    assert.equal(result.status, "passed");
    assert.equal(cleaned, true);
    assert.equal(launched, false);
  } finally {removeTempDirSafe(root);}
});

test("cross-tree critical PASS reuses only while every input byte matches", async () => {
  const {reuseRecordedProtectedCriticalSuite, protectedSuiteOutputEvidence} = await import("./protected_validation_evidence.mjs");
  const root = makeTestTempDir("adopt-input-reuse-"), relative = "build/tools/test_fixture.mjs";
  try {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), {recursive: true});
    fs.writeFileSync(file, "first\n");
    const inputHash = crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
    const tree = "a".repeat(64), prior = "b".repeat(64), resultHash = "c".repeat(64);
    const evidence = {engineTreeHash: tree, suites: [{mode: "critical", ...protectedSuiteOutputEvidence("PASS test_fixture.mjs\n")}],
      testPlan: {candidateEngineTreeHash: tree, suites: {critical: [relative]}, inputs: [{path: relative, sha256: inputHash}], externalInputs: [],
        results: [{test: relative, status: "passed", sourceIsolation: true, sourceEngineTreeHash: prior,
          execution: "reused", resultSha256: resultHash, reusedResult: {resultSha256: resultHash}, inputIdentity: {inputPaths: [relative]}}]}};
    assert.equal(reuseRecordedProtectedCriticalSuite(root, evidence)?.status, "passed");
    fs.writeFileSync(file, "changed\n");
    let miss = null, detail = null;
    assert.equal(reuseRecordedProtectedCriticalSuite(root, evidence, {onMiss: (reason, value) => { miss = reason; detail = value; }}), null);
    assert.equal(miss, "critical-input-changed");
    assert.equal(typeof detail.input, "string");
    assert(detail.input.length > 0);
    assert.notEqual(detail.recorded, detail.current);
  } finally {removeTempDirSafe(root);}
});

test("critical reuse digests inputs exactly as the release recorded them: an absent file stays reusable, a created one misses", async () => {
  const {reuseRecordedProtectedCriticalSuite, protectedSuiteOutputEvidence} = await import("./protected_validation_evidence.mjs");
  const {testInputDigest} = await import("./lib/canonical_test_cache_inputs.mjs");
  const root = makeTestTempDir("adopt-absent-reuse-"), relative = "build/tools/test_fixture.mjs", absent = "build/channel_project.json";
  try {
    fs.mkdirSync(path.join(root, "build/tools"), {recursive: true});
    fs.writeFileSync(path.join(root, relative), "first\n");
    const tree = "a".repeat(64);
    const inputs = [relative, absent].map(input => ({path: input, sha256: testInputDigest(root, input, process.env)}));
    const evidence = {engineTreeHash: tree, suites: [{mode: "critical", ...protectedSuiteOutputEvidence("PASS test_fixture.mjs\n")}],
      testPlan: {candidateEngineTreeHash: tree, suites: {critical: [relative]}, inputs, externalInputs: [],
        results: [{test: relative, status: "passed", sourceIsolation: true, sourceEngineTreeHash: tree, execution: "executed", inputIdentity: {inputPaths: [relative, absent]}}]}};
    let miss = null, detail = null;
    assert.equal(reuseRecordedProtectedCriticalSuite(root, evidence, {onMiss: (reason, value) => { miss = reason; detail = value; }})?.status, "passed", `ship 78 adopt replayed on ${miss}`);
    fs.writeFileSync(path.join(root, absent), "{}\n");
    assert.equal(reuseRecordedProtectedCriticalSuite(root, evidence, {onMiss: (reason, value) => { miss = reason; detail = value; }}), null);
    assert.equal(miss, "critical-input-changed");
    assert.equal(typeof detail.input, "string");
    assert(detail.input.length > 0);
    assert.notEqual(detail.recorded, detail.current);
  } finally {removeTempDirSafe(root);}
});

test("adoption checkout carries the release's packaged qualification projection; tampered bytes refuse and clean up", async () => {
  const {verifyProtectedCriticalSuite, protectedSuiteOutputEvidence} = await import("./protected_validation_evidence.mjs");
  const {exactDigest} = await import("./lib/provider_qualification_release.mjs");
  const root = makeTestTempDir("adopt-projection-"), checkoutDir = makeTestTempDir("adopt-projection-checkout-");
  try {
    fs.mkdirSync(path.join(root, "build/config"), {recursive: true});
    fs.writeFileSync(path.join(root, "build/config/engine_release_policy.json"), JSON.stringify({suites: {critical: ["--critical"]}}));
    const projection = Buffer.from('{"packaged":true}\n'), expected = protectedSuiteOutputEvidence("PASS test_fixture.mjs\n");
    const evidence = {sourceCommit: "a".repeat(40), suites: [{mode: "critical", ...expected}],
      qualificationProjection: projection.toString("base64"), qualificationBinding: {projectionDigest: exactDigest(projection)}};
    let seen = null, cleaned = 0;
    const isolate = () => ({dir: checkoutDir, cleanup() { cleaned++; }});
    const reuse = dir => { seen = fs.readFileSync(path.join(dir, "build/audit/provider_qualification_release.json")); return {status: "passed", outputSha256: expected.outputSha256, outputLineCount: expected.outputLineCount}; };
    assert.equal(verifyProtectedCriticalSuite(root, evidence, {isolate, reuse, run: () => { throw new Error("replayed"); }}).status, "passed");
    assert.deepEqual(seen, projection, "reuse reads the packaged projection the release tested with");
    assert.equal(cleaned, 1);
    const tampered = {...evidence, qualificationProjection: Buffer.from('{"packaged":false}\n').toString("base64")};
    assert.throws(() => verifyProtectedCriticalSuite(root, tampered, {isolate, reuse, run: () => { throw new Error("replayed"); }}), /do not match their release binding/);
    assert.equal(cleaned, 2, "a refused projection still removes the checkout");
  } finally { removeTempDirSafe(root); removeTempDirSafe(checkoutDir); }
});

test("adoption reuse reads trace sets the release commit added from the synced root, never copying them into the checkout", async () => {
  // Ships e/f 2026-10-22: the isolated source checkout lacked the release's new trace sets, so every adoption replayed (~17 min).
  const {resolveReleaseInputPaths, verifyProtectedCriticalSuite} = await import("./protected_validation_evidence.mjs");
  const root = makeTestTempDir("adopt-traceset-root-"), checkoutDir = makeTestTempDir("adopt-traceset-checkout-");
  try {
    const body = `${JSON.stringify({schemaVersion: 1, inputPaths: ["build/tools/a.mjs"]})}\n`;
    const digest = crypto.createHash("sha256").update(body).digest("hex");
    fs.mkdirSync(path.join(root, "build/releases/tracesets"), {recursive: true});
    fs.writeFileSync(path.join(root, "build/releases/tracesets", `${digest}.json`), body);
    assert.throws(() => resolveReleaseInputPaths(checkoutDir, {traceSetSha256: digest}), /trace set is missing/u, "the checkout alone lacks it");
    assert.deepEqual(resolveReleaseInputPaths(checkoutDir, {traceSetSha256: digest}, null, [checkoutDir, root]), ["build/tools/a.mjs"]);
    fs.writeFileSync(path.join(root, "build/releases/tracesets", `${digest}.json`), `${body} `);
    assert.throws(() => resolveReleaseInputPaths(checkoutDir, {traceSetSha256: digest}, null, [checkoutDir, root]), /digest is invalid/u, "a fallback trace set is still digest-verified");
    let seenRoots = null;
    const policyDir = path.join(root, "build/config"); fs.mkdirSync(policyDir, {recursive: true});
    fs.writeFileSync(path.join(policyDir, "engine_release_policy.json"), JSON.stringify({suites: {critical: ["--critical"]}}));
    const evidence = {suites: [{mode: "critical", outputSha256: "a".repeat(64), outputLineCount: 1}]};
    const reused = verifyProtectedCriticalSuite(root, evidence, {isolate: () => ({dir: checkoutDir, cleanup() {}}), status: () => "",
      reuse: (dir, _evidence, options) => { seenRoots = options.traceSetRoots; return {status: "passed", outputSha256: "a".repeat(64), outputLineCount: 1}; },
      run: () => { throw new Error("replayed"); }});
    assert.equal(reused.status, "passed");
    assert.deepEqual(seenRoots, [checkoutDir, root], "reuse reads trace sets from the checkout, then the synced root");
    assert.equal(fs.existsSync(path.join(checkoutDir, "build/releases/tracesets")), false, "nothing is copied into the checkout");
  } finally { removeTempDirSafe(root); removeTempDirSafe(checkoutDir); }
});
