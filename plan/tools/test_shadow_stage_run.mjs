#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {parseShadowRunArgs, shadowStageRun} from "./shadow_stage_run.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const fixtureBase = fs.mkdtempSync(path.join(os.tmpdir(), "w244-shadow-fixture-"));
const channel = path.join(fixtureBase, "synthetic-channel");
const scratchParent = path.join(root, ".tmp", "shadow-runs");
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const json = (file, value) => { fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`); };

try {
  fs.mkdirSync(path.join(channel, "build/runtime"), {recursive: true});
  fs.mkdirSync(path.join(channel, "build/releases"), {recursive: true});
  fs.mkdirSync(path.join(channel, "build/gate_evidence"), {recursive: true});
  fs.mkdirSync(path.join(channel, "build/config"), {recursive: true});
  fs.mkdirSync(path.join(channel, "build"), {recursive: true});
  fs.mkdirSync(path.join(channel, "production"), {recursive: true});
  fs.mkdirSync(path.join(channel, "assets/history/_review"), {recursive: true});

  const releaseCommit = spawnSync("git", ["rev-parse", "HEAD"], {cwd: root, encoding: "utf8", windowsHide: true}).stdout.trim();
  const releaseHash = spawnSync("node", ["--input-type=module", "-e", `import {computeEngineTreeHash} from ${JSON.stringify(new URL("../../build/tools/lib/engine_tree.mjs", import.meta.url).href)};console.log(computeEngineTreeHash(process.cwd(),"HEAD").hash)`], {cwd: root, encoding: "utf8", windowsHide: true}).stdout.trim();
  json(path.join(channel, "build/runtime/engine_release_adoption.json"), {schemaVersion: 1, engineTreeHash: releaseHash, sourceCommit: releaseCommit, episode: "EP901"});
  json(path.join(channel, "build/releases", `${releaseHash}.json`), {schemaVersion: 2, status: "passed", engineTreeHash: releaseHash, sourceCommit: releaseCommit});
  json(path.join(channel, "build/production_mode.json"), {mode: "codex-only", episode: "EP901", channel: "Synthetic"});
  json(path.join(channel, "build/channel_project.json"), {channelId: "synthetic-channel"});
  json(path.join(channel, "build/gate_manifest.json"), {files: {"synthetic-pin": sha("fixture-pin")}});
  json(path.join(channel, "build/gate_evidence", `${sha("fixture-evidence")}.json`), {fixture: true});
  fs.copyFileSync(path.join(root, "build/config/media_flow.json"), path.join(channel, "build/config/media_flow.json"));
  json(path.join(channel, "build/stage_journal.json"), {schemaVersion: 1, active: {}, history: []});
  json(path.join(channel, "build/episode_cursor.json"), {schemaVersion: 2, episode: "EP901", stage: {id: "S13", status: "failed"}, recovery: {lastValidCompleted: {id: "S12"}}});
  json(path.join(channel, "production/EXECUTION_MAP.json"), {stages: [{id: "S13", name: "fixture shortlist", script: "fixture:shortlist"}]});
  json(path.join(channel, "assets/history/_review/candidates.json"), {episode: "EP901", items: {}});
  json(path.join(channel, "package.json"), {scripts: {}});
  const fixtureStage = [
    'import fs from "node:fs";',
    'import path from "node:path";',
    'import {pathToFileURL} from "node:url";',
    'const {resolveMediaFlow,FLOW_IDS}=await import(pathToFileURL(path.join(process.cwd(),"build/tools/lib/media_flow_identity.mjs")));',
    'const selection=resolveMediaFlow({root:process.cwd(),requestedFlowId:FLOW_IDS.POOL_FIRST});',
    'if(!selection.ok){console.error("W103_SELECTOR_REFUSED "+JSON.stringify(selection));process.exitCode=1;}else{fs.writeFileSync("assets/history/_review/shortlist.json",JSON.stringify({fixture:true,selectedFlowId:selection.flowId})+"\\n");}',
  ].join("\n");
  fs.writeFileSync(path.join(channel, "assets/history/_review/shadow_fixture_stage.mjs"), fixtureStage);

  assert.deepEqual(parseShadowRunArgs(["--channel", channel, "--from", "S13", "--to", "S13"]), {channel, from: "S13", to: "S13", network: "stub"});
  assert.throws(() => parseShadowRunArgs(["--channel", channel, "--from", "S16", "--to", "S13"]), /at or before/);
  const result = await shadowStageRun({
    channel, from: "S13", to: "S13", network: "stub",
    executionMapOverride: {stages: [{id: "S13", name: "fixture shortlist", stageRunnerName: "synthetic-stage", script: "fixture:shortlist"}]},
    packageScriptsOverride: {"fixture:shortlist": "node build/tools/stage_runner.mjs synthetic-stage --next \\\"fixture\\\" -- node assets/history/_review/shadow_fixture_stage.mjs"},
  });
  assert.equal(result.status, "passed", JSON.stringify(result));
  assert.equal(result.stages[0].status, "pass");
  assert.equal(result.w103Publication.status, "passed");
  assert.equal(result.w103Publication.engineTreeSha256, result.w103Publication.validatedEngineTreeHash, "the copied W103 evidence must match the adopted overlay engine tree");
  assert.equal(result.domainStrategiesCopy?.path,"build/config/domain_strategies.json");
  assert.equal(result.domainStrategiesCopy?.sha256,sha(fs.readFileSync(path.join(root,"build/config/domain_strategies.json"))),"shadow stage fixture binds the explicit engine config bytes");
  assert.deepEqual(fs.readFileSync(path.join(channel, "build/config/media_flow.json")), fs.readFileSync(path.join(root, "build/config/media_flow.json")), "shadow W103 publication must leave the source channel gate unchanged");
  assert.equal(fs.existsSync(path.join(channel, "assets/history/_review/shortlist.json")), false, "source channel must remain unchanged");
  assert.equal(fs.existsSync(scratchParent) && fs.readdirSync(scratchParent).some(name => name.startsWith("run-")), false, "scratch run must be removed at exit");
  assert.equal(fs.existsSync(path.join(root, ".shadow-release-checkouts")), false, "temporary release checkout must be removed at exit");
  console.log("W244 shadow stage runner fixture PASS");
} finally {
  fs.rmSync(fixtureBase, {recursive: true, force: true});
}
