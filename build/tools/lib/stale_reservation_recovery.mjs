import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {AutopilotSupervisor, readTerminalRepairAuthority} from "./autopilot_supervisor.mjs";
import {PRODUCTION_RECOVERY_CAPABILITY, requireActiveBuildDelegation} from "./build_delegation.mjs";

// This is a deliberately narrow control-plane operation. It quarantines one proven stale
// reservation and its blocked job; it never publishes or claims a replacement job.
export const STALE_RESERVATION_RECOVERY_SCHEMA_VERSION = 1;
export const STALE_RESERVATION_RECOVERY_COMMAND = "recover-stale-reservation";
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

function validateArchiveSet({root, identity, paths, receipt, requireComplete = false}) {
  const liveJob = path.join(root, "production", "jobs", identity.jobId);
  const liveReservation = path.join(root, "production", "reservations", identity.episode);
  const jobArchiveFile = path.join(paths.jobArchive, "job.json");
  const reservationArchiveFile = path.join(paths.reservationArchive, "reservation.json");
  const ownerArchiveFile = path.join(paths.jobArchive, ".supervisor-lease", "owner.json");
  const jobArchived = fs.existsSync(paths.jobArchive), reservationArchived = fs.existsSync(paths.reservationArchive);
  if (requireComplete && (!jobArchived || !reservationArchived)) fail("stale reservation recovery receipt is incomplete");
  if (jobArchived && fs.existsSync(liveJob)) fail("stale reservation recovery refuses a recreated live job target");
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

function sourceState({root, identity, isProcessAlive, now, policy}) {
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
  if (job.state?.status !== "blocked-infrastructure") fail("stale reservation recovery only accepts a blocked-infrastructure job");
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
