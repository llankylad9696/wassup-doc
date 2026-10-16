#!/usr/bin/env node
// Rules subagents-never-opus + subagents-haiku-only (user 2026-10-16): subagents run on haiku with a strict brief; only bridge-author may run Opus.
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {runEngineOnly} from "./lib/director_tooling.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
if (!runEngineOnly(root, "subagent model guard (plan/tools)", () => {})) process.exit(0);
const {subagentModelDecision} = await import("../../plan/tools/subagent_model_guard.mjs");
const BRIEF = "Task: x\nFiles: a.mjs\nBudget: <=15 tool calls\nStop: write report.md";
const agent = input => subagentModelDecision({tool_name: "Agent", tool_input: {prompt: BRIEF, ...input}});

assert.equal(agent({subagent_type: "general-purpose", model: "opus"}).allow, false, "subagents-never-opus: an Opus build subagent is denied");
assert.equal(agent({model: "fable"}).allow, false, "fable is denied");
assert.equal(agent({subagent_type: "fork"}).allow, false, "fork inherits Opus and is denied");
assert.equal(agent({subagent_type: "general-purpose"}).allow, true, "default model (haiku via settings) is allowed");
assert.equal(agent({model: "haiku"}).allow, true);
assert.equal(agent({model: "sonnet"}).allow, false, "subagents-haiku-only: a Sonnet subagent is denied");
assert.equal(agent({model: "haiku", prompt: "build W626"}).allow, false, "subagents-haiku-only: a brief without Files/Budget/Stop is denied");
assert.match(agent({prompt: "Files: a\nStop: b"}).reason, /Budget:/);
assert.equal(agent({subagent_type: "bridge-author"}).allow, true, "bridge-author keeps Opus for production creative answers");
assert.equal(subagentModelDecision({tool_name: "Workflow", tool_input: {script: "agent('x', {model: 'opus'})"}}).allow, false);
assert.equal(subagentModelDecision({tool_name: "Workflow", tool_input: {script: "agent('x', {model: 'haiku'})"}}).allow, true);
assert.equal(subagentModelDecision({tool_name: "Workflow", tool_input: {script: "agent('x', {model: 'sonnet'})"}}).allow, false);
assert.equal(subagentModelDecision({tool_name: "Bash", tool_input: {command: "opus"}}).allow, true);

const settings = JSON.parse(fs.readFileSync(path.join(root, ".claude/settings.json"), "utf8"));
assert.equal(settings.env.CLAUDE_CODE_SUBAGENT_MODEL, "haiku", "project default subagent model is haiku");
assert(fs.existsSync(path.join(root, "plan/tools/HAIKU_BRIEF.md")), "brief template exists");
const hook = settings.hooks.PreToolUse.find(row => /Agent/.test(row.matcher) && /Workflow/.test(row.matcher));
assert(hook && hook.hooks.some(h => h.command.includes("plan/tools/subagent_model_guard.mjs")), "guard is wired as a PreToolUse hook");
const bridge = fs.readFileSync(path.join(root, ".claude/agents/bridge-author.md"), "utf8");
assert.match(bridge, /^model: opus$/m, "bridge-author is the one Opus agent");

const run = spawnSync(process.execPath, [path.join(root, "plan/tools/subagent_model_guard.mjs")], {input: JSON.stringify({tool_name: "Agent", tool_input: {model: "opus"}}), encoding: "utf8"});
assert.equal(run.status, 0);
assert.equal(JSON.parse(run.stdout).hookSpecificOutput.permissionDecision, "deny", "CLI emits a PreToolUse deny");
const ok = spawnSync(process.execPath, [path.join(root, "plan/tools/subagent_model_guard.mjs")], {input: JSON.stringify({tool_name: "Agent", tool_input: {model: "haiku", prompt: BRIEF}}), encoding: "utf8"});
assert.equal(ok.stdout, "", "allowed calls print nothing");
console.log("test_subagent_model_guard: PASS");
