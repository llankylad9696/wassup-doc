#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath, pathToFileURL} from "node:url";
import {resolveRealCommandPlan} from "./real_command_dryrun.mjs";
import {auditStageArtifactProducers} from "./stage_artifact_contract.mjs";
import {overlayShadowEngineSources} from "./shadow_engine_overlay.mjs";
import {readW194DryrunContext, W194_DRYRUN_MARKER, W194_DRYRUN_ORDER_ID} from "../../build/tools/lib/w194_dryrun_guard.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const PRELOAD = path.join(ROOT, "build", "tools", "lib", "w194_real_command_preload.mjs");
const SHADOW = path.join(ROOT, ".tmp", "shadow");

function randomEpisode() {
  return `EP${String((Date.now() % 999) + 1).padStart(3, "0")}`;
}

function makeMarker(episode) {
  return {schemaVersion: 1, kind: "copied-channel-state", orderId: W194_DRYRUN_ORDER_ID, episode, mediaBytesCopied: false};
}

function packageLauncherEnvironment(root, mode) {
  return {
    ...process.env,
    W194_REAL_COMMAND_DRYRUN: mode,
    W194_REAL_COMMAND_ENGINE_ROOT: ROOT,
    W194_REAL_COMMAND_SHADOW_ROOT: root,
  };
}

async function main() {
  const episode = randomEpisode();
  const map = JSON.parse(fs.readFileSync(path.join(ROOT, "production", "EXECUTION_MAP.json"), "utf8"));
  const packageJson = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  const plan = resolveRealCommandPlan({map, packageJson, episode});
  assert.equal(plan.stages.length, 23, "S08-S30 are all represented");
  assert.equal(plan.stages[0].id, "S08");
  assert.equal(plan.stages.at(-1).id, "S30");
  assert.ok(plan.commands.length > plan.stages.length, "outer-supervisor package workflows are expanded into their real package commands");

  assert.equal(plan.commands.find(row => row.stageId === "S10")?.packageScript, "media:library", "persistent-supervisor S10 runs its declared package command");
  assert.deepEqual(plan.commands.filter(row => row.stageId === "S11").map(row => row.packageScript), ["media:library:author-review", "media:library-review"]);

  const s08 = plan.commands.find(row => row.stageId === "S08");
  assert.equal(s08.packageScript, "media:preflight:s08");
  assert.deepEqual(s08.args, [episode]);
  assert.match(s08.packageDefinition, /--qualify-gemini-live/);

  const storyboard = map.stages.find(stage => stage.id === "S21");
  const actualStoryboardScripts = plan.commands.filter(row => row.stageId === "S21").map(row => ({script: row.packageScript, args: row.args}));
  const expectedStoryboardScripts = storyboard.outerSupervisor.workflow.filter(row => row.packageScript).map(row => ({script: row.packageScript, args: row.args.map(value => String(value).replaceAll("EP###", episode))}));
  assert.deepEqual(actualStoryboardScripts, expectedStoryboardScripts, "outer-supervisor args are carried through without inventing a stage command");

  const guardedAssembly = plan.commands.find(row => row.stageId === "S25");
  assert.equal(guardedAssembly.packageScript, "run:episode");
  assert.deepEqual(guardedAssembly.args, [episode]);
  const composition = plan.commands.find(row => row.stageId === "S23");
  assert.equal(composition.packageScript, "gen");
  assert.deepEqual(composition.args, []);
  assert.equal(composition.env.EPISODE_ID, episode);

  const runRoot = path.join(SHADOW, `test-real-command-${process.pid}-${crypto.randomBytes(3).toString("hex")}`);
  const priorEngineRoot = process.env.W194_REAL_COMMAND_ENGINE_ROOT;
  const priorDryrunMode = process.env.W194_REAL_COMMAND_DRYRUN;
  try {
  const overlayEngineRoot = path.join(runRoot, "overlay-engine"), overlayTargetRoot = path.join(runRoot, "overlay-target");
  for (const [relative, content] of [["build/tools/a.mjs", "export const a = 1;\n"], ["build/contracts/b.json", "{}\n"], ["engine/c.js", "export const c = 1;\n"], ["package.json", "{}\n"]]) {
    const file = path.join(overlayEngineRoot, ...relative.split("/"));
    fs.mkdirSync(path.dirname(file), {recursive: true});
    fs.writeFileSync(file, content);
  }
  const firstOverlay = overlayShadowEngineSources({engineRoot: overlayEngineRoot, shadowRoot: overlayTargetRoot});
  assert.equal(firstOverlay.sourceFileCount, 4, "the shadow overlay identity covers directory files and entry files");
  fs.writeFileSync(path.join(overlayEngineRoot, "engine", "c.js"), "export const c = 2;\n");
  const changedOverlay = overlayShadowEngineSources({engineRoot: overlayEngineRoot, shadowRoot: overlayTargetRoot});
  assert.notEqual(changedOverlay.identitySha256, firstOverlay.identitySha256, "changing any overlaid source changes its identity");

  fs.mkdirSync(runRoot, {recursive: true});
  for (const source of map.inputSources || []) {
    const relative = typeof source === "string" ? source : source.path;
    if (!relative) continue;
    const file = path.join(runRoot, ...relative.split("/"));
    fs.mkdirSync(path.dirname(file), {recursive: true});
    fs.writeFileSync(file, "{}\n");
  }
  const artifactAudit = auditStageArtifactProducers({map, root: runRoot, episode, fromStage: "S10", throughStage: "S30"});
  assert.equal(artifactAudit.ok, true, JSON.stringify(artifactAudit.unproducedConsumers));
  assert.equal(artifactAudit.unproducedConsumers.length, 0);
  assert.equal(artifactAudit.findings.some(row => row.class === "project-input"), true, "channel-owned sources stay visible as a separate class");
  assert.ok(artifactAudit.findings.some(row => row.stageId === "S18" && row.path === "build/config/domain_strategies.json" && row.class === "project-input"), "channel configuration group declarations contribute stage inputs");

  const channelRoot = path.join(runRoot, "channel");
  fs.mkdirSync(channelRoot, {recursive: true});
  const fixturePath = "assets/history/_review/fixture-only.json";
  fs.mkdirSync(path.dirname(path.join(runRoot, fixturePath)), {recursive: true});
  fs.writeFileSync(path.join(runRoot, fixturePath), "{}\n");
  const fixtureAudit = auditStageArtifactProducers({
    map: {stages: [
      {id: "S10", inputs: [fixturePath]},
      {id: "S11", evidence: [fixturePath]},
    ]},
    root: runRoot,
    fromStage: "S10",
    throughStage: "S11",
  });
  assert.equal(fixtureAudit.ok, false, "an existing fixture file is still rejected when no earlier stage produces it");
  assert.equal(fixtureAudit.unproducedConsumers[0].class, "fixture-supplied");
  const missingProjectInputAudit = auditStageArtifactProducers({
    map: {
      inputSources: [{path: "build/config/domain_strategies.json", kind: "project-input"}],
      failureInputFingerprint: {
        channelConfigGroups: {"domain-strategies": ["build/config/domain_strategies.json"]},
        channelConfigGroupsByStage: {S18: ["domain-strategies"]},
      },
      stages: [{id: "S18"}],
    },
    root: path.join(runRoot, "missing-source-fixture"),
    fromStage: "S18",
    throughStage: "S18",
  });
  assert.equal(missingProjectInputAudit.ok, false, "a declared project input that is absent from the copied project fails closed");
  assert.equal(missingProjectInputAudit.unproducedConsumers[0].class, "unproduced");
  const optionalProjectInputAudit = auditStageArtifactProducers({
    map: {
      inputSources: [{path: "assets/credited_excerpts/manifest.json", kind: "project-input", optional: true}],
      stages: [{id: "S10", inputs: ["assets/credited_excerpts/manifest.json"]}],
    },
    root: path.join(runRoot, "missing-source-fixture"),
    fromStage: "S10",
    throughStage: "S10",
  });
  assert.equal(optionalProjectInputAudit.ok, true, "an explicitly optional channel input may be absent without hiding its source class");
  assert.equal(optionalProjectInputAudit.findings[0].class, "optional-project-input");
  fs.writeFileSync(path.join(channelRoot, W194_DRYRUN_MARKER), `${JSON.stringify(makeMarker(episode))}\n`);
  process.env.W194_REAL_COMMAND_ENGINE_ROOT = ROOT;
  process.env.W194_REAL_COMMAND_DRYRUN = "full";
    assert.ok(readW194DryrunContext(channelRoot, "full"));
    assert.equal(readW194DryrunContext(ROOT, "full"), null, "the network shim cannot activate in the engine checkout");
    assert.equal(readW194DryrunContext(channelRoot, "smoke"), null, "a full dry-run marker cannot trigger the stage-runner smoke shortcut");

    const probe = spawnSync(process.execPath, [
      `--import=${pathToFileURL(PRELOAD).href}`,
      "--input-type=module",
      "-e",
      "import https from 'node:https';import childProcess from 'node:child_process';const response=await fetch('https://provider.example.invalid/v1/probe');let socketBlocked=false;try{https.request('https://provider.example.invalid')}catch(error){socketBlocked=error.code==='W194_EGRESS_BLOCKED'}const child=childProcess.spawnSync('yt-dlp',['https://provider.example.invalid/video'],{encoding:'utf8'});const shell=childProcess.spawnSync('cmd.exe',['/d','/s','/c','powershell -NoProfile -Command Write-Output safe'],{encoding:'utf8'});const git=childProcess.spawnSync('git',['fetch','file:///nonexistent'],{encoding:'utf8'});const media=childProcess.spawnSync('ffmpeg',['-i','concat:file:///nonexistent'],{encoding:'utf8'});const npm=childProcess.spawnSync('npm',['--version'],{encoding:'utf8'});console.log(JSON.stringify({status:response.status,stub:response.headers.get('x-w194-dryrun-stub'),socketBlocked,childStatus:child.status,blocked:child.stderr.includes('[W194-EGRESS-BLOCKED]'),shellStatus:shell.status,shellBlocked:shell.stderr.includes('[W194-EGRESS-BLOCKED]'),gitStatus:git.status,gitBlocked:git.stderr.includes('[W194-EGRESS-BLOCKED]'),mediaStatus:media.status,mediaBlocked:media.stderr.includes('[W194-EGRESS-BLOCKED]'),npmStatus:npm.status,npmBlocked:npm.stderr.includes('[W194-EGRESS-BLOCKED]')}));",
    ], {
      cwd: channelRoot,
      encoding: "utf8",
      shell: false,
      windowsHide: true,
      env: packageLauncherEnvironment(channelRoot, "full"),
    });
    assert.equal(probe.status, 0, probe.stderr);
    const response = JSON.parse(probe.stdout.trim().split(/\r?\n/).at(-1));
    assert.deepEqual(response, {status: 503, stub: "provider-unavailable", socketBlocked: true, childStatus: 78, blocked: true, shellStatus: 78, shellBlocked: true, gitStatus: 78, gitBlocked: true, mediaStatus: 78, mediaBlocked: true, npmStatus: 78, npmBlocked: true});

    const approvedStageRunnerShell = spawnSync(process.execPath, [
      `--import=${pathToFileURL(PRELOAD).href}`,
      "--input-type=module",
      "-e",
      "import childProcess from 'node:child_process';const result=childProcess.spawnSync('cmd.exe',['/d','/s','/c','node build/tools/stage_runner.mjs'],{encoding:'utf8'});console.log(JSON.stringify({status:result.status,blocked:result.stderr.includes('[W194-EGRESS-BLOCKED]')}));",
    ], {
      cwd: channelRoot,
      encoding: "utf8",
      shell: false,
      windowsHide: true,
      env: packageLauncherEnvironment(channelRoot, "full"),
    });
    assert.equal(approvedStageRunnerShell.status, 0, approvedStageRunnerShell.stderr);
    assert.equal(JSON.parse(approvedStageRunnerShell.stdout.trim().split(/\r?\n/).at(-1)).blocked, false, "the exact npm stage-runner shell wrapper is allowed");

    const smoke = spawnSync(process.execPath, [path.join(ROOT, "plan", "tools", "real_command_dryrun.mjs"), "--smoke", "--stages", "S08"], {
      cwd: ROOT,
      encoding: "utf8",
      shell: false,
      windowsHide: true,
      env: process.env,
    });
    assert.equal(smoke.status, 0, smoke.stderr || smoke.stdout);
    assert.match(smoke.stdout, /summary stages=1 passed\/0 failed commands=1/);
    assert.match(smoke.stdout, /done S08 media:preflight:s08 exit=0/);
  } finally {
    if (priorEngineRoot === undefined) delete process.env.W194_REAL_COMMAND_ENGINE_ROOT;
    else process.env.W194_REAL_COMMAND_ENGINE_ROOT = priorEngineRoot;
    if (priorDryrunMode === undefined) delete process.env.W194_REAL_COMMAND_DRYRUN;
    else process.env.W194_REAL_COMMAND_DRYRUN = priorDryrunMode;
    if (fs.existsSync(runRoot) && path.relative(SHADOW, runRoot).startsWith(`test-real-command-${process.pid}-`)) fs.rmSync(runRoot, {recursive: true, force: true});
  }
  process.stdout.write(`W194 real-command dry-run tests passed: stages=${plan.stages.length}, commands=${plan.commands.length}, provider-egress=blocked\n`);
}

main().catch(error => {
  process.stderr.write(`W194 test failed: ${error.stack || error.message}\n`);
  process.exitCode = 1;
});
