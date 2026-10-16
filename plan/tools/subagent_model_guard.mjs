#!/usr/bin/env node
// PreToolUse hook (user 2026-10-16): Claude subagents run on Haiku only, with a strict brief, except bridge-author
// (production creative answers, DECISIONS "Creative decisions are Opus 5.5 only"). Three parallel Opus build agents
// (W625-W627) emptied a Pro 5-hour window with zero output; two Sonnet build agents then took it 33% -> 80% in an hour.
// Default model comes from .claude/settings.json (CLAUDE_CODE_SUBAGENT_MODEL=haiku); template plan/tools/HAIKU_BRIEF.md.
import {fileURLToPath} from "node:url";

export const OPUS_ALLOWED_AGENTS = new Set(["bridge-author"]);
// Every brief names its files, a tool-call budget and a stop rule so a Haiku request stays under 100k input tokens.
export const BRIEF_FIELDS = ["Files:", "Budget:", "Stop:"];
const NOT_HAIKU = /opus|fable|sonnet/i;

export function subagentModelDecision(event) {
  const tool = event?.tool_name;
  const input = event?.tool_input || {};
  if (tool === "Agent" || tool === "Task") {
    if (OPUS_ALLOWED_AGENTS.has(input.subagent_type)) return {allow: true};
    if (input.subagent_type === "fork") return {allow: false, reason: "fork subagents inherit the parent Opus model; use a haiku subagent with a strict brief, or do the work inline"};
    if (input.model && !/haiku/i.test(String(input.model))) return {allow: false, reason: `subagent model "${input.model}" is blocked; subagents run on haiku only`};
    const prompt = String(input.prompt || "");
    const missing = BRIEF_FIELDS.filter(field => !prompt.includes(field));
    if (missing.length) return {allow: false, reason: `haiku brief is missing ${missing.join(", ")} (template plan/tools/HAIKU_BRIEF.md)`};
    return {allow: true};
  }
  if (tool === "Workflow") {
    const script = String(input.script || "");
    if (/model\s*:\s*["'`][^"'`]*(opus|fable|sonnet)/i.test(script) || NOT_HAIKU.test(String(input.model || ""))) return {allow: false, reason: "workflow agents run on haiku only"};
    return {allow: true};
  }
  return {allow: true};
}

async function main() {
  let raw = "";
  for await (const chunk of process.stdin) raw += chunk;
  let event = {};
  try { event = JSON.parse(raw || "{}"); } catch { return; }
  const decision = subagentModelDecision(event);
  if (decision.allow) return;
  process.stdout.write(JSON.stringify({hookSpecificOutput: {hookEventName: "PreToolUse", permissionDecision: "deny",
    permissionDecisionReason: `subagent_model_guard: ${decision.reason} (rule subagents-haiku-only, rule_registry.json)`}}));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
