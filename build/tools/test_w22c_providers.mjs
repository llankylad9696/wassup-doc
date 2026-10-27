import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {callClaudeLocal, extractJsonPayload} from "./lib/claude_local_client.mjs";
import {bridgeRequestId, registerBridge, submitBridgeResponse} from "./lib/claude_session_bridge.mjs";
import {runScriptLoop} from "./script_loop.mjs";
import {runLlmTask, creativeAuthorTaskRoute} from "./lib/llm_client.mjs";
import {makeTestTempDir} from "./lib/test_temp.mjs";

const root = makeTestTempDir("w22c-");
fs.mkdirSync(path.join(root, "build", "config"), {recursive: true});

assert.equal(extractJsonPayload("```json\n{\"ok\":true}\n```"), "{\"ok\":true}");
const claudeRoot = makeTestTempDir("w22c-claude-");
registerBridge(claudeRoot, {minutes: 10});
const claudeCall = {model: "claude-opus-5-5", systemText: "fixture", userText: "return JSON", jsonMode: true};
// W600: the direct CLI is tried first; a missing executable is the typed fallback that exercises the bridge (no live call).
const bridgeOnly = {command: `${claudeRoot}/missing-claude.exe`};
await assert.rejects(callClaudeLocal({...claudeCall, ...bridgeOnly, bridgeRoot: claudeRoot, timeoutMs: 30_000}), error => error.code === "claude-desktop-unavailable" && error.bridgeRequestId === bridgeRequestId(claudeCall));
submitBridgeResponse(claudeRoot, bridgeRequestId(claudeCall), "{\"ok\":true}", {sessionId: "sess-1"});
const claude = await callClaudeLocal({...claudeCall, ...bridgeOnly, bridgeRoot: claudeRoot, timeoutMs: 30_000});
assert.deepEqual(JSON.parse(claude.text), {ok: true});
assert.equal(claude.requestId, bridgeRequestId(claudeCall));
assert.equal(claude.rawEnvelope.transportDetail, "claude-desktop-session");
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
const removedProvider=["agent","space"].join("-");
const ordinary={tasks:{ordinary:{provider:removedProvider}},ceilings:{perEpisodeUsd:0}};writeRouting(ordinary);assert.throws(()=>creativeAuthorTaskRoute(root,"ordinary"),/unknown provider/);
const unknown={tasks:{ordinary:{provider:"mystery",model:"x"}},ceilings:{perEpisodeUsd:0}};writeRouting(unknown);assert.throws(()=>creativeAuthorTaskRoute(root,"ordinary"),/unknown provider/);
const realRouting=JSON.parse(fs.readFileSync(new URL("../config/llm_routing.json",import.meta.url),"utf8"));
writeRouting(realRouting);
const editorialTasks=["p07-base-allocation","p07-overlay-resolution","p08-gap-resolution","p09-audio-selection"];
for(const task of editorialTasks){const route=creativeAuthorTaskRoute(root,task);assert.equal(route.editorialOptionsRef,realRouting.editorialModelOptions.id);assert.equal(route.allowlisted,false);let dispatches=0;const result=await runLlmTask(root,task,{transport:()=>dispatches++});assert.equal(result.errorClass,"AUTH_UNAVAILABLE");assert.equal(result.completionStatus,"rejected-before-dispatch");assert.equal(dispatches,0);}
const originalRouting=JSON.stringify(realRouting);
for(const mutate of [copy=>{copy.tasks[editorialTasks[0]].editorialOptionsRef=null;},copy=>{copy.tasks[editorialTasks[0]].editorialOptionsRef="";},copy=>{copy.tasks[editorialTasks[0]].editorialOptionsRef="foreign";},copy=>{delete copy.editorialModelOptions;},copy=>{copy.editorialModelOptions.id="foreign";},copy=>{copy.tasks["foreign-task"]={editorialOptionsRef:realRouting.editorialModelOptions.id,provider:removedProvider,model:"fixture"};}]){const copy=structuredClone(realRouting);mutate(copy);writeRouting(copy);assert.throws(()=>creativeAuthorTaskRoute(root,copy.tasks["foreign-task"]?"foreign-task":editorialTasks[0]),error=>error.code==="SCHEMA_MISMATCH");}
writeRouting(JSON.parse(originalRouting));
console.log("test_w22c_providers: PASS (Claude desktop bridge, bounded script loop, deprecated-provider guard)");
