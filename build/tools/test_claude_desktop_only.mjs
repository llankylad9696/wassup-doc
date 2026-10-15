#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {estimateClaudeInputTokens, completeViaBridge, pendingBridgeRequests, registerBridge} from "./lib/claude_session_bridge.mjs";
import {loadFailurePolicy} from "./lib/failure_policy.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const sources = ["build/tools", "plan/tools"];
const files = sources.flatMap(relative => fs.readdirSync(path.join(root, relative), {recursive: true})
  .map(name => path.join(relative, String(name)).replaceAll("\\", "/"))
  .filter(name => /\.(mjs|cjs|js)$/.test(name) && !/(^|\/)test_[^/]*$/.test(name)));
const offenders = files.filter(file => {
  const source = fs.readFileSync(path.join(root, file), "utf8");
  return /\b(?:resolveClaudeCli|callClaudeLocalOnce|CLAUDE_LEAN_ARGS|CLAUDE_CLI_PATH)\b/.test(source)
    || /\b(?:spawn|spawnSync|execFile|execFileSync|exec|execSync)\s*\([^\n]*(?:claude\.(?:exe|cmd)|["']claude["'])/i.test(source);
});
// W607 (user 2026-10-15): no Claude CLI anywhere, the canonical client included; every Claude call uses the desktop account.
assert.deepEqual(offenders, [], "no file may launch the Claude CLI");
const client=fs.readFileSync(path.join(root,"build/tools/lib/claude_local_client.mjs"),"utf8");
assert.match(client,/completeViaBridge/);assert.doesNotMatch(client,/node:child_process|CLAUDE_LEAN_ARGS|authenticatedAccount|claude.(?:exe|cmd)/);
assert.equal(loadFailurePolicy(root).classifications["claude-desktop-unavailable"].class, "transient", "desktop unavailability uses the provider deferral class");
assert.equal(JSON.parse(fs.readFileSync(path.join(root, "build/config/llm_routing.json"), "utf8")).claudeDesktop.haikuModel, "claude-haiku-5-5");

assert.equal(estimateClaudeInputTokens({systemText: "abc", userText: "defg", imageAttachments: [{width: 1500, height: 750}]}), 1502);
assert.equal(estimateClaudeInputTokens({imageAttachments: [{width: 5000, height: 5000}]}), 1600);
const temp = makeTestTempDir("claude-desktop-only-");
try {
  registerBridge(temp, {minutes: 1});
  await assert.rejects(completeViaBridge({root: temp, model: "claude-haiku-5-5", userText: "x".repeat(315004), waitMs: 0}),
    error => error.code === "output-budget-rejected" && error.maxInputTokensPerRequest === 90000);
  assert.deepEqual(pendingBridgeRequests(temp), [], "the ceiling refusal happens before filing");
} finally { removeTempDirSafe(temp); }
console.log("test_claude_desktop_only: PASS");
