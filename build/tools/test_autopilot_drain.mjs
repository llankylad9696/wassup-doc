import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawn} from "node:child_process";
import {fileURLToPath, pathToFileURL} from "node:url";
import {AutopilotSupervisor} from "./lib/autopilot_supervisor.mjs";
import {acknowledgeAutopilotDrain, registerAutopilotWatcher, stopAutopilot} from "./lib/autopilot_drain.mjs";
import {runEngineOnly} from "./lib/director_tooling.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "autopilot-drain-"));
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
    const w103Publication = ship.indexOf('node build/tools/publish_media_flow_gate.mjs');
    const preshipStarted = ship.indexOf('say "preship check"');
    assert.ok(w103Publication >= 0 && w103Publication < preshipStarted && preshipStarted < preshipCompleted, "every release publishes W103 before preship validates the final release tree");
    assert.match(ship, /W103 gate publication FAILED \(release not started\)/, "a rejected W103 publication stops the release before engine:release");
    assert.match(ship, /if adopt_output="\$\(cd "\$channel" && PRODUCTION_AGENT=agent npm\.cmd run mode -- --adopt-release --episode "\$episode" 2>&1\)"; then/, "adoption checks npm's exit status before printing only its final output line");
    assert.doesNotMatch(ship, /npm\.cmd run mode -- --adopt-release[^\n]*\| tail -1/, "adoption does not mask npm failure with tail's exit status");
    assert.match(ship, /--record-step[^\n]*\|\| say "note: timing record failed/, "timing records are non-blocking");
    assert.match(ship, /export TQP_SHIP_PARENT_PID/, "the release marker records its ship parent so a stopped ship leaves no orphan release holding the marker");
    assert.doesNotMatch(ship, /npm\.cmd run [^\n]*"\$(channel|root|rel)"/, "ship never passes path arguments through npm.cmd (cmd re-splits paths containing spaces)");
  });

  runEngineOnly(process.cwd(), "test_autopilot_drain.mjs preship suite assertions", () => {
    const preship = fs.readFileSync(path.resolve("plan/tools/preship_check.sh"), "utf8");
    assert.match(preship, /verify_project_hardening\.mjs --all \|\| exit \$\?/, "preship fails when its all-suite validation fails");
    assert.match(preship, /verify_project_hardening\.mjs --critical \|\| exit \$\?/, "preship runs the protected critical suite and propagates failure");
    assert.match(preship, /if \[ "\$stress_required" = yes \]; then[\s\S]*verify_project_hardening\.mjs --stress \|\| exit \$\?[\s\S]*fi/, "preship runs stress validation only when release policy requires it");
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
} finally {
  fs.rmSync(root, {recursive: true, force: true});
}

console.log("autopilot drain: PASS (stop claiming, wait for package boundary, terminate descendants after drain)");
