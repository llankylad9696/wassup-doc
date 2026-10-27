#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawn} from "node:child_process";
import {fileURLToPath} from "node:url";
import {killTree, directCommand, localBinCommand, spawnTree} from "./lib/process_tree.mjs";
import {runEngineOnly} from "./lib/director_tooling.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

// This frozen list is the pre-W775 baseline. Migrations may remove entries, but new raw kill
// callsites must go through process_tree.mjs. Tests and the shared helper itself are excluded.
const RAW_KILL_BASELINE = [
  "build/tools/affected_tests.mjs",
  "build/tools/auto_repair_runner.mjs",
  "build/tools/engine_pulse_sidecar.mjs",
  "build/tools/lib/artifact_journal.mjs",
  "build/tools/lib/autopilot_drain.mjs",
  "build/tools/lib/autopilot_supervisor.mjs",
  "build/tools/lib/channel_runtime_state.mjs",
  "build/tools/lib/codex_text_client.mjs",
  "build/tools/lib/engine_pulse.mjs",
  "build/tools/lib/gemini_admission.mjs",
  "build/tools/lib/hyperframes_render_wrapper.mjs",
  "build/tools/lib/luna_image_watchthrough_qualification.mjs",
  "build/tools/lib/media_process.mjs",
  "build/tools/lib/p_pipeline_migration.mjs",
  "build/tools/lib/p05_luna_judge.mjs",
  "build/tools/lib/provider_clients.mjs",
  "build/tools/lib/release_marker.mjs",
  "build/tools/lib/resume_cursor_projection.mjs",
  "build/tools/lib/reuse_ledger.mjs",
  "build/tools/lib/ship_quiet.mjs",
  "build/tools/lib/siglip_scorer.mjs",
  "build/tools/lib/stage_journal.mjs",
  "build/tools/lib/stage_retry_store.mjs",
  "build/tools/lib/stale_state.mjs",
  "build/tools/lib/supervisor_side_lane.mjs",
  "build/tools/lib/treatment_fixture_qa.mjs",
  "build/tools/lib/work_orders.mjs",
  "build/tools/media_library.mjs",
  "build/tools/refresh_provider_qualifications.mjs",
  "build/tools/refresh_route_qualifications.mjs",
  "build/tools/stage_runner.mjs",
  "build/tools/storage_preflight.mjs",
  "plan/tools/collect_auto_adopt.sh",
  "plan/tools/rehearse_a04.mjs",
  "plan/tools/storage_guard.mjs",
];

function scriptFiles(directory) {
  const files = [];
  if (!fs.existsSync(directory)) return files;
  for (const entry of fs.readdirSync(directory, {withFileTypes: true})) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...scriptFiles(file));
    // Code only: docs that describe the rule (build/tools/CLAUDE.md) are not call sites.
    else if (entry.isFile() && /\.(?:mjs|cjs|js|ts|sh)$/i.test(entry.name)) files.push(file);
  }
  return files;
}

function rawKillCallers(directory) {
  return scriptFiles(directory)
    .filter(file => !/(^|[\\/])(?:test_[^\\/]+|[^\\/]+\.test)\.(?:mjs|cjs|js|ts)$/i.test(file))
    .filter(file => /\.kill\s*\(/.test(fs.readFileSync(file, "utf8")))
    .map(file => path.relative(ROOT, file).replaceAll("\\", "/"))
    .filter(file => file !== "build/tools/lib/process_tree.mjs");
}

const currentRawKillers = rawKillCallers(path.join(ROOT, "build/tools"));
runEngineOnly(ROOT, "process-tree raw-kill ratchet", () => {
  currentRawKillers.push(...rawKillCallers(path.join(ROOT, "plan/tools")));
});
const unexpectedRawKillers = currentRawKillers.filter(file => !RAW_KILL_BASELINE.includes(file));
assert.deepEqual(unexpectedRawKillers, [], `raw .kill( callsites may only shrink; new files: ${unexpectedRawKillers.join(", ")}`);
assert(currentRawKillers.length <= RAW_KILL_BASELINE.length, "raw .kill( callsite list grew");

const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), "wassup-process-tree-"));
try {
  const shimDirectory = path.join(fixtureRoot, "node_modules", ".bin");
  const packageDirectory = path.join(fixtureRoot, "node_modules", "npm", "bin");
  fs.mkdirSync(shimDirectory, {recursive: true});
  fs.mkdirSync(packageDirectory, {recursive: true});
  const shim = path.join(shimDirectory, "npx.cmd");
  const node = path.join(shimDirectory, "node.exe");
  const script = path.join(packageDirectory, "npx-cli.js");
  fs.writeFileSync(node, "fixture");
  fs.writeFileSync(script, "// fixture");
  fs.writeFileSync(shim, '@ECHO off\r\n"%~dp0%\\node.exe" "%~dp0%\\..\\npm\\bin\\npx-cli.js" %*\r\n');
  const resolved = directCommand(shim, {PATH: ""}, {platform: "win32"});
  assert.deepEqual(resolved, {file: node, args: [script]}, "Windows npm shim resolves to node plus its JavaScript entrypoint");

  const brokenShim = path.join(shimDirectory, "broken.cmd");
  fs.writeFileSync(brokenShim, "@ECHO off\r\ncall another.cmd %*\r\n");
  assert.equal(directCommand(brokenShim, {PATH: ""}, {platform: "win32"}), null, "unresolvable shim fails closed");
} finally {
  fs.rmSync(fixtureRoot, {recursive: true, force: true});
}

let taskkillCall;
await killTree({pid: 4321, kill: () => { throw new Error("fallback should not run"); }}, "SIGTERM", {
  platform: "win32",
  execFile(file, args, options, callback) {
    taskkillCall = {file, args, options};
    callback(null, "", "");
  },
});
assert.deepEqual(taskkillCall, {
  file: "taskkill.exe",
  args: ["/pid", "4321", "/T", "/F"],
  options: {windowsHide: true, shell: false},
}, "Windows tree kill uses hidden taskkill /T /F");

function waitForLine(child, timeoutMs = 10_000) {
  return new Promise((resolve, reject) => {
    let output = "";
    const timer = setTimeout(() => reject(new Error("spawned process tree did not report its pids")), timeoutMs);
    child.stdout.setEncoding("utf8").on("data", chunk => {
      output += chunk;
      const newline = output.indexOf("\n");
      if (newline < 0) return;
      clearTimeout(timer);
      resolve(JSON.parse(output.slice(0, newline)));
    });
    child.once("error", error => { clearTimeout(timer); reject(error); });
    child.once("exit", code => { clearTimeout(timer); reject(new Error(`tree parent exited before reporting pids (${code})`)); });
  });
}

function isAlive(pid) {
  try { process.kill(pid, 0); return true; }
  catch (error) {
    if (error?.code === "ESRCH") return false;
    return true;
  }
}

async function waitForPidsGone(pids, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (pids.every(pid => !isAlive(pid))) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.fail(`process tree members remain alive: ${pids.filter(isAlive).join(", ")}`);
}

const childScript = `const{spawn}=require("node:child_process");const nested=spawn(process.execPath,["-e","setInterval(()=>{},1000)"],{stdio:"ignore",windowsHide:true});process.stdout.write(JSON.stringify({parent:process.pid,child:nested.pid})+"\\n");setInterval(()=>{},1000);`;
let parent;
let treePids = [];
try {
  parent = spawnTree(process.execPath, ["-e", childScript], {stdio: ["ignore", "pipe", "pipe"], detached: process.platform !== "win32"});
  const reported = await waitForLine(parent);
  treePids = [reported.parent, reported.child];
  await killTree(parent, "SIGKILL");
  await waitForPidsGone(treePids);
} finally {
  if (parent?.exitCode === null) await killTree(parent, "SIGKILL");
}

// Director collection 2026-10-27: the lane resolved `npx` to node_modules/.bin/npx.cmd, which no npm project contains; the fixture
// shim hid it. `npx hyperframes ...` must resolve the REAL pinned local bin and run it.
{
  const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  assert.equal(localBinCommand(projectRoot, ["npx", "--version"]), null, "npx is not a local bin; resolving it must fail closed, never fall back to a global npx");
  const hf = localBinCommand(projectRoot, ["hyperframes", "--version"]);
  assert.ok(hf && fs.existsSync(hf.file) && hf.args.at(-1) === "--version", "the pinned local hyperframes bin resolves to an executable plus the remaining args");
  const pinned = JSON.parse(fs.readFileSync(path.join(projectRoot, "node_modules", "hyperframes", "package.json"), "utf8")).version;
  const {spawnSync} = await import("node:child_process");
  const ran = spawnSync(hf.file, hf.args, {encoding: "utf8", shell: false, windowsHide: true, timeout: 60000});
  assert.equal(ran.status, 0, `local hyperframes --version ran: ${ran.stderr || ran.error?.message || ""}`);
  assert.ok(ran.stdout.includes(pinned), `local bin reports the pinned version ${pinned}`);
}

// 2026-10-27: every engine `hyperframes check` is one-shot (CI=1, the CLI's own warm-daemon opt-out); a non-TTY check otherwise leaves
// a 5-minute warm Chrome holding its throwaway project. Any file that spawns `check` must route its env through oneShotCheckEnv.
{
  const checkSpawners = scriptFiles(path.join(ROOT, "build/tools"))
    .filter(file => !/(^|[\\/])test_[^\\/]+\.mjs$/.test(file) && /\.mjs$/.test(file))
    .filter(file => { const text = fs.readFileSync(file, "utf8"); return /spawnSync\([^)]*\bcli\b[^)]*,\s*["']check["']/.test(text) || /runHyperFrames\([^)]*\[\s*["']check["']/.test(text)
      // an args array handed to a spawn helper (treatment_check_gate: ["check", projectDir, "--json", ...]) is a check site too
      || /\[\s*["']check["']\s*,\s*projectDir\b/.test(text); });
  for (const file of checkSpawners) assert.match(fs.readFileSync(file, "utf8"), /oneShotCheckEnv\(/, `${path.relative(ROOT, file)} spawns hyperframes check without oneShotCheckEnv`);
  assert.ok(checkSpawners.length >= 4, `the check-spawn scan still finds the engine's check sites (found ${checkSpawners.length})`);
}

console.log(`PASS process-tree helper; raw kill sites ${currentRawKillers.length}/${RAW_KILL_BASELINE.length}`);
