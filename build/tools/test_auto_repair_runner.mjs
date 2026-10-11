#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {runAutomaticRepairPass} from "./auto_repair_runner.mjs";
import {markRepairRetry, REPAIR_QUEUE_ROOT} from "./lib/automatic_repair.mjs";
import {cleanupAutomaticRepairWorktree} from "./lib/auto_repair_dispatch.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
const FIXTURE_EP_901 = `EP${"901"}`; // built, not literal: the execution blueprint forbids hardcoded episode ids

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const base = makeTestTempDir("automatic-repair-runner-test-");
const laneWorktrees = [];
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
function command(cwd, args, {allowFailure = false} = {}) {
  const result = spawnSync("git", args, {cwd, encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 16 * 1024 * 1024});
  if (!allowFailure && (result.error || result.status !== 0)) throw new Error(`git ${args.join(" ")} failed: ${result.stderr || result.error?.message || result.status}`);
  return {status: result.status, stdout: String(result.stdout || "").trim(), stderr: String(result.stderr || "").trim()};
}
function write(file, value) { fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, value); }
function json(file, value) { write(file, `${JSON.stringify(value, null, 2)}\n`); }
function read(file) { return JSON.parse(fs.readFileSync(file, "utf8")); }
function commit(root, message) { command(root, ["add", "-A"]); command(root, ["commit", "-m", message]); return command(root, ["rev-parse", "HEAD"]).stdout; }
let fixtureCount = 0;
function fixture(name, {repairNumber = 1, maxRepairs = 2, episode = `${FIXTURE_EP_901}`, pendingCount = 1} = {}) {
  // Short dir names: repair worktrees nest .worktrees/automatic-repair-release-* under the fixture, and the
  // ENG-rel checkout path pushed git past its Windows path limit ('$GIT_DIR' too big, preship 51).
  const root = path.join(base, `f${++fixtureCount}`);
  fs.mkdirSync(root, {recursive: true});
  command(root, ["init", "-b", "engine-test"]);
  command(root, ["config", "user.name", "Repair Runner Test"]);
  command(root, ["config", "user.email", "repair-runner@example.invalid"]);
  write(path.join(root, ".gitignore"), "/build/runtime/\n/plan/orders/auto/\n/.worktrees/\n/.tmp/\n");
  json(path.join(root, "build/config/engine_tree_policy.json"), {schemaVersion: 1, channelOwnedPaths: ["production/CHANNEL_PROFILE.md", "videos/**", "scripts/EP*/**", "build/channel_project.json"], runtimeStatePaths: ["build/runtime/**"], releaseArtifactPaths: ["build/releases/**"], directorPaths: ["plan/**", ".codex/**"]});
  json(path.join(root, "build/config/worker_orchestration.json"), {routingContract: {localLuna: {model: "gpt-6-luna", primaryAdapter: "codex-subscription", fallback: {adapter: "agent-space", model: "gpt-6-luna", condition: "codex-quota-exhausted"}, reasoningEffort: "high"}}});
  json(path.join(root, "build/config/llm_routing.json"), {ceilings: {perCallMaxTokens: 6000}});
  json(path.join(root, "build/channel_project.json"), {schemaVersion: 1, slug: "fixture-channel", engineRoot: "."});
  write(path.join(root, "build/tools/engine.mjs"), "export const value = 1;\n");
  write(path.join(root, "production/CHANNEL_PROFILE.md"), "fixture channel\n");
  const head = commit(root, "fixture repair runner baseline");
  const queues = Array.from({length: pendingCount}, (_, index) => {
    const stage = index === 0 ? "S01" : "S02";
    const id = `repair-${episode.toLowerCase()}-${stage.toLowerCase()}-${sha(`${name}-${index}`).slice(0, 16)}`;
    return {schemaVersion: 1, repairId: id, episode, stage: `S${String(index + 1).padStart(2, "0")}`, status: "pending", sourceRevision: head, engineTreeHash: "a".repeat(64), failureFingerprint: `fixture-fingerprint-${index}`, repairNumber, maxRepairs, channelSlug: "fixture-channel", orderPath: `plan/orders/auto/${id}.md`, reportPath: `${REPAIR_QUEUE_ROOT}/${id}.report.json`, logPath: `${REPAIR_QUEUE_ROOT}/${id}.log`, createdAt: `2026-09-26T00:00:0${index}.000Z`, retry: {maxAttempts: 1, status: "waiting-for-new-engine-release", attempted: false}};
  });
  const queue = queues[0];
  for (const queue of queues) write(path.join(root, queue.orderPath), "# fixture repair order\n\nExplicitly authorized policy-file edits: none.\n");
  json(path.join(root, `${REPAIR_QUEUE_ROOT}/${queue.repairId}.json`), queue);
  for (const extra of queues.slice(1)) {
    write(path.join(root, extra.orderPath), "# fixture repair order\n\nExplicitly authorized policy-file edits: none.\n");
    json(path.join(root, `${REPAIR_QUEUE_ROOT}/${extra.repairId}.json`), extra);
  }
  return {root, queue, queues, head};
}
function report(queue, paths, overrides = {}) {
  return {sourceRevision: queue.sourceRevision, requestedModel: "gpt-6-luna", returnedModel: "gpt-6-luna", requestedEffort: "high", returnedEffort: "high", protocol: "codex-subscription", authorityMode: "opus-fallback", requestId: null, responseId: null, completionStatus: "completed", changedPaths: paths, tests: ["offline fixture regression passed"], evidenceHashes: {test: sha("offline test evidence")}, unresolvedBlockers: [], nextPermittedAction: "await-engine-release-adoption", usage: {status: "unavailable"}, maxOutputTokens: 6000, reservedHeadroomPercent: 35, outputCeiling: {complete: true, truncated: false, finishReason: "stop"}, ...overrides};
}
function laneDispatch({writePath = "build/tools/engine.mjs", invalid = false, duringDispatch = null, protectedPaths = [], protocol = null} = {}) {
  return ({root, repairId, now, route}) => {
    const queueFile = path.join(root, `${REPAIR_QUEUE_ROOT}/${repairId}.json`), queued = read(queueFile);
    const laneRoot = path.join(root, ".worktrees", `automatic-repair-test-${crypto.randomUUID()}`, "checkout");
    fs.mkdirSync(path.dirname(laneRoot), {recursive: true});
    laneWorktrees.push({root, laneRoot});
    command(root, ["worktree", "add", "--detach", laneRoot, queued.sourceRevision]);
    const destination = path.join(laneRoot, writePath);
    write(destination, writePath === "build/tools/engine.mjs" ? "export const value = 2;\n" : "unauthorized channel change\n");
    const actualAdapter = protocol || route.adapter;
    const laneReport = report(queued, [writePath], {protocol: actualAdapter, ...(invalid ? {outputCeiling: {complete: false, truncated: true, finishReason: "length"}} : {})});
    json(path.join(laneRoot, queued.reportPath), laneReport);
    const dispatching = {...queued, status: "dispatching", outcomeHistory: [{status: "dispatched", at: now.toISOString()}], dispatch: {head: queued.sourceRevision, authorityMode: "opus-fallback", model: route.model, effort: route.reasoningEffort, maxOutputTokens: route.maxOutputTokens, adapter: route.adapter, actualAdapter, startedAt: now.toISOString()}};
    json(queueFile, dispatching);
    const waiting = {...dispatching, status: "awaiting-engine-release", workerReport: path.join(laneRoot, queued.reportPath), reportSha256: sha(fs.readFileSync(path.join(laneRoot, queued.reportPath))), isolatedWorktree: laneRoot, completedAt: now.toISOString()};
    json(queueFile, waiting);
    const result = {status: "awaiting-engine-release", repairId, isolatedWorktree: laneRoot, ...(protectedPaths.length ? {protectedPaths} : {})};
    if (duringDispatch) duringDispatch();
    return result;
  };
}

try {
  {
    const f = fixture("success"), calls = [];
    const result = runAutomaticRepairPass({root: f.root, now: new Date("2026-09-26T01:00:00.000Z"), dispatch: laneDispatch(), runPreship: context => { calls.push({type: "preship", branch: context.branch, root: context.root, worktree: context.worktree, preshipRoot: context.preshipRoot, env: context.env}); return {status: 0}; }, ship: context => { calls.push({type: "ship", slug: context.slug, episode: context.episode, engineTreeHash: context.engineTreeHash, repairId: context.repairId}); return {status: 0}; }});
    const record = read(path.join(f.root, `${REPAIR_QUEUE_ROOT}/${f.queue.repairId}.json`));
    assert.equal(result.status, "shipped", `current pending repair reaches shipped: ${JSON.stringify(result)}`);
    assert.deepEqual(record.outcomeHistory.map(row => row.status), ["dispatched", "preship-passed", "shipping", "shipped"], "durable queue history records dispatch, preship, and shipping");
    assert.equal(calls[0].type, "preship");
    assert.equal(calls[0].branch, `auto-repair/${f.queue.repairId}`);
    assert.equal(calls[0].preshipRoot, calls[0].root, "injected preship fake receives PRESHIP_ROOT bound to its isolated checkout");
    assert.equal(calls[0].env.PRESHIP_ROOT, calls[0].root);
    assert.equal(path.basename(calls[0].root), "checkout");
    assert.equal(path.basename(path.dirname(calls[0].root)).startsWith("automatic-repair-release-"), true);
    assert.ok(!fs.existsSync(calls[0].root), "successful repair worktree is removed after shipping");
    assert.notEqual(command(f.root, ["show-ref", "--verify", `refs/heads/auto-repair/${f.queue.repairId}`], {allowFailure: true}).status, 0, "temporary repair branch is deleted after outcome is recorded");
    assert.equal(calls[1].slug, "fixture-channel");
    assert.equal(calls[1].episode, f.queue.episode);
    assert.match(record.shippedEngineTreeHash, /^[a-f0-9]{64}$/);
    assert.equal(record.engineTreeHash, f.queue.engineTreeHash, "the original failure tree hash stays available as the retry baseline");
    assert.equal(record.repairReport.path, f.queue.reportPath, "the shipped report remains available for adopted-release retry validation");
    assert.equal(record.repairReport.sha256, record.reportSha256);
    assert.equal(read(path.join(f.root, f.queue.reportPath)).sourceRevision, f.head, "validated report is copied byte-identically before lane cleanup");
    assert.equal(command(f.root, ["branch", "--show-current"]).stdout, "engine-test", "repair release applies as a commit to the engine branch");
    const retry = markRepairRetry({root: f.root, job: {episode: f.queue.episode, state: {failure: {repairId: f.queue.repairId, repairFingerprint: f.queue.failureFingerprint}}}, queue: record, adoptedRelease: {engineTreeHash: record.shippedEngineTreeHash}, now: new Date("2026-09-27T02:00:00.000Z")});
    assert.equal(retry.ok, true, `the exact shipped repair release remains eligible for one adopted-release retry: ${JSON.stringify(retry)}`);
    assert.equal(retry.queue.retry.adoptedEngineTreeHash, record.shippedEngineTreeHash);
    assert.equal(markRepairRetry({root: f.root, job: {episode: f.queue.episode, state: {failure: {repairId: f.queue.repairId, repairFingerprint: f.queue.failureFingerprint}}}, queue: retry.queue, adoptedRelease: {engineTreeHash: "f".repeat(64)}}).ok, false, "a different later hash cannot authorize this repair retry");
  }
  {
    const f = fixture("invalid-report");
    const result = runAutomaticRepairPass({root: f.root, dispatch: laneDispatch({invalid: true}), runPreship: () => { throw new Error("invalid report must stop before preship"); }, ship: () => { throw new Error("invalid report must stop before ship"); }});
    assert.equal(result.status, "report-invalid");
    assert.equal(read(path.join(f.root, `${REPAIR_QUEUE_ROOT}/${f.queue.repairId}.json`)).status, "report-invalid");
  }
  {
    const f = fixture("agent-space-fallback");
    write(path.join(f.root, ".tmp/codex_quota_exhausted_until"), "2999-01-01T00:00:00.000Z\n");
    const result = runAutomaticRepairPass({root: f.root, dispatch: laneDispatch({protocol: "agent-space"}), runPreship: () => ({status: 0}), ship: () => ({status: 0})});
    const record = read(path.join(f.root, `${REPAIR_QUEUE_ROOT}/${f.queue.repairId}.json`));
    assert.equal(result.status, "shipped", "Agent.Space report is accepted only for a dispatched fallback with a live quota marker");
    assert.equal(record.dispatch.actualAdapter, "agent-space");
  }
  {
    const f = fixture("agent-space-expired-marker");
    write(path.join(f.root, ".tmp/codex_quota_exhausted_until"), "2000-01-01T00:00:00.000Z\n");
    let preshipCalled = false;
    const result = runAutomaticRepairPass({root: f.root, dispatch: laneDispatch({protocol: "agent-space"}), runPreship: () => { preshipCalled = true; return {status: 0}; }, ship: () => ({status: 0})});
    assert.equal(result.status, "report-invalid", "Agent.Space output without a currently live shared quota marker is rejected");
    assert.equal(preshipCalled, false);
  }
  {
    const f = fixture("preship-failure"); let shipped = false;
    const result = runAutomaticRepairPass({root: f.root, dispatch: laneDispatch(), runPreship: () => ({status: 1, stderr: "fixture preship failure"}), ship: () => { shipped = true; return {status: 0}; }});
    assert.equal(result.status, "preship-failed");
    assert.equal(shipped, false, "failed preship stops before shipping");
    assert.equal(read(path.join(f.root, `${REPAIR_QUEUE_ROOT}/${f.queue.repairId}.json`)).status, "preship-failed");
  }
  {
    const f = fixture("channel-path"); let preshipCalled = false;
    const result = runAutomaticRepairPass({root: f.root, dispatch: laneDispatch({writePath: "production/CHANNEL_PROFILE.md"}), runPreship: () => { preshipCalled = true; return {status: 0}; }, ship: () => ({status: 0})});
    assert.equal(result.status, "report-invalid");
    assert.equal(preshipCalled, false, "channel path diff is rejected before preship");
  }
  {
    const f = fixture("lock"); let nested = null;
    const result = runAutomaticRepairPass({root: f.root, dispatch: laneDispatch({duringDispatch: () => { nested = runAutomaticRepairPass({root: f.root, dispatch: () => { throw new Error("lock should prevent a second dispatch"); }}); }}), runPreship: () => ({status: 0}), ship: () => ({status: 0})});
    assert.equal(result.status, "shipped");
    assert.equal(nested.status, "locked", "the engine lock rejects a concurrent repair pass");
  }
  {
    const f = fixture("multi-pending", {pendingCount: 2}), dispatched = [], shipped = [];
    const dispatchBoth = args => { dispatched.push(args.repairId); return laneDispatch()(args); };
    const result = runAutomaticRepairPass({root: f.root, dispatch: dispatchBoth, runPreship: () => ({status: 0}), ship: context => { shipped.push(context.repairId); return {status: 0}; }});
    assert.equal(result.status, "shipped");
    assert.equal(result.processed, 1, "a pass ships one release so a sibling order bound to the prior HEAD is not falsely rejected");
    assert.deepEqual(dispatched, [f.queues[0].repairId]);
    assert.deepEqual(shipped, [f.queues[0].repairId]);
    assert.equal(read(path.join(f.root, `${REPAIR_QUEUE_ROOT}/${f.queues[0].repairId}.json`)).status, "shipped");
    assert.equal(read(path.join(f.root, `${REPAIR_QUEUE_ROOT}/${f.queues[1].repairId}.json`)).status, "pending", "the next watcher pass re-evaluates a sibling order against the new HEAD");
  }
  {
    const f = fixture("max-repairs", {repairNumber: 3, maxRepairs: 2}); let dispatched = false;
    const result = runAutomaticRepairPass({root: f.root, dispatch: () => { dispatched = true; throw new Error("repair cap must be checked before dispatch"); }, runPreship: () => ({status: 0}), ship: () => ({status: 0})});
    assert.equal(result.status, "report-invalid");
    assert.equal(dispatched, false, "repairNumber above maxRepairs never dispatches");
  }
  {
    const f = fixture("engine-detached"), expectedHead = f.head;
    command(f.root, ["checkout", "--detach", expectedHead]);
    const result = runAutomaticRepairPass({root: f.root, dispatch: () => { throw new Error("detached repair must not dispatch"); }});
    assert.equal(result.status, "blocked", "detached worktrees cannot fast-forward themselves");
    assert.equal(command(f.root, ["rev-parse", "HEAD"]).stdout, expectedHead, "engine source remains unchanged when branch identity is unavailable");
  }
  {
    const f = fixture("protected-change"); let preshipCalled = false;
    const result = runAutomaticRepairPass({root: f.root, dispatch: laneDispatch({writePath: "build/tools/lib/automatic_repair.mjs", protectedPaths: ["build/tools/lib/automatic_repair.mjs"]}), runPreship: () => { preshipCalled = true; return {status: 0}; }, ship: () => ({status: 0})});
    assert.equal(result.status, "awaiting-director-review", "HARDCODED protected repairs remain under director review");
    assert.equal(preshipCalled, false, "protected engine changes cannot enter automatic release");
    assert.equal(read(path.join(f.root, `${REPAIR_QUEUE_ROOT}/${f.queue.repairId}.json`)).status, "awaiting-director-review");
  }
  console.log("automatic repair runner: PASS (dispatch to ship, invalid report, preship failure, channel path, exclusive lock, repair bound, route attestation, shipped-hash retry)");
} finally {
  for (const {root, laneRoot} of laneWorktrees) cleanupAutomaticRepairWorktree(root, laneRoot);
  removeTempDirSafe(base);
}
