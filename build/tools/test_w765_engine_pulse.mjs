#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {enginePulseSnapshot, loadEnginePulsePolicy, resolveStageProfiles, runEnginePulseTick} from "./lib/engine_pulse.mjs";
import {validate} from "./lib/schema_check.mjs";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "w765-engine-pulse-"));
const channel = path.join(temp, "channel"), episode = "EP937", runId = `pulse-run-${"a".repeat(32)}`;
const now = Date.now(), startedAt = now - 10 * 60_000, iso = value => new Date(value).toISOString();
const write = (file, value) => { fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value)}\n`); };
const copy = relative => { const from = path.join(rootDir, relative), to = path.join(channel, relative); fs.mkdirSync(path.dirname(to), {recursive: true}); fs.copyFileSync(from, to); };
for (const file of ["production/EXECUTION_MAP.json", "production/AUTHORING_MAP.json", "build/config/disk_budget.json", "build/config/duration_budgets.json", "build/config/engine_pulse_policy.json"]) copy(file);
const policy = loadEnginePulsePolicy(path.join(channel, "build/config/engine_pulse_policy.json"));
const timingFile = path.join(channel, "build/runtime/stage_timing", `${episode}.jsonl`);
const spendFile = path.join(channel, "build/analytics/llm_spend.jsonl");
const pulse = (opts = {}) => enginePulseSnapshot({root: channel, episode, now, policy, freeBytes: 12 * 1024 ** 3, ...opts});
const rowsFor = (provider = "fixture-provider", count = 20) => Array.from({length: count}, (_, i) => JSON.stringify({at: iso(now - 30_000), episode, task: "p00-fixture-call", provider, outcome: "ok", durationMs: 25, callId: `call-${i}`})).join("\n") + "\n";
const writeLive = (stage = "P00", start = startedAt, budgetMs = 30 * 60_000) => write(timingFile, `${JSON.stringify({event: "started", stage, runId, episode, startedAt: iso(start), ...(budgetMs ? {budgetMs} : {})})}\n`);
const codes = result => result.faults.map(item => item.code);

try {
  const profiles = resolveStageProfiles(channel, policy);
  assert.equal(profiles.find(row => row.id === "P00").profileSource, "default", "unprofiled production stage gets the default profile");
  assert.equal(profiles.find(row => row.id === "A01").profileSource, "default", "unprofiled authoring stage gets the default profile");
  assert.ok(profiles.find(row => row.id === "A01").profile.unitProgress, "default profile includes unit progress");
  assert.equal(policy.stages.P05.throughputFloors["p05-gemini-judge"].targetOkPerMinute, 150, "P05 basis values are retained");

  writeLive();
  write(spendFile, rowsFor());
  write(path.join(channel, "build/runtime/maintenance/provider_contract_observations.json"), {checkedAt: iso(now - 1_000), providers: {"fixture-provider": {degraded: false}}});
  let snap = pulse();
  assert.equal(snap.stage, "P00");
  assert.deepEqual(codes(snap), [], "healthy baseline has no faults");

  // Provider route status is tied to a provider the current stage actually used.
  write(path.join(channel, "build/runtime/maintenance/provider_contract_observations.json"), {checkedAt: iso(now - 1_000), providers: {"fixture-provider": {degraded: true}}});
  assert.ok(codes(pulse()).includes("PROVIDER_ROUTE_DEGRADED"));
  write(path.join(channel, "build/runtime/maintenance/provider_contract_observations.json"), {checkedAt: iso(now - 1_000), providers: {"fixture-provider": {degraded: false}}});
  assert.ok(!codes(pulse()).includes("PROVIDER_ROUTE_DEGRADED"), "healthy route clears");

  // A pending request without registration and beyond its wait is a bridge fault.
  const requestId = "b".repeat(32), requestFile = path.join(channel, "build/runtime/claude_bridge/requests", `${requestId}.json`);
  write(requestFile, {requestId, createdAt: iso(now - 4 * 60_000), model: "claude-opus-5-5"});
  let bridgeCodes = codes(pulse());
  assert.ok(bridgeCodes.includes("CLAUDE_BRIDGE_REGISTRATION_LAPSED"));
  assert.ok(bridgeCodes.includes("CLAUDE_BRIDGE_WAIT"));
  write(path.join(channel, "build/runtime/claude_bridge/registration.json"), {schemaVersion: 1, expiresAt: iso(now + 60_000)});
  write(path.join(channel, "build/runtime/claude_bridge/responses", `${requestId}.json`), {requestId});
  bridgeCodes = codes(pulse());
  assert.ok(!bridgeCodes.includes("CLAUDE_BRIDGE_REGISTRATION_LAPSED") && !bridgeCodes.includes("CLAUDE_BRIDGE_WAIT"), "answered request and fresh registration clear");

  assert.ok(codes(pulse({freeBytes: 8 * 1024 ** 3})).includes("DISK_RESERVE_LOW"), "disk reserve probe alerts below floor plus margin");
  assert.ok(!codes(pulse({freeBytes: 12 * 1024 ** 3})).includes("DISK_RESERVE_LOW"), "disk reserve clears when capacity recovers");

  const lock = path.join(channel, "build/stage_journal.json.lock");
  write(lock, {pid: 2_000_000_000});
  fs.utimesSync(lock, (now - 5 * 60_000) / 1000, (now - 5 * 60_000) / 1000);
  assert.ok(codes(pulse()).includes("STALE_STAGE_JOURNAL_LOCK"));
  fs.rmSync(lock);
  assert.ok(!codes(pulse()).includes("STALE_STAGE_JOURNAL_LOCK"), "lock probe clears after lock removal");

  // Rate limits aggregate provider buckets and compare them with the provider's call share.
  const rateFile = path.join(channel, "build/runtime/rate_limit_events.jsonl");
  write(rateFile, Array.from({length: 6}, (_, i) => JSON.stringify({t: now - 15_000, provider: "fixture-provider", bucket: `key-bucket-${i % 2}`, status: 429})).join("\n") + "\n");
  assert.ok(codes(pulse()).includes("PROVIDER_RATE_LIMIT_SHARE"));
  write(rateFile, "");
  assert.ok(!codes(pulse()).includes("PROVIDER_RATE_LIMIT_SHARE"), "rate-limit share clears");

  // Reuse audit's unchanged-identity miss means work reran without a declared invalidation.
  const reuseFile = path.join(channel, "build/runtime/pipeline", episode, "reuse_audit.jsonl");
  write(reuseFile, `${JSON.stringify({at: iso(now - 1_000), stageId: "P00", classification: "UNDECLARED_PATH", component: "unchanged-identity-cache-miss", defect: true})}\n`);
  assert.ok(codes(pulse()).includes("STAGE_REUSE_MISS"));
  write(reuseFile, "");
  assert.ok(!codes(pulse()).includes("STAGE_REUSE_MISS"), "reuse probe clears when the miss is absent");

  // Default profiles watch declared stage outputs when a stage has no specialized work-unit ledger.
  writeLive("P00", now - 20 * 60_000, 30 * 60_000);
  assert.ok(codes(pulse()).includes("UNIT_PROGRESS_STALLED"), "default unit-progress probe alerts after its quiet threshold");
  const p00Receipt = path.join(channel, "build/runtime/pipeline", episode, "receipts/P00.json");
  write(p00Receipt, {schemaVersion: "fixture"});
  fs.utimesSync(p00Receipt, (now - 10_000) / 1000, (now - 10_000) / 1000);
  assert.ok(!codes(pulse()).includes("UNIT_PROGRESS_STALLED"), "declared output progress clears the default probe");

  writeLive("P00", now - 5 * 60_000, 6 * 60_000);
  assert.ok(pulse().warnings.some(item => item.code === "STAGE_BUDGET_NEAR"), "stage budget warns at eighty percent");
  writeLive("P00", now - 60_000, 6 * 60_000);
  assert.ok(!pulse().warnings.some(item => item.code === "STAGE_BUDGET_NEAR"), "stage budget warning clears below eighty percent");

  writeLive("P00", now - 6 * 60_000, 5 * 60_000);
  snap = pulse();
  const budget = snap.faults.find(item => item.code === "STAGE_BUDGET_EXCEEDED");
  assert.ok(budget, "stage over budget alerts");
  assert.ok(budget.minutesLost >= 1, "over-budget fault carries minutes lost");
  writeLive("P00", now - 60_000, 5 * 60_000);
  assert.ok(!codes(pulse()).includes("STAGE_BUDGET_EXCEEDED"), "budget probe clears below its threshold");

  write(spendFile, "{unreadable\n");
  assert.ok(codes(pulse()).includes("LLM_SPEND_SIGNAL_UNKNOWN"), "unreadable outcome log becomes UNKNOWN");
  write(spendFile, rowsFor());
  write(timingFile, "{unreadable\n");
  assert.ok(codes(pulse()).includes("STAGE_TIMING_UNKNOWN"), "unreadable signal becomes UNKNOWN");

  // Alert persistence is transition-only, and stage-scoped alerts call the repair writer once per entry.
  const hookRoot = path.join(temp, "hook"), hookPolicy = structuredClone(policy);
  let repairCalls = 0;
  const planted = fault => ({schemaVersion: "EnginePulseV1", evaluatedAt: iso(now), episode, stage: "P00", runId, faults: fault ? [{code: "FIXTURE_FAULT", scope: "P00", evidencePath: "fixture/evidence.json", observed: {bad: true}, threshold: {bad: false}, minutesLost: null, severity: "ALERT", key: "P00:FIXTURE_FAULT", message: "fixture api_key=secret-value-123"}] : [], warnings: [], tickBudgetMs: hookPolicy.probes.tick.budgetMs, tickDurationMs: 0});
  const evaluate = () => planted(true);
  const first = runEnginePulseTick({root: hookRoot, episode, now, policy: hookPolicy, evaluate, repairBrief: () => { repairCalls++; return "build/repair_briefs/fixture.json"; }});
  const second = runEnginePulseTick({root: hookRoot, episode, now: now + 1, policy: hookPolicy, evaluate, repairBrief: () => { repairCalls++; return "build/repair_briefs/fixture.json"; }});
  assert.equal(first.transitions.filter(row => row.transition === "ALERT").length, 1);
  assert.equal(second.transitions.length, 0, "repeated fault is deduplicated");
  assert.equal(repairCalls, 1, "repair brief is emitted once per fault transition");
  runEnginePulseTick({root: hookRoot, episode, now: now + 2, policy: hookPolicy, evaluate: () => planted(false)});
  const reentered = runEnginePulseTick({root: hookRoot, episode, now: now + 3, policy: hookPolicy, evaluate, repairBrief: () => { repairCalls++; return "build/repair_briefs/fixture.json"; }});
  assert.deepEqual(reentered.transitions.map(row => row.transition), ["ALERT"]);
  assert.equal(repairCalls, 2);
  const alertRows = fs.readFileSync(path.join(hookRoot, "build/runtime/pulse/alerts.jsonl"), "utf8").trim().split("\n").map(JSON.parse);
  assert.deepEqual(alertRows.map(row => row.transition), ["ALERT", "CLEAR", "ALERT"]);
  assert.ok(!JSON.stringify(alertRows).includes("secret-value-123"), "alert persistence redacts secret-like values");
  const persisted = JSON.parse(fs.readFileSync(path.join(hookRoot, "build/runtime/pulse/latest.json"), "utf8"));
  const pulseSchema = JSON.parse(fs.readFileSync(path.join(rootDir, "build/schemas/EnginePulseV1.schema.json"), "utf8"));
  assert.equal(validate(persisted, pulseSchema).length, 0);
  assert.equal(validate(alertRows[0], JSON.parse(fs.readFileSync(path.join(rootDir, "build/schemas/EnginePulseAlertV1.schema.json"), "utf8"))).length, 0);

  // An evaluation that exceeds the policy budget records its own measured tick fault.
  const slowRoot = path.join(temp, "slow"), slowPolicy = structuredClone(policy);
  slowPolicy.probes.tick.budgetMs = 1;
  const slow = runEnginePulseTick({root: slowRoot, episode, now, policy: slowPolicy, evaluate: args => {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
    return planted(false);
  }});
  assert.ok(slow.snapshot.tickDurationMs >= 1);
  assert.ok(slow.snapshot.faults.some(item => item.code === "PULSE_TICK_OVER_BUDGET"));

  console.log("test_w765_engine_pulse: PASS");
} finally {
  fs.rmSync(temp, {recursive: true, force: true});
}
