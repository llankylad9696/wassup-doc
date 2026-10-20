#!/usr/bin/env node
// Extract every MCP tool call and its VERBATIM result from a headless Claude CLI transcript (research_mcp.sh). The worker model
// only calls tools; results are never re-typed by a model (2026-10-20: a Haiku worker hand-copied vidIQ results, altered them and
// lost nine of twelve to size limits).
// Usage: node plan/tools/research_extract.mjs <transcript.jsonl> <out_dir>
import fs from "node:fs";
import path from "node:path";

const [transcript, outDir] = process.argv.slice(2);
if (!transcript || !outDir || !fs.existsSync(transcript)) { console.error("usage: research_extract.mjs <transcript.jsonl> <out_dir>"); process.exit(64); }
fs.mkdirSync(outDir, {recursive: true});
const calls = new Map(), order = [];
for (const line of fs.readFileSync(transcript, "utf8").split(/\r?\n/)) {
  if (!line.trim()) continue;
  let row; try { row = JSON.parse(line); } catch { continue; }
  const content = row?.message?.content;
  if (!Array.isArray(content)) continue;
  for (const block of content) {
    if (block?.type === "tool_use" && String(block.name).startsWith("mcp__")) { calls.set(block.id, {tool: block.name, input: block.input, at: row.timestamp || null}); order.push(block.id); }
    if (block?.type === "tool_result" && calls.has(block.tool_use_id)) calls.get(block.tool_use_id).result = block.content;
  }
}
const slug = value => String(value ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "call";
let written = 0;
order.forEach((id, index) => {
  const call = calls.get(id);
  if (call.result === undefined) return;
  const short = call.tool.replace(/^mcp__claude_ai_[A-Za-z]+__/, "");
  const arg = call.input?.keyword ?? call.input?.query ?? call.input?.channelId ?? call.input?.q ?? Object.values(call.input || {})[0];
  const file = path.join(outDir, `${String(index + 1).padStart(3, "0")}_${short}_${slug(arg)}.raw.json`);
  const text = Array.isArray(call.result) ? call.result.map(part => part?.type === "text" ? part.text : JSON.stringify(part)).join("") : String(call.result);
  let parsed = null; try { parsed = JSON.parse(text); } catch {}
  fs.writeFileSync(file, `${JSON.stringify({schemaVersion: "ResearchToolResultV1", tool: call.tool, input: call.input, at: call.at, transcript: path.basename(transcript), result: parsed ?? text}, null, 1)}\n`);
  written++;
});
console.log(`research_extract: ${written} verbatim tool results -> ${outDir}`);
