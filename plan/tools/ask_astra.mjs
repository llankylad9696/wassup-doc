#!/usr/bin/env node
// Director tool: ask Agent.Space gpt-6-astra (flagship) for a decision or review, to conserve Opus quota.
// Usage: node plan/tools/ask_astra.mjs <question.md> [--context <file>]... [--out <answer.md>] [--max-tokens N] [--effort medium|high]
// Effort defaults to medium; high for design/architecture decisions (user, 2026-10-02: medium/high only, never xhigh).
// Context files are appended verbatim (truncated to --context-bytes each, default 200000). Never pass secrets.
import fs from "node:fs";
import path from "node:path";
import {callAgentSpaceText, ASTRA_MODEL} from "../../build/tools/lib/agent_space_client.mjs";

const args = process.argv.slice(2);
const question = args.find((arg, index) => !arg.startsWith("--") && !String(args[index - 1] || "").startsWith("--"));
if (!question) { console.error("usage: node plan/tools/ask_astra.mjs <question.md> [--context <file>]... [--out <answer.md>] [--max-tokens N]"); process.exit(2); }
const values = name => args.flatMap((arg, index) => arg === name && args[index + 1] ? [args[index + 1]] : []);
const contextBytes = Number(values("--context-bytes")[0] || 200000);
const maxOutputTokens = Number(values("--max-tokens")[0] || 8000);
const effort = values("--effort")[0] || "medium";
if (!["low", "medium", "high"].includes(effort)) { console.error(`ask_astra: --effort must be low|medium|high (got ${effort})`); process.exit(2); }
const out = values("--out")[0] || question.replace(/\.md$/, "") + ".astra.md";

let userText = fs.readFileSync(question, "utf8");
for (const file of values("--context")) {
  const text = fs.readFileSync(file, "utf8");
  userText += `\n\n--- context: ${path.basename(file)}${text.length > contextBytes ? ` (first ${contextBytes} bytes of ${text.length})` : ""} ---\n${text.slice(0, contextBytes)}`;
}
const systemText = "You are the flagship technical reviewer for an unattended video-production engine. Answer the question directly: give a decision, the reasons, the risks, and concrete next steps. Be concise and specific; cite file names and evidence from the context.";
const started = Date.now();
try {
  const result = await callAgentSpaceText({model: ASTRA_MODEL, systemText, userText, maxOutputTokens, maxAttempts: 2, reasoningEffort: effort});
  const text = result?.text ?? result?.outputText ?? (typeof result === "string" ? result : JSON.stringify(result, null, 2));
  fs.writeFileSync(out, `${text}\n`);
  console.log(`astra answered in ${Math.round((Date.now() - started) / 1000)} s -> ${out}`);
} catch (error) {
  console.error(`ask_astra failed: ${error.code || ""} ${error.message}`);
  process.exit(1);
}
