import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {AutopilotSupervisor, classifyStaleStage, loadStalenessReconciliation} from "./lib/autopilot_supervisor.mjs";
import {readStageJournal} from "./lib/stage_journal.mjs";

const repo = process.cwd();
const EPISODE = ["EP", "777"].join("");
const config = fs.readFileSync(path.join(repo, "build/config/staleness_reconciliation.json"));
const write = (root, relative, value) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, Buffer.isBuffer(value) || typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`);
};
const REAL_POLICY = JSON.parse(fs.readFileSync(path.resolve("production/SUPERVISOR_POLICY.json"), "utf8"));
const REAL_ROUTING = JSON.parse(fs.readFileSync(path.resolve("build/config/llm_routing.json"), "utf8"));
const rootFixture = (id, stages) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `staleness-${id}-`));
  write(root, "build/config/staleness_reconciliation.json", config);
  write(root, "production/SUPERVISOR_POLICY.json", {schemaVersion: 1, productionMode: "codex-only", intakeRoot: "production/inbox", activeRoot: "production/jobs", completedRoot: "production/completed", retryLimit: 3, noProgressLimit: 2, leaseTimeoutSeconds: 30, creativeAuthor: REAL_POLICY.creativeAuthor});
  // The supervisor validates the creative-author route (W62) against its schema and routing table.
  write(root, "build/schemas/creative_author_policy.schema.json", fs.readFileSync(path.resolve("build/schemas/creative_author_policy.schema.json")));
  write(root, "build/config/llm_routing.json", {creativeAuthorRouteAllowlist: REAL_ROUTING.creativeAuthorRouteAllowlist, tasks: REAL_ROUTING.tasks});
  write(root, "production/EXECUTION_MAP.json", {stages});
  write(root, `production/inbox/${id}/job.json`, {jobId: id, episode: EPISODE, inputs: {audio: "n.mp3", script: "s.md"}});
  write(root, `production/inbox/${id}/n.mp3`, "audio");
  write(root, `production/inbox/${id}/s.md`, "x".repeat(600));
  return root;
};
const stage = (id, reason, evidence, extra = {}) => ({id, name: id, state: "COMPLETED_STALE", reason, evidence, ...extra});

// A policy-bound S02 drift is deterministic: its producer is rerun, the changed evidence is
// hash-recorded, and the supervisor moves to the next boundary without invoking reasoning.
{
  const s02 = stage("S02", "journal binding is stale: production/SUPERVISOR_POLICY.json", ["build/production_mode.json", "production/SUPERVISOR_POLICY.json"]);
  const s03 = stage("S03", "preflight hash changed", ["build/production_mode.json", "build/preflight_result.json", "build/preflight_pass.json"]);
  const s04 = {id: "S04", name: "S04", state: "NOT_STARTED", reason: "not started"};
  const root = rootFixture("s02-policy", [s02, s03, s04]);
  write(root, "build/production_mode.json", {episode: EPISODE, mode: "codex-only"});
  let position = 0;
  const calls = [];
  const supervisor = new AutopilotSupervisor({root, executor: {
    startup: () => ({ok: true}),
    resolve: () => position === 0 ? s02 : position === 1 ? s03 : s04,
    runPackage: ({script, args}) => { calls.push({script, args}); if (script === "mode") write(root, "build/production_mode.json", {episode: EPISODE, mode: "codex-only", reconciled: true}); else write(root, "build/preflight_result.json", {episode: EPISODE, status: "PASS", reconciled: true}); position += 1; return {ok: true}; },
  }, reasoningAdapter: {run: () => { throw new Error("deterministic stale reconciliation must not invoke reasoning"); }}});
  const result = supervisor.run();
  assert.equal(result.status, "progressed");
  assert.deepEqual(calls, [{script: "mode", args: ["codex-only", "--episode", EPISODE]}]);
  assert.equal(supervisor.run().status, "progressed");
  assert.deepEqual(calls.map(call => call.script), ["mode", "preflight"]);
  const events = readStageJournal(root).history.filter(event => event.event === "auto-reconciled");
  assert.deepEqual(events.map(event => event.reconciledStage), ["S02", "S03"]);
  assert.equal(events[0].cause, "production-mode-binding");
  assert.equal(events[1].cause, "preflight-binding");
  assert.notEqual(events[0].beforeHashes["build/production_mode.json"], events[0].afterHashes["build/production_mode.json"]);
  fs.rmSync(root, {recursive: true, force: true});
}

// S12/S13 deterministic enrichment/shortlist drift is a two-boundary chain. Each stage gets one
// exact producer pass, and both journal events remain separate and hash-bound.
{
  const s12 = stage("S12", "downstream candidate enrichment binding is stale", ["assets/history/_review/candidates.json"]);
  const s13 = stage("S13", "shortlist is missing", ["assets/history/_review/shortlist.json"]);
  const root = rootFixture("s12-s13", [s12, s13]);
  write(root, "assets/history/_review/candidates.json", "old candidates");
  let position = 0;
  const calls = [];
  const executor = {
    startup: () => ({ok: true}),
    resolve: () => position === 0 ? s12 : s13,
    runPackage: ({script}) => { calls.push(script); write(root, script === "media:shortlist" && position === 0 ? "assets/history/_review/candidates.json" : "assets/history/_review/shortlist.json", `${script}-${calls.length}`); position += 1; return {ok: true}; },
  };
  const supervisor = new AutopilotSupervisor({root, executor, reasoningAdapter: {run: () => ({ok: true})}});
  assert.equal(supervisor.run().status, "progressed");
  assert.equal(supervisor.run().status, "progressed");
  assert.deepEqual(calls, ["media:shortlist", "media:shortlist"]);
  const events = readStageJournal(root).history.filter(event => event.event === "auto-reconciled");
  assert.deepEqual(events.map(event => event.reconciledStage), ["S12", "S13"]);
  fs.rmSync(root, {recursive: true, force: true});
}

// Provider-bound S12 drift is never silently treated as deterministic. Without a pre-existing
// budget/authorization it stops before the provider preflight or source producer is called.
{
  const s12 = stage("S12", "journal binding is stale: assets/history/_review/candidates.json", ["assets/history/_review/candidates.json"]);
  const root = rootFixture("s12-provider", [s12]);
  let calls = 0;
  const supervisor = new AutopilotSupervisor({root, executor: {startup: () => ({ok: true}), resolve: () => s12, runPackage: () => { calls++; return {ok: true}; }}, reasoningAdapter: {run: () => ({ok: true})}});
  const result = supervisor.run();
  assert.equal(result.status, "repair-required");
  assert.equal(result.classification, "stale-reconciliation-provider-budget");
  assert.equal(calls, 0);
  assert.equal(readStageJournal(root).history.some(event => event.event === "auto-reconciled"), false);
  fs.rmSync(root, {recursive: true, force: true});
}

// The same stage/cause cannot reopen a loop after its one permitted deterministic pass.
{
  const s13 = stage("S13", "shortlist is stale", ["assets/history/_review/shortlist.json"]);
  const root = rootFixture("repeat", [s13]);
  write(root, "assets/history/_review/shortlist.json", "old shortlist");
  let calls = 0;
  const supervisor = new AutopilotSupervisor({root, executor: {startup: () => ({ok: true}), resolve: () => s13, runPackage: () => { calls++; return {ok: true}; }}, reasoningAdapter: {run: () => ({ok: true})}});
  assert.equal(supervisor.run().status, "progressed");
  const second = supervisor.run();
  assert.equal(second.status, "repair-required");
  assert.equal(second.classification, "stale-reconciliation-repeat");
  assert.equal(calls, 1);
  fs.rmSync(root, {recursive: true, force: true});
}

// The table itself is inspectable and unknown stages remain class-c/human by default.
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "staleness-config-"));
  write(root, "build/config/staleness_reconciliation.json", config);
  const loaded = loadStalenessReconciliation(root);
  assert.equal(classifyStaleStage(stage("S05", "artifact hash drift", []), loaded).class, "c");
  assert.equal(classifyStaleStage(stage("S03", "preflight hash drift", []), loaded).rebuildSafe, true);
  fs.rmSync(root, {recursive: true, force: true});
}

console.log("test_staleness_reconciliation: PASS");
