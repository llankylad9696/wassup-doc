#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {buildBrief, canonicalInput, extractToolResults, inventory, refreshPlan, runRefresh, writeResults} from "./lib/research_refresh.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const ROOT = process.cwd();
const POLICY = JSON.parse(fs.readFileSync(path.join(ROOT, "build/config/research_mcp_policy.json"), "utf8"));
const VIDIQ_OUTLIERS = "mcp__claude_ai_VidIQ__vidiq_outliers";
const NEXLEV_OUTLIERS = "mcp__claude_ai_Nexlev__faceless_outliers_videos";
const NOW = new Date("2026-10-20T10:00:00.000Z");

// Recorded Claude transcript fixture: the opaque result bytes must pass through the extractor unchanged.
const RECORDED_TRANSCRIPT_FIXTURE = [
  JSON.stringify({timestamp: "2026-10-20T09:00:00.000Z", message: {content: [{type: "tool_use", id: "fixture-call", name: VIDIQ_OUTLIERS, input: {keyword: "fixture river"}}]}}),
  JSON.stringify({timestamp: "2026-10-20T09:00:01.000Z", message: {content: [{type: "tool_result", tool_use_id: "fixture-call", content: [{type: "text", text: "Fixture payload — preserve exactly.\nsecond line stays."}]}]}}),
].join("\n") + "\n";
const RECORDED_RESULT_BYTES = "Fixture payload — preserve exactly.\nsecond line stays.";

function rootFor(prefix) { return makeTestTempDir(prefix); }

function putResult(directory, name, {tool, input, at, result}) {
  fs.mkdirSync(directory, {recursive: true});
  const file = path.join(directory, name);
  fs.writeFileSync(file, `${JSON.stringify({schemaVersion: "ResearchToolResultV1", tool, input, at, transcript: "fixture.jsonl", result}, null, 1)}\n`);
  return file;
}

function fixtureTranscript(file, tool, input, resultText, at = "2026-10-20T09:59:00.000Z") {
  const id = "injected-call";
  const contents = [
    JSON.stringify({timestamp: at, message: {content: [{type: "tool_use", id, name: tool, input}]}}),
    JSON.stringify({timestamp: at, message: {content: [{type: "tool_result", tool_use_id: id, content: [{type: "text", text: resultText}]}]}}),
  ].join("\n") + "\n";
  fs.writeFileSync(file, contents);
  return file;
}

function testResearchPolicy() {
  assert.equal(POLICY.schemaVersion, "ResearchMcpPolicyV1");
  assert.deepEqual(POLICY.worker, {model: "claude-haiku-5-5", maxTurns: 60});
  assert.equal(POLICY.reuseDays, 30);
  assert.deepEqual(POLICY.quotas[NEXLEV_OUTLIERS], {calls: 5, windowHours: 24});
  assert(POLICY.readOnlyTools.includes(VIDIQ_OUTLIERS));
  assert(POLICY.readOnlyTools.includes("mcp__claude_ai_VidIQ__vidiq_keyword_research"));
  assert(POLICY.readOnlyTools.includes("mcp__claude_ai_Nexlev"));
  assert(POLICY.deniedTools.includes("Write"));
  assert.deepEqual(Object.keys(POLICY.briefTemplate.callLines), ["outliers", "keyword_research"]);
}

function testExtractionIsVerbatim() {
  const rows = extractToolResults({transcriptText: RECORDED_TRANSCRIPT_FIXTURE, transcriptName: "recorded-vidiq.jsonl"});
  assert.equal(rows.length, 1);
  assert.equal(rows[0].tool, VIDIQ_OUTLIERS);
  assert.equal(rows[0].transcript, "recorded-vidiq.jsonl");
  const temp = rootFor("w690q-extract-");
  try {
    const files = writeResults(rows, path.join(temp, "verbatim"));
    assert.deepEqual(files.map(file => path.basename(file)), ["001_vidiq_outliers_fixture-river.raw.json"]);
    const envelope = JSON.parse(fs.readFileSync(files[0], "utf8"));
    assert.deepEqual(Buffer.from(envelope.result, "utf8"), Buffer.from(RECORDED_RESULT_BYTES, "utf8"));
    assert.deepEqual(envelope.input, {keyword: "fixture river"});
  } finally { removeTestRoot(temp); }
}

function testReuseAndProviderErrors() {
  const temp = rootFor("w690q-reuse-");
  try {
    const input = {z: 2, a: 1};
    const file = putResult(path.join(temp, "research"), "recent.raw.json", {tool: VIDIQ_OUTLIERS, input, at: "2026-10-01T10:00:00.000Z", result: {videos: []}});
    const available = inventory({dirs: [path.join(temp, "research")]});
    const recent = refreshPlan({wanted: [{tool: VIDIQ_OUTLIERS, input: {a: 1, z: 2}}], inventory: available, now: NOW, policy: POLICY});
    assert.equal(recent.reuse.length, 1, "results younger than 30 days are reused by canonical input");
    assert.equal(recent.reuse[0].path, file);
    const stale = refreshPlan({wanted: [{tool: VIDIQ_OUTLIERS, input}], inventory: available, now: new Date("2026-11-01T10:00:00.000Z"), policy: POLICY});
    assert.equal(stale.pull.length, 1, "results older than 30 days are pulled again");

    putResult(path.join(temp, "errors"), "rate.raw.json", {tool: VIDIQ_OUTLIERS, input: {keyword: "rate"}, at: "2026-10-20T09:59:00.000Z", result: "RATE LIMIT EXCEEDED: try later"});
    const errorInventory = inventory({dirs: [path.join(temp, "errors")]});
    const errorPlan = refreshPlan({wanted: [{tool: VIDIQ_OUTLIERS, input: {keyword: "rate"}}], inventory: errorInventory, now: NOW, policy: POLICY});
    assert.equal(errorPlan.reuse.length, 0, "provider errors do not satisfy reuse");
    assert.equal(errorPlan.pull.length, 1);
  } finally { removeTestRoot(temp); }
}

function testNexlevRollingQuota() {
  const temp = rootFor("w690q-quota-");
  try {
    for (let index = 1; index <= 5; index++) putResult(path.join(temp, "research"), `${index}.raw.json`, {
      tool: NEXLEV_OUTLIERS,
      input: {topic: `fixture ${index}`},
      at: `2026-10-19T${String(10 + index).padStart(2, "0")}:00:00.000Z`,
      result: {videos: []},
    });
    const planned = refreshPlan({wanted: [{tool: NEXLEV_OUTLIERS, input: {topic: "fixture six"}}], inventory: inventory({dirs: [path.join(temp, "research")]}), now: NOW, policy: POLICY});
    assert.equal(planned.pull.length, 0);
    assert.equal(planned.blockedByQuota.length, 1);
    assert.equal(planned.blockedByQuota[0].calls, 5, "the sixth NexLev call is blocked after five calls in 24 hours");
  } finally { removeTestRoot(temp); }
}

async function testNoCliWhenReusedAndCliPolicyArgs() {
  const temp = rootFor("w690q-cli-");
  try {
    const input = {keyword: "reusable"};
    putResult(path.join(temp, "research"), "reuse.raw.json", {tool: VIDIQ_OUTLIERS, input, at: "2026-10-20T09:00:00.000Z", result: {videos: []}});
    let calls = 0;
    const reused = await runRefresh({
      root: temp, outDir: "out", researchDirs: ["research"], wanted: [{tool: VIDIQ_OUTLIERS, input}], policy: POLICY,
      channelName: "Fixture Channel", niche: "fixture research", now: NOW,
      runCli: async () => { calls++; return {code: 0}; },
      locateTranscript: async () => null,
    });
    assert.equal(calls, 0, "a fully reused plan does not invoke the CLI");
    assert.equal(reused.reused.length, 1);

    const transcript = fixtureTranscript(path.join(temp, "recorded.jsonl"), NEXLEV_OUTLIERS, {topic: "new topic"}, "{\"videos\":[]}");
    let captured;
    const result = await runRefresh({
      root: temp, outDir: "pulled", researchDirs: ["research"], wanted: [{tool: NEXLEV_OUTLIERS, input: {topic: "new topic"}}], policy: POLICY,
      channelName: "Fixture Channel", niche: "fixture research", now: NOW,
      runCli: async (command, args, options) => { captured = {command, args, options}; return {code: 0, signal: null}; },
      locateTranscript: async () => transcript,
    });
    assert.equal(result.errors.length, 0);
    assert.equal(result.pulled.length, 1);
    assert.equal(captured.command, "claude");
    assert.equal(captured.options.shell, false);
    const allowedAt = captured.args.indexOf("--allowedTools");
    const deniedAt = captured.args.indexOf("--disallowedTools");
    const addDirAt = captured.args.indexOf("--add-dir");
    assert.deepEqual(captured.args.slice(allowedAt + 1, deniedAt), POLICY.readOnlyTools, "CLI receives exactly the policy read-only list");
    assert.deepEqual(captured.args.slice(deniedAt + 1, addDirAt), POLICY.deniedTools, "CLI receives exactly the policy denied list");
    assert(captured.args.includes("--model") && captured.args.includes(POLICY.worker.model));
    assert(captured.args.includes(String(POLICY.worker.maxTurns)));
    const brief = buildBrief({channelName: "Fixture Channel", niche: "fixture research", wanted: [{tool: VIDIQ_OUTLIERS, input}, {tool: "mcp__claude_ai_VidIQ__vidiq_keyword_research", input: {keyword: "second"}}], policy: POLICY});
    assert(brief.includes("fixture research") && brief.includes(JSON.stringify(input)) && brief.includes("second"));
    assert(!brief.includes("not-planned"));
  } finally { removeTestRoot(temp); }
}

async function testNonAllowlistedTranscriptToolRejected() {
  const temp = rootFor("w690q-denied-");
  try {
    const transcript = fixtureTranscript(path.join(temp, "unexpected.jsonl"), "mcp__outside__write_file", {path: "bad"}, "must not persist");
    const result = await runRefresh({
      root: temp, outDir: "out", wanted: [{tool: VIDIQ_OUTLIERS, input: {keyword: "fixture"}}], policy: POLICY,
      channelName: "Fixture Channel", niche: "fixture research", now: NOW,
      runCli: async () => ({code: 0}), locateTranscript: async () => transcript,
    });
    assert(result.errors.some(error => error.type === "tool-not-allowlisted" && error.tool === "mcp__outside__write_file"));
    assert.equal(result.pulled.length, 0);
    assert.equal(fs.existsSync(path.join(temp, "out", "verbatim")), false, "a non-allowlisted result is not written");
  } finally { removeTestRoot(temp); }
}

function removeTestRoot(directory) {
  const resolved = path.resolve(directory);
  const tempRoot = path.resolve(process.env.TQP_TEST_TEMP_ROOT || os.tmpdir());
  const relative = path.relative(tempRoot, resolved);
  if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new Error(`refusing to remove test directory outside temp root: ${resolved}`);
  removeTempDirSafe(resolved);
}

async function testResearchRefresh() {
  testExtractionIsVerbatim();
  testReuseAndProviderErrors();
  testNexlevRollingQuota();
  await testNoCliWhenReusedAndCliPolicyArgs();
  await testNonAllowlistedTranscriptToolRejected();
}

testResearchPolicy();
await testResearchRefresh();
assert.equal(canonicalInput({b: 2, a: 1}), "{\"a\":1,\"b\":2}");
console.log("test_w690q_research_refresh: PASS");
