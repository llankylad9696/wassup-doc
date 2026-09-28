import fs from "node:fs";
import path from "node:path";
import {HISTORY_SOURCING_INVALIDATION, validateHistorySourcingInvalidationReceipt} from "./history_sourcing_invalidation.mjs";
import {recordHistorySourcingInvalidation} from "./stage_journal.mjs";

const readJson = file => JSON.parse(fs.readFileSync(file, "utf8"));
const slash = value => String(value).replaceAll("\\", "/");
const TERMINAL_JOB_STATUSES = new Set(["closed", "complete", "completed", "delivered", "cancelled", "canceled", "aborted", "terminal"]);

function receiptFileForReference(root, reference, episode = null) {
  const base = path.resolve(root), value = String(reference || "").trim();
  if (!value) throw new Error("an invalidation receipt path is required");
  if (value !== "latest") return path.resolve(base, value);
  const normalizedEpisode = String(episode || "").trim().toUpperCase();
  if (!/^EP\d{3,4}$/.test(normalizedEpisode)) throw new Error("--episode EP### is required when --requeue-from-receipt latest is used");
  const episodeDirectory = path.join(base, "build", "runtime", "history_sourcing_invalidations", normalizedEpisode);
  if (!fs.existsSync(episodeDirectory) || fs.lstatSync(episodeDirectory).isSymbolicLink()) throw new Error("no safe invalidation receipt directory exists for " + normalizedEpisode);
  const candidates = [];
  for (const entry of fs.readdirSync(episodeDirectory, {withFileTypes: true})) {
    if (entry.isSymbolicLink() || !entry.isDirectory()) continue;
    const receiptFile = path.join(episodeDirectory, entry.name, "receipt.json");
    if (!fs.existsSync(receiptFile) || !validateHistorySourcingInvalidationReceipt(base, receiptFile)) continue;
    const receipt = readJson(receiptFile);
    if (receipt.episode === normalizedEpisode) candidates.push({receiptFile, receipt});
  }
  candidates.sort((a, b) => String(b.receipt.recordedAt).localeCompare(String(a.receipt.recordedAt)) || String(b.receipt.invalidationId).localeCompare(String(a.receipt.invalidationId)));
  if (!candidates.length) throw new Error("no valid S12-S15 invalidation receipt exists for " + normalizedEpisode);
  return candidates[0].receiptFile;
}

function assertNoActiveSourcingOwner(root, episode) {
  const journalFile = path.join(root, "build", "stage_journal.json");
  if (!fs.existsSync(journalFile)) throw new Error("stage journal is missing; active ownership cannot be checked");
  let journal;
  try { journal = readJson(journalFile); } catch { throw new Error("stage journal is unreadable; active ownership cannot be checked"); }
  const mapFile = path.join(root, "production", "EXECUTION_MAP.json");
  let map;
  try { map = readJson(mapFile); } catch { throw new Error("execution map is unreadable; active ownership cannot be checked"); }
  const stageNames = new Set(HISTORY_SOURCING_INVALIDATION.stages.flatMap(id => {
    const stage = map.stages?.find(row => row.id === id);
    return [stage?.id, stage?.name, stage?.stageRunnerName].filter(Boolean).map(String);
  }));
  const ownRunId = String(process.env.STAGE_RUN_ID || "");
  for (const [runId, active] of Object.entries(journal.active || {})) {
    if (runId === ownRunId) continue;
    const stage = String(active.stage || "");
    const sameEpisode = String(active.episode || "").toUpperCase() === episode;
    const unscopedSupervisor = stage === "production-autopilot" && !active.episode;
    if ((sameEpisode || unscopedSupervisor) && (stage === "production-autopilot" || stageNames.has(stage)))
      throw new Error("active " + stage + " owner prevents S12-S15 requeue; stop it cleanly and retry");
  }
}

function findReceiptJob(root, receipt) {
  const jobsRoot = path.join(root, "production", "jobs");
  if (!fs.existsSync(jobsRoot) || fs.lstatSync(jobsRoot).isSymbolicLink()) return null;
  const matches = [];
  for (const entry of fs.readdirSync(jobsRoot, {withFileTypes: true})) {
    if (entry.isSymbolicLink()) throw new Error("symbolic job directories are unsupported");
    if (!entry.isDirectory()) continue;
    const file = path.join(jobsRoot, entry.name, "job.json");
    if (!fs.existsSync(file)) continue;
    let job;
    try { job = readJson(file); } catch { throw new Error("unreadable job manifest: " + slash(path.relative(root, file))); }
    if (String(job.episode || "").toUpperCase() === receipt.episode && String(job.jobId || "") === String(receipt.jobId || ""))
      matches.push({job, directory: path.dirname(file)});
  }
  return matches.length === 1 ? matches[0] : null;
}

export async function requeueHistorySourcingFromReceipt({root = process.cwd(), receiptReference, episode = null, expectedReceiptSha256 = null, now = () => Date.now()} = {}) {
  const base = path.resolve(root), receiptFile = receiptFileForReference(base, receiptReference, episode);
  if (!validateHistorySourcingInvalidationReceipt(base, receiptFile)) throw new Error("S12-S15 invalidation receipt is invalid or its archive no longer matches");
  const receipt = readJson(receiptFile);
  if (episode && String(episode).trim().toUpperCase() !== receipt.episode)
    return {status: "not-requeued", reason: "episode-mismatch", receiptEpisode: receipt.episode, requestedEpisode: String(episode).trim().toUpperCase(), receiptPath: slash(path.relative(base, receiptFile)), receiptSha256: receipt.receiptSha256};
  if (expectedReceiptSha256 && expectedReceiptSha256 !== receipt.receiptSha256)
    throw new Error("invalidation receipt SHA changed before requeue");

  assertNoActiveSourcingOwner(base, receipt.episode);
  const found = findReceiptJob(base, receipt);
  if (!found) return {status: "not-requeued", reason: "active-job-identity-mismatch", episode: receipt.episode, jobId: receipt.jobId, receiptPath: slash(path.relative(base, receiptFile)), receiptSha256: receipt.receiptSha256};

  const {job, directory} = found, state = job.state || {};
  if (TERMINAL_JOB_STATUSES.has(String(state.status || "").toLowerCase()))
    return {status: "not-requeued", reason: "job-is-terminal", episode: receipt.episode, jobId: receipt.jobId, receiptPath: slash(path.relative(base, receiptFile)), receiptSha256: receipt.receiptSha256};

  const receiptPath = slash(path.relative(base, receiptFile));
  const history = Array.isArray(state.transitionHistory) ? state.transitionHistory : [];
  const failure = state.failure || job.failure || {};
  const failureStage = String(failure.stage || "").toUpperCase();
  const invalidatedStages = receipt.invalidatedStages.filter(stage => HISTORY_SOURCING_INVALIDATION.stages.includes(stage));
  const previousRequeue = [...history].reverse().find(row => row?.type === "sourcing-invalidation-requeue" && row.receiptPath === receiptPath && row.receiptSha256 === receipt.receiptSha256);
  recordHistorySourcingInvalidation(base, {
    episode: receipt.episode,
    jobId: receipt.jobId,
    receiptPath,
    receiptSha256: receipt.receiptSha256,
    recordedAt: receipt.recordedAt,
    invalidatedStages,
  });
  if (!invalidatedStages.includes(failureStage)) {
    if (previousRequeue) return {status: "already-requeued", episode: receipt.episode, jobId: receipt.jobId, receiptPath, receiptSha256: receipt.receiptSha256};
    return {status: "not-requeued", reason: "failure-stage-outside-invalidated-range", episode: receipt.episode, jobId: receipt.jobId, failureStage: failureStage || null, receiptPath, receiptSha256: receipt.receiptSha256};
  }
  if (previousRequeue) {
    const currentFailureAt = Date.parse(failure.recordedAt || failure.failedAt || ""), previousRequeueAt = Date.parse(previousRequeue.recordedAt || "");
    if (!Number.isFinite(currentFailureAt) || !Number.isFinite(previousRequeueAt) || currentFailureAt <= previousRequeueAt)
      return {status: "already-requeued", episode: receipt.episode, jobId: receipt.jobId, receiptPath, receiptSha256: receipt.receiptSha256};
  }

  const recordedAt = new Date(now()).toISOString();
  const transition = {
    type: "sourcing-invalidation-requeue",
    fromStatus: state.status || null,
    toStatus: "ready",
    status: "ready",
    reason: "sourcing-invalidation",
    episode: receipt.episode,
    stage: failureStage,
    receiptPath,
    receiptSha256: receipt.receiptSha256,
    recordedAt,
  };
  const failureHistory = Array.isArray(state.failureHistory) ? state.failureHistory : [];
  const patch = {
    status: "ready",
    failure: null,
    failureDisposition: null,
    failureHistory: failure?.stage ? [...failureHistory, {...failure, preservedAt: recordedAt, preservedBy: "sourcing-invalidation", receiptSha256: receipt.receiptSha256}].slice(-100) : failureHistory,
    transitionHistory: [...history, transition].slice(-100),
  };
  if (job.failure?.stage && invalidatedStages.includes(String(job.failure.stage).toUpperCase())) job.failure = null;
  const {AutopilotSupervisor} = await import("./autopilot_supervisor.mjs");
  const supervisor = new AutopilotSupervisor({root: base, executor: null, reasoningAdapter: null, now});
  supervisor.persist(directory, job, patch);
  return {status: "requeued", episode: receipt.episode, jobId: receipt.jobId, stage: failureStage, fromStatus: transition.fromStatus, toStatus: "ready", reason: transition.reason, receiptPath, receiptSha256: receipt.receiptSha256};
}
