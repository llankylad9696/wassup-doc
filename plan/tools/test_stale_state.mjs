import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {runStaleStateSweep, inspectStaleRuntimeState, STALE_STATE_REGISTRY} from "../../build/tools/lib/stale_state.mjs";
import {buildStaleStateReport} from "./stale_state_report.mjs";
import {probeSupervisor} from "../../build/tools/supervisor_probe.mjs";

const roots = [];
const fixture = prefix => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const root = path.join(parent, "engine");
  fs.mkdirSync(root, {recursive:true});
  fs.mkdirSync(path.join(parent, "channels"), {recursive:true});
  fs.writeFileSync(path.join(parent, "channels", "registry.json"), JSON.stringify({schemaVersion:1,engine:{root,branch:"main"},channels:{}}));
  roots.push(parent);
  return root;
};
const write = (root, relative, value) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`);
  return file;
};
const initGit = root => execFileSync("git", ["-C", root, "init", "-q"], {encoding: "utf8", windowsHide: true});
const read = (root, relative) => JSON.parse(fs.readFileSync(path.join(root, relative), "utf8"));
const setOld = (file, now, ageMs) => {
  const at = new Date(now.getTime() - ageMs);
  fs.utimesSync(file, at, at);
  return at.toISOString();
};
const putRuntimePolicy = root => write(root, "build/config/engine_tree_policy.json", {
  schemaVersion: 1,
  channelOwnedPaths: ["build/runtime/channel-owned/**"],
  runtimeStatePaths: ["build/stage_journal.json.lock", "build/runtime/**", "build/analytics/**", "build/**/*.lock", "build/**/*.tmp", "production/jobs/**"],
  releaseArtifactPaths: [],
});
const deadPid = 98765432;
const isAlive = pid => Number(pid) !== deadPid;
const now = new Date("2026-09-27T12:00:00.000Z");

function testRegistryAndCleanup() {
  const unmanagedRoot = fixture("stale-state-unmanaged-");
  assert.throws(() => runStaleStateSweep({root: unmanagedRoot}), /exact root of a Git repository\/worktree/, "mutating sweeps refuse non-repository roots");
  const root = fixture("stale-state-rules-");
  initGit(root);
  putRuntimePolicy(root);
  assert.deepEqual(STALE_STATE_REGISTRY.map(row => row.id), [
    "stage-journal-lock", "owned-runtime-lock", "orphan-json-temp", "atomic-temp", "python-bytecode-cache", "junk-root-file", "codex-quota-marker", "capability-cache",
    "spent-workflow-retry-marker", "active-job-lease", "released-lease-archive", "unreferenced-invalid-repair",
    "provider-watch-evidence", "maintenance-evidence", "reasoning-run-evidence", "service-lifecycle-lease", "pending-transaction", "codex-unreferenced-evidence",
    "checkpoint-store", "provider-page-store", "pipeline-run-store", "stage-retry-store-archive", "pipeline-checks-cache", "claude-bridge-store", "stage-profile-store", "stale-state-archive",
  ]);

  const stageLock = write(root, "build/stage_journal.json.lock", "");
  setOld(stageLock, now, 3 * 60_000);
  const deadLock = write(root, "build/runtime/dead.lock", {pid: deadPid, acquiredAt: "2026-09-27T11:58:00.000Z"});
  setOld(deadLock, now, 2 * 60_000);
  const analyticsLockDir = path.join(root, "build/analytics/llm_spend.json.lock");
  fs.mkdirSync(analyticsLockDir, {recursive: true});
  write(root, "build/analytics/llm_spend.json.lock/owner.json", {pid: deadPid, lockId: "dead-lock", acquiredAt: "2026-09-27T11:58:00.000Z"});
  setOld(path.join(analyticsLockDir, "owner.json"), now, 2 * 60_000);
  const gateLockDir = path.join(root, "build/gate_manifest.json.lock");
  const handoffLockDir = path.join(root, "build/handoff_authorization.json.lock");
  for (const directory of [gateLockDir, handoffLockDir]) {
    fs.mkdirSync(directory, {recursive: true});
    const ownerFile = write(root, `${path.relative(root, directory)}/owner.json`, {pid: deadPid, lockId: path.basename(directory), acquiredAt: "2026-09-27T11:58:00.000Z"});
    setOld(ownerFile, now, 2 * 60_000);
  }
  const liveLock = write(root, "build/runtime/live.lock", {pid: 12345, acquiredAt: "2026-09-27T11:58:00.000Z"});
  setOld(liveLock, now, 2 * 60_000);
  const atomicTemp = write(root, `build/runtime/atomic.${deadPid}.abandoned.tmp`, "partial");
  setOld(atomicTemp, now, 11 * 60_000);
  write(root, ".tmp/codex_quota_exhausted_until", "2026-09-27T11:59:00.000Z");
  write(root, "build/runtime/maintenance/expired_lease.json", {schemaVersion: 1, kind: "fixture", expiresAt: "2026-09-27T11:00:00.000Z"});

  const jobDir = path.join(root, "production/jobs/retry-fixture");
  const creativeAt = "2026-09-27T10:00:00.000Z";
  const priorHash = "a".repeat(64), adoptedHash = "b".repeat(64);
  const job = {
    jobId: "retry-fixture",
    state: {
      creativeBudgetRetry: {stage: "S19", at: creativeAt},
      adoptedRepairRetry: {stage: "S19", repairId: "repair-spent", previousEngineTreeHash: priorHash, adoptedEngineTreeHash: adoptedHash},
    },
  };
  write(root, "production/jobs/retry-fixture/job.json", job);
  write(root, "production/jobs/retry-fixture/work_orders.json", {
    workflowRetryCauses: {
      creative: {causeKind: "creative-budget-restored", stage: "S19", causeDetails: {stage: "S19", at: creativeAt}, successorOrderIds: ["creative-successor"]},
      adopted: {causeKind: "adopted-engine-repair", stage: "S19", causeDetails: {repairId: "repair-spent", previousEngineTreeHash: priorHash, adoptedEngineTreeHash: adoptedHash}, successorOrderIds: ["repair-successor"]},
    },
    orders: {"creative-successor": {status: "failed"}, "repair-successor": {status: "blocked"}},
  });
  write(root, "production/jobs/input-retry-fixture/job.json", {jobId: "input-retry-fixture", state: {inputChangeRetryPending: {stage: "S20", to: "current-input-hash", at: "2026-09-27T11:00:00.000Z"}}});
  write(root, "production/jobs/input-retry-fixture/work_orders.json", {workflowRetryCauses: {}, orders: {}});

  const leaseDir = "production/jobs/lease-fixture/.supervisor-lease";
  write(root, `${leaseDir}/owner.json`, {pid: deadPid, instanceId: "dead-instance", acquiredAt: "2026-09-27T11:58:00.000Z"});
  const releasedDir = "production/jobs/lease-fixture/.supervisor-lease.released.old";
  write(root, `${releasedDir}/owner.json`, {pid: deadPid, instanceId: "released-instance", released: true, release: {pid: deadPid, instanceId: "released-instance", releasedAt: "2026-09-25T00:00:00.000Z"}});
  write(root, "build/runtime/repair_queue/unreferenced-invalid.json", {repairId: "unreferenced-invalid", status: "report-invalid", createdAt: "2026-08-01T00:00:00.000Z"});

  write(root, "build/runtime/provider_watch/status.json", {status: "diagnostic"});
  write(root, "build/runtime/maintenance/checkpoint.json", {status: "evidence"});
  write(root, "production/jobs/evidence-job/reasoning-runs/run.json", {status: "incomplete-evidence"});
  write(root, "build/runtime/omniroute_lease.json", {status: "service-owned"});
  write(root, "build/runtime/pending/transaction.pending.json", {status: "writer-owned"});
  write(root, "build/runtime/legacy_lease.log", "unknown, retain");
  write(root, "build/runtime/channel-owned/content.pending.json", "channel-owned");
  write(root, ".codex/C0.pending.json", {status: "canonical-writer-owned"});
  write(root, "research/fixture/evidence_merge.pending.json", {status: "canonical-resolver-owned"});

  const result = runStaleStateSweep({root, now, isProcessAlive: isAlive, phase: "fixture-all-rules"});
  assert.equal(result.ok, true, JSON.stringify(result.actions.filter(row => row.action === "retained-error")));
  assert.equal(result.cleaned, 12, "all proven locks, temps, retry markers, expired leases and stale archives are reconciled");
  assert.equal(fs.existsSync(stageLock), false);
  assert.equal(fs.existsSync(deadLock), false);
  assert.equal(fs.existsSync(analyticsLockDir), false, "dead owner.json lock directories are reclaimed as one unit");
  assert.equal(fs.existsSync(gateLockDir), false, "stale gate manifest lock is cleared only after its PID is proven dead");
  assert.equal(fs.existsSync(handoffLockDir), false, "stale handoff lock is cleared only after its PID is proven dead");
  assert.equal(fs.existsSync(liveLock), true, "a live lock is retained");
  assert.equal(fs.existsSync(atomicTemp), false);
  assert.equal(fs.existsSync(path.join(root, ".tmp/codex_quota_exhausted_until")), false);
  assert.equal(fs.existsSync(path.join(root, "build/runtime/maintenance/expired_lease.json")), false);
  assert.equal(fs.existsSync(path.join(root, leaseDir)), false);
  assert.equal(fs.existsSync(path.join(root, releasedDir)), false);
  assert.equal(fs.existsSync(path.join(root, "build/runtime/repair_queue/unreferenced-invalid.json")), false);
  const persistedJob = read(root, "production/jobs/retry-fixture/job.json");
  assert.equal(persistedJob.state.creativeBudgetRetry, undefined);
  assert.equal(persistedJob.state.adoptedRepairRetry, undefined);
  assert(read(root, "production/jobs/input-retry-fixture/job.json").state.inputChangeRetryPending, "a current input-change retry remains authorized until the exact stage outcome is recorded");
  assert(result.actions.some(row => row.path === "production/jobs/input-retry-fixture/job.json" && row.reason.includes("input-change retry authority") && row.action === "retain"), "input-change retry state is reported but never cleared without a committed stage outcome");
  assert.equal(fs.existsSync(path.join(root, "build/runtime/channel-owned/content.pending.json")), true, "channel-owned content is untouched");
  assert.equal(fs.existsSync(path.join(root, "build/runtime/legacy_lease.log")), true, "unknown runtime records fail closed");

  const retained = new Map(result.actions.filter(row => !row.stale).map(row => [row.ruleId, row]));
  for (const id of ["provider-watch-evidence", "maintenance-evidence", "reasoning-run-evidence", "service-lifecycle-lease", "pending-transaction", "owned-runtime-lock", "unknown-runtime-artifact"]) {
    assert(retained.has(id), `rule ${id} must be inspected and retained`);
  }
  assert(result.actions.some(row => row.path === "research/fixture/evidence_merge.pending.json" && row.ruleId === "pending-transaction" && row.action === "retain"), "nested research transactions are inventoried and preserved");
  assert(result.actions.some(row => row.path === ".codex/C0.pending.json" && row.ruleId === "pending-transaction" && row.action === "retain"), "C0 transactions stay with their canonical writer");
  const archivedRows = result.actions.filter(row => String(row.action).startsWith("archived:"));
  assert.equal(archivedRows.length, 2, "released lease and invalid repair are archived with evidence");
  assert(fs.existsSync(path.join(root, "build/runtime/stale_state/archive")), "archived records remain under runtime state");
  const journal = fs.readFileSync(path.join(root, "build/runtime/stale_state/sweep.jsonl"), "utf8").trim().split(/\r?\n/).map(JSON.parse);
  assert.equal(journal.length, result.actions.length, "every inspected candidate decision is durably journaled");
  assert(journal.every(row => row.sweepId === result.sweepId && row.phase === "fixture-all-rules"));

  const malformedQuotaRoot = fixture("stale-state-quota-");
  initGit(malformedQuotaRoot);
  putRuntimePolicy(malformedQuotaRoot);
  const malformedQuota = write(malformedQuotaRoot, ".tmp/codex_quota_exhausted_until", "not-a-time");
  setOld(malformedQuota, now, 25 * 60 * 60_000);
  const malformedSweep = runStaleStateSweep({root: malformedQuotaRoot, now, isProcessAlive: isAlive, phase: "fixture-legacy-quota"});
  assert.equal(malformedSweep.cleaned, 1);
  assert.equal(fs.existsSync(malformedQuota), false);
  assert(malformedSweep.actions.some(row => row.action.startsWith("archived:")), "aged malformed quota marker is archived");

  const quickRoot = fixture("stale-state-quick-");
  initGit(quickRoot);
  putRuntimePolicy(quickRoot);
  const referencedRepair = write(quickRoot, "build/runtime/repair_queue/referenced-invalid.json", {repairId: "referenced-invalid", status: "report-invalid", createdAt: "2026-08-01T00:00:00.000Z"});
  write(quickRoot, "production/jobs/live-reference/job.json", {jobId: "live-reference", state: {status: "blocked-engine-defect-repair-pending", failure: {repairId: "referenced-invalid"}}});
  const quickSweep = runStaleStateSweep({root: quickRoot, now, isProcessAlive: isAlive, phase: "fixture-quick-claim", deep: false});
  assert.equal(fs.existsSync(referencedRepair), true, "cheap claim sweeps leave repair records to the deep reference-aware pass");
  assert(!quickSweep.actions.some(row => row.path.includes("referenced-invalid")), "cheap claim sweeps skip deep repair reference analysis");

  const racedRoot = fixture("stale-state-race-");
  initGit(racedRoot);
  putRuntimePolicy(racedRoot);
  const racedLock = write(racedRoot, "build/runtime/raced.lock", {pid: deadPid, acquiredAt: "2026-09-27T11:58:00.000Z"});
  setOld(racedLock, now, 2 * 60_000);
  const raceSweep = runStaleStateSweep({root: racedRoot, now, phase: "fixture-concurrent-sweep", isProcessAlive: pid => { if (Number(pid) === deadPid) fs.unlinkSync(racedLock); return false; }});
  assert.equal(raceSweep.ok, true, "a sibling sweep completing the same removal is an idempotent success");
  assert(!raceSweep.actions.some(row => row.action === "retained-error"));
}

function testReportOnlyInventory() {
  const engine = fixture("stale-state-report-engine-");
  const channels = path.join(fixture("stale-state-report-channels-"), "channels");
  fs.mkdirSync(path.join(channels, "channel-fixture"), {recursive: true});
  write(engine, "package.json", {scripts: {}});
  write(engine, "production/EXECUTION_MAP.json", {stages: []});
  write(engine, "build/tools/prototype_leftover.mjs", "export const obsolete = true;\n");
  write(engine, "build/tools/referenced_by_test.mjs", "export const stillUsed = true;\n");
  write(engine, "plan/tools/test_reference.mjs", 'import "../../build/tools/referenced_by_test.mjs";\n');
  write(channels, "channel-fixture/package.json", {scripts: {}});
  const report = buildStaleStateReport({engineRoot: engine, channelsRoot: channels});
  assert.equal(report.reportOnly, true);
  assert.equal(report.repositories.length, 2);
  const engineReport = report.repositories.find(row => row.kind === "engine");
  const channelReport = report.repositories.find(row => row.kind === "channel");
  assert(engineReport.prototypeCandidates.includes("build/tools/prototype_leftover.mjs"));
  assert(!engineReport.prototypeCandidates.includes("build/tools/referenced_by_test.mjs"), "test references suppress false prototype candidates");
  assert.equal(channelReport.slug, "channel-fixture");
  assert.equal(fs.existsSync(path.join(engine, "build/tools/prototype_leftover.mjs")), true, "inventory never deletes candidates");
  assert.match(report.deletionPolicy, /report-only/);
}

function testCandidateEngineProbe() {
  const candidate = fixture("stale-state-candidate-");
  const channel = fixture("stale-state-channel-");
  const repo = process.cwd();
  for (const relative of ["production/SUPERVISOR_POLICY.json", "build/config/llm_routing.json", "build/schemas/creative_author_policy.schema.json"]) {
    const destination = path.join(candidate, relative);
    fs.mkdirSync(path.dirname(destination), {recursive: true});
    fs.copyFileSync(path.join(repo, relative), destination);
  }
  const candidateHash = "a".repeat(64), oldHash = "b".repeat(64);
  write(candidate, "build/runtime/repair_queue/repair-fixture.json", {
    repairId: "repair-fixture",
    status: "report-invalid",
    engineTreeHash: oldHash,
    failureFingerprint: "failure-fixture",
  });
  write(channel, "build/channel_project.json", {schemaVersion: 1, engineRoot: candidate});
  write(channel, "production/SUPERVISOR_POLICY.json", {schemaVersion: 1, productionMode: "invalid-channel-copy"});
  write(channel, "build/config/llm_routing.json", {creativeAuthorRouteAllowlist: "invalid-channel-copy"});
  write(channel, "production/jobs/repair-pending/job.json", {
    jobId: "repair-pending-fixture",
    state: {status: "blocked-engine-defect-repair-pending", failure: {repairId: "repair-fixture", repairFingerprint: "failure-fixture"}},
  });
  const report = probeSupervisor({channelRoot: channel, candidateEngineRoot: candidate, candidateEngineTreeHash: candidateHash});
  assert.equal(report.candidateEngineRoot, candidate);
  assert.equal(report.candidateEngineTreeHash, candidateHash);
  assert.equal(report.rows.length, 1);
  assert.equal(report.rows[0].claimable, true, "candidate policy permits retry from report-invalid queue using the candidate release hash");
  assert.equal(report.idle.length, 0, "repair-pending job is not falsely reported as idle");
}

function testMutatingSweepRepositoryBoundary() {
  const declared = fixture("stale-state-declared-engine-");
  initGit(declared); putRuntimePolicy(declared);
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "stale-state-outside-repo-"));
  roots.push(outside); initGit(outside); putRuntimePolicy(outside);
  const refused = runStaleStateSweep({root:outside,now});
  assert.equal(refused.ok,false,"a Git repository outside the registered engine/channel roots is refused");
  assert.match(refused.actions[0].reason,/not a registered engine or channel root/);

  const junction = path.join(path.dirname(declared), "engine-junction");
  try {
    fs.symlinkSync(declared,junction,"junction");
    const linked = runStaleStateSweep({root:junction,now});
    assert.equal(linked.ok,false,"junction roots are refused even when Git resolves to a registered repository");
    assert.match(linked.actions[0].reason,/reparse point/);
  } catch (error) {
    if (!/EPERM|EACCES|privilege|not supported/i.test(String(error?.message||error))) throw error;
  } finally { try { fs.rmSync(junction,{recursive:true,force:true}); } catch {} }
}

function testSweepIntegrationPoints() {
  const root = process.cwd();
  const source = relative => fs.readFileSync(path.join(root, relative), "utf8");
  const watcher = source("build/tools/autopilot.mjs");
  const supervisor = source("build/tools/lib/autopilot_supervisor.mjs");
  const sync = source("build/tools/channel_sync.mjs");
  const ship = source("plan/tools/ship_release.sh");
  const retire = source("plan/tools/retire_worktrees.sh");
  const watchStart = watcher.indexOf('phase:"autopilot-watcher-start"');
  assert(watchStart >= 0 && watcher.indexOf("runAutopilotWithPreflight({supervisor", watchStart) > watchStart, "watcher startup sweeps before its first preflight/claim");
  assert(watcher.includes('if(!sweep.ok)throw new Error("stale-state sweep could not complete safely")'), "watcher refuses to proceed after a failed cleanup action");
  assert(watcher.includes('deep:false,pruneOwnedStores:true,phase:"autopilot-watcher-start-quick"'), "watcher runs a pruned quick sweep first");
  assert(watcher.includes('deep:true,pruneOwnedStores:true,timingPhase:"autopilot-watcher-start"'), "watcher runs a timed pruned deep sweep");
  assert(supervisor.indexOf('phase: "autopilot-claim"') < supervisor.indexOf(".find((x) => this.isClaimable"), "every claim pass performs a cheap sweep first");
  assert(supervisor.includes('if (!sweep.ok) throw new Error("stale-state sweep did not complete safely; claim pass refused")'), "claim pass fails closed after cleanup errors");
  assert(sync.indexOf('phase: "channel-sync-before-dirty-check"') < sync.indexOf("const dirtyNonRuntime = checkedStatus"), "channel sync sweeps before its dirty check");
  assert(sync.includes('if (!sweep.ok) throw new Error("stale-state sweep did not complete safely; channel sync refused")'), "channel sync fails closed after cleanup errors");
  assert(sync.includes('deep: false, pruneOwnedStores: true, phase: "channel-sync-before-dirty-check-quick"'), "channel sync runs a pruned quick sweep first");
  assert(sync.includes('deep: true, pruneOwnedStores: true, phase: "channel-sync-before-dirty-check"'), "channel sync runs a pruned deep sweep");
  assert(ship.indexOf("ship-before-autopilot-stop") < ship.indexOf('autopilot.mjs" --stop'), "release cleanup sweeps before stopping the autopilot");
  assert(ship.indexOf("ship-after-autopilot-start") > ship.indexOf("autopilot pid="), "release cleanup sweeps after starting the autopilot");
  assert.match(ship, /rel_head=.*rev-parse HEAD[\s\S]{0,220}if \[ "\$rel_head" = "\$head" \] && \[ -z "\$rel_status" \][\s\S]{0,150}reusing clean release worktree/,
    "release startup reuses the existing checkout only when it already matches HEAD and is clean");
  assert.match(ship, /reusing clean release worktree[\s\S]{0,180}else[\s\S]{0,260}git -C "\$rel" reset -q --hard[\s\S]{0,120}git -C "\$rel" checkout -q --detach "\$head"/,
    "a dirty or mismatched release checkout follows the reset path rather than reusing stale state");
  assert(ship.includes("channel_sync performs the authoritative deep sweep"), "channel sync remains the authoritative deep sweep");
  assert.match(ship, /ship-after-autopilot-stop --quick/, "the post-stop diagnostic stays quick after channel sync's deep sweep");
  assert(retire.includes("ls-files --others --ignored --exclude-standard"),"retirement inventories ignored evidence for archival");
  assert(/--ignored --exclude-standard \| grep -E '\^\\.tmp\//.test(retire),"ignored archival is limited to .tmp evidence, never copied dependencies");
  assert(retire.indexOf("untracked.tar") < retire.indexOf('git -C "$root" worktree remove --force'),"ignored and untracked evidence is archived before worktree removal");
  assert(retire.includes("could not archive ignored and untracked evidence") && retire.includes("evidence archive is missing or empty"),"retirement refuses removal when evidence archival fails");
  assert(retire.includes("resolved worktree is outside the engine .worktrees root"),"retirement verifies resolved path containment before Git removal");
}

function testOwnedSubtreePruning() {
  const root = fixture("stale-state-owned-store-");
  initGit(root);
  putRuntimePolicy(root);
  fs.copyFileSync(path.join(process.cwd(), "build/config/duration_budgets.json"), path.join(root, "build/config/duration_budgets.json"));
  const stores = [
    "build/runtime/checkpoints/run-a",
    "build/runtime/provider_pages",
    "build/runtime/pipeline/EP900/runs/run-a/checks/units",
    "build/runtime/pipeline/EP900/checks_cache",
    "build/runtime/claude_bridge",
    "build/runtime/stage_profiles/EP900/P04",
  ];
  for (const store of stores) write(root, `${store}/evidence.json`, {retained: true});
  const hiddenTemp = write(root, `build/runtime/provider_pages/hidden.${deadPid}.tmp`, "owned by provider page store");
  setOld(hiddenTemp, now, 11 * 60_000);
  const unknownTemp = write(root, `build/runtime/unowned.${deadPid}.tmp`, "ordinary sweep candidate");
  setOld(unknownTemp, now, 11 * 60_000);
  const pruned = runStaleStateSweep({root, now, isProcessAlive: isAlive, deep: true, pruneOwnedStores: true, timingPhase: "autopilot-watcher-start", phase: "fixture-pruned"});
  assert.equal(pruned.ok, true);
  assert.equal(fs.existsSync(unknownTemp), false, "undeclared files remain actionable");
  assert.equal(fs.existsSync(hiddenTemp), true, "declared store descendants are never deleted individually");
  const retained = pruned.actions.filter(row => row.action === "retain-subtree");
  assert.equal(retained.length, 6);
  assert(retained.every(row => row.owner && Number.isSafeInteger(row.entryCount)), "each retained subtree records owner and immediate entry count");
  assert(!pruned.actions.some(row => row.path === "build/runtime/provider_pages/evidence.json"), "store files are not classified individually");
  const timing = fs.readFileSync(path.join(root, "build/runtime/stage_timing/release.jsonl"), "utf8").trim().split(/\r?\n/).map(JSON.parse);
  assert(timing.some(row => row.event === "startup-phase" && row.stage === "STARTUP" && row.step === "autopilot-watcher-start" && Number.isSafeInteger(row.durationMs)), "watcher sweep duration uses the stage timing journal shape");
  const full = runStaleStateSweep({root, now, isProcessAlive: isAlive, deep: true, phase: "fixture-full-maintenance"});
  assert.equal(full.ok, true);
  assert.equal(fs.existsSync(hiddenTemp), false, "the available unpruned pass still inspects descendants");
  assert(!full.actions.some(row => row.action === "retain-subtree"));
}

function benchmarkOwnedSubtreePruning() {
  const root = fixture("stale-state-benchmark-");
  initGit(root);
  putRuntimePolicy(root);
  const stores = ["build/runtime/checkpoints/run-a", "build/runtime/provider_pages"];
  for (const store of stores) fs.mkdirSync(path.join(root, store), {recursive: true});
  for (let index = 0; index < 400; index++) write(root, `build/runtime/actionable/item-${index}.lock`, {pid: process.pid, acquiredAt: now.toISOString()});
  let previous = 0;
  for (const count of [10_000, 50_000, 100_000]) {
    for (let index = previous; index < count; index++) fs.writeFileSync(path.join(root, stores[index % 2], `${String(index).padStart(6, "0")}.json`), "{}\n");
    previous = count;
    const beforeStart = performance.now();
    const before = runStaleStateSweep({root, now, isProcessAlive: () => true, deep: true, phase: `benchmark-unpruned-${count}`});
    const beforeMs = Math.round(performance.now() - beforeStart);
    const afterStart = performance.now();
    const after = runStaleStateSweep({root, now, isProcessAlive: () => true, deep: true, pruneOwnedStores: true, phase: `benchmark-pruned-${count}`});
    const afterMs = Math.round(performance.now() - afterStart);
    assert.equal(before.ok, true);
    assert.equal(after.ok, true);
    assert.equal(after.actions.filter(row => row.action === "retain-subtree").length, 2);
    console.log(`W596 benchmark ${count} store files + 400 actionable rows: before ${beforeMs} ms, after ${afterMs} ms`);
  }
}

try {
  testRegistryAndCleanup();
  testReportOnlyInventory();
  testCandidateEngineProbe();
  testMutatingSweepRepositoryBoundary();
  testSweepIntegrationPoints();
  testOwnedSubtreePruning();
  if (process.env.W596_BENCH === "1") benchmarkOwnedSubtreePruning();
  console.log("test_stale_state: PASS (every registry rule, safe cleanup, evidence retention, report-only inventory, candidate probe)");
} finally {
  for (const root of roots) fs.rmSync(root, {recursive: true, force: true});
}
