import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {AutopilotSupervisor, createNpmPackageLauncher} from "./autopilot_supervisor.mjs";
import {evaluateExactRealEpisodeProof, loadCompletedProductionJobs, readProductionEngineIdentity} from "./production_proof.mjs";
import {validateProfilePackReceipt} from "./profile_pack.mjs";
import {channelPerformanceDecisionContext, CHANNEL_PERFORMANCE_LEDGER} from "./channel_performance_learning.mjs";
import {redactSecretText} from "./secret_redaction.mjs";
import {planStaleReservationRecovery, commitStaleReservationRecovery, STALE_RESERVATION_RECOVERY_COMMAND, planStaleReservationSuccessor, commitStaleReservationSuccessor, STALE_RESERVATION_SUCCESSOR_COMMAND} from "./stale_reservation_recovery.mjs";

export const OPERATOR_REAL_EPISODE = "EP002";
export const OPERATOR_REAL_CHANNEL = "Grocery Verdict";
const MUTATING_OPERATOR_COMMANDS = ["run-once", "refresh-cursor"];

const stable = value => Array.isArray(value) ? value.map(stable) : value && typeof value === "object"
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value;
const digest = value => crypto.createHash("sha256").update(JSON.stringify(stable(value))).digest("hex");
const readJson = file => JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
const maybeJson = file => { try { return fs.existsSync(file) ? readJson(file) : null; } catch { return null; } };
const safeRelativePath = value => {
  const relative = String(value || "").trim().replaceAll("\\", "/");
  if (!relative || path.isAbsolute(relative) || relative.split("/").includes("..")) return null;
  return relative;
};

function infrastructureOnlyJobNamespace(dir) {
  if (fs.existsSync(path.join(dir, "job.json"))) return false;
  try {
    const children = fs.readdirSync(dir, {withFileTypes: true});
    return children.length === 1 && children[0].isDirectory() && children[0].name === ".supervisor-lease";
  } catch {
    return false;
  }
}

function unreadableJobRows(root, policy, represented) {
  const roots = [
    ["inbox", policy?.intakeRoot || "production/inbox"],
    ["active", policy?.activeRoot || "production/jobs"],
    ["completed", policy?.completedRoot || "production/completed"],
  ];
  const rows = [];
  for (const [location, relative] of roots) {
    const dir = path.join(root, relative);
    if (!fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir, {withFileTypes: true}).filter(item => item.isDirectory() && !item.name.startsWith(".")).sort((a, b) => a.name.localeCompare(b.name))) {
      const absolute = path.join(dir, entry.name);
      if (represented.has(path.resolve(absolute))) continue;
      // The active jobs root also carries repo-owned engineering/supervisor lease namespaces.
      // They deliberately have no job.json and are ignored by AutopilotSupervisor job discovery;
      // the operator read model must apply the same boundary rather than presenting infrastructure
      // as a malformed/unfinished production job that could later be selected by a guarded action.
      if (location === "active" && infrastructureOnlyJobNamespace(absolute)) continue;
      rows.push({
        location,
        jobId: entry.name,
        episode: null,
        channel: null,
        status: "unreadable",
        lastProgressStage: null,
        failure: {classification: "job-record-unreadable", stage: null},
        retries: {},
        lease: {state: null, active: false, owner: null},
        completion: null,
        productionProof: null,
      });
    }
  }
  return rows;
}

function safeJob(row) {
  const state = row.job?.state || {}, failure = state.failure || {};
  return {
    location: row.location,
    jobId: row.job?.jobId || null,
    episode: row.job?.episode || null,
    channel: row.job?.channel || null,
    status: state.status || null,
    lastProgressStage: state.lastProgressStage || null,
    failure: failure.classification ? {classification: failure.classification, stage: failure.stage || null} : null,
    retries: state.counters ? Object.fromEntries(Object.entries(state.counters).map(([stage, value]) => [stage, {retries: Number(value?.retries || 0), noProgress: Number(value?.noProgress || 0)}])) : {},
    lease: {
      state: row.lease?.state || null,
      active: row.lease?.active === true,
      owner: row.leaseOwner ? {instanceId: row.leaseOwner.instanceId || null, pid: row.leaseOwner.pid || null, heartbeatAt: row.leaseOwner.heartbeatAt || null} : null,
    },
    completion: state.completion ? {completedAt: state.completion.completedAt || null, finalMp4: safeRelativePath(state.completion.finalMp4), finalMp4Sha256: state.completion.finalMp4Sha256 || null} : null,
    productionProof: state.productionProof ? {evidenceClass: state.productionProof.evidenceClass || null, contextId: state.productionProof.context?.contextId || null, engineFingerprint: state.productionProof.engine?.universalFilesSha256 || null, sealSha256: state.productionProof.sealSha256 || null} : null,
  };
}

export function evaluateOperatorRealAcceptance({root = process.cwd()} = {}) {
  const currentEngine = readProductionEngineIdentity(root), completedJobs = loadCompletedProductionJobs(root);
  const proof = evaluateExactRealEpisodeProof(completedJobs, currentEngine, {episode: OPERATOR_REAL_EPISODE, channelName: OPERATOR_REAL_CHANNEL});
  const selectedJobs = proof.ok && proof.passed?.jobId ? completedJobs.filter(job => job?.jobId === proof.passed.jobId && String(job?.episode || "").toUpperCase() === OPERATOR_REAL_EPISODE) : [];
  const proofSealSha256 = selectedJobs.length === 1 && /^[a-f0-9]{64}$/i.test(String(selectedJobs[0]?.state?.productionProof?.sealSha256 || ""))
    ? String(selectedJobs[0].state.productionProof.sealSha256).toLowerCase() : null;
  const proofBound = proof.ok && proofSealSha256 !== null;
  const failures = proofBound ? [] : proof.ok
    ? ["completed Grocery Verdict EP002 proof is not uniquely bound to its production proof seal"]
    : proof.checked.length
      ? proof.checked.flatMap(row => row.errors.map(error => `${row.jobId || OPERATOR_REAL_EPISODE}: ${error}`))
      : [`no valid completed ${OPERATOR_REAL_CHANNEL} ${OPERATOR_REAL_EPISODE} proof exists on the exact current protected engine`];
  return {
    schemaVersion: 1,
    status: proofBound ? "GROCERY_EP002_EXACT_ENGINE_ELIGIBLE" : "NOT_YET_PROVEN",
    eligible: proofBound,
    episode: OPERATOR_REAL_EPISODE,
    channel: OPERATOR_REAL_CHANNEL,
    currentEngine: currentEngine ? {manifestAligned: currentEngine.manifestAligned === true, manifestCommit: currentEngine.manifestCommit || null, fingerprint: currentEngine.universalFilesSha256 || null} : null,
    checked: proof.checked,
    passed: proof.passed ? {...proof.passed, proofSealSha256} : null,
    failures,
    truthBoundary: "Operator mutation eligibility is bound only to completed Grocery Verdict EP002 prospective proof, including its exact production-proof seal, on the exact current protected engine. Synthetic portability qualification and other real channels never satisfy this activation gate.",
  };
}

export function projectOperatorState({root = process.cwd(), now = () => new Date().toISOString(), realAcceptanceEvaluator = evaluateOperatorRealAcceptance} = {}) {
  const supervisor = new AutopilotSupervisor({root, executor: {}, reasoningAdapter: {}, instanceId: "operator-read-model"});
  const inspection = supervisor.inspectJobs({includeCompleted: true});
  const represented = new Set(inspection.jobs.map(row => path.resolve(row.jobDir)));
  const projectedJobs = [...inspection.jobs.map(safeJob), ...unreadableJobRows(root, inspection.policy, represented)]
    .sort((a, b) => a.location.localeCompare(b.location) || String(a.jobId || "").localeCompare(String(b.jobId || "")));
  const cursor = maybeJson(path.join(root, "build/episode_cursor.json"));
  const journal = maybeJson(path.join(root, "build/stage_journal.json"));
  const profile = maybeJson(path.join(root, "build/intelligence/channel_profile.json"));
  const profileReceiptCheck = validateProfilePackReceipt(root);
  const realAcceptance = realAcceptanceEvaluator({root});
  let performance = null;
  if (profileReceiptCheck.ok && fs.existsSync(path.join(root, ...CHANNEL_PERFORMANCE_LEDGER.split("/")))) {
    try { performance = channelPerformanceDecisionContext({root, channelId: profileReceiptCheck.receipt.channelId}); }
    catch (error) { performance = {status: "INVALID", errorClass: "performance-ledger-invalid", detail: error.message}; }
  }
  const snapshot = {
    schemaVersion: 1,
    kind: "operator-durable-state-projection",
    truthBoundary: "Read-only projection of canonical durable authorities; this snapshot owns no production state and cannot mark work complete.",
    generatedAt: now(),
    workspace: path.basename(path.resolve(root)),
    policy: {
      productionMode: inspection.policy?.productionMode || null,
      autoAdvance: inspection.policy?.autoAdvance === true,
      concurrency: inspection.policy?.concurrency ?? null,
      retryLimit: inspection.policy?.retryLimit ?? null,
      noProgressLimit: inspection.policy?.noProgressLimit ?? null,
    },
    jobs: projectedJobs,
    cursor: cursor ? {episode: cursor.episode || null, stage: cursor.stage || null, recovery: cursor.recovery ? {firstRequired: cursor.recovery.firstRequired || null, engineGateReady: cursor.recovery.engineGateReady === true} : null, nextAction: cursor.nextAction || null} : null,
    journal: journal ? {episode: journal.episode || null, activeRuns: Object.keys(journal.active || {}).length, lastCompleted: journal.lastCompleted ? {runId: journal.lastCompleted.runId || null, stage: journal.lastCompleted.stage || null, status: journal.lastCompleted.status || null, episode: journal.lastCompleted.episode || null, updatedAt: journal.lastCompleted.updatedAt || null} : null} : null,
    channel: {
      profilePack: profileReceiptCheck.ok ? {valid: true, channelId: profileReceiptCheck.receipt.channelId, packId: profileReceiptCheck.receipt.packId, packSha256: profileReceiptCheck.receipt.packSha256, realCanaryProof: false} : {valid: false, errors: profileReceiptCheck.errors},
      intelligence: profile ? {nicheId: profile.niche_id || null, domainStrategy: profile.domain_strategy || null, formatId: profile.format_id || null, language: profile.audience?.language || null, region: profile.audience?.region || null} : null,
      performance,
    },
    realProductionAcceptance: {status: realAcceptance.status, eligible: realAcceptance.eligible === true, episode: realAcceptance.episode || OPERATOR_REAL_EPISODE, channel: realAcceptance.channel || OPERATOR_REAL_CHANNEL, currentEngine: realAcceptance.currentEngine || null, passed: realAcceptance.passed || null, failures: realAcceptance.failures || []},
  };
  // generatedAt is display metadata, not durable authority. Excluding it keeps the optimistic
  // concurrency token stable while the underlying canonical files are unchanged.
  const snapshotSha256 = digest({...snapshot, generatedAt: null});
  return {...snapshot, snapshotSha256};
}

function unfinished(snapshot) {
  return snapshot.jobs.filter(job => job.location !== "completed" && job.status !== "completed");
}

export function planOperatorCommand({root = process.cwd(), request, realAcceptanceEvaluator = evaluateOperatorRealAcceptance} = {}) {
  if (!request || request.schemaVersion !== 1 || (!MUTATING_OPERATOR_COMMANDS.includes(request.command) && request.command !== STALE_RESERVATION_RECOVERY_COMMAND && request.command !== STALE_RESERVATION_SUCCESSOR_COMMAND)) throw new Error("operator command must be schemaVersion=1 and command run-once|refresh-cursor|recover-stale-reservation|recover-stale-reservation-successor");
  if (request.command === STALE_RESERVATION_RECOVERY_COMMAND) return planStaleReservationRecovery({root, request});
  if (request.command === STALE_RESERVATION_SUCCESSOR_COMMAND) return planStaleReservationSuccessor({root, request});
  const snapshot = projectOperatorState({root, realAcceptanceEvaluator});
  if (!/^[a-f0-9]{64}$/i.test(String(request.expectedSnapshotSha256 || "")) || request.expectedSnapshotSha256 !== snapshot.snapshotSha256) throw new Error("operator command refused because the durable-state snapshot is stale or unbound");
  if (snapshot.realProductionAcceptance.eligible !== true) throw new Error(`operator mutating commands remain disabled until ${OPERATOR_REAL_CHANNEL} ${OPERATOR_REAL_EPISODE} is proven on the exact current protected engine`);
  const candidates = unfinished(snapshot);
  if (candidates.length !== 1) throw new Error(`operator command requires exactly one unfinished canonical job; found ${candidates.length}`);
  const selected = candidates[0];
  if (request.jobId && request.jobId !== selected.jobId) throw new Error("operator command jobId does not match the sole unfinished canonical job");
  if (request.episode && String(request.episode).toUpperCase() !== String(selected.episode || "").toUpperCase()) throw new Error("operator command episode does not match the sole unfinished canonical job");
  const invocation = request.command === "run-once"
    ? {packageScript: "autopilot", argv: ["--once"]}
    : {packageScript: "cursor:refresh", argv: [selected.episode]};
  return {
    schemaVersion: 1,
    kind: "guarded-operator-command-plan",
    command: request.command,
    jobId: selected.jobId,
    episode: selected.episode,
    snapshotSha256: snapshot.snapshotSha256,
    invocation,
    truthBoundary: "Execution delegates to an existing canonical package route; this API never writes job/cursor/gate/proof state directly.",
  };
}

export function executeOperatorCommand({root = process.cwd(), request, realAcceptanceEvaluator = evaluateOperatorRealAcceptance, launcher = null} = {}) {
  if (request?.command === STALE_RESERVATION_RECOVERY_COMMAND) {
    const result = commitStaleReservationRecovery({root, request});
    return {...result, execution: {status: 0, ok: true, stdout: "", stderr: ""}};
  }
  if (request?.command === STALE_RESERVATION_SUCCESSOR_COMMAND) {
    const result = commitStaleReservationSuccessor({root, request});
    return {...result, execution: {status: 0, ok: true, stdout: "", stderr: ""}};
  }
  const plan = planOperatorCommand({root, request, realAcceptanceEvaluator});
  const runner = launcher || createNpmPackageLauncher({root, stdio: "pipe"});
  const result = runner.run({packageScript: plan.invocation.packageScript, argv: plan.invocation.argv});
  const safe = value => redactSecretText(String(value || "")).slice(0, 4000);
  return {...plan, execution: {status: result.status, ok: result.status === 0, stdout: safe(result.stdout), stderr: safe(result.stderr)}};
}
