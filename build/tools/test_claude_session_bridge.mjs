import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {test} from "node:test";
import {bridgeDirectory, bridgeRequestId, completeViaBridge, pendingBridgeRequests, registerBridge, submitBridgeResponse} from "./lib/claude_session_bridge.mjs";
import {callClaudeLocal, extractJsonPayload} from "./lib/claude_local_client.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const limit = () => Object.assign(new Error("Claude usage limit reached"), {code: "claude-usage-limit", errorClass: "claude-usage-limit"});
const call = {model: "claude-opus-5-5", systemText: "sys", userText: "user", jsonMode: true};

test("no registered session: the original usage-limit error stands (stage pauses)", async () => {
  const root = makeTestTempDir("bridge-none-");
  try {
    const error = limit();
    await assert.rejects(completeViaBridge({root, ...call, limitError: error, extractJsonPayload, waitMs: 0}), thrown => thrown === error);
    assert.equal(fs.existsSync(path.join(bridgeDirectory(root), "requests")), false, "nothing is filed when nobody can answer");
  } finally { removeTempDirSafe(root); }
});

test("registered session: request filed once, answered, and a paused re-run re-attaches to the same request", async () => {
  const root = makeTestTempDir("bridge-flow-");
  try {
    registerBridge(root, {minutes: 10});
    let clock = 0;
    const first = completeViaBridge({root, ...call, limitError: limit(), extractJsonPayload, waitMs: 10, pollMs: 1, now: () => clock, sleep: async () => { clock += 5; }});
    await assert.rejects(first, error => error.code === "claude-usage-limit" && error.bridgeRequestId === bridgeRequestId(call) && error.retryAfterMs === 300000);
    const pending = pendingBridgeRequests(root);
    assert.equal(pending.length, 1);
    assert.equal(pending[0].requestId, bridgeRequestId(call));
    assert.throws(() => submitBridgeResponse(root, pending[0].requestId, "{\"ok\":true}", {}), /session id/);
    submitBridgeResponse(root, pending[0].requestId, "```json\n{\"ok\":true}\n```", {sessionId: "director-session"});
    assert.deepEqual(pendingBridgeRequests(root), []);
    const result = await completeViaBridge({root, ...call, limitError: limit(), extractJsonPayload, waitMs: 0});
    assert.equal(JSON.parse(result.text).ok, true, "JSON mode extracts the payload like the CLI path");
    assert.equal(result.rawEnvelope.session_id, "director-session");
    assert.equal(result.rawEnvelope.transportDetail, "claude-desktop-session");
    assert.equal(fs.readdirSync(path.join(bridgeDirectory(root), "requests")).length, 1, "the re-run did not file a second request");
  } finally { removeTempDirSafe(root); }
});

test("an expired registration is not used, and a tampered response is refused", async () => {
  const root = makeTestTempDir("bridge-expired-");
  try {
    registerBridge(root, {minutes: 1, now: Date.now() - 5 * 60_000});
    const error = limit();
    await assert.rejects(completeViaBridge({root, ...call, limitError: error, extractJsonPayload, waitMs: 0}), thrown => thrown === error);
    registerBridge(root, {minutes: 10});
    await assert.rejects(completeViaBridge({root, ...call, limitError: limit(), extractJsonPayload, waitMs: 0}));
    const id = bridgeRequestId(call);
    submitBridgeResponse(root, id, "{\"ok\":true}", {sessionId: "s"});
    const file = path.join(bridgeDirectory(root), "responses", `${id}.json`), value = JSON.parse(fs.readFileSync(file, "utf8"));
    fs.writeFileSync(file, JSON.stringify({...value, requestHash: "0".repeat(64)}));
    await assert.rejects(completeViaBridge({root, ...call, limitError: limit(), extractJsonPayload, waitMs: 0}), /does not match its request/);
  } finally { removeTempDirSafe(root); }
});

test("callClaudeLocal: a known CLI cooldown skips the CLI; bridge:false keeps the limit for callers with their own fallback", async () => {
  const root = makeTestTempDir("bridge-client-");
  try {
    const later = new Date(Date.now() + 3_600_000).toISOString();
    fs.mkdirSync(bridgeDirectory(root), {recursive: true});
    fs.writeFileSync(path.join(bridgeDirectory(root), "cli_cooldown.json"), JSON.stringify({retryAfterAt: later, resetAt: later}));
    await assert.rejects(callClaudeLocal({...call, bridgeRoot: root, bridge: false}), error => error.code === "claude-usage-limit" && error.retryAfterAt === later);
    registerBridge(root, {minutes: 10});
    await assert.rejects(callClaudeLocal({...call, bridgeRoot: root, timeoutMs: 31_000}), error => error.bridgeRequestId === bridgeRequestId(call));
    submitBridgeResponse(root, bridgeRequestId(call), "{\"ok\":1}", {sessionId: "s"});
    const result = await callClaudeLocal({...call, bridgeRoot: root, timeoutMs: 31_000});
    assert.equal(JSON.parse(result.text).ok, 1, "the CLI was skipped and the bridged answer returned");
  } finally { removeTempDirSafe(root); }
});
