#!/usr/bin/env node
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {assertNoUndeclaredCandidateScopes, canonicalSuiteIdentity, canonicalTestEnvironment, canonicalTestEvidence, collectTestTrace, createCanonicalProofContext, getCanonicalTestCache, planCanonicalTestReuse, readTraceSet, recordCanonicalTestResult, recordCanonicalSuiteReuse, runAffectedTests, staleCanonicalTests, tracedTestEnvironment} from "./affected_tests.mjs";
import {createProtectedValidationEvidence, sha256, validateProtectedValidationEvidence} from "./protected_validation_evidence.mjs";
import {encodeTraceInput, gitTraceDigest, isTraceableGitQuery, isTraceablePythonProbe, PYTHON_OPENCV_PROBE, pythonProbeDigest, testInputDigest} from "./lib/canonical_test_cache_inputs.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("canonical-reuse-");
const write = (relative, body) => { const file = path.join(root, relative); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, body); };
const git = (...args) => {
  const result = spawnSync("git", args, {cwd: root, encoding: "utf8", windowsHide: true, shell: false});
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr || result.error?.message}`);
  return String(result.stdout || "").trim();
};
const commit = message => { git("add", "-A"); git("commit", "-m", message); };
const count = relative => fs.existsSync(path.join(root, relative)) ? fs.readFileSync(path.join(root, relative), "utf8").trim().split(/\r?\n/).filter(Boolean).length : 0;
const hash = n => String(n).repeat(64);
const testName = "build/tools/test_fixture_reuse.mjs";
const previousCandidate = process.env.TEST_PLAN_CANDIDATE_TREE_HASH;
const restoreCandidate = () => { if (previousCandidate === undefined) delete process.env.TEST_PLAN_CANDIDATE_TREE_HASH; else process.env.TEST_PLAN_CANDIDATE_TREE_HASH = previousCandidate; };

try {
  write(".gitattributes", "* -text\n");
  write("build/config/engine_tree_policy.json", fs.readFileSync(path.resolve("build/config/engine_tree_policy.json"), "utf8"));
  write("build/config/affected_tests.json", JSON.stringify({schemaVersion: 1, mappings: [{path: "build/tools/mapped_target.mjs", tests: [testName]}]}));
  write("build/tools/dependency.mjs", "export const value = 1;\n");
  write("build/tools/mapped_target.mjs", "export const mapped = 1;\n");
  write("build/config/child_input.json", '{"value":1}\n');
  write("build/tools/child_script.mjs", [
    'import fs from "node:fs";',
    'const input = JSON.parse(fs.readFileSync("build/config/child_input.json", "utf8"));',
    'process.exit(input.value === 1 ? 0 : 1);',
  ].join("\n") + "\n");
  write(testName, [
    'import {spawnSync} from "node:child_process";',
    'import fs from "node:fs";',
    'import path from "node:path";',
    'import {value} from "./dependency.mjs";',
    'fs.mkdirSync("build/runtime", {recursive: true});',
    'fs.appendFileSync("build/runtime/executions.log", "run\\n");',
    'const child = spawnSync(process.execPath, [path.join("build", "tools", "child_script.mjs")], {shell: false});',
    'process.exit(value === 1 && child.status === 0 ? 0 : 1);',
  ].join("\n") + "\n");
  write("build/tools/test_fixture_missing_tool.mjs", [
    'import {spawnSync} from "node:child_process";',
    'import fs from "node:fs";',
    'fs.mkdirSync("build/runtime", {recursive: true});',
    'fs.appendFileSync("build/runtime/missing.log", "run\\n");',
    'spawnSync("w454-missing-tool-fixture", [], {shell: false});',
  ].join("\n") + "\n");
  git("init", "-b", "main"); git("config", "user.name", "Fixture"); git("config", "user.email", "fixture@example.invalid"); git("config", "commit.gpgsign", "false"); commit("fixture");
} catch (error) {
  restoreCandidate(); removeTempDirSafe(root); throw error;
}

test("unchanged-closure test reused after an unrelated commit", () => {
  try {
    process.env.TEST_PLAN_CANDIDATE_TREE_HASH = hash(1);
    const first = runAffectedTests(root, [testName], {status: () => "", stdio: "pipe"});
    assert.equal(first[0].status, "passed");
    const record = getCanonicalTestCache(root, testName, {candidateTreeHash: hash(1)});
    assert.equal(record.cacheScope, "traced");
    const inputs = readTraceSet(root, record.traceSetSha256);
    for (const input of ["build/tools/dependency.mjs", "build/tools/child_script.mjs", "build/config/child_input.json", "build/tools/mapped_target.mjs"])
      assert.ok(inputs.includes(input), `trace binds ${input}`);
    assert.equal(count("build/runtime/executions.log"), 1);
    write("build/tools/unrelated.mjs", "export const unrelated = true;\n"); commit("unrelated change");
    process.env.TEST_PLAN_CANDIDATE_TREE_HASH = hash(2);
    const second = runAffectedTests(root, [testName], {status: () => "", stdio: "pipe"});
    assert.equal(second[0].reused, "traced-inputs");
    assert.equal(count("build/runtime/executions.log"), 1);
    const evidence = canonicalTestEvidence(root, [testName], {candidateTreeHash: hash(2)});
    assert.equal(evidence.results[0].execution, "reused");
    assert.equal(evidence.results[0].reusedResult.kind, "isolated-record");
    const planBody = {schemaVersion: 2, candidateEngineTreeHash: hash(2), stressRequired: false,
      suites: {targeted: [testName], critical: [testName], all: [testName], stress: []}, inputs: evidence.inputs, externalInputs: evidence.externalInputs, results: evidence.results};
    const testPlan = {...planBody, planSha256: sha256(planBody)};
    const suites = ["critical", "all"].map(mode => ({mode, status: "passed", failed: 0, outputSha256: hash(3), outputLineCount: 1}));
    suites.push({mode: "stress", status: "not-required", failed: 0});
    const protectedEvidence = createProtectedValidationEvidence({sourceCommit: git("rev-parse", "HEAD"), engineTreeHash: hash(2), protectedFiles: {}, suites,
      stressRequired: false, testPlan, generatedAt: "2026-09-27T00:00:00.000Z"});
    assert.equal(validateProtectedValidationEvidence(protectedEvidence, {engineTreeHash: hash(2)}), protectedEvidence);
    const tampered = structuredClone(protectedEvidence);
    tampered.testPlan.results[0].reusedResult.kind = undefined;
    const {planSha256: _old, ...body} = tampered.testPlan; tampered.testPlan.planSha256 = sha256(body);
    assert.throws(() => validateProtectedValidationEvidence(tampered, {engineTreeHash: hash(2)}), /not bound to a prior annotated release/);
  } finally { restoreCandidate(); }
});

test("suite proof memo hashes a shared file once and detects a same-run change", () => {
  const input = "build/tools/proof_unique.txt";
  write(input, "first\n");
  const proof = createCanonicalProofContext(root);
  const first = proof.digest(input, process.env);
  assert.equal(proof.digest(input, process.env), first);
  assert.equal(proof.metrics.hashedFiles, 1);
  const file = path.join(root, input);
  try {
    fs.writeFileSync(file, "second with different length\n");
    assert.notEqual(proof.digest(input, process.env), first);
    assert.equal(proof.metrics.hashedFiles, 2);
  } finally { fs.rmSync(file, {force: true}); }
});

test("a proof snapshot stats each file once and re-runs the pass when a file changed during it", () => {
  // 2026-10-22: re-statting every reference (one per historical trace set) was 23 of 37 s of the worst lookups.
  const input = "build/tools/proof_snapshot.txt", file = path.join(root, input);
  write(input, "first\n");
  try {
    const proof = createCanonicalProofContext(root), originalStat = fs.statSync;
    let stats = 0;
    fs.statSync = (target, ...rest) => { if (path.resolve(String(target)) === file) stats++; return originalStat(target, ...rest); };
    let stable;
    try { stable = proof.snapshot(() => [proof.digest(input, process.env), proof.digest(input, process.env), proof.digest(input, process.env)]); }
    finally { fs.statSync = originalStat; }
    assert.equal(stats, 2, "one stat inside the pass plus one revalidation, not one per reference");
    assert.equal(new Set(stable).size, 1);
    let runs = 0;
    const changed = proof.snapshot(() => {
      runs++;
      const digest = proof.digest(input, process.env);
      if (runs === 1) fs.writeFileSync(file, "second with different length\n");
      return digest;
    });
    assert.equal(runs, 2, "a file that changed during the pass invalidates it");
    assert.notEqual(changed, stable[0], "the re-run digests the current bytes");
    assert.equal(proof.snapshot(() => proof.snapshot(() => proof.digest(input, process.env))), changed, "nested snapshots join the outer pass");
  } finally { fs.rmSync(file, {force: true}); }
});

test("Node test launcher reuses a traced test child", () => {
  const name = "engine/tests/test_fixture_launcher.test.mjs";
  write(name, 'import test from "node:test"; import assert from "node:assert/strict"; test("fixture", () => assert.equal(2 + 2, 4));\n');
  try {
    process.env.TEST_PLAN_CANDIDATE_TREE_HASH = hash(6);
    const first = runAffectedTests(root, [name], {status: () => "", stdio: "pipe"});
    assert.equal(first[0].status, "passed");
    assert.equal(first[0].cacheScope, "traced");
    const second = runAffectedTests(root, [name], {status: () => "", stdio: "pipe"});
    assert.equal(second[0].reused, "same-candidate");
  } finally { restoreCandidate(); fs.rmSync(path.join(root, name), {force: true}); }
});

test("changed dependency or mapped path forces rerun", () => {
  try {
    fs.writeFileSync(path.join(root, "build/config/child_input.json"), '{"value":1,"note":"x"}\n'); commit("change child input");
    process.env.TEST_PLAN_CANDIDATE_TREE_HASH = hash(3); runAffectedTests(root, [testName], {status: () => "", stdio: "pipe"});
    assert.equal(count("build/runtime/executions.log"), 2);
    fs.writeFileSync(path.join(root, "build/tools/mapped_target.mjs"), "export const mapped = 2;\n"); commit("change mapped path");
    process.env.TEST_PLAN_CANDIDATE_TREE_HASH = hash(4); runAffectedTests(root, [testName], {status: () => "", stdio: "pipe"});
    assert.equal(count("build/runtime/executions.log"), 3);
    fs.appendFileSync(path.join(root, "build/tools/dependency.mjs"), "// changed dependency\n"); commit("change import dependency");
    process.env.TEST_PLAN_CANDIDATE_TREE_HASH = hash(5); runAffectedTests(root, [testName], {status: () => "", stdio: "pipe"});
    assert.equal(count("build/runtime/executions.log"), 4);
    process.env.TEST_PLAN_CANDIDATE_TREE_HASH = hash(6);
    assert.equal(runAffectedTests(root, [testName], {status: () => "", stdio: "pipe"})[0].reused, "traced-inputs");
    assert.equal(count("build/runtime/executions.log"), 4);
  } finally { restoreCandidate(); }
});

test("missing tool is a content-bound absence, and reuses across trees", () => {
  try {
    const name = "build/tools/test_fixture_missing_tool.mjs";
    process.env.TEST_PLAN_CANDIDATE_TREE_HASH = hash(7);
    runAffectedTests(root, [name], {status: () => "", stdio: "pipe"});
    const record = getCanonicalTestCache(root, name, {candidateTreeHash: hash(7)});
    assert.equal(record.cacheScope, "traced");
    assert.ok(readTraceSet(root, record.traceSetSha256).includes("@tool/w454-missing-tool-fixture"));
    write("build/tools/after_missing_tool.mjs", "export const after = true;\n"); commit("unrelated after missing tool");
    process.env.TEST_PLAN_CANDIDATE_TREE_HASH = hash(8);
    runAffectedTests(root, [name], {status: () => "", stdio: "pipe"});
    assert.equal(count("build/runtime/missing.log"), 1);
    assert.equal(getCanonicalTestCache(root, name, {candidateTreeHash: hash(9)}).reused, "traced-inputs");
  } finally { restoreCandidate(); }
});

test("session noise does not split the test environment", () => {
  const keys = ["WT_SESSION", "TERM_SESSION_ID", "CODEX_THREAD_ID", "CLAUDECODE", "npm_config_cache", "npm_lifecycle_event", "npm_execpath", "PRODUCTION_AGENT", "CI", "TQP_QUIET"];
  const saved = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  try {
    Object.assign(process.env, {WT_SESSION: "fixture", TERM_SESSION_ID: "fixture", CODEX_THREAD_ID: "fixture", CLAUDECODE: "fixture",
      npm_config_cache: "fixture", npm_lifecycle_event: "fixture", npm_execpath: "fixture", PRODUCTION_AGENT: "fixture-agent", CI: "fixture-ci"});
    delete process.env.TQP_QUIET;
    const clean = canonicalTestEnvironment();
    for (const key of ["WT_SESSION", "TERM_SESSION_ID", "CODEX_THREAD_ID", "CLAUDECODE", "npm_config_cache", "npm_lifecycle_event"]) assert.equal(clean[key], undefined);
    assert.equal(clean.npm_execpath, undefined); assert.equal(clean.PRODUCTION_AGENT, "fixture-agent"); assert.equal(clean.CI, "fixture-ci"); assert.equal(clean.TQP_QUIET, "1");
    process.env.TQP_QUIET = "0"; assert.equal(canonicalTestEnvironment().TQP_QUIET, "1");
    assert.equal(Object.keys(tracedTestEnvironment()).some(key => /^(?:PATH|Path)$/i.test(key)), false);
  } finally { for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } }
});

test("per-run launcher values do not split traced identities (runs 24-27: 0 cross-run reuse)", () => {
  const volatile = ["BOOTSTRAP_ROOT", "BOOTSTRAP_SNAPSHOT", "SHIP_SNAPSHOT", "BAGGAGE", "SENTRY-TRACE", "CLAUDE_PID", "CLAUDE_EFFORT", "CHROME_CRASHPAD_PIPE_NAME", "FPS_BROWSER_APP_PROFILE_STRING"];
  const saved = Object.fromEntries(volatile.map(key => [key, process.env[key]]));
  try {
    for (const key of volatile) process.env[key] = "run-a";
    const first = JSON.stringify(tracedTestEnvironment());
    for (const key of volatile) process.env[key] = "run-b";
    assert.equal(JSON.stringify(tracedTestEnvironment()), first);
    for (const key of volatile) assert.equal(canonicalTestEnvironment()[key], undefined);
  } finally { for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } }
  const source = fs.readFileSync(new URL("./affected_tests.mjs", import.meta.url), "utf8");
  assert.ok(source.includes("environmentKeyDigests: environmentKeyDigests()"), "traced records carry per-key environment digests");
  assert.ok(source.includes("CACHE_ENV_DRIFT keys="), "affected-test summary names environment keys that split identities");
});

test("stable runtime inputs, root listings and pre-existing temp files are exact inputs", () => {
  const name = "build/tools/test_fixture_observed.mjs", external = path.join(path.dirname(root), `w464-external-${process.pid}.txt`);
  try {
    fs.writeFileSync(external, "external one");
    write("build/runtime/input.json", '{"value":1}');
    write(name, [
      'import fs from "node:fs";',
      'fs.readFileSync("build/runtime/input.json", "utf8");',
      'fs.readdirSync(".");',
      `fs.readFileSync(${JSON.stringify(external)}, "utf8");`,
    ].join("\n"));
    commit("observed input fixture");
    process.env.TEST_PLAN_CANDIDATE_TREE_HASH = hash("a");
    assert.equal(runAffectedTests(root, [name], {status: () => "", stdio: "pipe"})[0].status, "passed");
    const record = getCanonicalTestCache(root, name, {candidateTreeHash: hash("b")});
    assert.equal(record?.reused, "traced-inputs");
    const inputs = readTraceSet(root, record.traceSetSha256);
    assert.ok(inputs.includes("build/runtime/input.json"));
    assert.ok(inputs.includes("@list/."));
    assert.ok(inputs.includes(`@external/${encodeTraceInput(external)}`));
    write("build/runtime/input.json", '{"value":2}');
    assert.equal(getCanonicalTestCache(root, name, {candidateTreeHash: hash("b")}), null, "runtime mutation invalidates even without an engine edit");
    write("build/runtime/input.json", '{"value":1}');
    fs.writeFileSync(external, "external two");
    assert.equal(getCanonicalTestCache(root, name, {candidateTreeHash: hash("b")}), null, "external bytes invalidate");
    fs.writeFileSync(external, "external one");
    write("new-root-member.txt", "x");
    assert.equal(getCanonicalTestCache(root, name, {candidateTreeHash: hash("b")}), null, "directory membership invalidates");
    fs.unlinkSync(path.join(root, "new-root-member.txt"));
  } finally { fs.rmSync(external, {force: true}); restoreCandidate(); }
});

test("read-only git queries bind their output; version probes do not bind the whole candidate", () => {
  const name = "build/tools/test_fixture_git_query.mjs";
  try {
    write(name, 'import {spawnSync} from "node:child_process"; if (spawnSync("git", ["rev-parse", "--show-object-format"], {shell:false}).status !== 0) process.exit(1); if (spawnSync("git", ["diff", "--name-only", "-z", "HEAD", "--", "build"], {shell:false}).status !== 0) process.exit(1);\n');
    commit("git query fixture");
    process.env.TEST_PLAN_CANDIDATE_TREE_HASH = hash("a");
    const result = runAffectedTests(root, [name], {status: () => "", stdio: "pipe"});
    assert.equal(result[0].status, "passed");
    assert.equal(getCanonicalTestCache(root, name, {candidateTreeHash: hash("b")})?.cacheScope, "traced");
    const queryInputs = readTraceSet(root, getCanonicalTestCache(root, name, {candidateTreeHash: hash("b")}).traceSetSha256);
    assert.ok(queryInputs.includes(`@git/${encodeTraceInput({cwd: ".", args: ["diff", "--name-only", "-z", "HEAD", "--", "build"]})}`));
    assert.equal(queryInputs.includes("@tree/build"), false, "a Git pathspec observes the query output, not ignored runtime files under its directory");
    const head = {cwd: ".", args: ["rev-parse", "HEAD"]}, token = `@git/${encodeTraceInput(head)}`;
    const before = testInputDigest(root, token);
    write("build/tools/another-unrelated.mjs", "export const x = 1;\n"); commit("new HEAD");
    assert.notEqual(testInputDigest(root, token), before, "queries which consume HEAD must rerun after HEAD changes");
    assert.equal(getCanonicalTestCache(root, name, {candidateTreeHash: hash("b")})?.reused, "traced-inputs");
    for (const args of [["config", "x.y", "z"], ["-c", "alias.x=!bad", "x"], ["reset", "--hard"], ["rev-parse", "--output=bad"]]) assert.equal(isTraceableGitQuery(args), false);
  } finally { restoreCandidate(); }
});

test("the fixed OpenCV probe binds its observed result and rejects other Python code", () => {
  const query = {tool: "python", cwd: ".", args: ["-c", PYTHON_OPENCV_PROBE]};
  assert.equal(isTraceablePythonProbe(query), true);
  const absent = pythonProbeDigest(root, query, {}, {status: 1, stderr: "ModuleNotFoundError", stdout: ""});
  const present = pythonProbeDigest(root, query, {}, {status: 0, stderr: "", stdout: '{"opencv":"4.0","numpy":"2.0","saliency":false}'});
  assert.notEqual(absent, present, "an installed or changed OpenCV route invalidates the prior test result");
  assert.equal(isTraceablePythonProbe({...query, args: ["-c", "open('secret.txt').read()"]}), false);
  assert.equal(isTraceablePythonProbe({...query, cwd: "../other"}), false);
});

test("Git query identities preserve binary bytes and audited status options", () => {
  assert.equal(isTraceableGitQuery(["ls-files", "--stage", "-z"]), true);
  assert.equal(isTraceableGitQuery(["ls-files", "--error-unmatch", "--", "build/tools/test.mjs"]), true);
  assert.equal(isTraceableGitQuery(["diff", "--quiet", "HEAD", "--", "build/tools/test.mjs"]), true);
  const query = {cwd: ".", args: ["show", "HEAD:binary.bin"]};
  const result = stdout => ({status: 0, signal: null, stdout, stderr: Buffer.alloc(0)});
  assert.notEqual(gitTraceDigest(root, query, {}, result(Buffer.from([0xff]))), gitTraceDigest(root, query, {}, result(Buffer.from([0xfe]))),
    "distinct invalid UTF-8 bytes cannot share a Git input digest");
});

test("a declared incomplete tracer is visible and stays on its exact tree", () => {
  const name = "build/tools/test_p_stage_trace_paths_only.mjs";
  write(name, "process.exit(0);\n");
  const record = recordCanonicalTestResult(root, name, {candidateTreeHash: hash("a"), status: "passed", outputSha256: hash("b"), sourceIsolation: true,
    trace: {complete: false, reasons: ["trace-foreign"]}});
  assert.equal(record.cacheScope, "declared");
  assert.match(record.declaration.reason, /paths-only child tracer/);
  assert.equal(getCanonicalTestCache(root, name, {candidateTreeHash: hash("a")})?.reused, "same-candidate-fresh");
  assert.equal(getCanonicalTestCache(root, name, {candidateTreeHash: hash("c")}), null, "an untraced fixture cannot borrow another tree's PASS");
});

test("preship rejects an undeclared candidate scope and reports its test", () => {
  assert.doesNotThrow(() => assertNoUndeclaredCandidateScopes([{test: "a", status: "passed", cacheScope: "traced"}, {test: "b", status: "passed", cacheScope: "declared"}]));
  assert.throws(() => assertNoUndeclaredCandidateScopes([{test: "build/tools/test_untraced.mjs", status: "passed", cacheScope: "candidate"}]), /PRESHIP_CANDIDATE_SCOPE build\/tools\/test_untraced\.mjs/);
});

test("tool bytes and missing-tool presence are checked, not just size and mtime", () => {
  const tool = path.join(root, "fixture-tool.exe"), input = `@toolpath/${tool.replaceAll("\\", "/").replace(/^\/+/, "")}`;
  const absent = testInputDigest(root, input);
  const searchEnv = {PATH: root, PATHEXT: ".EXE"}, lookup = "@tool/fixture-tool.exe", missing = testInputDigest(root, lookup, searchEnv);
  fs.writeFileSync(tool, "AAAA");
  assert.notEqual(testInputDigest(root, lookup, searchEnv), missing, "a previously missing executable appearing on the search path invalidates reuse"); const old = fs.statSync(tool), before = testInputDigest(root, input);
  fs.writeFileSync(tool, "BBBB"); fs.utimesSync(tool, old.atime, old.mtime);
  assert.notEqual(testInputDigest(root, input), before);
  assert.notEqual(before, absent);
  fs.unlinkSync(tool);
});

test("mutated observations and incomplete traces cannot authorize portable reuse", () => {
  const traceDir = makeTestTempDir("w464-trace-");
  const input = "build/runtime/input.json", before = testInputDigest(root, input);
  write(input, '{"changed":true}');
  fs.writeFileSync(path.join(traceDir, "trace.json"), JSON.stringify({schemaVersion: 1, root, pid: 42, ppid: 1,
    reads: [input], observed: {[input]: before}, reasons: []}));
  const result = collectTestTrace(root, testName, {traceDir, pid: 42});
  assert.equal(result.complete, false); assert.ok(result.reasons.includes("input-changed-during-test"));
  removeTempDirSafe(traceDir);
});

test("suite reuse checks every current member and changing one lib runs exactly its one consumer", () => {
  const names = ["build/tools/test_fixture_suite_a.mjs", "build/tools/test_fixture_suite_b.mjs"];
  try {
    write("build/tools/lib/suite_a.mjs", "export const a = 1;\n");
    write("build/tools/lib/suite_b.mjs", "export const b = 1;\n");
    write(names[0], 'import {a} from "./lib/suite_a.mjs"; console.log(a);\n');
    write(names[1], 'import {b} from "./lib/suite_b.mjs"; console.log(b);\n'); commit("suite fixture");
    process.env.TEST_PLAN_CANDIDATE_TREE_HASH = hash("a");
    runAffectedTests(root, names, {status: () => "", stdio: "pipe", concurrency: 1});
    const original = canonicalSuiteIdentity(root, names, {candidateTreeHash: hash("a")}); assert.ok(original);
    process.env.TEST_PLAN_CANDIDATE_TREE_HASH = hash("b");
    const reused = runAffectedTests(root, names, {status: () => "", stdio: "pipe", concurrency: 1});
    assert.equal(canonicalSuiteIdentity(root, names, {candidateTreeHash: hash("b")}).identitySha256, original.identitySha256);
    assert.equal(recordCanonicalSuiteReuse(root, "fixture", names, reused, {candidateTreeHash: hash("b")}).outcome, "hit");
    assert.equal(canonicalSuiteIdentity(root, [...names, "build/tools/test_new.mjs"], {candidateTreeHash: hash("b")}), null);
    write("build/tools/lib/suite_a.mjs", "export const a = 2;\n"); commit("one lib change");
    process.env.TEST_PLAN_CANDIDATE_TREE_HASH = hash("c");
    assert.equal(planCanonicalTestReuse(root, names, {candidateTreeHash: hash("c")}).executions, 1);
    const rows = runAffectedTests(root, names, {status: () => "", stdio: "pipe", concurrency: 1});
    assert.equal(rows.filter(row => !row.reused).length, 1);
    assert.equal(rows.filter(row => row.cacheScope === "candidate").length, 0, "one-library fixture change leaves zero candidate-scoped tests");
    assert.equal(rows[1].reused, "traced-inputs");
    assert.equal(recordCanonicalSuiteReuse(root, "fixture", names, rows, {candidateTreeHash: hash("c")}).outcome, "ran");
    assert.equal(recordCanonicalSuiteReuse(root, "fixture", names, [rows[0]], {candidateTreeHash: hash("c")}).outcome, "miss");
  } finally { restoreCandidate(); }
});

test("a PASS cannot bind to bytes changed between trace collection and batch publication", () => {
  const name = "build/tools/test_fixture_delayed_publication.mjs", input = "build/runtime/delayed.json";
  write(name, "export {};\n"); write(input, '{"v":1}');
  const inputPaths = [name, input], inputHashes = Object.fromEntries(inputPaths.map(item => [item, testInputDigest(root, item)]));
  write(input, '{"v":2}');
  // Never a traced (reusable) record for the changed bytes, but the PASS keeps a fresh candidate-scope receipt so
  // release evidence for this tree still exists (preship 52 failed when it was dropped).
  const record = recordCanonicalTestResult(root, name, {candidateTreeHash: hash("e"), status: "passed", outputSha256: hash("f"), sourceIsolation: true,
    trace: {complete: true, inputPaths, inputHashes}});
  assert.ok(record, "the passing execution still leaves a receipt");
  assert.notEqual(record.cacheScope, "traced");
  assert.deepEqual(record.traceFallback, ["input-changed-before-publication", `input-changed-before-publication:${input}`]);
});

test("the matching historical trace may be older than the newest three closures (W463)", () => {
  const name = "build/tools/test_fixture_history.mjs"; write(name, "export {};\n");
  const data = ["a", "b", "c", "d"].map(letter => `build/config/history-${letter}.json`);
  data.forEach((input, index) => {
    write(input, JSON.stringify({v: index}));
    assert.ok(recordCanonicalTestResult(root, name, {candidateTreeHash: hash("abcd"[index]), status: "passed", outputSha256: hash("f"), sourceIsolation: true,
      trace: {complete: true, inputPaths: [name, input]}}));
  });
  for (const input of data.slice(1)) write(input, '{"changed":true}');
  assert.equal(getCanonicalTestCache(root, name, {candidateTreeHash: hash("e")})?.sourceEngineTreeHash, hash("a"));
  const failed = recordCanonicalTestResult(root, name, {candidateTreeHash: hash("e"), status: "passed", outputSha256: hash("f"), sourceIsolation: true,
    trace: {complete: false, reasons: ["trace-missing-child"]}});
  assert.equal(failed.cacheScope, "candidate");
  assert.equal(failed.reuseDisabled, true, "an incomplete trace retains an execution receipt, never a reusable PASS");
  // Validate once: the incomplete-trace PASS counts again only for its exact candidate tree, never for another tree.
  assert.equal(getCanonicalTestCache(root, name, {candidateTreeHash: hash("e")})?.reused, "same-candidate-fresh");
  assert.notEqual(getCanonicalTestCache(root, name, {candidateTreeHash: hash("g")})?.sourceEngineTreeHash, hash("e"));
});

test("a tampered trace set is never reused", () => {
  try {
    const record = getCanonicalTestCache(root, testName, {candidateTreeHash: hash(6)});
    assert.ok(record?.traceSetSha256, "tamper fixture starts with a reusable traced PASS");
    const traceDir = path.join(root, ".git", "canonical_test_traces");
    fs.writeFileSync(path.join(traceDir, `${record.traceSetSha256}.json`), '{"schemaVersion":1,"inputPaths":[]}\n');
    process.env.TEST_PLAN_CANDIDATE_TREE_HASH = hash(10);
    assert.equal(getCanonicalTestCache(root, testName, {candidateTreeHash: hash(10)}), null);
    runAffectedTests(root, [testName], {status: () => "", stdio: "pipe"});
    assert.equal(count("build/runtime/executions.log"), 5);
    assert.ok(getCanonicalTestCache(root, testName, {candidateTreeHash: hash(10)}), "fresh execution replaces the corrupt trace set");
  } finally { restoreCandidate(); }
});

test("a PASS whose traced inputs drift after it ran is listed stale and refreshed alone (ship 77)", () => {
  try {
    process.env.TEST_PLAN_CANDIDATE_TREE_HASH = hash(10);
    assert.deepEqual(staleCanonicalTests(root, [testName], {candidateTreeHash: hash(10)}), []);
    const before = count("build/runtime/executions.log");
    write("build/config/child_input.json", '{"value":1,"drift":true}\n');
    assert.deepEqual(staleCanonicalTests(root, [testName], {candidateTreeHash: hash(10)}), [testName]);
    assert.throws(() => canonicalTestEvidence(root, [testName], {candidateTreeHash: hash(10)}), /missing a current isolated PASS/);
    assert.equal(runAffectedTests(root, [testName], {status: () => "", stdio: "pipe"})[0].status, "passed");
    assert.equal(count("build/runtime/executions.log"), before + 1);
    assert.deepEqual(staleCanonicalTests(root, [testName], {candidateTreeHash: hash(10)}), []);
    assert.equal(canonicalTestEvidence(root, [testName], {candidateTreeHash: hash(10)}).results[0].execution, "executed");
  } finally { restoreCandidate(); }
});

test("dirty worktree tests reuse their exact live tree and only rerun for a read library", () => {
  restoreCandidate();
  const name = "build/tools/test_fixture_dirty.mjs", input = "build/tools/lib/dirty_target.mjs";
  write(input, "export const value = 1;\n");
  write(name, 'import {value} from "./lib/dirty_target.mjs"; import fs from "node:fs"; fs.appendFileSync("build/runtime/dirty-runs.log", "run\\n"); if(value < 1) process.exitCode = 1;\n');
  write("build/runtime/dirty-runs.log", "");
  assert.notEqual(git("status", "--porcelain"), "", "the fixture remains uncommitted");
  const first = runAffectedTests(root, [name], {stdio: "pipe"});
  assert.equal(first[0].status, "passed");
  assert.equal(first[0].cacheScope, "traced");
  assert.equal(count("build/runtime/dirty-runs.log"), 1);
  const unchanged = runAffectedTests(root, [name], {stdio: "pipe"});
  assert.ok(unchanged[0].reused, "a second run reuses the dirty tree's PASS");
  assert.equal(count("build/runtime/dirty-runs.log"), 1);
  write("build/tools/lib/dirty_unrelated.mjs", "export const other = 1;\n");
  const unrelated = runAffectedTests(root, [name], {stdio: "pipe"});
  assert.equal(unrelated[0].reused, "traced-inputs");
  assert.equal(count("build/runtime/dirty-runs.log"), 1);
  write(input, "export const value = 2;\n");
  const changed = runAffectedTests(root, [name], {stdio: "pipe"});
  assert.equal(changed[0].status, "passed");
  assert.equal(changed[0].reused, undefined);
  assert.equal(count("build/runtime/dirty-runs.log"), 2);
});

// The table is enabled only when repositoryStatus() is clean, and that status ignores release-candidate files the release
// worktree rewrites (the provider qualification projection) - the exact case that failed ship 2026-10-19a. Guard the reader.
test("identity table rows that read a working-tree-modified path are not reused", () => {
  const source = fs.readFileSync(new URL("./affected_tests.mjs", import.meta.url), "utf8");
  const reader = source.slice(source.indexOf("function identityTableContext("), source.indexOf("export function canonicalTestInputIdentity("));
  assert.match(reader, /git\(root, \["diff", "--name-only", "-z"\]\)/, "the table reader lists working-tree-modified tracked paths");
  assert.match(reader, /identity\.fileHashes\.some\(input => modified\.has\(normalize\(input\.path\)\)\)\) rows\.delete\(rowKey\)/, "rows reading a modified path are dropped");
});

test.after(() => removeTempDirSafe(root));

test("bundled ffmpeg/ffprobe paths bind identity by package path, not by checkout location", () => {
  // Ship f 2026-10-22: stage_runner's absolute FFMPEG_PATH differed between the release worktree and the engine root, so
  // 39 tests reran with only identity-changed:allowedEnvironment.
  const at = base => ({FFMPEG_PATH: String.raw`${base}\node_modules\ffmpeg-static\ffmpeg.exe`, FFPROBE_PATH: `${base}/node_modules/ffprobe-static/bin/win32/x64/ffprobe.exe`});
  const release = canonicalTestEnvironment(at(String.raw`C:\repo\.worktrees\ENG-rel`)), engine = canonicalTestEnvironment(at(String.raw`C:\repo`));
  assert.deepEqual(release, engine);
  assert.equal(release.FFMPEG_PATH, "<node_modules>/ffmpeg-static/ffmpeg.exe");
  assert.equal(release.FFPROBE_PATH, "<node_modules>/ffprobe-static/bin/win32/x64/ffprobe.exe");
  assert.equal(canonicalTestEnvironment({FFMPEG_PATH: "C:/tools/ffmpeg.exe"}).FFMPEG_PATH, "C:/tools/ffmpeg.exe", "a non-bundled binary keeps its path");
  assert.equal(canonicalTestEnvironment({}).FFMPEG_PATH, undefined, "unset stays unset (tools then fall back differently)");
});
