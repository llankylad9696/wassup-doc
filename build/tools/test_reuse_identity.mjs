#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {buildReuseIdentity, reuseIdentityStatus} from "./lib/reuse_identity.mjs";
import {taskFingerprint} from "./lib/model_worker_pool.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = process.cwd();
const base = {
  scope: "fixture:reuse",
  engineFileHashes: {"build/tools/worker.mjs": "a".repeat(64)},
  routeRevision: {provider: "fixture", model: "one"},
  configHashes: {"build/config/route.json": "b".repeat(64)},
  inputHashes: {"episode/input.json": "c".repeat(64)},
};
const identity = buildReuseIdentity(base);
assert.equal(reuseIdentityStatus(identity, buildReuseIdentity(base)).ok, true);
for (const changed of [
  {...base, engineFileHashes: {"build/tools/worker.mjs": "d".repeat(64)}},
  {...base, routeRevision: {provider: "fixture", model: "two"}},
  {...base, configHashes: {"build/config/route.json": "e".repeat(64)}},
  {...base, inputHashes: {"episode/input.json": "f".repeat(64)}},
]) assert.equal(reuseIdentityStatus(identity, buildReuseIdentity(changed)).ok, false, "engine, route, config, and input changes each invalidate reuse");
assert.throws(() => buildReuseIdentity({scope: "missing-engine", routeRevision: {}, engineFileHashes: {}}), /engine tree hash or a non-empty engine file fingerprint/);

const fixtureRoot = makeTestTempDir("reuse-identity-");
try {
  for (const [relative, body] of Object.entries({
    "build/tools/lib/model_worker_pool.mjs": "fixture worker implementation",
    "build/config/worker_orchestration.json": "fixture worker route",
    "build/config/llm_routing.json": "fixture task routing",
  })) {
    const file = path.join(fixtureRoot, relative);
    fs.mkdirSync(path.dirname(file), {recursive: true});
    fs.writeFileSync(file, body);
  }
  const task = {role: "author", route: "configured-route", inputHashes: {source: "a".repeat(64)}, promptVersion: 1, outputSchema: {type: "object"}};
  const current = taskFingerprint(task, "fixture-model", fixtureRoot);
  assert.equal(taskFingerprint(task, "fixture-model", fixtureRoot), current, "same task execution identity is reusable");
  assert.notEqual(taskFingerprint({...task, route: "replacement-route"}, "fixture-model", fixtureRoot), current, "model-task route changes invalidate the cache");
  assert.notEqual(taskFingerprint({...task, inputHashes: {source: "b".repeat(64)}}, "fixture-model", fixtureRoot), current, "model-task inputs invalidate the cache");
  fs.writeFileSync(path.join(fixtureRoot, "build/config/llm_routing.json"), "changed task routing");
  assert.notEqual(taskFingerprint(task, "fixture-model", fixtureRoot), current, "model-task config changes invalidate the cache");
} finally {
  const resolved = path.resolve(fixtureRoot), base = path.resolve(os.tmpdir()) + path.sep;
  if (!resolved.startsWith(base)) throw new Error("refusing to remove reuse test directory outside temp root");
  removeTempDirSafe(resolved);
}

function reuseIdentityGuard() {
  const registry = JSON.parse(fs.readFileSync(path.join(root, "build/config/rule_registry.json"), "utf8"));
  const rule = registry.rules.find(row => row.id === "reuse-identity-bound-to-execution");
  assert(rule, "reuse identity rule is registered");
  assert(Array.isArray(rule.reuseSurfaces) && rule.reuseSurfaces.length >= 5, "the rule lists audited reuse entrypoints");
  for (const relative of rule.reuseSurfaces) {
    const source = fs.readFileSync(path.join(root, relative), "utf8");
    assert(source.includes("reuse_identity.mjs"), `${relative} imports the shared identity helper`);
    assert(/buildReuseIdentity|currentStageReuseIdentity/.test(source), `${relative} uses the shared identity helper`);
  }
  const declaredReuseConstructors = [
    ["export function taskFingerprint(", "build/tools/lib/model_worker_pool.mjs"],
    ["export function analysisIdentity(", "build/tools/lib/analysis_envelope.mjs"],
    ["export function computeStageInputFingerprint(", "build/tools/lib/stage_input_fingerprint.mjs"],
    ["export function sourcingKeyOf(", "build/tools/fetch_history_media.mjs"],
  ];
  const walk = directory => fs.readdirSync(directory, {withFileTypes: true}).flatMap(entry => {
    const absolute = path.join(directory, entry.name);
    return entry.isDirectory() ? walk(absolute) : entry.isFile() && absolute.endsWith(".mjs") ? [absolute] : [];
  });
  const productionFiles = walk(path.join(root, "build/tools")).filter(file => !/(?:^|[\\/])test_[^\\/]+\.mjs$/.test(file));
  for (const file of productionFiles) {
    const source = fs.readFileSync(file, "utf8");
    for (const [signature, owner] of declaredReuseConstructors) {
      if (!source.includes(signature)) continue;
      const relative = path.relative(root, file).replaceAll("\\", "/");
      assert.equal(relative, owner, `${relative} adds a reusable-result constructor; register and bind it through the shared helper`);
      assert(rule.reuseSurfaces.includes(relative), `${relative} is listed as a shared-identity surface`);
    }
  }
  const workerCache = fs.readFileSync(path.join(root, "build/tools/lib/model_worker_pool.mjs"), "utf8");
  assert(workerCache.includes("taskFingerprint(task,modelIdentity=null,root=process.cwd())"), "task cache fingerprints require the current root for engine and route binding");
  const stages = fs.readFileSync(path.join(root, "build/tools/lib/stage_input_fingerprint.mjs"), "utf8");
  assert(stages.includes("sha256: reuseIdentity.identitySha256"), "stage reuse consumes the shared identity digest");
  const checkpoints = fs.readFileSync(path.join(root, "build/tools/lib/checkpoint_store.mjs"), "utf8");
  assert.match(checkpoints, /isWorkUnitKey\(/, "W273 checkpoint records use validated shared work-unit keys");
}
reuseIdentityGuard();

console.log("test_reuse_identity: PASS");
