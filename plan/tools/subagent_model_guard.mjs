#!/usr/bin/env node
// PreToolUse hook (user 2026-10-16): Claude subagents never run on Opus/Fable, except bridge-author (production
// creative answers, DECISIONS "Creative decisions are Opus 5.5 only"). Build/research/diagnosis subagents run on the
// .claude/settings.json default (CLAUDE_CODE_SUBAGENT_MODEL=sonnet) or haiku. Three parallel Opus build agents
// (W625-W627) emptied a Pro 5-hour window on 2026-10-16 with zero output.
import {fileURLToPath} from "node:url";

export const OPUS_ALLOWED_AGENTS = new Set(["bridge-author"]);
const EXPENSIVE = /opus|fable/i;

export function subagentModelDecision(event) {
  const tool = event?.tool_name;
  const input = event?.tool_input || {};
  if (tool === "Agent" || tool === "Task") {
    if (OPUS_ALLOWED_AGENTS.has(input.subagent_type)) return {allow: true};
    if (input.subagent_type === "fork") return {allow: false, reason: "fork subagents inherit the parent Opus model; use a sonnet/haiku subagent with a self-contained brief, or do the work inline"};
    if (EXPENSIVE.test(String(input.model || ""))) return {allow: false, reason: `subagent model "${input.model}" is blocked; use sonnet (default) or haiku`};
    return {allow: true};
  }
  if (tool === "Workflow") {
    const script = String(input.script || "");
    if (/model\s*:\s*["'`][^"'`]*(opus|fable)/i.test(script)) return {allow: false, reason: "workflow agents may not request opus/fable; use sonnet (default) or haiku"};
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
    permissionDecisionReason: `subagent_model_guard: ${decision.reason} (rule subagents-never-opus, rule_registry.json)`}}));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
