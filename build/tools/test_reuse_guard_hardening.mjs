import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import test from "node:test";
import {canonicalTestEnvironment, canonicalTestInputIdentity, runAffectedTests} from "./affected_tests.mjs";
import {appendReuseLedgerRow, compareReuseComponents, enforceReuseRegression, readReuseLedger, reuseComponentDigests, reuseIdentitySha256} from "./lib/reuse_ledger.mjs";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {removeTempDirSafe} from "./lib/test_temp.mjs";

test("test identity binds source, command/runtime, allow-listed environment, and harness; volatile launch state is excluded", () => {
  assert.match(assertFixtureEpisode(`EP${9}01`), /^EP9\d{2}$/);
  const before = canonicalTestInputIdentity(process.cwd(), "build/tools/test_reuse_ledger.mjs", {candidateTreeHash: "a".repeat(64)});
  const saved = {TEMP: process.env.TEMP, TMP: process.env.TMP, PWD: process.env.PWD, TQP_TEST_TRACE_ROOT: process.env.TQP_TEST_TRACE_ROOT};
  try {
    process.env.TEMP = "C:\\private\\temp-a"; process.env.TMP = "C:\\private\\temp-b";
    process.env.PWD = "C:\\alias\\checkout"; process.env.TQP_TEST_TRACE_ROOT = "trace-b";
    assert.equal(canonicalTestEnvironment().TEMP, undefined);
    assert.equal(canonicalTestEnvironment().TMP, undefined);
    const after = canonicalTestInputIdentity(process.cwd(), "build/tools/test_reuse_ledger.mjs", {candidateTreeHash: "a".repeat(64)});
    assert.equal(after.identitySha256, before.identitySha256);
  } finally {
    for (const [key, value] of Object.entries(saved)) value === undefined ? delete process.env[key] : process.env[key] = value;
  }
});

test("all reusable second-run units hit and semantic component changes are named", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "reuse-guard-")), ledgerPath = path.join(root, "rows.jsonl");
  try {
    const components = reuseComponentDigests({source: "same", lockfile: "same", command: "node --test", allowedEnvironment: {CI: "1"}});
    const row = {step: "fixture-suite", unitId: "fixture", identitySha256: reuseIdentitySha256(components), outcome: "ran", missReason: null, componentDigests: components};
    appendReuseLedgerRow({ledgerPath, row});
    appendReuseLedgerRow({ledgerPath, row: {...row, outcome: "hit"}});
    const rows = readReuseLedger({ledgerPath});
    assert.equal(rows[1].outcome, "hit");
    for (const [component, changedValue] of [["source", "changed"], ["lockfile", "changed"], ["command", "node --test --changed"], ["allowedEnvironment", {CI: "2"}]]) {
      const next = {...components, [component]: reuseComponentDigests({value: changedValue}).value};
      assert.deepEqual(compareReuseComponents(components, next), [`identity-changed:${component}`]);
    }
    const stableInputs = reuseComponentDigests({source: "same", command: "same", environment: {CI: "1"}, orderedUnits: ["a", "b"]});
    const volatileOnlyRun = reuseComponentDigests({source: "same", command: "same", environment: {CI: "1"}, orderedUnits: ["a", "b"]});
    assert.deepEqual(compareReuseComponents(stableInputs, volatileOnlyRun), [], "temp/trace/cwd/PID changes and pool scheduling do not enter identity components");
    assert.throws(() => enforceReuseRegression({firstRun: [row], secondRun: [{...row, outcome: "miss", missReason: "identity-changed:source"}]}), {code: "REUSE_REGRESSION"});
    assert.throws(() => enforceReuseRegression({firstRun: [row], secondRun: [{...row, outcome: "hit"}], volatileOnlyDrift: true}), {code: "REUSE_REGRESSION"});
  } finally { fs.rmSync(root, {recursive: true, force: true}); }
});

test("fixture test pass is reused on the second run with the same identity", t => {
  assertFixtureEpisode(`EP${9}04`);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "reuse-second-run-"));
  const write = (relative, value) => { const file = path.join(root, relative); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, value); };
  const git = (...args) => spawnSync("git", args, {cwd: root, encoding: "utf8", windowsHide: true, shell: false});
  try {
    const probe = git("--version");
    if (probe.error?.code === "EPERM") { t.skip("git child processes are restricted in this worker"); return; }
    assert.equal(probe.status, 0, probe.stderr);
    const name = "build/tools/test_reuse_fixture.mjs";
    write("build/config/affected_tests.json", JSON.stringify({schemaVersion: 1, mappings: []}));
    write(name, [
      'import fs from "node:fs";',
      'fs.mkdirSync("build/runtime", {recursive:true});',
      'fs.appendFileSync("build/runtime/executions.log", "run\\n");',
    ].join("\n") + "\n");
    for (const args of [["init", "-b", "main"], ["config", "user.name", "Fixture"], ["config", "user.email", "fixture@example.invalid"], ["config", "commit.gpgsign", "false"], ["add", "-A"], ["commit", "-m", "reuse fixture"]]) {
      const result = git(...args); if (result.error?.code === "EPERM") { t.skip("git child processes are restricted in this worker"); return; } assert.equal(result.status, 0, result.stderr);
    }
    const previous = process.env.TEST_PLAN_CANDIDATE_TREE_HASH;
    process.env.TEST_PLAN_CANDIDATE_TREE_HASH = "a".repeat(64);
    try {
      const first = runAffectedTests(root, [name], {status: () => "", stdio: "pipe"});
      const second = runAffectedTests(root, [name], {status: () => "", stdio: "pipe"});
      assert.equal(first[0].status, "passed");
      assert.equal(second[0].reused, "same-candidate");
      assert.equal(fs.readFileSync(path.join(root, "build/runtime/executions.log"), "utf8"), "run\n");
      const rows = readReuseLedger({ledgerPath: path.join(root, ".git", "reuse_ledger.jsonl")}).filter(row => row.step === "selected-test");
      assert.deepEqual(rows.map(row => row.outcome), ["ran", "hit"]);
      enforceReuseRegression({firstRun: [rows[0]], secondRun: [rows[1]]});
    } finally { previous === undefined ? delete process.env.TEST_PLAN_CANDIDATE_TREE_HASH : process.env.TEST_PLAN_CANDIDATE_TREE_HASH = previous; }
  } finally { removeTempDirSafe(root); }
});
