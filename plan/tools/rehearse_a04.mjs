#!/usr/bin/env node
// Rehearse A04 to completion on a scratch copy of a real channel with the engine's CURRENT code and the real model routes
// (Opus through the Claude bridge), so every A04 defect is found and fixed before one ship (2026-10-22: three A04 defects each
// cost a ship cycle). Opus answers land in the shared llm cache (productionRoot: root === cwd), so the real channel's A04 with
// the shipped code replays identical prompts without new calls.
// Usage: node plan/tools/rehearse_a04.mjs --channel ../channels/<slug> --episode EP001 --competitors a,b [--fresh]
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath, pathToFileURL} from "node:url";
const engineRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const args = process.argv.slice(2);
const flag = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const channel = path.resolve(flag("--channel") || ""), episode = String(flag("--episode") || "").toUpperCase(), competitors = flag("--competitors");
if (!fs.existsSync(path.join(channel, "build", "channel_project.json")) || !/^EP\d{3}$/u.test(episode) || !competitors) throw new Error("usage: rehearse_a04.mjs --channel <dir> --episode EP### --competitors a,b [--fresh]");
const rehearsalRoot = path.join(engineRoot, ".tmp", "rehearsal");
const scratch = path.join(rehearsalRoot, `${path.basename(channel)}-a04`);
if (!scratch.startsWith(rehearsalRoot + path.sep)) throw new Error("scratch escapes the rehearsal root");
// Inputs A04 reads from the channel root (copied, never linked; links are refused).
const COPY = ["research", "build/intelligence", "build/channel_project.json", "production/SUPERVISOR_POLICY.json", "metadata", "build/config"];
function copyTree(from, to) {
  const stat = fs.lstatSync(from);
  if (stat.isSymbolicLink()) throw new Error(`refusing link ${from}`);
  if (stat.isDirectory()) { fs.mkdirSync(to, {recursive: true}); for (const name of fs.readdirSync(from)) copyTree(path.join(from, name), path.join(to, name)); }
  else { fs.mkdirSync(path.dirname(to), {recursive: true}); fs.copyFileSync(from, to); }
}
if (!fs.existsSync(scratch) || args.includes("--fresh")) {
  // Bridge answers are kept across --fresh: an identical request (same requestId = same prompt) is answered from them.
  const keptBridge = path.join(rehearsalRoot, `${path.basename(scratch)}.bridge`), liveBridge = path.join(scratch, "build", "runtime", "claude_bridge");
  if (fs.existsSync(scratch)) {
    const {removeTree} = await import(pathToFileURL(path.join(engineRoot, "plan/tools/safe_remove_tree.mjs")));
    if (fs.existsSync(liveBridge)) { if (fs.existsSync(keptBridge)) removeTree(keptBridge); fs.renameSync(liveBridge, keptBridge); }
    removeTree(scratch);
  }
  if (fs.existsSync(keptBridge)) { fs.mkdirSync(path.dirname(liveBridge), {recursive: true}); fs.renameSync(keptBridge, liveBridge); }
  for (const relative of COPY) if (fs.existsSync(path.join(channel, relative))) copyTree(path.join(channel, relative), path.join(scratch, relative));
  console.log(`REHEARSE_A04 scratch ${scratch}`);
}
// One rehearsal per scratch: a second process would race on the draft checkpoints (2026-10-22: a duplicate start filed an
// orphan revision request). The lock names the owning pid; a dead owner's lock is replaced.
const lockFile = path.join(rehearsalRoot, `${path.basename(scratch)}.lock`);
try { const owner = Number(fs.readFileSync(lockFile, "utf8")); if (owner && owner !== process.pid) { try { process.kill(owner, 0); console.log(`REHEARSE_A04 FAIL another rehearsal (pid ${owner}) owns ${scratch}`); process.exit(3); } catch {} } } catch {}
fs.writeFileSync(lockFile, String(process.pid));
process.on("exit", () => { try { if (Number(fs.readFileSync(lockFile, "utf8")) === process.pid) fs.rmSync(lockFile); } catch {} });
const {registerBridge} = await import(pathToFileURL(path.join(engineRoot, "build/tools/lib/claude_session_bridge.mjs")));
registerBridge(scratch, {minutes: 600});
process.chdir(scratch);
const {runAuthorScriptCli} = await import(pathToFileURL(path.join(engineRoot, "build/tools/author_script.mjs")));
const {channelBenchmarkPath} = await import(pathToFileURL(path.join(engineRoot, "build/tools/lib/p_stage_runtime.mjs")));
const argv = ["--episode", episode, "--topic", `research/${episode}/topic_winner.json`, "--research", `research/${episode}/authoring_research.json`,
  "--shot-bank", `research/${episode}/shot_bank_prompt.json`, "--shot-bank-items", `research/${episode}/shot_bank.json`, "--benchmark", channelBenchmarkPath(scratch), "--competitors", competitors];
const started = Date.now();
try {
  await runAuthorScriptCli(argv, {root: scratch});
  console.log(`REHEARSE_A04 PASS ${Math.round((Date.now() - started) / 1000)}s package=${path.join(scratch, "scripts", episode)}`);
} catch (error) {
  console.log(`REHEARSE_A04 FAIL ${Math.round((Date.now() - started) / 1000)}s ${error.message}`);
  process.exitCode = 1;
}
