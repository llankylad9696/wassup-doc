import assert from "node:assert/strict";
import crypto from "node:crypto";
import {EventEmitter} from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {callClaudeLocal, classifyClaudeCliError, extractJsonPayload, parseClaudeUsageLimit, resolveClaudeCli} from "./lib/claude_local_client.mjs";
import {agentSpaceTextTimeoutMs, callAgentSpaceText, generateAgentSpaceImage} from "./lib/agent_space_client.mjs";
import {selectApprovedImageRoute} from "./lib/generated_image_route_policy.mjs";
import {runScriptLoop} from "./script_loop.mjs";
import {runLlmTask, creativeAuthorTaskRoute} from "./lib/llm_client.mjs";
import {makeTestTempDir} from "./lib/test_temp.mjs";

const root = makeTestTempDir("w22c-");
fs.mkdirSync(path.join(root, "build", "config"), {recursive: true});

const imageProfile = {routeOrder: ["agent-space-api", "codex-in-house"], routes: {
  "agent-space-api": {provider: "agent-space", enabled: true, automatic: true, declaredRun: true, manual: true, models: ["gpt-image-2.5-flare", "gpt-image-2"]},
  "codex-in-house": {provider: "codex-subscription", enabled: true, automatic: true, declaredRun: true, manual: true, models: ["gpt-image-2"]},
}};
assert.equal(selectApprovedImageRoute(imageProfile, {availability: {"agent-space-api": false, "codex-in-house": true}}).id, "codex-in-house");

assert.equal(extractJsonPayload("```json\n{\"ok\":true}\n```"), "{\"ok\":true}");
const limit = parseClaudeUsageLimit("Claude usage limit reached; resets at 2099-01-01T00:00:00Z");
assert.equal(limit.errorClass, "claude-usage-limit");
assert(limit.retryAfterMs > 0);
assert(parseClaudeUsageLimit("usage limit reached; try again in 2 hours").retryAfterMs >= 2 * 60 * 60 * 1000 - 1000);
// 2026-10-12 weekly limit text: the cooldown must reach the stated reset, not the one-hour default.
const weekly = parseClaudeUsageLimit("You've hit your weekly limit · resets Dec 31, 8pm (Africa/Harare)");
assert.equal(weekly.resetAt.slice(5, 16), "12-31T18:00", "weekly reset parsed in its named zone (UTC+2)");
assert(weekly.retryAfterMs > 60 * 60 * 1000);
assert.throws(() => resolveClaudeCli({env: {CLAUDE_CLI_PATH: path.join(root, "missing.cmd")}, exists: () => false, which: () => ""}), /claude/i);

let claudeSpawn;
function fakeClaudeSpawn(executable, args, options) {
  claudeSpawn = {args, env: options?.env};
  const child = new EventEmitter();
  child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
  child.stdin = {end() { setImmediate(() => { child.stdout.emit("data", JSON.stringify({type: "result", result: JSON.stringify({ok: true}), usage: {input_tokens: 3, output_tokens: 2}, session_id: "sess-1"})); child.emit("close", 0); }); }};
  return child;
}
const claude = await callClaudeLocal({command: "claude.cmd", userText: "return JSON", jsonMode: true, timeoutMs: 1000, maxOutputTokens: 12000, spawnImpl: fakeClaudeSpawn});
assert(!claudeSpawn.args.includes("--max-tokens"), "the Claude CLI has no --max-tokens option");
for (const flag of ["--tools", "--strict-mcp-config", "--setting-sources", "--system-prompt"]) assert(claudeSpawn.args.includes(flag), `lean author process passes ${flag}`);
assert(!claudeSpawn.args.includes("--bare"), "--bare would disable the subscription login");
assert.equal(claudeSpawn.env.CLAUDE_CODE_MAX_OUTPUT_TOKENS, "12000");
{
  // A successful reply whose content mentions usage/capacity/rate is not a usage limit.
  const spawnReply = text => () => { const child = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
    child.stdin = {end() { setImmediate(() => { child.stdout.emit("data", JSON.stringify({type: "result", is_error: false, result: text, usage: {input_tokens: 3, output_tokens: 2}, session_id: "sess-2"})); child.emit("close", 0); }); }}; return child; };
  const ok = await callClaudeLocal({command: "claude.cmd", userText: "x", jsonMode: true, timeoutMs: 1000, spawnImpl: spawnReply(JSON.stringify({note: "reservoir usage at capacity; flow rate limit reached in 1935"}))});
  assert.match(ok.text, /capacity/);
  const cachedReply = () => { const child = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
    child.stdin = {end() { setImmediate(() => { child.stdout.emit("data", JSON.stringify({type: "result", is_error: false, result: "{}", usage: {input_tokens: 2, cache_creation_input_tokens: 48531, cache_read_input_tokens: 13589, output_tokens: 10}, session_id: "sess-3"})); child.emit("close", 0); }); }}; return child; };
  const cached = await callClaudeLocal({command: "claude.cmd", userText: "x", jsonMode: true, timeoutMs: 1000, spawnImpl: cachedReply});
  assert.equal(cached.usage.promptTokens, 2 + 48531 + 13589, "prompt size includes prompt-cache writes and reads");
  assert.equal(cached.usage.cachedTokens, 13589);
}
assert.equal(classifyClaudeCliError("error: unknown option '--max-tokens'"), "claude-cli-usage", "a rejected CLI argument is pre-dispatch, not a usage limit");
assert.deepEqual(JSON.parse(claude.text), {ok: true});
assert.equal(claude.requestId, "sess-1");

let textCall;
const astra = await callAgentSpaceText({apiKey: "test-key", userText: "return JSON", jsonMode: true, providerMaxOutputTokens: 100, requestJsonImpl: async (url, options) => {
  textCall = {url, options};
  return {id: "resp-1", status: "completed", model: "gpt-6-astra", output_text: "{\"findings\":[]}", usage: {input_tokens: 4, output_tokens: 5}};
}});
assert(textCall.url.endsWith("/responses"));
assert(agentSpaceTextTimeoutMs(16000) >= 15 * 60 * 1000 - 60000 && agentSpaceTextTimeoutMs(100) === 125000, "Astra text timeout scales with the output budget");
assert.equal(JSON.parse(astra.text).findings.length, 0);
assert.equal(JSON.parse(textCall.options.body).model, "gpt-6-astra");

const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("fixture")]);
const image = await generateAgentSpaceImage({apiKey: "test-key", prompt: "fixture", requestJsonImpl: async () => ({id: "img-1", data: [{b64_json: png.toString("base64")}], usage: {input_tokens: 1, output_tokens: 1}})});
assert(image.bytes.equals(png));
assert.equal(image.modelUsed, "gpt-image-2.5-flare");

let critiqueCalls = 0, revisionCalls = 0;
const fixtureEpisode = ["EP", "001"].join("");
const loop = await runScriptLoop({root, episode: fixtureEpisode, script: "Initial sourced script with enough words.", narration: "narration", beats: {beats: []}, sources: {sources: []}, callClaude: async ({task}) => {
  if (task === "script-revise") { revisionCalls += 1; return {text: JSON.stringify({scriptMarkdown: "Revised sourced script with enough words and no unsupported claim."}), authoredBy: {provider: "claude-local", model: "claude-opus-5-5"}}; }
  return {text: JSON.stringify({scriptMarkdown: "Draft sourced script with enough words."}), authoredBy: {provider: "claude-local", model: "claude-opus-5-5"}};
}, callCritique: async () => {
  critiqueCalls += 1;
  return {text: JSON.stringify(critiqueCalls === 1 ? {blockingFindings: [{id: "f1", severity: "blocking", requiredChange: "replace claim"}]} : {blockingFindings: [], findings: []}), authoredBy: {provider: "claude-local", model: "claude-opus-5-5"}};
}});
assert.equal(loop.roundsUsed, 2);
assert.equal(critiqueCalls, 2);
assert.equal(revisionCalls, 1);
assert(loop.rounds[0].revisionOutputSha256, "revision output hash must be recorded");

const retiredProvider = ["deep", "seek"].join("");
const legacyRouting={tasks:{deprecated:{provider:retiredProvider,model:"retired-v4-pro",maxTokens:10}},deprecatedProviders:{[retiredProvider]:"provider-deprecated"},ceilings:{perEpisodeUsd:0}};
const writeRouting=value=>fs.writeFileSync(path.join(root,"build","config","llm_routing.json"),JSON.stringify(value));
writeRouting(legacyRouting);
const legacyResult=await runLlmTask(root,"deprecated",{providerMaxOutputTokens:20});assert.equal(legacyResult.errorClass,"provider-deprecated");assert.equal(legacyResult.completionStatus,"rejected-before-dispatch");
for(const extra of [null,{id:""}]){const copy=structuredClone(legacyRouting);copy.editorialModelOptions=extra;writeRouting(copy);const result=await runLlmTask(root,"deprecated",{providerMaxOutputTokens:20});assert.equal(result.errorClass,"provider-deprecated");assert.equal(result.completionStatus,"rejected-before-dispatch");}
const ordinary={tasks:{ordinary:{provider:"agent-space"}},ceilings:{perEpisodeUsd:0}};writeRouting(ordinary);assert.throws(()=>creativeAuthorTaskRoute(root,"ordinary"),/no model configured/);
const unknown={tasks:{ordinary:{provider:"mystery",model:"x"}},ceilings:{perEpisodeUsd:0}};writeRouting(unknown);assert.throws(()=>creativeAuthorTaskRoute(root,"ordinary"),/unknown provider/);
const realRouting=JSON.parse(fs.readFileSync(new URL("../config/llm_routing.json",import.meta.url),"utf8"));
writeRouting(realRouting);
const editorialTasks=["p07-base-allocation","p07-overlay-resolution","p08-gap-resolution","p09-audio-selection"];
for(const task of editorialTasks){const route=creativeAuthorTaskRoute(root,task);assert.equal(route.editorialOptionsRef,realRouting.editorialModelOptions.id);assert.equal(route.allowlisted,false);let dispatches=0;const result=await runLlmTask(root,task,{transport:()=>dispatches++});assert.equal(result.errorClass,"AUTH_UNAVAILABLE");assert.equal(result.completionStatus,"rejected-before-dispatch");assert.equal(dispatches,0);}
const originalRouting=JSON.stringify(realRouting);
for(const mutate of [copy=>{copy.tasks[editorialTasks[0]].editorialOptionsRef=null;},copy=>{copy.tasks[editorialTasks[0]].editorialOptionsRef="";},copy=>{copy.tasks[editorialTasks[0]].editorialOptionsRef="foreign";},copy=>{delete copy.editorialModelOptions;},copy=>{copy.editorialModelOptions.id="foreign";},copy=>{copy.tasks["foreign-task"]={editorialOptionsRef:realRouting.editorialModelOptions.id,provider:"agent-space",model:"fixture"};}]){const copy=structuredClone(realRouting);mutate(copy);writeRouting(copy);assert.throws(()=>creativeAuthorTaskRoute(root,copy.tasks["foreign-task"]?"foreign-task":editorialTasks[0]),error=>error.code==="SCHEMA_MISMATCH");}
writeRouting(JSON.parse(originalRouting));
console.log("test_w22c_providers: PASS (Claude CLI, Agent.Space text/image, bounded script loop, deprecated-provider guard)");
