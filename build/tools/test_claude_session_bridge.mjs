import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {test} from "node:test";
import {bridgeDirectory, bridgeRequestId, completeViaBridge, estimateClaudeInputTokens, pendingBridgeRequests, registerBridge, submitBridgeResponse} from "./lib/claude_session_bridge.mjs";
import {callClaudeLocal, extractJsonPayload} from "./lib/claude_local_client.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const call = {model: "claude-opus-5-5", systemText: "sys", userText: "user", jsonMode: true};
const unavailable = error => error.code === "claude-desktop-unavailable" && error.retryable === true && error.retryAfterMs === 300000 && error.bridgeRequestId === bridgeRequestId(call);

test("an expired registration is named in the deferral, not reported as capacity", async () => {
  const root = makeTestTempDir("bridge-expired-");
  try {
    registerBridge(root, {minutes: 1, now: Date.now() - 120_000});
    await assert.rejects(completeViaBridge({root, ...call, extractJsonPayload, waitMs: 0}), error => unavailable(error) && /bridge registration expired .*claude_bridge\.mjs register/.test(error.message));
  } finally { removeTempDirSafe(root); }
});

test("unregistered session defers with a stable request id and files nothing", async () => {
  const root = makeTestTempDir("bridge-none-");
  try {
    await assert.rejects(completeViaBridge({root, ...call, extractJsonPayload, waitMs: 0}), unavailable);
    assert.equal(fs.existsSync(path.join(bridgeDirectory(root), "requests")), false);
    registerBridge(root, {minutes: 1, now: Date.now() - 120_000});
    await assert.rejects(completeViaBridge({root, ...call, extractJsonPayload, waitMs: 0}), unavailable);
    assert.equal(fs.existsSync(path.join(bridgeDirectory(root), "requests")), false);
  } finally { removeTempDirSafe(root); }
});

test("registered session files once, defers, and resumes the answered request", async () => {
  const root = makeTestTempDir("bridge-flow-");
  try {
    registerBridge(root, {minutes: 10});
    await assert.rejects(completeViaBridge({root, ...call, extractJsonPayload, waitMs: 0}), unavailable);
    const pending = pendingBridgeRequests(root);
    assert.equal(pending.length, 1);
    assert.equal(pending[0].estimatedInputTokens, 2);
    assert.equal(pending[0].requestId, bridgeRequestId(call));
    assert.throws(() => submitBridgeResponse(root, pending[0].requestId, "{}", {}), /session id/);
    submitBridgeResponse(root, pending[0].requestId, "```json\n{\"ok\":true}\n```", {sessionId: "director-session"});
    registerBridge(root, {minutes: 1, now: Date.now() - 120_000});
    const result = await completeViaBridge({root, ...call, extractJsonPayload, waitMs: 0});
    assert.deepEqual(JSON.parse(result.text), {ok: true});
    assert.equal(result.rawEnvelope.transportDetail, "claude-desktop-session");
    assert.equal(fs.readdirSync(path.join(bridgeDirectory(root), "requests")).length, 1);
    const file = path.join(bridgeDirectory(root), "responses", `${pending[0].requestId}.json`);
    fs.writeFileSync(file, JSON.stringify({...JSON.parse(fs.readFileSync(file, "utf8")), requestHash: "0".repeat(64)}));
    await assert.rejects(completeViaBridge({root, ...call, extractJsonPayload, waitMs: 0}), /does not match its request/);
  } finally { removeTempDirSafe(root); }
});

test("callClaudeLocal answers through the desktop bridge (W607: the bridge is the only Claude route)", async () => {
  const root = makeTestTempDir("bridge-client-");
  try {
    registerBridge(root, {minutes: 10});
    const options = {...call, bridgeRoot: root, command: path.join(root,"missing-claude.exe"), timeoutMs: 30_000};
    await assert.rejects(callClaudeLocal(options), unavailable);
    submitBridgeResponse(root, bridgeRequestId(call), "{\"ok\":1}", {sessionId: "s"});
    const answer=await callClaudeLocal(options);assert.deepEqual(JSON.parse(answer.text), {ok: 1});assert.equal(answer.transport,"bridge");assert.equal(answer.fallbackReason,null);
  } finally { removeTempDirSafe(root); }
});

test("attachments are local, hash checked, and part of request identity", async () => {
  const root = makeTestTempDir("bridge-image-");
  try {
    registerBridge(root, {minutes: 10});
    const file = path.join(root, "frame.png"), bytes = Buffer.from("image bytes");
    fs.writeFileSync(file, bytes);
    const image = {path: file, sha256: crypto.createHash("sha256").update(bytes).digest("hex"), width: 1500, height: 750};
    const imageCall = {...call, imageAttachments: [image]};
    assert.notEqual(bridgeRequestId(imageCall), bridgeRequestId(call));
    await assert.rejects(completeViaBridge({root, ...imageCall, waitMs: 0}), error => error.code === "claude-desktop-unavailable" && error.bridgeRequestId === bridgeRequestId(imageCall));
    assert.equal(pendingBridgeRequests(root)[0].imageAttachments[0].sha256, image.sha256);
    assert.equal(estimateClaudeInputTokens(imageCall), 1502);
    await assert.rejects(completeViaBridge({root, ...call, imageAttachments: [{...image, sha256: "0".repeat(64)}], waitMs: 0}), /hash mismatch/);
    await assert.rejects(completeViaBridge({root, ...call, imageAttachments: [{...image, path: "https://example.test/frame.png"}], waitMs: 0}), /local absolute path/);
    const outside = path.join(path.dirname(root), "outside-frame.png");
    fs.writeFileSync(outside, bytes);
    try { await assert.rejects(completeViaBridge({root, ...call, imageAttachments: [{...image, path: outside}], waitMs: 0}), /outside the channel root/); }
    finally { fs.unlinkSync(outside); }
  } finally { removeTempDirSafe(root); }
});

test("Haiku cheap band refuses oversized input before filing", async () => {
  const root = makeTestTempDir("bridge-budget-");
  try {
    registerBridge(root, {minutes: 10});
    const tooLarge = {...call, model: "claude-haiku-5-5", userText: "x".repeat(315004)};
    await assert.rejects(completeViaBridge({root, ...tooLarge, waitMs: 0}), error => error.code === "output-budget-rejected" && error.estimatedInputTokens > 90000);
    assert.deepEqual(pendingBridgeRequests(root), []);
  } finally { removeTempDirSafe(root); }
});
