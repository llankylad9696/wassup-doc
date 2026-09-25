#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {performance} from "node:perf_hooks";

const root = process.cwd();
const tools = path.join(root, "build", "tools");
const manifestFile = path.join(root, "build", "config", "s15_s30_release_qualification.json");
const mapFile = path.join(root, "production", "EXECUTION_MAP.json");
const packageFile = path.join(root, "package.json");
const networkGuardFile = path.join(tools, "lib", "s15_s30_no_network_guard.cjs");
const TEST_TIMEOUT_MS = 180_000;

const readJson = file => JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
const stageNumber = value => {
  const match = /^S(\d{2})$/.exec(String(value || ""));
  return match ? Number(match[1]) : null;
};
const status = () => {
  const result = spawnSync("git", ["status", "--porcelain=v1", "--untracked-files=all"], {cwd: root, encoding: "utf8", shell: false});
  if (result.error || result.status !== 0) throw result.error || new Error(result.stderr || "git status failed");
  return String(result.stdout || "").trim();
};
const workflow = stage => {
  const rows = stage?.persistentSupervisor?.workflow || stage?.outerSupervisor?.workflow || [];
  return Array.isArray(rows) ? rows : [];
};
const testArgs = name => name === "test_execution_blueprint.mjs" ? ["--temp-map-projection"] : [];

assert(fs.existsSync(manifestFile), "S15-S30 release qualification manifest must exist");
assert(fs.existsSync(networkGuardFile), "S15-S30 release qualification network guard must exist");
const manifest = readJson(manifestFile);
const executionMap = readJson(mapFile);
const pkg = readJson(packageFile);
assert.equal(manifest.schemaVersion, 1);
assert.equal(manifest.kind, "s15-s30-release-qualification-v1");
assert.deepEqual(manifest.scope, {
  firstStage: "S15",
  lastStage: "S30",
  mode: "repository-simulated",
  liveProductionProof: false,
  providerCallsAllowed: false,
  networkRequestsAllowed: false,
  sourceMutationAllowed: false,
});

const expectedStageIds = Array.from({length: 16}, (_, index) => `S${String(index + 15).padStart(2, "0")}`);
const mapStages = (executionMap.stages || []).filter(stage => {
  const number = stageNumber(stage.id);
  return Number.isInteger(number) && number >= 15 && number <= 30;
});
assert.deepEqual(mapStages.map(stage => stage.id), expectedStageIds, "execution map must contain contiguous S15-S30");
assert.deepEqual((manifest.stages || []).map(stage => stage.id), expectedStageIds, "qualification manifest must cover every S15-S30 stage exactly once");
assert.equal(new Set((manifest.stages || []).map(stage => stage.id)).size, expectedStageIds.length, "stage coverage must not contain duplicates");

const mapById = new Map(mapStages.map(stage => [stage.id, stage]));
const configuredTests = new Set(manifest.requiredGlobalTests || []);
const testsByStage = new Map((manifest.stages || []).map(stage => [stage.id, new Set(stage.tests || [])]));
for (const qualification of manifest.stages || []) {
  const stage = mapById.get(qualification.id);
  assert(stage, `${qualification.id} is absent from the execution map`);
  assert.equal(typeof qualification.claim, "string");
  assert(qualification.claim.trim().length >= 40, `${qualification.id} qualification claim is too thin`);
  assert(Array.isArray(qualification.tests) && qualification.tests.length > 0, `${qualification.id} has no executable fixture coverage`);
  assert(Array.isArray(stage.evidence) && stage.evidence.length > 0, `${qualification.id} has no canonical evidence contract`);
  assert(stage.unattended?.safe === true || stage.recoveryAuthoritativeCheckpoint === true || workflow(stage).length > 0,
    `${qualification.id} has no autonomous or recovery-authoritative owner`);
  for (const step of workflow(stage)) {
    if (step.packageScript) assert(pkg.scripts?.[step.packageScript], `${qualification.id}/${step.id} references missing package script ${step.packageScript}`);
  }
  for (const name of qualification.tests) configuredTests.add(name);
}

assert(configuredTests.has("test_channel_neutral_engine_invariants.mjs"), "channel-neutral S15, provider, rights, and review-contract invariants are mandatory");
assert(configuredTests.has("test_workflow_resume_cursor.mjs"), "S16-S30 durable workflow cursor proof is mandatory");
assert(configuredTests.has("test_s24_slice_resume_contract.mjs"), "S24 content-bound slicing proof is mandatory");
assert(configuredTests.has("test_semantic_frame_cache.mjs"), "S27 frame-cache proof is mandatory");
assert(configuredTests.has("test_zero_touch_delivery.mjs"), "S28-S30 final-delivery proof is mandatory");
assert(configuredTests.has("test_production_readiness_registry.mjs"), "contiguous S01-S30 registry proof is mandatory");

const tests = [...configuredTests].sort();
for (const name of tests) {
  assert.match(name, /^test_.*\.mjs$/i, `qualification entry is not a test: ${name}`);
  assert.doesNotMatch(name, /(?:^|_)live(?:_|\.|$)|integration_live/i, `live/provider test requires explicit workstation authority: ${name}`);
  assert(fs.existsSync(path.join(tools, name)), `qualification test is missing: ${name}`);
}

const cleanBefore = status();
assert.equal(cleanBefore, "", `release qualification requires a clean source tree before execution:\n${cleanBefore}`);

const env = {...process.env, CI: "1", PRODUCTION_AGENT: "agent", NODE_NO_WARNINGS: "1", S15_S30_RELEASE_QUALIFICATION: "1"};
for (const key of Object.keys(env)) {
  if (/(?:API[_-]?KEY|ACCESS[_-]?TOKEN|AUTHORIZATION|PASSWORD|SECRET|COOKIE)/i.test(key)) delete env[key];
}
env.MEDIA_TRANSMISSION_AUTHORITY = "";
env.PROVIDER_TRANSMISSION_AUTHORITY = "";
env.NO_NETWORK = "1";
const inheritedNodeOptions = String(env.NODE_OPTIONS || "").trim();
const guardOption = `--require=${JSON.stringify(networkGuardFile.replaceAll("\\", "/"))}`;
env.NODE_OPTIONS = [inheritedNodeOptions, guardOption].filter(Boolean).join(" ");

const results = [];
for (const name of tests) {
  const started = performance.now();
  const result = spawnSync(process.execPath, ["-r", networkGuardFile, path.join(tools, name), ...testArgs(name)], {
    cwd: root,
    env,
    stdio: "inherit",
    timeout: TEST_TIMEOUT_MS,
    killSignal: "SIGTERM",
    shell: false,
  });
  const seconds = (performance.now() - started) / 1000;
  const timedOut = result.error?.code === "ETIMEDOUT";
  const ok = result.status === 0 && !result.error;
  console.log(`${ok ? "PASS" : "FAIL"} S15_S30_QUALIFICATION ${name} ${seconds.toFixed(2)}s${timedOut ? " TIMEOUT" : ""}`);
  results.push({name, ok, seconds, timedOut, status: result.status, signal: result.signal || null, error: result.error?.message || null});
}

const cleanAfter = status();
assert.equal(cleanAfter, cleanBefore, `qualification tests mutated repository source:\n${cleanAfter}`);
const failures = results.filter(result => !result.ok);
if (failures.length) {
  console.error(`S15_S30_RELEASE_QUALIFICATION_FAILED=${failures.map(result => result.name).join(",")}`);
  process.exit(1);
}

const resultByName = new Map(results.map(result => [result.name, result]));
const stageResults = (manifest.stages || []).map(stage => {
  const stageTests = [...(testsByStage.get(stage.id) || [])].sort();
  return {
    id: stage.id,
    tests: stageTests,
    passed: stageTests.length > 0 && stageTests.every(name => resultByName.get(name)?.ok === true),
  };
});
assert(stageResults.every(stage => stage.passed), `one or more stage qualifications are incomplete: ${stageResults.filter(stage => !stage.passed).map(stage => stage.id).join(",")}`);
const summary = {
  kind: manifest.kind,
  mode: manifest.scope.mode,
  liveProductionProof: false,
  stagesCovered: expectedStageIds,
  stageCount: expectedStageIds.length,
  stageResults,
  executableFixtureTests: results.length,
  providerCallsAllowed: false,
  networkRequestsAllowed: false,
  sourceMutationObserved: false,
  passed: true,
};
const reportPath = path.join(root, "build", "runtime", "acceptance", "s15_s30_repository_qualification.json");
fs.mkdirSync(path.dirname(reportPath), {recursive: true});
const report = {...summary, generatedAt: new Date().toISOString(), releaseSha: spawnSync("git", ["rev-parse", "HEAD"], {cwd: root, encoding: "utf8", shell: false}).stdout.trim()};
const tempReport = `${reportPath}.${process.pid}.tmp`;
fs.writeFileSync(tempReport, `${JSON.stringify(report, null, 2)}\n`);
fs.renameSync(tempReport, reportPath);
console.log(`S15_S30_RELEASE_QUALIFICATION=${JSON.stringify(report)}`);
