import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { executeAgentSpaceMessagesWorker, discoverAgentSpaceMessagesModels } from "./lib/agent_space_messages_worker_executor.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "agent-space-messages-test-"));
const policy = {
  build1Authority: { agentSpace: { credential: "TEST_AGENT_SPACE_KEY", discoveryTimeoutMs: 1000, requestTimeoutMs: 1000 } },
};
fs.mkdirSync(path.join(root, "build", "config"), { recursive: true });
fs.writeFileSync(path.join(root, "build", "config", "worker_orchestration.json"), JSON.stringify(policy));

const calls = [];
const requestJsonImpl = async (url, options) => {
  calls.push({ url, options });
  if (url.endsWith("/models")) return { data: [
    { id: "claude-sonnet-5", protocols: ["anthropic.messages"], maxOutputTokens: 1024 },
    { id: "gpt-5.6-luna", protocols: ["openai.responses"] },
  ] };
  return { id: "msg-agent-space-test", content: [{ type: "text", text: '{"ok":true}' }], usage: { input_tokens: 3, output_tokens: 2 } };
};

const fixtureEnv = { TEST_AGENT_SPACE_KEY: "fixture-key" };
const execution = await executeAgentSpaceMessagesWorker({ root, model: "claude-sonnet-5", prompt: "Return JSON.", maxTokens: 2048, requestJsonImpl, envLoader: () => fixtureEnv });
assert.equal(execution.value, '{"ok":true}');
assert.equal(execution.provider, "agent-space");
assert.equal(execution.apiStyle, "messages");
assert.equal(execution.requestId, "msg-agent-space-test");
assert.deepEqual(calls.map(call => call.url), ["https://api.agent.space/v1/models", "https://api.agent.space/v1/messages"]);
const sent = JSON.parse(calls[1].options.body);
assert.equal(sent.model, "claude-sonnet-5");
assert.equal(sent.max_tokens, 1024, "request must respect the discovered output cap");
assert.equal(calls[1].options.headers["x-api-key"], "fixture-key");
assert.equal(calls[1].options.headers["anthropic-version"], "2023-06-01");

await assert.rejects(
  () => executeAgentSpaceMessagesWorker({ root, model: "gpt-5.6-luna", prompt: "x", requestJsonImpl, envLoader: () => fixtureEnv }),
  /does not advertise anthropic\.messages/,
  "Messages transport must reject a Responses-only model",
);
await assert.rejects(
  () => executeAgentSpaceMessagesWorker({ root, model: "agent-space/claude-sonnet-5", prompt: "x", requestJsonImpl, envLoader: () => fixtureEnv }),
  /exact discovered model id/,
  "provider-prefixed aliases must fail closed",
);

const emptyResponse = async (url) => url.endsWith("/models") ? { data: [{ id: "claude-sonnet-5", protocols: ["anthropic.messages"] }] } : { content: [] };
await assert.rejects(
  () => executeAgentSpaceMessagesWorker({ root, model: "claude-sonnet-5", prompt: "x", requestJsonImpl: emptyResponse, envLoader: () => fixtureEnv }),
  /has no assistant output/,
);
const missing = await discoverAgentSpaceMessagesModels({ root, requestJsonImpl, envLoader: () => ({}) });
assert.equal(missing.ok, false);
assert.match(missing.error, /TEST_AGENT_SPACE_KEY/);

fs.rmSync(root, { recursive: true, force: true });
console.log("test_agent_space_messages_worker_executor: PASS (Messages discovery, protocol gating, endpoint, headers, output cap, parser, credential fail-closed)");
