// W607 (user 2026-10-15): no Claude CLI anywhere. Every Claude call uses the logged-in desktop account through the session
// bridge; nothing in the client can launch a process. (This file replaces the W600 direct-CLI test.)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import * as client from "./lib/claude_local_client.mjs";

const source = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "lib", "claude_local_client.mjs"), "utf8");
assert.doesNotMatch(source, /node:child_process|\bspawn(Sync)?\b|\bexecFile(Sync)?\b|claude\.(exe|cmd)/, "the Claude client cannot launch a process");
for (const removed of ["CLAUDE_LEAN_ARGS", "resolveClaudeCli", "desktopClaudeCli", "resultEnvelope", "directClaudeExecutable"]) assert.equal(client[removed], undefined, `${removed} is gone`);

const calls = [];
const bridgeTransport = async request => { calls.push(request); return {text: '{"verdicts":[]}', requestId: `bridge-${calls.length}`}; };
const answers = await Promise.all(Array.from({length: 3}, (_, i) => client.callClaudeLocal({root: "fixture-root", model: "claude-haiku-5-5", systemText: " judge ", userText: `item ${i}`, jsonMode: true, maxOutputTokens: 4000, bridgeTransport})));
assert.equal(calls.length, 3, "every call goes to the desktop bridge");
assert(answers.every(row => row.provider === "claude-desktop" && row.transport === "bridge" && row.fallbackReason === null), "the bridge is the route, not a fallback");
assert.deepEqual([calls[0].root, calls[0].model, calls[0].systemText, calls[0].jsonMode, calls[0].maxOutputTokens], ["fixture-root", "claude-haiku-5-5", "judge", true, 4000]);
assert.equal(typeof calls[0].extractJsonPayload, "function");

// Requests are filed concurrently so one bridge-author run can answer several (W588), never serialized behind each other.
let active = 0, peak = 0;
const slow = async () => { active++; peak = Math.max(peak, active); await new Promise(resolve => setTimeout(resolve, 20)); active--; return {text: "{}"}; };
await Promise.all(Array.from({length: 4}, () => client.callClaudeLocal({root: "r", userText: "x", bridgeTransport: slow})));
assert.equal(peak, 4, "bridge requests wait in parallel");

// No live desktop answerer: the typed unavailability reaches the caller (P05 keeps Gemini's verdict as unconfirmed).
await assert.rejects(client.callClaudeLocal({root: "r", userText: "x", bridgeTransport: async () => { throw Object.assign(new Error("desktop unavailable"), {code: "claude-desktop-unavailable"}); }}),
  error => error.code === "claude-desktop-unavailable");
assert.equal(client.extractJsonPayload('```json\n{"a":1}\n```'), '{"a":1}');
console.log("test_claude_local_direct: PASS");
