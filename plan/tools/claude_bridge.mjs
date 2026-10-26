#!/usr/bin/env node
// Director side of the Claude desktop-session bridge (build/tools/lib/claude_session_bridge.mjs).
//   node plan/tools/claude_bridge.mjs register [--minutes 90]      renew the registration in every registered channel
//   node plan/tools/claude_bridge.mjs pending                       list unanswered requests; writes a prompt file per request
//   node plan/tools/claude_bridge.mjs pending-groups --max-requests N  group pending prompts by model
//   node plan/tools/claude_bridge.mjs submit --root R --id ID --file ANSWER.txt --session SESSION
//   node plan/tools/claude_bridge.mjs watch [--interval 30] [--max-minutes 240]   renew + wait; exits when a request is pending
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {bridgeDirectory, pendingBridgeRequests, registerBridge, submitBridgeResponse} from "../../build/tools/lib/claude_session_bridge.mjs";
import {submitWrittenAnswers} from "./director_watch.mjs";

const engineRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const args = process.argv.slice(2), command = args[0];
const flag = (name, fallback = null) => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : fallback; };

function channelRoots() {
  const registry = JSON.parse(fs.readFileSync(path.join(engineRoot, "../channels/registry.json"), "utf8"));
  // The engine root too: treatment qualification fixtures file their Haiku semantic-review tie-breaks there (2026-10-17).
  // Scratch rehearsal roots (plan/tools/rehearse_a04.mjs) that registered a bridge also file real requests (2026-10-22).
  const rehearsal = path.join(engineRoot, ".tmp", "rehearsal");
  const scratch = fs.existsSync(rehearsal) ? fs.readdirSync(rehearsal).map(name => path.join(rehearsal, name)).filter(root => fs.existsSync(path.join(root, "build", "runtime", "claude_bridge", "registration.json"))) : [];
  // Gated auto-adopt candidates (.worktrees/auto-adopt-*) run treatment requalification, whose Haiku tie-breaks file here too
  // (2026-10-27: without this, every candidate tie-break went unanswered and the requalification gate could never pass).
  const worktrees = path.join(engineRoot, ".worktrees");
  const candidates = fs.existsSync(worktrees) ? fs.readdirSync(worktrees).filter(name => /^auto-adopt-\d{8}$/.test(name)).map(name => path.join(worktrees, name)).filter(root => fs.existsSync(path.join(root, "build", "tools"))) : [];
  return [...new Set([engineRoot, ...Object.values(registry.channels || {}).map(row => path.resolve(row.root)), ...scratch, ...candidates])].filter(root => fs.existsSync(root));
}
function writePrompts() {
  const rows = [];
  for (const root of channelRoots()) for (const request of pendingBridgeRequests(root)) {
    const promptFile = path.join(bridgeDirectory(root), "prompts", `${request.requestId}.md`);
    const answerFile = path.join(bridgeDirectory(root), "answers", `${request.requestId}.txt`);
    fs.mkdirSync(path.dirname(promptFile), {recursive: true}); fs.mkdirSync(path.dirname(answerFile), {recursive: true});
    fs.writeFileSync(promptFile, [
      `# Production request ${request.requestId} (${request.model}${request.jsonMode ? ", JSON only" : ""}${request.maxOutputTokens ? `, at most ${request.maxOutputTokens} output tokens` : ""})`,
      "", "## System", "", request.systemText || "(none)", "", "## User", "", request.userText || "(none)", "",
      ...(request.imageAttachments?.length ? ["## Images", "", ...request.imageAttachments.map(item => `Read image: ${item.path} (sha256 ${item.sha256}, ${item.width}x${item.height})`), ""] : []),
      "## Output", "", `Write ONLY the answer to: ${answerFile}`, request.jsonMode ? "The file must contain a single valid JSON value and nothing else." : "",
    ].join("\n"));
    rows.push({root, requestId: request.requestId, model: request.model, createdAt: request.createdAt || null, imageCount: request.imageAttachments?.length || 0,
      estimatedInputTokens: request.estimatedInputTokens, promptFile, answerFile, chars: (request.systemText || "").length + (request.userText || "").length});
  }
  return rows;
}

if (command === "register") {
  for (const root of channelRoots()) console.log(`registered ${root} until ${registerBridge(root, {minutes: Number(flag("--minutes", 90))}).expiresAt}`);
} else if (command === "pending") {
  console.log(JSON.stringify(writePrompts(), null, 2));
} else if (command === "pending-groups") {
  const max = Number(flag("--max-requests", 10));
  if (!Number.isInteger(max) || max < 1) { console.error("--max-requests must be a positive integer"); process.exit(64); }
  const grouped = new Map();
  for (const row of writePrompts()) {
    const batches = grouped.get(row.model) || [];
    if (!batches.length || batches.at(-1).requests.length >= max) batches.push({model: row.model, requests: []});
    batches.at(-1).requests.push({root: row.root, requestId: row.requestId, promptFile: row.promptFile, answerFile: row.answerFile});
    grouped.set(row.model, batches);
  }
  console.log(JSON.stringify([...grouped.values()].flat(), null, 2));
} else if (command === "submit") {
  const root = flag("--root"), id = flag("--id"), file = flag("--file"), session = flag("--session");
  const value = submitBridgeResponse(root, id, fs.readFileSync(file, "utf8"), {sessionId: session});
  console.log(`submitted ${value.requestId} (${value.text.length} chars)`);
} else if (command === "submit-answers") {
  // Submits every pending request whose answer file exists; a JSON request with an unparsable answer is left pending.
  for (const root of channelRoots()) submitWrittenAnswers(root, {sessionId: flag("--session", "desktop-subagent"), log: console.log});
} else if (command === "watch") {
  const intervalMs = Number(flag("--interval", 30)) * 1000, stopAt = Date.now() + Number(flag("--max-minutes", 240)) * 60_000;
  // Requests stay filed by design so a resumed run reuses the answer; an old one (2026-10-27: a 2026-10-22 script pass of an abandoned
  // run) must not wake the watcher every 30 s. `pending` still lists every request; watch wakes only for recent ones.
  const maxAgeMs = Number(flag("--max-age-hours", 24)) * 3_600_000;
  for (;;) {
    for (const root of channelRoots()) registerBridge(root, {minutes: 15});
    const rows = writePrompts().filter(row => !(Date.now() - Date.parse(row.createdAt || 0) > maxAgeMs));
    if (rows.length) { console.log(`BRIDGE_PENDING ${rows.length}`); console.log(JSON.stringify(rows, null, 2)); break; }
    if (Date.now() >= stopAt) { console.log("BRIDGE_IDLE"); break; }
    await new Promise(resolve => setTimeout(resolve, intervalMs));
  }
} else {
  console.error("usage: claude_bridge.mjs register|pending|pending-groups|submit|watch"); process.exit(64);
}
