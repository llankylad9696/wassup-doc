#!/usr/bin/env node
// Shadow A04 input loading on a REAL channel with the engine's current code: runs runAuthorScriptCli exactly as A04 would and
// stops at the first model call, so every input load/validation that precedes drafting is proven before a ship (2026-10-21:
// the real EP001 A04 failed its audience-insights check after a 100-minute ship; no fixture had the real slug shape).
// Usage (from the channel root): node <engine>/plan/tools/shadow_a04_inputs.mjs --episode EP001 --competitors a,b
import path from "node:path";
import {fileURLToPath, pathToFileURL} from "node:url";
const engineRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const args = process.argv.slice(2);
const flag = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const episode = String(flag("--episode") || "").toUpperCase();
if (!/^EP\d{3}$/u.test(episode) || !flag("--competitors")) throw new Error("usage: shadow_a04_inputs.mjs --episode EP### --competitors a,b");
const {runAuthorScriptCli} = await import(pathToFileURL(path.join(engineRoot, "build/tools/author_script.mjs")));
const {channelBenchmarkPath} = await import(pathToFileURL(path.join(engineRoot, "build/tools/lib/p_stage_runtime.mjs")));
const root = process.cwd();
const benchmark = channelBenchmarkPath(root);
const argv = ["--episode", episode, "--topic", `research/${episode}/topic_winner.json`, "--research", `research/${episode}/authoring_research.json`,
  "--shot-bank", `research/${episode}/shot_bank_prompt.json`, "--benchmark", benchmark, "--competitors", flag("--competitors")];
class FirstCall extends Error {}
let first = null;
try {
  await runAuthorScriptCli(argv, {root, runTask: async (_root, task, request) => { first = {task, systemChars: String(request?.systemText || "").length, userChars: String(request?.userText || "").length}; throw new FirstCall(task); }});
  console.log("SHADOW_A04 UNEXPECTED: authoring finished without a model call"); process.exit(2);
} catch (error) {
  if (error instanceof FirstCall || first) { console.log(`SHADOW_A04_INPUTS PASS first-call=${first.task} system=${first.systemChars} user=${first.userChars}`); process.exit(0); }
  console.log(`SHADOW_A04_INPUTS FAIL ${error.message}`); process.exit(1);
}
