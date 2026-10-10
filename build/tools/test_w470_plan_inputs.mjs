#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import test from "node:test";
import {buildCanonicalTestPlan} from "./engine_release.mjs";
import {canonicalTestEnvironment, canonicalTestEvidence, collectTestTrace, getCanonicalTestCache, runAffectedTests, seedCanonicalTestCache, tracedTestIdentity, tracedTestLaunch} from "./affected_tests.mjs";
import {canonicalTestInputManifest, encodeTraceInput, validateCanonicalTestInputManifest} from "./lib/canonical_test_cache_inputs.mjs";
import {createProtectedValidationEvidence, sha256, validateProtectedValidationEvidence} from "./protected_validation_evidence.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const hash = character => character.repeat(64);
const row = input => ({path: input, sha256: hash("a")});
const evidenceFor = (testPlan, sourceCommit = "a".repeat(40)) => createProtectedValidationEvidence({
  sourceCommit, engineTreeHash: testPlan.candidateEngineTreeHash, protectedFiles: {}, stressRequired: false, testPlan,
  suites: [...["critical", "all"].map(mode => ({mode, status: "passed", failed: 0, outputSha256: hash("b"), outputLineCount: 1})),
    {mode: "stress", status: "not-required", failed: 0}],
});
function rehash(plan) {
  const {planSha256: ignored, ...body} = plan;
  plan.planSha256 = sha256(body);
}

test("typed trace inputs preserve W464 keys while repository paths remain strict", () => {
  const keys = ["@probe/.", "@list/.", "@tree/build/tools", "@tool/git", "@toolpath/C:/tools/git.exe", "@toolpath/usr/bin/git",
    `@external/${encodeTraceInput("C:\\tools\\input.json")}`, `@external/${encodeTraceInput("/opt/tools/input.json")}`,
    `@git/${encodeTraceInput({cwd: ".", args: ["rev-parse", "HEAD"]})}`];
  const original = [row("build/tools/test_fixture.mjs"), ...keys.map(row)];
  const manifest = canonicalTestInputManifest(original);
  assert.equal(manifest.inputs.length, 1);
  assert.deepEqual(manifest.externalInputs.map(input => input.path), keys);
  assert.deepEqual([...validateCanonicalTestInputManifest(manifest)], original.map(input => [input.path, input.sha256]));
  // The exact ship-43 shape failed because @probe/. was in the file manifest.
  assert.throws(() => validateCanonicalTestInputManifest({inputs: original}), /input manifest is malformed/);
  assert.equal(validateCanonicalTestInputManifest({inputs: [original[0]]}).size, 1, "old file-only plans remain valid");
  const legacy = {schemaVersion: 1, inputs: [row("@probe/build/runtime"), row("@tool/git")]};
  assert.equal(validateCanonicalTestInputManifest(legacy).size, 2, "published v1 mixed manifests remain readable");
  assert.throws(() => validateCanonicalTestInputManifest({...legacy, schemaVersion: 2, externalInputs: []}), /input manifest/);
  assert.throws(() => validateCanonicalTestInputManifest({schemaVersion: 1, inputs: [row("@probe/.")]}), /input manifest/);
  assert.throws(() => validateCanonicalTestInputManifest({schemaVersion: 2, inputs: []}), /input manifest/);
});

test("malformed file and external manifests fail closed", () => {
  for (const input of ["", "/etc/input", "C:/input", "C:input", "a\\b", "../input", "a/../b", "a/./b", "a//b", "a/", "@probe/.", "a\0b"]) {
    assert.throws(() => validateCanonicalTestInputManifest({inputs: [row(input)]}), /input manifest/, input);
  }
  for (const digest of ["sha256:" + hash("a"), "a".repeat(63), "g".repeat(64), null]) {
    assert.throws(() => validateCanonicalTestInputManifest({inputs: [{path: "input.json", sha256: digest}]}), /input manifest/);
    assert.throws(() => validateCanonicalTestInputManifest({inputs: [], externalInputs: [{path: "@probe/.", kind: "probe", sha256: digest}]}), /input manifest/);
  }
  for (const externalInputs of [null, {}, "invalid"]) assert.throws(() => validateCanonicalTestInputManifest({inputs: [], externalInputs}), /input manifest/);
  const invalid = ["@unknown/input", "@probe/../input", "@list/a/./b", "@tree//absolute", "@tool/a/b", "@toolpath/C:/../git.exe",
    "@external/invalid", `@external/${encodeTraceInput("relative.json")}`, `@external/${encodeTraceInput("/opt/../input")}`,
    `@git/${encodeTraceInput({cwd: "../", args: ["rev-parse", "HEAD"]})}`, `@git/${encodeTraceInput({cwd: ".", args: ["reset", "--hard"]})}`,
    `@git/${encodeTraceInput({cwd: ".", args: ["rev-parse", "HEAD"], extra: true})}`];
  for (const input of invalid) assert.throws(() => canonicalTestInputManifest([row(input)]), /external input/, input);
  const external = {path: "@probe/.", kind: "probe", sha256: hash("a")};
  assert.throws(() => validateCanonicalTestInputManifest({inputs: [], externalInputs: [{...external, kind: "list"}]}), /external input kind/);
  assert.throws(() => validateCanonicalTestInputManifest({inputs: [], externalInputs: [external, external]}), /input manifest/);
  assert.throws(() => validateCanonicalTestInputManifest({inputs: [row("file"), row("file")]}), /input manifest/);
});

test("a real root probe and listing produce a valid hash-bound release plan", () => {
  const parent = makeTestTempDir("w470-root-trace-"), root = path.join(parent, "repo");
  const name = "build/tools/test_root_probe.mjs", sourceCommit = "a".repeat(40), tree = hash("c");
  const outputFile = path.join(parent, "stdout.txt");
  let output;
  try {
    fs.mkdirSync(path.join(root, "build/tools"), {recursive: true});
    fs.mkdirSync(path.join(root, "build/config"), {recursive: true});
    fs.writeFileSync(path.join(root, "build/config/affected_tests.json"), JSON.stringify({schemaVersion: 1, mappings: []}));
    fs.writeFileSync(path.join(root, name), 'import fs from "node:fs"; fs.statSync("."); fs.readdirSync("."); console.log("PASS root probe");\n');
    const launch = tracedTestLaunch(root, canonicalTestEnvironment());
    // File descriptors capture real output without relying on OS pipe support.
    output = fs.openSync(outputFile, "w");
    const run = spawnSync(process.execPath, [name], {cwd: root, env: launch.env, stdio: ["ignore", output, output], shell: false, windowsHide: true});
    fs.closeSync(output); output = undefined;
    assert.equal(run.status, 0, run.error?.message);
    const trace = collectTestTrace(root, name, {...launch, pid: run.pid});
    assert.equal(trace.complete, true, trace.reasons.join(","));
    assert.ok(trace.inputPaths.includes("@probe/."));
    assert.ok(trace.inputPaths.includes("@list/."));
    const identity = tracedTestIdentity(root, name, trace.inputPaths);
    const {fileHashes, ...inputIdentity} = identity;
    inputIdentity.inputPaths = fileHashes.map(input => input.path);
    const result = {test: name, status: "passed", sourceIsolation: true, inputIdentity,
      outputSha256: sha256(fs.readFileSync(outputFile, "utf8")), sourceEngineTreeHash: tree, sourceCommit,
      execution: "executed", reusedResult: null};
    result.resultSha256 = sha256({test: name, identitySha256: identity.identitySha256, inputClosureSha256: identity.inputClosureSha256,
      outputSha256: result.outputSha256, sourceIsolation: true, sourceEngineTreeHash: tree, sourceCommit});
    const plan = buildCanonicalTestPlan({candidateEngineTreeHash: tree, stressRequired: false,
      suites: {targeted: [name], critical: [name], all: [name], stress: []}, ...canonicalTestInputManifest(fileHashes), results: [result]});
    const evidence = evidenceFor(plan, sourceCommit);
    assert.equal(validateProtectedValidationEvidence(evidence, {engineTreeHash: tree}), evidence);
    const changed = structuredClone(evidence);
    changed.testPlan.externalInputs.find(input => input.path === "@probe/.").sha256 = hash("f");
    rehash(changed.testPlan);
    assert.throws(() => validateProtectedValidationEvidence(changed, {engineTreeHash: tree}), /input closure hash/);
    const legacy = structuredClone(evidence);
    legacy.testPlan.schemaVersion = 1;
    legacy.testPlan.inputs = fileHashes;
    delete legacy.testPlan.externalInputs;
    rehash(legacy.testPlan);
    assert.throws(() => validateProtectedValidationEvidence(legacy, {engineTreeHash: tree}), /input manifest is malformed/);
  } finally {
    if (output !== undefined) fs.closeSync(output);
    removeTempDirSafe(parent);
  }
});

test("engine release plan accepts a real traced run, seeds reuse and binds every external identity", () => {
  const parent = makeTestTempDir("w470-plan-"), root = path.join(parent, "repo"), externalFile = path.join(parent, "external.json");
  const testName = "build/tools/test_w470_fixture.mjs", tree = hash("c"), saved = process.env.TEST_PLAN_CANDIDATE_TREE_HASH;
  const write = (name, text) => { const file = path.join(root, name); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, text); };
  const git = (...args) => {
    const result = spawnSync("git", args, {cwd: root, encoding: "utf8", shell: false, windowsHide: true});
    assert.equal(result.status, 0, result.error?.message || result.stderr);
    return result.stdout.trim();
  };
  try {
    fs.writeFileSync(externalFile, "external one");
    write(".gitignore", "build/runtime/\n");
    write(".gitattributes", "* -text\n");
    write("build/config/affected_tests.json", JSON.stringify({schemaVersion: 1, mappings: []}));
    write("build/runtime/input.json", '{"value":1}');
    write("build/tools/copied/input.txt", "tree input");
    write("build/tools/child.mjs", "export {};\n");
    write(testName, [
      'import assert from "node:assert/strict";', 'import fs from "node:fs";', 'import {spawnSync} from "node:child_process";',
      'assert.ok(fs.statSync(".").isDirectory());', 'fs.readdirSync(".");', 'fs.existsSync("build/runtime/absent.json");',
      'fs.readFileSync("build/runtime/input.json");', `fs.readFileSync(${JSON.stringify(externalFile)});`,
      'fs.readdirSync("build/tools/copied", {recursive:true});',
      'assert.equal(spawnSync("git", ["rev-parse", "--show-object-format"], {shell:false}).status, 0);',
      'assert.equal(spawnSync(process.execPath, ["build/tools/child.mjs"], {shell:false}).status, 0);',
      'spawnSync("w470-missing-tool", [], {shell:false});',
      'fs.appendFileSync("build/runtime/executions.log", "run\\n");',
    ].join("\n"));
    git("init", "-b", "main"); git("config", "user.name", "Fixture"); git("config", "user.email", "fixture@example.invalid");
    git("config", "commit.gpgsign", "false"); git("add", "."); git("commit", "-m", "fixture");
    const sourceCommit = git("rev-parse", "HEAD");
    process.env.TEST_PLAN_CANDIDATE_TREE_HASH = tree;
    assert.equal(runAffectedTests(root, [testName], {stdio: "pipe", status: () => ""})[0].status, "passed");
    const record = getCanonicalTestCache(root, testName, {candidateTreeHash: tree});
    assert.equal(record?.cacheScope, "traced", "the fixture must really exercise tracing, not candidate fallback");
    const canonical = canonicalTestEvidence(root, [testName], {candidateTreeHash: tree});
    const kinds = new Set(canonical.externalInputs.map(input => input.kind));
    for (const kind of ["probe", "list", "tree", "tool", "toolpath", "external", "git"]) assert.ok(kinds.has(kind), kind);
    assert.ok(canonical.externalInputs.some(input => input.path === "@probe/."));
    assert.ok(canonical.externalInputs.some(input => input.path === "@list/."));
    assert.ok(canonical.inputs.some(input => input.path === "build/runtime/input.json"));
    const plan = buildCanonicalTestPlan({candidateEngineTreeHash: tree, stressRequired: false,
      suites: {targeted: [testName], critical: [testName], all: [testName], stress: []}, ...canonical});
    const evidence = evidenceFor(plan, sourceCommit);
    assert.equal(validateProtectedValidationEvidence(evidence, {engineTreeHash: tree}), evidence);
    const tamper = (mutate, error) => {
      const changed = structuredClone(evidence); mutate(changed.testPlan); rehash(changed.testPlan);
      assert.throws(() => validateProtectedValidationEvidence(changed, {engineTreeHash: tree}), error);
    };
    tamper(value => { value.inputs.push(...value.externalInputs); delete value.externalInputs; }, /input manifest/);
    tamper(value => { value.externalInputs.pop(); }, /omits/);
    tamper(value => { value.externalInputs[0].sha256 = hash("f"); }, /input closure hash/);
    tamper(value => { value.externalInputs[0].kind = "unknown"; }, /external input kind/);
    tamper(value => { value.externalInputs.push(value.externalInputs[0]); }, /input manifest/);
    tamper(value => { value.inputs[0].path = "../outside"; }, /input manifest/);
    const forged = structuredClone(evidence); forged.testPlan.externalInputs[0].sha256 = hash("f");
    assert.throws(() => validateProtectedValidationEvidence(forged, {engineTreeHash: tree}), /plan hash/);

    // Remove the local result so reuse must come from the serialized release plan.
    fs.unlinkSync(path.join(root, ".git/canonical_test_results.json"));
    const baseline = {...evidence, tagName: `engine-release-${tree}-${hash("d")}`};
    assert.equal(seedCanonicalTestCache(root, baseline), 1);
    process.env.TEST_PLAN_CANDIDATE_TREE_HASH = hash("e");
    assert.ok(runAffectedTests(root, [testName], {stdio: "pipe", status: () => ""})[0].reused);
    assert.equal(fs.readFileSync(path.join(root, "build/runtime/executions.log"), "utf8"), "run\n");
    const reused = canonicalTestEvidence(root, [testName], {candidateTreeHash: hash("e")});
    const reusedPlan = buildCanonicalTestPlan({...plan, candidateEngineTreeHash: hash("e"), ...reused});
    evidenceFor(reusedPlan, sourceCommit);
    fs.writeFileSync(externalFile, "external two");
    assert.equal(getCanonicalTestCache(root, testName, {candidateTreeHash: hash("e")}), null, "external byte changes invalidate seeded reuse");
  } finally {
    if (saved === undefined) delete process.env.TEST_PLAN_CANDIDATE_TREE_HASH; else process.env.TEST_PLAN_CANDIDATE_TREE_HASH = saved;
    removeTempDirSafe(parent);
  }
});
