import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { executeAgentSpaceWorker } from "./lib/agent_space_worker_executor.mjs";
import { runAgentSpaceModelTask } from "./lib/model_worker_pool.mjs";
import { createReasoningAdapter } from "./autopilot.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "agent-space-worker-test-"));
const write = (relative, value) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
};
write("build/config/worker_orchestration.json", {
  build1Authority: { agentSpace: { baseUrl: "https://api.agent.space/v1", modelsUrl: "https://api.agent.space/v1/models", wireApi: "responses", credential: "AGENT_SPACE_API_KEY", discoveryTimeoutMs: 1000, requestTimeoutMs: 1000 } },
  stateFile: "build/runtime/worker_state.json",
  rateLimitStateFile: "build/runtime/provider_rate_limit_state.json",
  cacheRoot: "build/runtime/worker_cache",
  routing: { dynamicPool: { contractFailureThreshold: 3 } },
});

const calls = [];
const requestJsonImpl = async (url, options) => {
  calls.push({ url, options });
  if (url.endsWith("/models")) return { data: [{ id: "gpt-5.6-luna", protocols: ["openai.responses"], maxOutputTokens: 128000 }] };
  return { id: "resp-agent-space-test", output_text: '{"ok":true}', usage: { input_tokens: 3, output_tokens: 2 } };
};
const execution = await executeAgentSpaceWorker({ root, model: "gpt-5.6-luna", prompt: "Return JSON.", requestJsonImpl, envLoader: () => ({ AGENT_SPACE_API_KEY: "fixture-key" }) });
assert.equal(execution.value, '{"ok":true}');
assert.equal(execution.provider, "agent-space");
assert.equal(execution.apiStyle, "responses");
assert.equal(execution.requestId, "resp-agent-space-test");
assert.deepEqual(calls.map(call => call.url), ["https://api.agent.space/v1/models", "https://api.agent.space/v1/responses"]);
assert.equal(JSON.parse(calls[1].options.body).model, "gpt-5.6-luna");

await assert.rejects(
  () => executeAgentSpaceWorker({ root, model: "opencode-go/gpt-5.6-luna", prompt: "x", requestJsonImpl, envLoader: () => ({ AGENT_SPACE_API_KEY: "fixture-key" }) }),
  /exact discovered model id/,
  "Agent.Space must not accept provider-prefixed aliases",
);
await assert.rejects(
  () => executeAgentSpaceWorker({ root, model: "gpt-5.6-luna-xhigh", prompt: "x", requestJsonImpl, envLoader: () => ({ AGENT_SPACE_API_KEY: "fixture-key" }) }),
  /was not returned by live discovery/,
  "an unadvertised Luna-xhigh alias must fail closed",
);

let callsToWorker = 0;
const task = { taskId: "agent-space-task", role: "bounded-review", risk: "normal", modality: "text", dependencies: [], requiredCapabilities: ["text"], preferredModels: ["gpt-5.6-luna"], outputSchema: { type: "object", required: ["ok"] }, promptVersion: "test-v1", inputHashes: { input: "hash" } };
const first = await runAgentSpaceModelTask({ root, task, callModel: async () => { callsToWorker++; return { ok: true }; } });
assert.equal(first.ok, true);
assert.equal(first.provider, "agent-space");
assert.equal(callsToWorker, 1);
const second = await runAgentSpaceModelTask({ root, task, callModel: async () => { callsToWorker++; return { ok: true }; } });
assert.equal(second.cacheHit, true, "Agent.Space worker results are reusable by exact provider-qualified identity");
assert.equal(callsToWorker, 1, "a cached Agent.Space result does not duplicate the request");

const bridgeCalls = [];
const nonLiveTask = {
  runId: "agent-space-non-live",
  jobDir: root,
  model: { adapter: "agent-space", model: "gpt-5.6-luna" },
  webSearch: "off",
};
const nonLive = createReasoningAdapter({
  root,
  spawn: (_executable, args) => {
    bridgeCalls.push(args);
    const resultFile = args[args.indexOf("--output") + 1];
    fs.writeFileSync(resultFile, JSON.stringify({ ok: true, model: "gpt-5.6-luna", proposal: { artifacts: [] } }));
    return { status: 0, stdout: "", stderr: "" };
  },
}).run(nonLiveTask);
assert.equal(nonLive.ok, true, "non-live Agent.Space S06 routing uses the supported worker bridge");
assert.equal(nonLive.launcher, "agent-space-direct", "non-live Agent.Space routing stays on the direct bridge");
assert.equal(bridgeCalls.length, 1, "non-live Agent.Space routing launches exactly one bridge");
assert.equal(bridgeCalls[0].includes("--search"), false, "non-live S06 routing never requests live search");
assert.match(bridgeCalls[0][0], /episode_worker_bridge\.mjs$/, "non-live Agent.Space routing does not fall back to local Codex");

const liveWeb = createReasoningAdapter({ root, resolveLauncher: () => ({ found: false, runnable: false, error: "not used" }) }).run({
  runId: "agent-space-live-web",
  model: { adapter: "agent-space", model: "gpt-5.6-luna" },
  webSearch: "live",
});
assert.equal(liveWeb.classification, "agent-space-live-access-unsupported", "Agent.Space worker routing must not silently fall back to a local Codex process for live-web work");

fs.rmSync(root, { recursive: true, force: true });
console.log("test_agent_space_worker_executor: PASS (live discovery, exact Responses IDs, fail-closed aliases, provider-qualified cache)");
