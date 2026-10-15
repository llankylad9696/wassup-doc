import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawn} from "node:child_process";
import {fileURLToPath, pathToFileURL} from "node:url";
import {AutopilotSupervisor} from "./lib/autopilot_supervisor.mjs";
import {acknowledgeAutopilotDrain, registerAutopilotWatcher, stopAutopilot, stagePauseRequested, clearStagePauseRequest, stagePauseError} from "./lib/autopilot_drain.mjs";
import {runEngineOnly} from "./lib/director_tooling.mjs";
import {classifyPFailure,recordPStageFailure} from "./lib/p_stage_runtime.mjs";
import {openStageRetryStore} from "./lib/stage_retry_store.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("autopilot-drain-");
const fixtureEpisode = `EP${String(Date.now()).slice(-3)}`;
const write = (relative, value) => {
  const file = path.join(root, ...relative.split("/"));
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, `${JSON.stringify(value)}\n`);
};

try {
  runEngineOnly(process.cwd(), "test_autopilot_drain.mjs release shutdown assertions", () => {
    const ship = fs.readFileSync(path.resolve("plan/tools/ship_release.sh"), "utf8");
    assert.match(ship, /autopilot\.mjs" --stop --wait-ms/, "ship requests supervisor drain and bounded stop before channel sync");
    assert.doesNotMatch(ship, /Get-CimInstance Win32_Process[\s\S]{0,300}Stop-Process -Id/, "ship no longer force-stops autopilot by command-line substring");
    assert.doesNotMatch(ship, /npm\.cmd run engine:release -- --record-step/, "timing records use node directly: npm.cmd re-splits paths with spaces and the release checkout may start a release");
    const preshipCompleted = ship.indexOf('say "preship completed"');
    const preshipStarted = ship.indexOf('say "preship check"');
    assert.ok(preshipStarted >= 0 && preshipStarted < preshipCompleted, "preship runs and completes before the release");
    assert.equal(ship.indexOf("publish_media_flow_gate.mjs"), -1, "the W103 per-ship media-flow republish is retired (W451D): no P stage reads the pool-first cutover gate");
    assert.match(ship, /if adopt_output="\$\(cd "\$channel" && PRODUCTION_AGENT=agent npm\.cmd run mode -- --adopt-release --episode "\$episode" 2>&1\)"; then/, "adoption checks npm's exit status before printing only its final output line");
    assert.doesNotMatch(ship, /npm\.cmd run mode -- --adopt-release[^\n]*\| tail -1/, "adoption does not mask npm failure with tail's exit status");
    assert.match(ship, /--record-step[^\n]*\|\| say "note: timing record failed/, "timing records are non-blocking");
    assert.match(ship, /export TQP_SHIP_PARENT_PID/, "the release marker records its ship parent so a stopped ship leaves no orphan release holding the marker");
    assert.doesNotMatch(ship, /npm\.cmd run [^\n]*"\$(channel|root|rel)"/, "ship never passes path arguments through npm.cmd (cmd re-splits paths containing spaces)");
  });

  runEngineOnly(process.cwd(), "test_autopilot_drain.mjs preship suite assertions", () => {
    const preship = fs.readFileSync(path.resolve("plan/tools/preship_check.sh"), "utf8");
    assert.match(preship, /verify_project_hardening\.mjs --preship-pool[^\n]*; rc=\$\?[\s\S]*?\[ "\$rc" -eq 0 \] \|\| exit "\$rc"/, "preship fails when its single-pool validation fails (W539)");
    assert.doesNotMatch(preship, /verify_project_hardening\.mjs --critical/, "preship relies on all-suite coverage for critical tests");
    assert.doesNotMatch(preship, /verify_project_hardening\.mjs --stress/, "the multi-round stress gate runs once in engine:release");
  });

  const supervisorRoot = path.join(root, "supervisor");
  fs.mkdirSync(supervisorRoot, {recursive: true});
  write("supervisor/build/runtime/autopilot_drain_request.json", {schemaVersion: 1, requestId: "fixture-drain", supervisorPid: process.pid});
  let claimCalls = 0;
  const supervisor = new AutopilotSupervisor({root: supervisorRoot, processId: process.pid, executor: {resolve() { claimCalls += 1; }}, reasoningAdapter: {}});
  const drainResult = supervisor.run();
  assert.equal(drainResult.status, "drain-requested", "a drain request stops the supervisor before it claims more work");
  assert.equal(claimCalls, 0);

  const boundaryRoot = path.join(root, "boundary");
  fs.mkdirSync(boundaryRoot, {recursive: true});
  registerAutopilotWatcher(boundaryRoot, process.pid);
  write("boundary/build/runtime/autopilot_drain_request.json", {schemaVersion: 1, requestId: "active-stage", supervisorPid: process.pid});
  write("boundary/build/stage_journal.json", {schemaVersion: 1, active: {run: {pid: process.pid, stage: "S12", episode: fixtureEpisode, runId: "run"}}});
  assert.equal(acknowledgeAutopilotDrain(boundaryRoot, process.pid), null, "the supervisor cannot acknowledge while a stage owner is live");
  write("boundary/build/stage_journal.json", {schemaVersion: 1, active: {}});
  assert.equal(acknowledgeAutopilotDrain(boundaryRoot, process.pid)?.status, "drained", "the completed package boundary permits drain acknowledgement");
  // The supervisor's own production-autopilot wrapper row is not a stage package (an idle supervisor never drained, 2026-09-28).
  write("boundary/build/runtime/autopilot_drain_request.json", {schemaVersion: 1, requestId: "idle-wrapper", supervisorPid: process.pid});
  write("boundary/build/stage_journal.json", {schemaVersion: 1, active: {wrapper: {pid: process.pid, stage: "production-autopilot", episode: fixtureEpisode, runId: "wrapper"}}});
  assert.equal(acknowledgeAutopilotDrain(boundaryRoot, process.pid)?.status, "drained", "an idle supervisor drains even though its own wrapper row is live");

  write("boundary/build/runtime/autopilot_pause_request.json", {schemaVersion: 1, requestId: "fixture-pause", requestedAt: new Date().toISOString(), reason: "checkpoint", requesterPid: process.pid});
  assert.equal(stagePauseRequested(boundaryRoot)?.reason, "checkpoint", "stage sees the durable pause request");
  assert.equal(stagePauseError(boundaryRoot)?.action, "DEFER", "pause is a deferred stage boundary");
  const retryStore=openStageRetryStore({root:boundaryRoot});
  const retryIdentity={episodeId:fixtureEpisode,stageId:"P05",inputIdentityHash:`sha256:${"a".repeat(64)}`};
  const retryContext={...retryIdentity,episode:fixtureEpisode,retryStore,routeHealthHash:"fixture-route"};
  const pauseResult=classifyPFailure({error:stagePauseError(boundaryRoot)});
  assert.equal(pauseResult.status,"DEFERRED");
  assert.equal(pauseResult.error.code,"STAGE_PAUSED");
  assert.equal(recordPStageFailure(retryContext,"P05",pauseResult.error.code,1,pauseResult),false);
  assert.equal(retryStore.readStageAttempt(retryIdentity),null,"pause does not spend a retry attempt");
  assert.equal(retryStore.parkUnchanged({identity:retryIdentity,routeHealthHash:retryContext.routeHealthHash}).parked,false,"the next pass is not parked");
  assert.equal(clearStagePauseRequest(boundaryRoot, "other"), false, "a different request cannot clear the pause");
  assert.equal(clearStagePauseRequest(boundaryRoot, "fixture-pause"), true);
  assert.equal(stagePauseRequested(boundaryRoot), null, "the next watcher starts without a stale pause");
  assert.equal(stagePauseError(boundaryRoot),null,"the resumed pass has no pause error");
  const resumed=classifyPFailure({error:Object.assign(new Error("transport fixture"),{code:"TRANSPORT_FAILURE"}),attempt:1,now:0});
  assert.equal(recordPStageFailure(retryContext,"P05",resumed.error.code,1,resumed),true);
  assert.equal(retryStore.readStageAttempt(retryIdentity).attempt,1,"the resumed pass starts with its first retry attempt");

  const guardedRoot = path.join(root, "guarded-stop");
  fs.mkdirSync(guardedRoot, {recursive: true});
  registerAutopilotWatcher(guardedRoot, process.pid);
  write("guarded-stop/build/stage_journal.json", {schemaVersion: 1, active: {network: {pid: process.pid, stage: "S12", episode: fixtureEpisode, runId: "network-run"}}});
  let unsafeStopCalls = 0;
  assert.throws(() => stopAutopilot({root: guardedRoot, waitMs: 30, pollMs: 5, stopTree() { unsafeStopCalls += 1; return true; }}), /no stage owner was killed/);
  assert.equal(unsafeStopCalls, 0, "a stage without a durable boundary is never force-stopped when drain times out");

  const stopRoot = path.join(root, "stop");
  fs.mkdirSync(stopRoot, {recursive: true});
  const moduleUrl = pathToFileURL(fileURLToPath(new URL("./lib/autopilot_drain.mjs", import.meta.url))).href;
  const grandchildFile = path.join(root, "grandchild.pid");
  const childCode = `
    import {spawn} from "node:child_process";
    import {registerAutopilotWatcher,autopilotDrainRequested,acknowledgeAutopilotDrain} from ${JSON.stringify(moduleUrl)};
    import fs from "node:fs";
    const root=${JSON.stringify(stopRoot)}, pidFile=${JSON.stringify(grandchildFile)};
    const grandchild=spawn(process.execPath,["-e","setInterval(()=>{},1000)"],{stdio:"ignore",windowsHide:true,shell:false});
    fs.writeFileSync(pidFile,String(grandchild.pid));
    registerAutopilotWatcher(root);
    setInterval(()=>{if(autopilotDrainRequested(root)){acknowledgeAutopilotDrain(root);}},20);
  `;
  const child = spawn(process.execPath, ["--input-type=module", "-e", childCode], {stdio: "ignore", windowsHide: true, shell: false});
  const readyUntil = Date.now() + 5000;
  while ((!fs.existsSync(path.join(stopRoot, "build/runtime/autopilot_watch_owner.json")) || !fs.existsSync(grandchildFile)) && Date.now() < readyUntil)
    await new Promise(resolve => setTimeout(resolve, 10));
  assert.ok(fs.existsSync(grandchildFile), "fixture supervisor and descendant started");
  const grandchildPid = Number(fs.readFileSync(grandchildFile, "utf8"));
  let treeStopCalls = 0;
  const result = stopAutopilot({root: stopRoot, waitMs: 5000, pollMs: 10, stopTree(pid) {
    treeStopCalls += 1;
    assert.equal(pid, child.pid, "stop targets the registered supervisor PID");
    for (const target of [child.pid, grandchildPid]) { try { process.kill(target, "SIGTERM"); } catch {} }
    return true;
  }});
  assert.equal(result.status, "stopped");
  assert.equal(result.stageOwners.length, 0);
  assert.equal(treeStopCalls, 1, "stop tears down the supervisor process tree only after drain acknowledgement");
  await new Promise(resolve => child.once("exit", resolve));

  const pauseRoot = path.join(root, "pause"), observedFile = path.join(root, "pause-observed.json");
  fs.mkdirSync(pauseRoot, {recursive: true});
  const stageCode = `
    import fs from "node:fs";
    import {stagePauseRequested} from ${JSON.stringify(moduleUrl)};
    const root=${JSON.stringify(pauseRoot)}, observed=${JSON.stringify(observedFile)};
    setInterval(()=>{const request=stagePauseRequested(root);if(request){fs.writeFileSync(observed,JSON.stringify(request));setTimeout(()=>process.exit(0),50);}},10);
  `;
  const stage = spawn(process.execPath, ["--input-type=module", "-e", stageCode], {stdio: "ignore", windowsHide: true, shell: false});
  const watcherCode = `
    import {registerAutopilotWatcher,autopilotDrainRequested,acknowledgeAutopilotDrain} from ${JSON.stringify(moduleUrl)};
    const root=${JSON.stringify(pauseRoot)};
    registerAutopilotWatcher(root);
    setInterval(()=>{if(autopilotDrainRequested(root))acknowledgeAutopilotDrain(root);},10);
  `;
  const watcher = spawn(process.execPath, ["--input-type=module", "-e", watcherCode], {stdio: "ignore", windowsHide: true, shell: false});
  write("pause/build/stage_journal.json", {schemaVersion: 1, active: {unit: {pid: stage.pid, stage: "P05", episode: fixtureEpisode, runId: "unit"}}});
  const pauseReadyUntil = Date.now() + 5000;
  while (!fs.existsSync(path.join(pauseRoot, "build/runtime/autopilot_watch_owner.json")) && Date.now() < pauseReadyUntil)
    await new Promise(resolve => setTimeout(resolve, 10));
  assert.ok(fs.existsSync(path.join(pauseRoot, "build/runtime/autopilot_watch_owner.json")));
  let stageKillCalls = 0;
  const paused = stopAutopilot({root: pauseRoot, pause: true, reason: "switch account", waitMs: 5000, pollMs: 10, stopTree(pid) {
    assert.equal(pid, watcher.pid, "only the drained supervisor tree is stopped");
    stageKillCalls += Number(pid === stage.pid);
    try { process.kill(pid, "SIGTERM"); } catch {}
    return true;
  }});
  assert.equal(paused.status, "stopped");
  assert.equal(stageKillCalls, 0, "the P05 owner is never killed");
  assert.equal(JSON.parse(fs.readFileSync(observedFile, "utf8")).reason, "switch account");
  assert.equal(stagePauseRequested(pauseRoot), null, "drain completion clears the pause request");
  await Promise.all([new Promise(resolve => stage.once("exit", resolve)), new Promise(resolve => watcher.once("exit", resolve))]);
} finally {
  removeTempDirSafe(root);
}

console.log("autopilot drain: PASS (pause request, stage boundary, no stage kill, clear and stop)");
