import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {AutopilotSupervisor, readTerminalRepairAuthority} from "./autopilot_supervisor.mjs";
import {PRODUCTION_RECOVERY_CAPABILITY, requireActiveBuildDelegation} from "./build_delegation.mjs";
import {publishProductionJob} from "./production_job_submission.mjs";
import {prepareEpisodeIntake} from "./episode_intake.mjs";
import {validateProfilePackReceipt} from "./profile_pack.mjs";

// This is a deliberately narrow control-plane operation. It quarantines one proven stale
// reservation and its blocked job; it never publishes or claims a replacement job.
export const STALE_RESERVATION_RECOVERY_SCHEMA_VERSION = 1;
export const STALE_RESERVATION_RECOVERY_COMMAND = "recover-stale-reservation";
// Successor handoff is intentionally job-scoped.  It is not a generic unlock or resubmission
// route; this exact target is the only Build-1 recovery currently authorised by Astra.
export const STALE_RESERVATION_SUCCESSOR_COMMAND = "recover-stale-reservation-successor";
const EP002_SUCCESSOR_JOB_ID = ["grocery", "ep002", "build1", "20260914"].join("-");
// Astra-authorized one-time bridge for the already-published EP002 handoff.  These values are
// deliberately immutable: a cross-head replay is not a general ancestor search or a second
// recovery route.  The receipt/archive directory tokens are the sealed identity digests; the
// receiptDigest/fileSha256 values additionally pin their bytes.
const EP002_CROSS_HEAD_HANDOFF_HEAD = "bbde6394b7153b41ff1c16166e190401cd334a96";
const EP002_CROSS_HEAD_RECEIPT_TOKEN = "45ac1987d12c8ab4d98ed8c341894adff7e2062377941e63095e3411035f303d";
const EP002_CROSS_HEAD_ARCHIVE_TOKEN = "47ca6d72ff5ad67513e0e7f83f0d39512e722fd87db5e6c9df6bf9ba6fc97b3a";
const EP002_CROSS_HEAD_RECEIPT_FILE_SHA256 = "6358ed6760deb5f5646e4549f3187165a9fff6388dbe1d6c146f181aaa86df7a";
const EP002_CROSS_HEAD_RECEIPT_DIGEST = "4c262888045b0f87180d36f36c1b1a32bcc3ca5d4bf4ab46097d5878d0333a10";
const EP002_CROSS_HEAD_PREDECESSOR_RECEIPT_DIGEST = "2c6a7773d946b2d54356eafe73617eb4b3ccff4843435b624adf68d42ecf9db6";
const EP002_CROSS_HEAD_PLAN_DIGEST = "fb9f3126b1e1ddd06bcd9a32feda5e4f37f1dcad5632e61228a6f89164fce072";
const EP002_CROSS_HEAD_RECORD_DIGEST = "9a54ab7a80d9f8eaed7943182496802415f248931da4b8b761bb5445594086de";
const EP002_CROSS_HEAD_SCRIPT_SHA256 = "7b2166f33e878cdcd142a4f794b4082db0320b324c99d4d160fd531754c7044a";
const EP002_CROSS_HEAD_AUDIO_SHA256 = "78a03e4fb828bbef1487d16fb9b7f3e32ea5d127a817b0a4504cb0ba39d59b43";
const EP002_CROSS_HEAD_BINDING_SHA256 = "8e2a93925ebe751f08530444c35ae02d949137617f73d095b284481816072051";
const SHA256_RE = /^[a-f0-9]{64}$/i;
const COMMIT_RE = /^[a-f0-9]{40}$/i;
const EPISODE_RE = /^EP\d{3,}$/i;
const JOB_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{2,120}$/;
const stable = value => Array.isArray(value) ? value.map(stable) : value && typeof value === "object"
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value;
const digest = value => crypto.createHash("sha256").update(typeof value === "string" ? value : JSON.stringify(stable(value))).digest("hex");
const bytesSha256 = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const readJson = file => JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
const canonicalJson = value => `${JSON.stringify(value, null, 2)}\n`;
const safeRel = (root, file) => path.relative(root, file).replaceAll("\\", "/");
const fail = message => { throw new Error(message); };

function atomicWriteNew(file, bytes) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  let fd;
  try {
    // O_EXCL on the final path is intentional: two concurrent callers can never replace a
    // previously sealed receipt, even on platforms where rename() replaces an existing file.
    fd = fs.openSync(file, "wx");
    fs.writeFileSync(fd, bytes);
    fs.fsyncSync(fd);
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch {}
    }
  }
}

function currentHead(root) {
  const result = spawnSync("git", ["rev-parse", "HEAD"], {cwd: root, encoding: "utf8", windowsHide: true, shell: false});
  if (result.status !== 0) fail("stale reservation recovery could not resolve the current exact git HEAD");
  const head = String(result.stdout || "").trim().toLowerCase();
  if (!COMMIT_RE.test(head)) fail("stale reservation recovery resolved an invalid git HEAD");
  return head;
}

function isExactProtectedDescendant(root, priorHead, current, resolver = null) {
  if (typeof resolver === "function") return resolver(root, priorHead, current) === true;
  const result = spawnSync("git", ["merge-base", "--is-ancestor", priorHead, current], {cwd: root, encoding: "utf8", windowsHide: true, shell: false});
  return result.status === 0;
}

function policyFor(root) {
  const file = path.join(root, "production", "SUPERVISOR_POLICY.json");
  if (!fs.existsSync(file)) fail("stale reservation recovery requires the canonical supervisor policy");
  let policy;
  try { policy = readJson(file); } catch { fail("stale reservation recovery supervisor policy is malformed"); }
  const timeout = Number(policy?.leaseTimeoutSeconds);
  if (!Number.isFinite(timeout) || timeout <= 0) fail("stale reservation recovery requires a positive lease timeout");
  return {policy, policySha256: bytesSha256(file)};
}

function assertInside(root, file, label) {
  const resolvedRoot = path.resolve(root), resolved = path.resolve(file);
  if (resolved === resolvedRoot || !resolved.startsWith(`${resolvedRoot}${path.sep}`)) fail(`${label} escapes the workspace`);
  return resolved;
}

function defaultAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; }
  catch (error) { return error?.code !== "ESRCH"; }
}

function authorityCheck({root, head, actor, authorityResolver, delegationResolver, episode}) {
  let delegation;
  try { delegation = delegationResolver(root, actor, {capability: PRODUCTION_RECOVERY_CAPABILITY, episode}); }
  catch (error) { fail(error.message); }
  if (!delegation || delegation.status !== "active" || !Array.isArray(delegation.capabilities) ||
      !delegation.capabilities.map(value => String(value).toLowerCase()).includes(PRODUCTION_RECOVERY_CAPABILITY))
    fail("stale reservation recovery requires an active delegated production-recovery capability");
  let authority;
  try { authority = authorityResolver(root, {gitHead: head}); }
  catch (error) { fail(`stale reservation recovery gate authority could not be read: ${error.message}`); }
  if (!authority?.ok || String(authority.head || "").toLowerCase() !== head || String(authority.commit || "").toLowerCase() !== head)
    fail("stale reservation recovery requires an exact-head protected gate authority");
  if (!Array.isArray(authority.recoveryCapabilities) || !authority.recoveryCapabilities.includes(PRODUCTION_RECOVERY_CAPABILITY))
    fail("stale reservation recovery requires a commit-bound production-recovery capability snapshot");
  if (authority.delegationId && authority.delegationId !== delegation.delegationId)
    fail("stale reservation recovery delegation does not match the current protected gate authority");
  return {delegation, authority};
}

function requestIdentity(request, head) {
  return {
    schemaVersion: STALE_RESERVATION_RECOVERY_SCHEMA_VERSION,
    command: STALE_RESERVATION_RECOVERY_COMMAND,
    head,
    episode: String(request.episode).toUpperCase(),
    jobId: String(request.jobId),
    expectedJobSha256: String(request.expectedJobSha256).toLowerCase(),
    expectedReservationSha256: String(request.expectedReservationSha256).toLowerCase(),
    expectedLeaseSha256: String(request.expectedLeaseSha256).toLowerCase(),
  };
}

function validateRequest(request) {
  if (!request || request.schemaVersion !== STALE_RESERVATION_RECOVERY_SCHEMA_VERSION || request.command !== STALE_RESERVATION_RECOVERY_COMMAND)
    fail(`stale reservation recovery requires schemaVersion=${STALE_RESERVATION_RECOVERY_SCHEMA_VERSION} command=${STALE_RESERVATION_RECOVERY_COMMAND}`);
  if (!COMMIT_RE.test(String(request.expectedHead || ""))) fail("stale reservation recovery requires a full expectedHead");
  if (!EPISODE_RE.test(String(request.episode || ""))) fail("stale reservation recovery requires one explicit episode identity");
  if (!JOB_ID_RE.test(String(request.jobId || ""))) fail("stale reservation recovery requires one explicit job identity");
  for (const field of ["expectedJobSha256", "expectedReservationSha256", "expectedLeaseSha256"])
    if (!SHA256_RE.test(String(request[field] || ""))) fail(`stale reservation recovery requires a full ${field}`);
}

function receiptPaths(root, identity) {
  const token = digest(identity);
  const operationRoot = path.join(root, "production", "recovery", "stale-reservations", token);
  return {
    token,
    operationRoot,
    receipt: path.join(operationRoot, "recovery-receipt.json"),
    jobArchive: path.join(operationRoot, "job"),
    reservationArchive: path.join(operationRoot, "reservation"),
  };
}

function readReplayReceipt(file, identity) {
  if (!fs.existsSync(file)) return null;
  let receipt;
  try { receipt = readJson(file); } catch { fail("stale reservation recovery receipt is malformed"); }
  if (receipt?.schemaVersion !== STALE_RESERVATION_RECOVERY_SCHEMA_VERSION || receipt.command !== STALE_RESERVATION_RECOVERY_COMMAND ||
      digest(receipt.identity) !== digest(identity) || !SHA256_RE.test(String(receipt.receiptDigest || "")))
    fail("stale reservation recovery receipt does not match the requested exact identity");
  const copy = {...receipt}; delete copy.receiptDigest;
  if (digest(copy) !== receipt.receiptDigest) fail("stale reservation recovery receipt integrity check failed");
  return receipt;
}

function validateArchiveSet({root, identity, paths, receipt, requireComplete = false, allowLiveJob = false}) {
  const liveJob = path.join(root, "production", "jobs", identity.jobId);
  const liveReservation = path.join(root, "production", "reservations", identity.episode);
  const jobArchiveFile = path.join(paths.jobArchive, "job.json");
  const reservationArchiveFile = path.join(paths.reservationArchive, "reservation.json");
  const ownerArchiveFile = path.join(paths.jobArchive, ".supervisor-lease", "owner.json");
  const jobArchived = fs.existsSync(paths.jobArchive), reservationArchived = fs.existsSync(paths.reservationArchive);
  if (requireComplete && (!jobArchived || !reservationArchived)) fail("stale reservation recovery receipt is incomplete");
  if (jobArchived && fs.existsSync(liveJob) && !allowLiveJob) fail("stale reservation recovery refuses a recreated live job target");
  if (reservationArchived && fs.existsSync(liveReservation)) fail("stale reservation recovery refuses a recreated live reservation target");
  if (jobArchived) {
    if (!fs.existsSync(jobArchiveFile) || bytesSha256(jobArchiveFile) !== receipt.original?.job?.sha256 ||
        !fs.existsSync(ownerArchiveFile) || bytesSha256(ownerArchiveFile) !== receipt.original?.lease?.sha256)
      fail("stale reservation recovery archived job or lease bytes do not match the immutable receipt");
    let archivedJob, archivedOwner;
    try { archivedJob = readJson(jobArchiveFile); archivedOwner = readJson(ownerArchiveFile); } catch { fail("stale reservation recovery archived job or lease is malformed"); }
    if (archivedJob.jobId !== identity.jobId || String(archivedJob.episode || "").toUpperCase() !== identity.episode ||
        digest(archivedJob.state?.productionProof || null) !== digest(receipt.original?.job?.proof || null))
      fail("stale reservation recovery archived job identity or proof differs from the immutable receipt");
    if (archivedOwner.instanceId !== receipt.original?.lease?.instanceId || Number(archivedOwner.pid) !== Number(receipt.original?.lease?.pid) ||
        archivedOwner.leaseId !== receipt.original?.lease?.leaseId || archivedOwner.hostBootId !== receipt.original?.lease?.hostBootId)
      fail("stale reservation recovery archived lease fence differs from the immutable receipt");
  }
  if (reservationArchived) {
    if (!fs.existsSync(reservationArchiveFile) || bytesSha256(reservationArchiveFile) !== receipt.original?.reservation?.sha256)
      fail("stale reservation recovery archived reservation bytes do not match the immutable receipt");
    let archivedReservation;
    try { archivedReservation = readJson(reservationArchiveFile); } catch { fail("stale reservation recovery archived reservation is malformed"); }
    if (archivedReservation.episode !== identity.episode || archivedReservation.jobId !== identity.jobId)
      fail("stale reservation recovery archived reservation identity differs from the immutable receipt");
  }
  return {job: jobArchived, reservation: reservationArchived};
}

function sourceState({root, identity, isProcessAlive, now, policy, allowedStatuses = ["blocked-infrastructure"], allowMixedRepair = false}) {
  const jobDir = assertInside(root, path.join(root, "production", "jobs", identity.jobId), "job directory");
  const jobFile = assertInside(root, path.join(jobDir, "job.json"), "job manifest");
  const reservationDir = assertInside(root, path.join(root, "production", "reservations", identity.episode), "reservation directory");
  const reservationFile = assertInside(root, path.join(reservationDir, "reservation.json"), "reservation manifest");
  const ownerFile = assertInside(root, path.join(jobDir, ".supervisor-lease", "owner.json"), "lease owner");
  for (const [file, label] of [[jobFile, "job manifest"], [reservationFile, "reservation manifest"], [ownerFile, "lease owner"]])
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) fail(`stale reservation recovery ${label} is missing`);
  if (bytesSha256(jobFile) !== identity.expectedJobSha256) fail("stale reservation recovery job digest does not match expectedJobSha256");
  if (bytesSha256(reservationFile) !== identity.expectedReservationSha256) fail("stale reservation recovery reservation digest does not match expectedReservationSha256");
  if (bytesSha256(ownerFile) !== identity.expectedLeaseSha256) fail("stale reservation recovery lease digest does not match expectedLeaseSha256");
  let job, reservation, owner;
  try { job = readJson(jobFile); reservation = readJson(reservationFile); owner = readJson(ownerFile); }
  catch { fail("stale reservation recovery source state contains malformed JSON"); }
  if (job.jobId !== identity.jobId || String(job.episode || "").toUpperCase() !== identity.episode)
    fail("stale reservation recovery job identity does not match the explicit target");
  if (reservation.episode !== identity.episode || reservation.jobId !== identity.jobId)
    fail("stale reservation recovery reservation identity does not match the explicit target");
  if (reservation.status === "inactive") fail("stale reservation recovery reservation is already inactive; use its recorded recovery receipt");
  const mixedRepair = allowMixedRepair && identity.jobId === EP002_SUCCESSOR_JOB_ID && job.state?.status === "repair-required" && job.state?.failure?.classification === "blocked-recovery-evidence" && job.state?.productionProof?.sourceDrift === true;
  if (!allowedStatuses.includes(job.state?.status) && !mixedRepair) fail("stale reservation recovery only accepts an approved stale-recovery job state");
  if (job.state?.status === "repair-required" && job.state?.failure?.classification !== "engine-not-ready" && !mixedRepair) fail("successor recovery repair-required predecessor is not an engine readiness boundary");
  if ((job.state?.sourceDrift === true || job.state?.startupFailure?.sourceDrift === true || job.state?.productionProof?.sourceDrift === true || job.state?.freshStartup === false) && !mixedRepair) fail("successor recovery refuses predecessor source drift or an untrusted fresh-startup boundary");
  if (!job.state?.productionProof || typeof job.state.productionProof !== "object") fail("stale reservation recovery requires the old production proof to preserve");
  if (owner.released === true || !String(owner.instanceId || "").trim() || !String(owner.leaseId || "").trim() || !String(owner.hostBootId || "").trim())
    fail("stale reservation recovery lease fencing fields are missing or already released");
  if (!Number.isInteger(owner.pid) || owner.pid <= 0) fail("stale reservation recovery lease owner pid is invalid");
  const heartbeat = Date.parse(owner.heartbeatAt || "");
  if (!Number.isFinite(heartbeat) || now - heartbeat <= Number(policy.leaseTimeoutSeconds) * 1000)
    fail("stale reservation recovery requires an expired lease heartbeat");
  if (isProcessAlive(owner.pid)) fail("stale reservation recovery refuses a live lease owner");
  const jobOwner = job.state?.leaseOwner;
  if (!jobOwner || jobOwner.instanceId !== owner.instanceId || Number(jobOwner.pid) !== owner.pid)
    fail("stale reservation recovery lease owner is not fenced to the target job");
  return {jobDir, jobFile, reservationDir, reservationFile, ownerFile, job, reservation, owner,
    sourceDigests: {job: identity.expectedJobSha256, reservation: identity.expectedReservationSha256, lease: identity.expectedLeaseSha256},
    heartbeatAt: owner.heartbeatAt};
}

function buildPlan({root = process.cwd(), request, actor = process.env.PRODUCTION_AGENT || "", now = Date.now(), isProcessAlive = defaultAlive,
  authorityResolver = readTerminalRepairAuthority, delegationResolver = requireActiveBuildDelegation, gitHeadResolver = currentHead} = {}) {
  validateRequest(request);
  const head = String(gitHeadResolver(root)).trim().toLowerCase();
  if (head !== String(request.expectedHead).toLowerCase()) fail("stale reservation recovery expectedHead does not match the exact current HEAD");
  const identity = requestIdentity(request, head);
  const {delegation, authority} = authorityCheck({root, head, actor, authorityResolver, delegationResolver, episode: identity.episode});
  const paths = receiptPaths(root, identity);
  const existingReceipt = readReplayReceipt(paths.receipt, identity);
  if (existingReceipt) {
    const complete = validateArchiveSet({root, identity, paths, receipt: existingReceipt, requireComplete: false});
    return {schemaVersion: 1, kind: "stale-reservation-recovery-plan", status: complete.job && complete.reservation ? "already-recovered" : "recovery-pending", identity, paths: Object.fromEntries(Object.entries(paths).map(([key, value]) => [key, safeRel(root, value)])), receipt: existingReceipt, archivesPresent: complete, authority: {delegationId: delegation.delegationId, gateCommit: authority.commit}};
  }
  const {policy, policySha256} = policyFor(root);
  const source = sourceState({root, identity, isProcessAlive, now: typeof now === "function" ? now() : now, policy});
  const archive = {jobDir: safeRel(root, paths.jobArchive), reservationDir: safeRel(root, paths.reservationArchive)};
  return {
    schemaVersion: 1,
    kind: "stale-reservation-recovery-plan",
    status: "ready",
    identity,
    source: {jobDir: safeRel(root, source.jobDir), jobFile: safeRel(root, source.jobFile), reservationDir: safeRel(root, source.reservationDir), reservationFile: safeRel(root, source.reservationFile), ownerFile: safeRel(root, source.ownerFile), heartbeatAt: source.heartbeatAt, digests: source.sourceDigests, owner: {instanceId: source.owner.instanceId, pid: source.owner.pid, leaseId: source.owner.leaseId, hostBootId: source.owner.hostBootId}},
    archive,
    paths: {receipt: safeRel(root, paths.receipt), operationRoot: safeRel(root, paths.operationRoot)},
    policy: {leaseTimeoutSeconds: policy.leaseTimeoutSeconds, sha256: policySha256},
    authority: {delegationId: delegation.delegationId, gateCommit: authority.commit, recoveryCapability: PRODUCTION_RECOVERY_CAPABILITY},
    sideEffects: ["atomically quarantine the old job directory outside production/jobs", "atomically quarantine the old reservation directory outside production/reservations", "write one immutable recovery receipt", "never publish or claim a replacement job"],
  };
}

export function planStaleReservationRecovery(options = {}) {
  return buildPlan(options);
}

function ensureArchive(source, destination, label) {
  const sourceExists = fs.existsSync(source), destinationExists = fs.existsSync(destination);
  if (sourceExists && destinationExists) fail(`stale reservation recovery ${label} archive destination already exists while source remains`);
  if (!sourceExists && !destinationExists) fail(`stale reservation recovery ${label} source and archive are both missing`);
  if (sourceExists) {
    fs.mkdirSync(path.dirname(destination), {recursive: true});
    fs.renameSync(source, destination);
  }
}

export function commitStaleReservationRecovery({root = process.cwd(), request, actor = process.env.PRODUCTION_AGENT || "", now = Date.now(), isProcessAlive = defaultAlive,
  authorityResolver = readTerminalRepairAuthority, delegationResolver = requireActiveBuildDelegation, gitHeadResolver = currentHead, lockTimeoutMs = 1500} = {}) {
  validateRequest(request);
  const head = String(gitHeadResolver(root)).trim().toLowerCase();
  if (head !== String(request.expectedHead).toLowerCase()) fail("stale reservation recovery expectedHead does not match the exact current HEAD");
  const identity = requestIdentity(request, head), paths = receiptPaths(root, identity);
  // Authentication and gate authority are revalidated even for idempotent replay.
  const {delegation, authority} = authorityCheck({root, head, actor, authorityResolver, delegationResolver, episode: identity.episode});
  const {policy, policySha256} = policyFor(root);
  const probe = buildPlan({root, request, actor, now, isProcessAlive, authorityResolver, delegationResolver, gitHeadResolver});
  const supervisor = new AutopilotSupervisor({root, now: typeof now === "function" ? now : () => now, isProcessAlive, executor: {}, reasoningAdapter: {}, instanceId: `stale-recovery-${paths.token.slice(0, 12)}`});
  const guarded = supervisor.withLeaseGuard(path.join(root, "production", "jobs", identity.jobId), () => {
    // Re-read all hashes and liveness predicates after winning the same sibling guard used by
    // AutopilotSupervisor, preventing a stale observation from racing a lease takeover.
    const replay = readReplayReceipt(paths.receipt, identity);
    if (replay) {
      const archivesPresent = validateArchiveSet({root, identity, paths, receipt: replay, requireComplete: false});
      if (archivesPresent.job && archivesPresent.reservation)
        return {schemaVersion: 1, kind: "stale-reservation-recovery", status: "already-recovered", identity, receipt: replay, authority: {delegationId: delegation.delegationId, gateCommit: authority.commit}, archivesPresent};
    }
    const sourceJobDir = path.join(root, "production", "jobs", identity.jobId);
    const source = fs.existsSync(sourceJobDir)
      ? sourceState({root, identity, isProcessAlive, now: typeof now === "function" ? now() : now, policy})
      : replay && fs.existsSync(paths.jobArchive)
        ? (() => {
            const archivedJobFile = path.join(paths.jobArchive, "job.json");
            if (!fs.existsSync(archivedJobFile) || bytesSha256(archivedJobFile) !== identity.expectedJobSha256)
              fail("stale reservation recovery archived job does not match the sealed source digest");
            const reservationFile = path.join(root, "production", "reservations", identity.episode, "reservation.json");
            if (!fs.existsSync(reservationFile) || bytesSha256(reservationFile) !== identity.expectedReservationSha256)
              fail("stale reservation recovery cannot resume because the reservation source is missing or changed");
            let reservation;
            try { reservation = readJson(reservationFile); } catch { fail("stale reservation recovery reservation source is malformed during resume"); }
            if (reservation.episode !== identity.episode || reservation.jobId !== identity.jobId)
              fail("stale reservation recovery reservation identity changed during resume");
            return {jobDir: sourceJobDir, jobFile: archivedJobFile, reservationDir: path.dirname(reservationFile), reservationFile, ownerFile: path.join(paths.jobArchive, ".supervisor-lease", "owner.json"), job: {jobId: identity.jobId, episode: identity.episode, state: {productionProof: replay.original?.job?.proof || {}}}, reservation, owner: replay.original?.lease || {}, sourceDigests: {job: identity.expectedJobSha256, reservation: identity.expectedReservationSha256, lease: identity.expectedLeaseSha256}, heartbeatAt: replay.original?.lease?.heartbeatAt || null};
          })()
        : fail("stale reservation recovery source job is missing without a resumable archive");
    const receipt = replay || {
      schemaVersion: STALE_RESERVATION_RECOVERY_SCHEMA_VERSION,
      kind: "stale-reservation-recovery-receipt",
      command: STALE_RESERVATION_RECOVERY_COMMAND,
      createdAt: new Date(typeof now === "function" ? now() : now).toISOString(),
      identity,
      policy: {leaseTimeoutSeconds: policy.leaseTimeoutSeconds, sha256: policySha256},
      authority: {actor: "agent", authority: "delegated-by-user", delegationId: delegation.delegationId, gateCommit: authority.commit, recoveryCapability: PRODUCTION_RECOVERY_CAPABILITY},
      original: {
        job: {path: safeRel(root, source.jobFile), sha256: source.sourceDigests.job, episode: source.job.episode, jobId: source.job.jobId, status: source.job.state?.status, proof: source.job.state?.productionProof || null},
        reservation: {path: safeRel(root, source.reservationFile), sha256: source.sourceDigests.reservation, episode: source.reservation.episode, jobId: source.reservation.jobId},
        lease: {path: safeRel(root, source.ownerFile), sha256: source.sourceDigests.lease, instanceId: source.owner.instanceId, pid: source.owner.pid, leaseId: source.owner.leaseId, hostBootId: source.owner.hostBootId, heartbeatAt: source.owner.heartbeatAt},
      },
      archives: {jobDir: safeRel(root, paths.jobArchive), reservationDir: safeRel(root, paths.reservationArchive)},
      inactiveAction: "quarantined-outside-live-production-namespaces",
      replacementSubmissionAuthorized: false,
    };
    if (!replay) {
      const copy = {...receipt};
      receipt.receiptDigest = digest(copy);
      const receiptBytes = Buffer.from(canonicalJson(receipt));
      atomicWriteNew(paths.receipt, receiptBytes);
    }
    // Archive the job first. If interrupted, the reservation remains live and no fresh job can
    // be admitted; a later identical invocation resumes from the immutable receipt.
    if (fs.existsSync(sourceJobDir)) ensureArchive(source.jobDir, paths.jobArchive, "job");
    ensureArchive(source.reservationDir, paths.reservationArchive, "reservation");
    return {schemaVersion: 1, kind: "stale-reservation-recovery", status: "recovered", identity, receipt, archivesPresent: {job: true, reservation: true}};
  }, {timeoutMs: lockTimeoutMs});
  if (!guarded.acquired) fail("stale reservation recovery could not acquire the canonical supervisor lease guard");
  return guarded.value;
}

function successorRequest(request, {requireDigests = false} = {}) {
  if (!request || request.schemaVersion !== 1 || request.command !== STALE_RESERVATION_SUCCESSOR_COMMAND)
    fail(`successor recovery requires schemaVersion=1 command=${STALE_RESERVATION_SUCCESSOR_COMMAND}`);
  if (!COMMIT_RE.test(String(request.expectedHead || ""))) fail("successor recovery requires a full expectedHead");
  if (!EPISODE_RE.test(String(request.episode || "")) || String(request.episode).toUpperCase() !== "EP002") fail("successor recovery is restricted to the explicit EP002 target");
  const predecessor = request.predecessor || {}, successor = request.successor || {};
  if (!JOB_ID_RE.test(String(predecessor.jobId || "")) || !EPISODE_RE.test(String(predecessor.episode || ""))) fail("successor recovery predecessor identity is malformed");
  if (String(predecessor.episode).toUpperCase() !== "EP002") fail("successor recovery predecessor episode does not match EP002");
  for (const field of ["expectedJobSha256", "expectedReservationSha256", "expectedLeaseSha256"]) if (!SHA256_RE.test(String(predecessor[field] || ""))) fail(`successor recovery requires predecessor ${field}`);
  if (String(successor.jobId || "") !== EP002_SUCCESSOR_JOB_ID) fail(`successor recovery requires jobId ${EP002_SUCCESSOR_JOB_ID}`);
  if (String(successor.episode || "").toUpperCase() !== "EP002") fail("successor recovery successor episode does not match EP002");
  for (const field of ["expectedAudioSha256", "expectedScriptSha256"]) if (!SHA256_RE.test(String(successor[field] || ""))) fail(`successor recovery requires successor ${field}`);
  for (const field of ["audio", "script"]) if (!String(successor[field] || "").trim()) fail(`successor recovery requires successor ${field} source`);
  if (requireDigests && (!SHA256_RE.test(String(request.expectedPlanDigest || "")) || !SHA256_RE.test(String(request.expectedRecordDigest || "")))) fail("successor recovery requires exact plan and record digests");
  return {predecessor, successor};
}

function successorIdentity(request, head) {
  const {predecessor, successor} = successorRequest(request);
  return {schemaVersion: 1, command: STALE_RESERVATION_SUCCESSOR_COMMAND, head, episode: "EP002", predecessor: {
    episode: "EP002", jobId: String(predecessor.jobId), expectedJobSha256: String(predecessor.expectedJobSha256).toLowerCase(), expectedReservationSha256: String(predecessor.expectedReservationSha256).toLowerCase(), expectedLeaseSha256: String(predecessor.expectedLeaseSha256).toLowerCase(),
  }, successor: {episode: "EP002", jobId: EP002_SUCCESSOR_JOB_ID, audio: path.resolve(String(successor.audio)), script: path.resolve(String(successor.script)), expectedAudioSha256: String(successor.expectedAudioSha256).toLowerCase(), expectedScriptSha256: String(successor.expectedScriptSha256).toLowerCase()}};
}

function successorPaths(root, identity) {
  const token = digest(identity), operationRoot = path.join(root, "production", "recovery", "stale-reservation-successors", token);
  return {token, operationRoot, receipt: path.join(operationRoot, "handoff-receipt.json"), completion: path.join(operationRoot, "completion.json")};
}

function successorRecordDigest(identity, predecessor, profile) {
  return digest({head: identity.head, predecessor: {job: predecessor.sourceDigests.job, reservation: predecessor.sourceDigests.reservation, lease: predecessor.sourceDigests.lease}, successor: identity.successor, profile});
}

function readSuccessorReceipt(file, identity) {
  if (!fs.existsSync(file)) return null;
  let value; try { value = readJson(file); } catch { fail("successor recovery handoff receipt is malformed"); }
  if (value?.schemaVersion !== 1 || value.command !== STALE_RESERVATION_SUCCESSOR_COMMAND || digest(value.identity) !== digest(identity) || !SHA256_RE.test(String(value.receiptDigest || ""))) fail("successor recovery handoff receipt does not match exact identity");
  const copy = {...value}; delete copy.receiptDigest; if (digest(copy) !== value.receiptDigest) fail("successor recovery handoff receipt integrity check failed");
  return value;
}

function sourceInput(identity) {
  for (const [file, expected, label] of [[identity.successor.audio, identity.successor.expectedAudioSha256, "audio"], [identity.successor.script, identity.successor.expectedScriptSha256, "script"]]) {
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) fail(`successor recovery ${label} source is missing`);
    if (bytesSha256(file).toLowerCase() !== expected) fail(`successor recovery ${label} source hash does not match its exact input binding`);
  }
  return {audioBytes: fs.statSync(identity.successor.audio).size, scriptBytes: fs.statSync(identity.successor.script).size};
}

const withoutHead = value => { const copy = {...value}; delete copy.head; return copy; };

// Inspect the one Astra-authorized partial handoff that crossed a protected engine re-pin.  This
// is intentionally read-only and is called again under the commit fence before any publication.
// It never searches for arbitrary ancestors: the old receipt, archive token, and old handoff head
// are all fixed to the exact sealed evidence from the interrupted EP002 operation.
function inspectCrossHeadPartial({root, request, identity, head, authority, gitLineageResolver = null}) {
  if (head === EP002_CROSS_HEAD_HANDOFF_HEAD) return null;
  const sealedPriorRoot = path.join(root, "production", "recovery", "stale-reservation-successors", EP002_CROSS_HEAD_RECEIPT_TOKEN);
  // Ordinary successor fixtures/routes have no sealed cross-head evidence and retain their
  // existing behavior.  Once the one-time evidence root is present, every mismatch below fails
  // closed rather than falling through to a generic recovery path.
  if (!fs.existsSync(sealedPriorRoot)) return null;
  if (identity.episode !== "EP002" || identity.successor.jobId !== EP002_SUCCESSOR_JOB_ID ||
      identity.successor.expectedAudioSha256 !== EP002_CROSS_HEAD_AUDIO_SHA256 || identity.successor.expectedScriptSha256 !== EP002_CROSS_HEAD_SCRIPT_SHA256)
    fail("successor recovery cross-head replay is restricted to the approved EP002 input identity");
  if (!authority?.ok || String(authority.head || "").toLowerCase() !== head || String(authority.commit || "").toLowerCase() !== head ||
      (authority.manifest?.commit && String(authority.manifest.commit).toLowerCase() !== head))
    fail("successor recovery cross-head replay requires a protected revalidated current HEAD");
  if (!isExactProtectedDescendant(root, EP002_CROSS_HEAD_HANDOFF_HEAD, head, gitLineageResolver))
    fail("successor recovery cross-head replay requires the exact protected handoff head to be an ancestor");

  const priorIdentity = successorIdentity(request, EP002_CROSS_HEAD_HANDOFF_HEAD), priorPaths = successorPaths(root, priorIdentity);
  // The path token is itself a sealed identity digest.  Requiring it prevents a request with a
  // changed non-head field from selecting another receipt that happens to be present locally.
  if (priorPaths.token !== EP002_CROSS_HEAD_RECEIPT_TOKEN) fail("successor recovery cross-head replay prior receipt identity differs");
  const priorRoot = path.join(root, "production", "recovery", "stale-reservation-successors");
  if (fs.existsSync(priorRoot)) {
    const matches = [];
    for (const entry of fs.readdirSync(priorRoot, {withFileTypes: true})) {
      if (!entry.isDirectory()) continue;
      const candidate = path.join(priorRoot, entry.name, "handoff-receipt.json");
      if (!fs.existsSync(candidate)) continue;
      try {
        const value = readJson(candidate);
        if (value?.command === STALE_RESERVATION_SUCCESSOR_COMMAND && value.identity?.head === EP002_CROSS_HEAD_HANDOFF_HEAD &&
            digest(withoutHead(value.identity)) === digest(withoutHead(priorIdentity))) matches.push(candidate);
      } catch { /* the fixed candidate below reports malformed evidence; unrelated receipts are ignored */ }
    }
    if (matches.length > 1) fail("successor recovery cross-head replay found ambiguous sealed receipts");
  }
  if (!fs.existsSync(priorPaths.receipt)) {
    if (fs.existsSync(priorPaths.operationRoot)) fail("successor recovery cross-head replay prior receipt is missing");
    return null;
  }
  if (bytesSha256(priorPaths.receipt) !== EP002_CROSS_HEAD_RECEIPT_FILE_SHA256)
    fail("successor recovery cross-head replay prior receipt bytes differ");
  const priorReceipt = readSuccessorReceipt(priorPaths.receipt, priorIdentity);
  if (priorReceipt.receiptDigest !== EP002_CROSS_HEAD_RECEIPT_DIGEST || priorReceipt.planDigest !== EP002_CROSS_HEAD_PLAN_DIGEST ||
      priorReceipt.recordDigest !== EP002_CROSS_HEAD_RECORD_DIGEST || priorReceipt.identity.head !== EP002_CROSS_HEAD_HANDOFF_HEAD)
    fail("successor recovery cross-head replay prior receipt is not the sealed handoff");
  if (digest(withoutHead(priorReceipt.identity)) !== digest(withoutHead(identity)))
    fail("successor recovery cross-head replay non-head identity differs from the sealed handoff");

  const predecessorRequest = {schemaVersion: 1, command: STALE_RESERVATION_RECOVERY_COMMAND, expectedHead: EP002_CROSS_HEAD_HANDOFF_HEAD,
    episode: identity.predecessor.episode, jobId: identity.predecessor.jobId, expectedJobSha256: identity.predecessor.expectedJobSha256,
    expectedReservationSha256: identity.predecessor.expectedReservationSha256, expectedLeaseSha256: identity.predecessor.expectedLeaseSha256};
  const predecessorIdentity = requestIdentity(predecessorRequest, EP002_CROSS_HEAD_HANDOFF_HEAD), predecessorPaths = receiptPaths(root, predecessorIdentity);
  if (predecessorPaths.token !== EP002_CROSS_HEAD_ARCHIVE_TOKEN || priorReceipt.predecessor?.archive !== safeRel(root, predecessorPaths.operationRoot))
    fail("successor recovery cross-head replay predecessor archive identity differs");
  const predecessorReceipt = readReplayReceipt(predecessorPaths.receipt, predecessorIdentity);
  if (predecessorReceipt.receiptDigest !== EP002_CROSS_HEAD_PREDECESSOR_RECEIPT_DIGEST || predecessorReceipt.identity.head !== EP002_CROSS_HEAD_HANDOFF_HEAD ||
      predecessorReceipt.original?.job?.proof?.sourceDrift !== true)
    fail("successor recovery cross-head replay predecessor proof is not the sealed source-drift archive");
  const archive = validateArchiveSet({root, identity: predecessorIdentity, paths: predecessorPaths, receipt: predecessorReceipt, requireComplete: true, allowLiveJob: true});
  if (!archive.job || !archive.reservation) fail("successor recovery cross-head replay predecessor archive is incomplete");
  const archivedJobDir = path.join(predecessorPaths.jobArchive), archivedJobFile = path.join(archivedJobDir, "job.json");
  let archivedJob;
  try { archivedJob = readJson(archivedJobFile); } catch { fail("successor recovery cross-head replay archived predecessor job is malformed"); }
  const archivedAudio = path.join(archivedJobDir, "narration.mp3"), archivedScript = path.join(archivedJobDir, "script.md");
  if (archivedJob.state?.productionProof?.sourceDrift !== true || !fs.existsSync(archivedAudio) || !fs.existsSync(archivedScript) ||
      bytesSha256(archivedAudio) !== EP002_CROSS_HEAD_AUDIO_SHA256 || bytesSha256(archivedScript) !== EP002_CROSS_HEAD_SCRIPT_SHA256)
    fail("successor recovery cross-head replay archived predecessor proof or payload differs");

  const active = path.join(root, "production", "jobs", identity.successor.jobId), activeJobFile = path.join(active, "job.json"),
    activeAudio = path.join(active, "narration.mp3"), activeScript = path.join(active, "script.md"), reservationDir = path.join(root, "production", "reservations", "EP002"),
    inbox = path.join(root, "production", "inbox", identity.successor.jobId), bindingFile = path.join(root, "build", "intake", "current_input_binding.json");
  if (!fs.existsSync(activeJobFile) || !fs.existsSync(activeAudio) || !fs.existsSync(activeScript)) fail("successor recovery cross-head replay active successor payload is incomplete");
  let activeJob, binding;
  try { activeJob = readJson(activeJobFile); } catch { fail("successor recovery cross-head replay active successor job is malformed"); }
  if (activeJob.jobId !== EP002_SUCCESSOR_JOB_ID || String(activeJob.episode || "").toUpperCase() !== "EP002" || bytesSha256(activeAudio) !== EP002_CROSS_HEAD_AUDIO_SHA256 ||
      bytesSha256(activeScript) !== EP002_CROSS_HEAD_SCRIPT_SHA256) fail("successor recovery cross-head replay active successor identity or payload differs");
  if (fs.existsSync(path.join(active, ".supervisor-lease")) || fs.existsSync(reservationDir) || fs.existsSync(inbox))
    fail("successor recovery cross-head replay partial state has an unexpected lease, reservation, or inbox");
  if (!fs.existsSync(bindingFile) || bytesSha256(bindingFile) !== EP002_CROSS_HEAD_BINDING_SHA256) fail("successor recovery cross-head replay supported binding differs");
  try { binding = readJson(bindingFile); } catch { fail("successor recovery cross-head replay supported binding is malformed"); }
  if (binding.status !== "bound" || String(binding.episode || "").toUpperCase() !== "EP002" || binding.jobId !== EP002_SUCCESSOR_JOB_ID ||
      binding.audio?.path !== "assets/TH_Converted.mp3" || binding.audio?.sha256 !== EP002_CROSS_HEAD_AUDIO_SHA256 || binding.audio?.source !== "narration.mp3" ||
      binding.script?.path !== "scripts/EP002/script.md" || binding.script?.sha256 !== EP002_CROSS_HEAD_SCRIPT_SHA256 || binding.script?.source !== "script.md" ||
      binding.reservation !== "production/reservations/EP002/reservation.json") fail("successor recovery cross-head replay supported binding fields differ");
  return {priorHead: EP002_CROSS_HEAD_HANDOFF_HEAD, priorIdentity, priorPaths, priorReceipt, predecessorIdentity, predecessorPaths, predecessorReceipt,
    priorBindingSha256: EP002_CROSS_HEAD_BINDING_SHA256, active: safeRel(root, active), archiveToken: predecessorPaths.token, receiptToken: priorPaths.token};
}

export function planStaleReservationSuccessor({root = process.cwd(), request, actor = process.env.PRODUCTION_AGENT || "", now = Date.now(), isProcessAlive = defaultAlive, authorityResolver = readTerminalRepairAuthority, delegationResolver = requireActiveBuildDelegation, gitHeadResolver = currentHead, gitLineageResolver = null} = {}) {
  successorRequest(request);
  const head = String(gitHeadResolver(root)).trim().toLowerCase(); if (head !== String(request.expectedHead).toLowerCase()) fail("successor recovery expectedHead does not match the exact current HEAD");
  const identity = successorIdentity(request, head), {delegation, authority} = authorityCheck({root, head, actor, authorityResolver, delegationResolver, episode: "EP002"});
  const crossHead = inspectCrossHeadPartial({root, request, identity, head, authority, gitLineageResolver});
  const oldHead = crossHead?.priorHead || head;
  const oldRequest = {schemaVersion: 1, command: STALE_RESERVATION_RECOVERY_COMMAND, expectedHead: oldHead, episode: identity.predecessor.episode, jobId: identity.predecessor.jobId, expectedJobSha256: identity.predecessor.expectedJobSha256, expectedReservationSha256: identity.predecessor.expectedReservationSha256, expectedLeaseSha256: identity.predecessor.expectedLeaseSha256};
  const oldPaths = crossHead?.predecessorPaths || receiptPaths(root, requestIdentity(oldRequest, oldHead));
  const oldReceipt = crossHead?.predecessorReceipt || readReplayReceipt(oldPaths.receipt, requestIdentity(oldRequest, oldHead));
  let predecessor;
  if (crossHead) predecessor = {sourceDigests: {job: identity.predecessor.expectedJobSha256, reservation: identity.predecessor.expectedReservationSha256, lease: identity.predecessor.expectedLeaseSha256}};
  else if (oldReceipt && fs.existsSync(oldPaths.jobArchive) && fs.existsSync(oldPaths.reservationArchive)) predecessor = {sourceDigests: {job: identity.predecessor.expectedJobSha256, reservation: identity.predecessor.expectedReservationSha256, lease: identity.predecessor.expectedLeaseSha256}};
  else predecessor = sourceState({root, identity: requestIdentity(oldRequest, oldHead), isProcessAlive, now: typeof now === "function" ? now() : now, policy: policyFor(root).policy, allowedStatuses: ["blocked-infrastructure", "repair-required"], allowMixedRepair: true});
  const profileCheck = validateProfilePackReceipt(root); if (!profileCheck.ok) fail(`successor recovery requires a valid initialized ProfilePack: ${profileCheck.errors.join("; ")}`);
  const profilePath = path.join(root, "production", "CHANNEL_PROFILE.md"); if (!fs.existsSync(profilePath)) fail("successor recovery requires the channel profile");
  const profile = {path: "production/CHANNEL_PROFILE.md", sha256: bytesSha256(profilePath), channel: profileCheck.receipt.channelName};
  const input = sourceInput(identity), recordDigest = successorRecordDigest(identity, predecessor, profile), paths = successorPaths(root, identity), existing = readSuccessorReceipt(paths.receipt, identity);
  if (existing) return {schemaVersion: 1, kind: "stale-reservation-successor-plan", status: "replay", identity, recordDigest, planDigest: existing.planDigest || null, paths: {receipt: safeRel(root, paths.receipt), completion: safeRel(root, paths.completion)}, receipt: existing, authority: {delegationId: delegation.delegationId, gateCommit: authority.commit}, ...(crossHead ? {crossHead: {priorHead: crossHead.priorHead, priorReceiptToken: crossHead.receiptToken, priorReceiptSha256: EP002_CROSS_HEAD_RECEIPT_FILE_SHA256, priorReceiptDigest: crossHead.priorReceipt.receiptDigest, priorArchiveToken: crossHead.archiveToken, priorPredecessorReceiptDigest: crossHead.predecessorReceipt.receiptDigest, priorPlanDigest: crossHead.priorReceipt.planDigest, priorRecordDigest: crossHead.priorReceipt.recordDigest, priorBindingSha256: crossHead.priorBindingSha256}} : {})};
  const core = {schemaVersion: 1, kind: "stale-reservation-successor-plan", identity, predecessor: {digests: predecessor.sourceDigests}, successor: {input, profile}, recordDigest, authority: {delegationId: delegation.delegationId, gateCommit: authority.commit}, ...(crossHead ? {crossHead: {priorHead: crossHead.priorHead, priorReceiptToken: crossHead.receiptToken, priorReceiptSha256: EP002_CROSS_HEAD_RECEIPT_FILE_SHA256, priorReceiptDigest: crossHead.priorReceipt.receiptDigest, priorArchiveToken: crossHead.archiveToken, priorPredecessorReceiptDigest: crossHead.predecessorReceipt.receiptDigest, priorPlanDigest: crossHead.priorReceipt.planDigest, priorRecordDigest: crossHead.priorReceipt.recordDigest, priorBindingSha256: crossHead.priorBindingSha256}} : {})};
  const planDigest = digest(core);
  return {...core, status: "ready", planDigest, paths: {receipt: safeRel(root, paths.receipt), operationRoot: safeRel(root, paths.operationRoot)}, sideEffects: ["preserve predecessor immutable recovery receipt and archives", "publish one exact successor inbox job", "claim successor and acquire its fenced lease", "create exact successor reservation and intake binding", "never execute provider or production stages"]};
}

export function commitStaleReservationSuccessor({root = process.cwd(), request, actor = process.env.PRODUCTION_AGENT || "", now = Date.now(), isProcessAlive = defaultAlive, authorityResolver = readTerminalRepairAuthority, delegationResolver = requireActiveBuildDelegation, gitHeadResolver = currentHead, gitLineageResolver = null, lockTimeoutMs = 1500, _afterArchive = null} = {}) {
  successorRequest(request, {requireDigests: true});
  const head = String(gitHeadResolver(root)).trim().toLowerCase(); if (head !== String(request.expectedHead).toLowerCase()) fail("successor recovery expectedHead does not match the exact current HEAD");
  const identity = successorIdentity(request, head), paths = successorPaths(root, identity), plan = planStaleReservationSuccessor({root, request, actor, now, isProcessAlive, authorityResolver, delegationResolver, gitHeadResolver, gitLineageResolver});
  if (String(request.expectedPlanDigest).toLowerCase() !== String(plan.planDigest || "").toLowerCase()) fail("successor recovery plan digest does not match the exact planned record");
  if (String(request.expectedRecordDigest).toLowerCase() !== String(plan.recordDigest).toLowerCase()) fail("successor recovery record digest does not match the exact predecessor/input record");
  const {delegation, authority} = authorityCheck({root, head, actor, authorityResolver, delegationResolver, episode: "EP002"}), policy = policyFor(root).policy;
  const crossHead = plan.crossHead || null;
  const predecessorHead = crossHead?.priorHead || head;
  const predecessorIdentity = requestIdentity({schemaVersion: 1, command: STALE_RESERVATION_RECOVERY_COMMAND, expectedHead: predecessorHead, episode: identity.predecessor.episode, jobId: identity.predecessor.jobId, expectedJobSha256: identity.predecessor.expectedJobSha256, expectedReservationSha256: identity.predecessor.expectedReservationSha256, expectedLeaseSha256: identity.predecessor.expectedLeaseSha256}, predecessorHead);
  const supervisor = new AutopilotSupervisor({root, now: typeof now === "function" ? now : () => now, isProcessAlive, executor: {}, reasoningAdapter: {}, instanceId: `successor-recovery-${paths.token.slice(0, 12)}`});
  const guarded = supervisor.withLeaseGuard(path.join(root, "production", "jobs", predecessorIdentity.jobId), () => {
    const replay = readSuccessorReceipt(paths.receipt, identity);
    if (replay) {
      const active = path.join(root, "production", "jobs", identity.successor.jobId), reservation = path.join(root, "production", "reservations", "EP002", "reservation.json"), binding = path.join(root, "build", "intake", "current_input_binding.json");
      // A receipt is sealed before the predecessor is made inactive.  If a crash occurred after
      // that seal but before publication/binding, replay resumes the missing phase instead of
      // treating the durable receipt as a false-completion marker.
      if (fs.existsSync(active) && ((fs.existsSync(path.join(active, "narration.mp3")) && bytesSha256(path.join(active, "narration.mp3")) !== identity.successor.expectedAudioSha256) ||
          (fs.existsSync(path.join(active, "script.md")) && bytesSha256(path.join(active, "script.md")) !== identity.successor.expectedScriptSha256)))
        fail("successor recovery replay successor payload drifted");
      if (String(request.expectedPlanDigest).toLowerCase() !== String(replay.planDigest || "").toLowerCase()) fail("successor recovery replay plan digest does not match the sealed handoff");
      if (fs.existsSync(active) && fs.existsSync(reservation) && fs.existsSync(binding))
        return {schemaVersion: 1, kind: "stale-reservation-successor", status: "already-recovered", identity, receipt: replay, authority: {delegationId: delegation.delegationId, gateCommit: authority.commit}};
    }
    let predecessor;
    const predecessorDir = path.join(root, "production", "jobs", predecessorIdentity.jobId), oldPaths = receiptPaths(root, predecessorIdentity), successorActiveTarget = path.join(root, "production", "jobs", identity.successor.jobId);
    const replayActive = Boolean((replay || crossHead) && fs.existsSync(successorActiveTarget));
    if (crossHead) {
      // Recheck the complete cross-head entry condition inside the single-writer guard.  The
      // read-only plan is not operational authority and may have raced a local state change.
      const checked = inspectCrossHeadPartial({root, request, identity, head, authority, gitLineageResolver});
      if (!checked) fail("successor recovery cross-head replay evidence is no longer available");
      predecessor = {sourceDigests: {job: identity.predecessor.expectedJobSha256, reservation: identity.predecessor.expectedReservationSha256, lease: identity.predecessor.expectedLeaseSha256}, jobDir: predecessorDir, reservationDir: path.join(root, "production", "reservations", "EP002")};
    } else if (replayActive) predecessor = {sourceDigests: {job: identity.predecessor.expectedJobSha256, reservation: identity.predecessor.expectedReservationSha256, lease: identity.predecessor.expectedLeaseSha256}};
    else if (fs.existsSync(predecessorDir)) predecessor = sourceState({root, identity: predecessorIdentity, isProcessAlive, now: typeof now === "function" ? now : () => now, policy, allowedStatuses: ["blocked-infrastructure", "repair-required"], allowMixedRepair: true});
    else if (fs.existsSync(oldPaths.jobArchive) && fs.existsSync(oldPaths.reservationArchive)) predecessor = {sourceDigests: {job: identity.predecessor.expectedJobSha256, reservation: identity.predecessor.expectedReservationSha256, lease: identity.predecessor.expectedLeaseSha256}, jobDir: predecessorDir, reservationDir: path.join(root, "production", "reservations", "EP002")};
    else fail("successor recovery predecessor is missing without its immutable stale-recovery archive");
    // Preserve the predecessor's own stale-recovery receipt before making either live namespace
    // inactive.  This keeps the historical proof/lease/reservation lineage independently
    // verifiable even if the successor handoff is interrupted immediately afterwards.
    if (!readReplayReceipt(oldPaths.receipt, predecessorIdentity)) {
      const oldReceipt = {schemaVersion: STALE_RESERVATION_RECOVERY_SCHEMA_VERSION, kind: "stale-reservation-recovery-receipt", command: STALE_RESERVATION_RECOVERY_COMMAND, createdAt: new Date(typeof now === "function" ? now() : now).toISOString(), identity: predecessorIdentity, policy: {leaseTimeoutSeconds: policy.leaseTimeoutSeconds, sha256: policyFor(root).policySha256}, authority: {actor: "agent", authority: "delegated-by-user", delegationId: delegation.delegationId, gateCommit: authority.commit, recoveryCapability: PRODUCTION_RECOVERY_CAPABILITY}, original: {job: {path: safeRel(root, predecessor.jobFile || path.join(predecessorDir, "job.json")), sha256: predecessor.sourceDigests.job, episode: "EP002", jobId: predecessorIdentity.jobId, status: "repair-required", proof: predecessor.job?.state?.productionProof || null}, reservation: {path: safeRel(root, predecessor.reservationFile || path.join(root, "production", "reservations", "EP002", "reservation.json")), sha256: predecessor.sourceDigests.reservation, episode: "EP002", jobId: predecessorIdentity.jobId}, lease: {path: safeRel(root, predecessor.ownerFile || path.join(predecessorDir, ".supervisor-lease", "owner.json")), sha256: predecessor.sourceDigests.lease, instanceId: predecessor.owner?.instanceId || null, pid: predecessor.owner?.pid || null, leaseId: predecessor.owner?.leaseId || null, hostBootId: predecessor.owner?.hostBootId || null, heartbeatAt: predecessor.owner?.heartbeatAt || null}}, archives: {jobDir: safeRel(root, oldPaths.jobArchive), reservationDir: safeRel(root, oldPaths.reservationArchive)}, inactiveAction: "quarantined-outside-live-production-namespaces", replacementSubmissionAuthorized: false};
      oldReceipt.receiptDigest = digest(oldReceipt); fs.mkdirSync(oldPaths.operationRoot, {recursive: true}); atomicWriteNew(oldPaths.receipt, Buffer.from(canonicalJson(oldReceipt)));
    }
    if (!replayActive && fs.existsSync(predecessorDir)) ensureArchive(predecessorDir, oldPaths.jobArchive, "job");
    const reservationDir = path.join(root, "production", "reservations", "EP002"); if (!replayActive && fs.existsSync(reservationDir)) ensureArchive(reservationDir, oldPaths.reservationArchive, "reservation");
    if (typeof _afterArchive === "function") _afterArchive();
    const receipt = replay || {schemaVersion: 1, kind: "stale-reservation-successor-receipt", command: STALE_RESERVATION_SUCCESSOR_COMMAND, createdAt: new Date(typeof now === "function" ? now() : now).toISOString(), identity, predecessor: {archive: safeRel(root, oldPaths.operationRoot), digests: identity.predecessor}, successor: {jobId: identity.successor.jobId, episode: "EP002", audioSha256: identity.successor.expectedAudioSha256, scriptSha256: identity.successor.expectedScriptSha256}, authority: {actor: "agent", authority: "delegated-by-user", delegationId: delegation.delegationId, gateCommit: authority.commit, recoveryCapability: PRODUCTION_RECOVERY_CAPABILITY}, planDigest: plan.planDigest, recordDigest: plan.recordDigest};
    if (!replay) { receipt.receiptDigest = digest(receipt); fs.mkdirSync(paths.operationRoot, {recursive: true}); atomicWriteNew(paths.receipt, Buffer.from(canonicalJson(receipt))); }
    const inboxTarget = path.join(root, "production", "inbox", identity.successor.jobId), activeTarget = path.join(root, "production", "jobs", identity.successor.jobId);
    const publication = fs.existsSync(inboxTarget) || fs.existsSync(activeTarget) ? {status: "resumed-existing-publication", jobId: identity.successor.jobId} : publishProductionJob({root, jobId: identity.successor.jobId, episode: "EP002", audio: identity.successor.audio, script: identity.successor.script});
    const successorDir = fs.existsSync(activeTarget) ? activeTarget : supervisor.claim(policy, {episode: "EP002", jobId: identity.successor.jobId}); if (typeof successorDir !== "string") fail("successor recovery could not claim the exact successor inbox job");
    if (!supervisor.acquireLease(successorDir, null, policy, {guardHeld: predecessorIdentity.jobId === identity.successor.jobId})) fail("successor recovery could not acquire the successor lease fence");
    let successorJob = readJson(path.join(successorDir, "job.json"));
    if (replayActive) {
      const canonicalScript = path.join(root, "scripts", "EP002", "script.md"), canonicalAudio = path.join(root, "assets", "TH_Converted.mp3");
      if ((fs.existsSync(canonicalScript) && bytesSha256(canonicalScript) !== identity.successor.expectedScriptSha256) || (fs.existsSync(canonicalAudio) && bytesSha256(canonicalAudio) !== identity.successor.expectedAudioSha256)) fail("successor recovery replay canonical artifacts drifted");
    }
    supervisor.reserve(policy, successorJob, {allowExistingArtifacts: replayActive});
    const profilePath = path.join(root, "production", "CHANNEL_PROFILE.md"), profileReceipt = validateProfilePackReceipt(root); if (!profileReceipt.ok) fail("successor recovery ProfilePack changed before intake binding");
    const profile = {path: "production/CHANNEL_PROFILE.md", sha256: bytesSha256(profilePath), channel: profileReceipt.receipt.channelName};
    const intake = prepareEpisodeIntake({root, episode: "EP002", audioSource: path.join(successorDir, "narration.mp3"), scriptSource: path.join(successorDir, "script.md"), channel: profile.channel, profile, supervisor: {jobId: identity.successor.jobId, sourceAudio: "narration.mp3", sourceScript: "script.md", engineIdentity: head}, quarantineUnbound: true});
    const completed = {...receipt, publication, reservationSha256: bytesSha256(path.join(root, "production", "reservations", "EP002", "reservation.json")), bindingSha256: bytesSha256(path.join(root, "build", "intake", "current_input_binding.json")), intake: {recordSha256: bytesSha256(path.join(root, "build", "intake", "EP002.json"))}};
    let completion;
    if (fs.existsSync(paths.completion)) {
      try { completion = readJson(paths.completion); const check = {...completion}; delete check.completionDigest; if (!SHA256_RE.test(String(completion.completionDigest || "")) || digest(check) !== completion.completionDigest) fail("successor recovery completion receipt integrity check failed"); }
      catch (error) { if (/completion receipt integrity/.test(error.message)) throw error; fail("successor recovery completion receipt is malformed"); }
    } else { completion = {...completed, completionDigest: digest(completed)}; atomicWriteNew(paths.completion, Buffer.from(canonicalJson(completion))); }
    return {schemaVersion: 1, kind: "stale-reservation-successor", status: "recovered", identity, receipt, completion, authority: {delegationId: delegation.delegationId, gateCommit: authority.commit}};
  }, {timeoutMs: lockTimeoutMs});
  if (!guarded.acquired) fail("successor recovery could not acquire the canonical supervisor lease guard");
  return guarded.value;
}
