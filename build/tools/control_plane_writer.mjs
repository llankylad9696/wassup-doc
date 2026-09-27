import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";

// C0 is deliberately small.  This writer is the only path allowed to create or
// advance the Build-1 control-plane checkpoint after bootstrap.  It is not a
// production runner and it never grants episode/provider/gate authority.
export const CONTROL_PLANE_ORDER_ID = "C0";
export const CONTROL_PLANE_DELEGATION_ID = "01a0abc9-c477-79d1-afb4-f18f3c98e260-build1-authority-v1";
export const CONTROL_PLANE_PRINCIPAL = "Astra";
export const CONTROL_PLANE_OWNER = "gpt-6-luna";
export const CONTROL_PLANE_SCOPE = "Build-1";
export const CONTROL_PLANE_CAPABILITY = "control-plane.foundation.v1";
export const CONTROL_PLANE_ALLOWED_PATHS = Object.freeze([
  "AGENTS.md",
  "CLAUDE.md",
  "CONTINUE_HERE.md",
  ".codex/control-packet.json",
  ".codex/proofs/C0.json",
  ".codex/worker-checkpoints/C0.json",
  ".codex/worker-checkpoints/C0.pending.json",
  "build/runtime/build1_authority.json",
  "build/tools/control_plane_writer.mjs",
  "build/tools/lib/build_delegation.mjs",
  "build/tools/tests/control_plane_writer.test.mjs",
]);
export const CONTROL_PLANE_FORBIDDEN_ACTIONS = Object.freeze([
  "provider-network-egress",
  "production-launch",
  "episode-runtime-mutation",
  "gate-repin",
  "destructive-cleanup",
  "unauthorized-path-write",
  "scope-escalation",
  "canonical-writer-bypass",
]);

// C1 is a deliberately narrow, versioned extension of the C0 writer.  The
// extension authorizes only the two future source/test paths plus its own two
// proof artifacts.  It does not widen the C0 authority record and it cannot
// write C0 state, the authority record, or any acceptance-episode path.
export const CONTROL_PLANE_EXTENSION_VERSION = 1;
export const CONTROL_PLANE_EXTENSION_ORDER_ID = "C1-writer-extension-boundary";
export const CONTROL_PLANE_C1_ORDER_ID = "C1";
// GAP-001 is an evidence-only continuation of the already-created C1
// boundary.  It is intentionally a different order/capability from the
// creation route above: existing C1 records may be advanced only as an exact
// proof/checkpoint pair, never recreated or overwritten opportunistically.
export const CONTROL_PLANE_C1_EVIDENCE_UPDATE_VERSION = 1;
export const CONTROL_PLANE_C1_EVIDENCE_UPDATE_ORDER_ID = "GAP-001-Luna-001-WRITER-CONTRACT-001";
export const CONTROL_PLANE_C1_EVIDENCE_UPDATE_CAPABILITY = "control-plane.extension-evidence-update.v1";
export const CONTROL_PLANE_C1_EVIDENCE_UPDATE_STATUS = "pending";
export const CONTROL_PLANE_EXTENSION_CAPABILITY = "control-plane.extension.v1";
export const CONTROL_PLANE_EXTENSION_ALLOWED_PATHS = Object.freeze([
  "build/tools/output_budget_integrity.mjs",
  "build/tools/tests/output_budget_integrity.test.mjs",
  ".codex/proofs/C1.json",
  ".codex/checkpoints/C1.json",
]);
export const CONTROL_PLANE_C1_ALLOWED_PATHS = CONTROL_PLANE_EXTENSION_ALLOWED_PATHS;
export const CONTROL_PLANE_EXTENSION_SOURCE_PATHS = Object.freeze([
  "build/tools/output_budget_integrity.mjs",
  "build/tools/tests/output_budget_integrity.test.mjs",
]);
export const CONTROL_PLANE_EXTENSION_ARTIFACT_PATHS = Object.freeze([
  ".codex/proofs/C1.json",
  ".codex/checkpoints/C1.json",
]);
export const CONTROL_PLANE_EXTENSION_FORBIDDEN_ACTIONS = Object.freeze([
  "c0-proof-write",
  "c0-checkpoint-write",
  "c0-authority-write",
  "episode-runtime-mutation",
  "provider-network-egress",
  "production-launch",
  "gate-repin",
  "destructive-cleanup",
  "path-alias-or-traversal",
  "canonical-writer-bypass",
]);

const ALLOWED = new Set(CONTROL_PLANE_ALLOWED_PATHS);
const EXTENSION_ALLOWED = new Set(CONTROL_PLANE_EXTENSION_ALLOWED_PATHS);
const EXTENSION_SOURCE = new Set(CONTROL_PLANE_EXTENSION_SOURCE_PATHS);
const EXTENSION_ARTIFACTS = new Set(CONTROL_PLANE_EXTENSION_ARTIFACT_PATHS);
const HEX64 = /^[a-f0-9]{64}$/i;
const HEX40 = /^[a-f0-9]{40}$/i;
const ABSENT = "ABSENT";
const AUTHORITY_KEYS = [
  "schemaVersion", "recordType", "status", "delegationId", "principal", "owner",
  "authorityScope", "capabilities", "orderId", "allowedPaths", "forbiddenActions",
  "authoritySource", "binding", "ownership",
];
const SOURCE_KEYS = ["kind", "delegationId", "orderId", "principal"];
const BINDING_KEYS = ["repoRoot", "branch", "revision"];
const OWNERSHIP_KEYS = ["mode", "writer", "owner"];

const fail = (code, message, details = {}) => {
  const error = new Error(message);
  error.code = code;
  Object.assign(error, details);
  throw error;
};

const sorted = values => [...values].sort();
const sameArray = (a, b) => Array.isArray(a) && a.length === b.length && a.every((v, i) => v === b[i]);
const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const json = value => JSON.stringify(value, null, 2) + "\n";
const rel = value => String(value || "").replaceAll("\\", "/");
const canonical = value => path.normalize(path.resolve(value)).replace(/[\\/]$/, "").toLowerCase();
const now = () => new Date().toISOString();

function exactKeys(value, expected, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail("CONTROL_PLANE_SCHEMA", `${label} must be an object`);
  const actual = Object.keys(value).sort();
  if (!sameArray(actual, sorted(expected))) fail("CONTROL_PLANE_SCHEMA", `${label} contains unknown or missing fields`, { actual, expected: sorted(expected) });
}

export function normalizeAllowedPath(value) {
  const normalized = rel(value);
  if (!normalized || normalized.startsWith("/") || /^[A-Za-z]:/.test(normalized) || normalized.split("/").includes(".."))
    fail("CONTROL_PLANE_PATH", `path is not repository-relative: ${value}`);
  if (!ALLOWED.has(normalized)) fail("CONTROL_PLANE_PATH", `path is outside the C0 allow-list: ${normalized}`);
  return normalized;
}

// Unlike the C0 compatibility normalizer, the C1 contract is intentionally
// literal.  Backslashes, dot segments, case variants, duplicate separators and
// other aliases are rejected before path resolution.
export function normalizeExtensionPath(value) {
  if (typeof value !== "string" || value.length === 0 || value.trim() !== value || value.includes("\\") || value.includes("//"))
    fail("CONTROL_PLANE_PATH", `C1 path is not a literal repository-relative path: ${value}`);
  if (value.startsWith("/") || /^[A-Za-z]:/.test(value) || value.split("/").some(segment => segment === "." || segment === ".."))
    fail("CONTROL_PLANE_PATH", `C1 path is not a literal repository-relative path: ${value}`);
  if (!EXTENSION_ALLOWED.has(value)) fail("CONTROL_PLANE_PATH", `path is outside the C1 extension allow-list: ${value}`);
  return value;
}

function extensionTargetPath(root, value) {
  const normalized = normalizeExtensionPath(value);
  const resolved = path.resolve(root, ...normalized.split("/"));
  const rootKey = canonical(root);
  if (!(canonical(resolved) === rootKey || canonical(resolved).startsWith(`${rootKey}${path.sep}`)))
    fail("CONTROL_PLANE_PATH", `resolved C1 path escaped repository root: ${normalized}`);
  return { normalized, resolved };
}

function targetPath(root, value) {
  const normalized = normalizeAllowedPath(value);
  const resolved = path.resolve(root, ...normalized.split("/"));
  const rootKey = canonical(root);
  if (!(canonical(resolved) === rootKey || canonical(resolved).startsWith(`${rootKey}${path.sep}`)))
    fail("CONTROL_PLANE_PATH", `resolved path escaped repository root: ${normalized}`);
  return { normalized, resolved };
}

export function fileSha256(file) {
  if (!fs.existsSync(file)) return ABSENT;
  const stat = fs.statSync(file);
  if (!stat.isFile()) fail("CONTROL_PLANE_PREIMAGE", `preimage is not a regular file: ${file}`);
  return sha256(fs.readFileSync(file));
}

export function resolveRepositoryBinding(root = process.cwd()) {
  const repoRoot = execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const branch = execFileSync("git", ["symbolic-ref", "--short", "HEAD"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const revision = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  return { repoRoot: path.resolve(repoRoot), branch, revision };
}

export function validateAuthorityRecord(record, { binding = null } = {}) {
  exactKeys(record, AUTHORITY_KEYS, "authority record");
  if (record.schemaVersion !== 2 || record.recordType !== "build1-authority") fail("CONTROL_PLANE_SCHEMA", "unsupported authority record discriminator");
  if (record.status !== "active") fail("CONTROL_PLANE_AUTHORITY", "authority record is not active");
  if (record.delegationId !== CONTROL_PLANE_DELEGATION_ID || record.principal !== CONTROL_PLANE_PRINCIPAL || record.owner !== CONTROL_PLANE_OWNER || record.authorityScope !== CONTROL_PLANE_SCOPE || record.orderId !== CONTROL_PLANE_ORDER_ID)
    fail("CONTROL_PLANE_AUTHORITY", "authority record has an invalid principal, owner, scope, order or delegation");
  if (!sameArray(record.capabilities, [CONTROL_PLANE_CAPABILITY])) fail("CONTROL_PLANE_AUTHORITY", "unknown or escalated capability");
  if (!sameArray(record.allowedPaths, CONTROL_PLANE_ALLOWED_PATHS)) fail("CONTROL_PLANE_AUTHORITY", "authority allow-list does not match C0");
  if (!sameArray(record.forbiddenActions, CONTROL_PLANE_FORBIDDEN_ACTIONS)) fail("CONTROL_PLANE_AUTHORITY", "authority forbidden-action list does not match C0");
  exactKeys(record.authoritySource, SOURCE_KEYS, "authoritySource");
  if (record.authoritySource.kind !== "astra-order" || record.authoritySource.delegationId !== CONTROL_PLANE_DELEGATION_ID || record.authoritySource.orderId !== CONTROL_PLANE_ORDER_ID || record.authoritySource.principal !== CONTROL_PLANE_PRINCIPAL)
    fail("CONTROL_PLANE_AUTHORITY", "authority source is not the accepted Astra C0 order");
  exactKeys(record.binding, BINDING_KEYS, "authority binding");
  if (!record.binding.repoRoot || record.binding.branch !== "codex/astra" || !HEX40.test(record.binding.revision)) fail("CONTROL_PLANE_BINDING", "authority binding is malformed");
  if (binding && (canonical(record.binding.repoRoot) !== canonical(binding.repoRoot) || record.binding.branch !== binding.branch || record.binding.revision !== binding.revision))
    fail("CONTROL_PLANE_BINDING", "authority binding does not match the live repository binding");
  exactKeys(record.ownership, OWNERSHIP_KEYS, "authority ownership");
  if (record.ownership.mode !== "exclusive" || record.ownership.writer !== "build/tools/control_plane_writer.mjs" || record.ownership.owner !== CONTROL_PLANE_OWNER)
    fail("CONTROL_PLANE_AUTHORITY", "authority ownership is not exclusive to the C0 writer");
  return record;
}

export function createAuthorityRecord(binding) {
  const record = {
    schemaVersion: 2,
    recordType: "build1-authority",
    status: "active",
    delegationId: CONTROL_PLANE_DELEGATION_ID,
    principal: CONTROL_PLANE_PRINCIPAL,
    owner: CONTROL_PLANE_OWNER,
    authorityScope: CONTROL_PLANE_SCOPE,
    capabilities: [CONTROL_PLANE_CAPABILITY],
    orderId: CONTROL_PLANE_ORDER_ID,
    allowedPaths: [...CONTROL_PLANE_ALLOWED_PATHS],
    forbiddenActions: [...CONTROL_PLANE_FORBIDDEN_ACTIONS],
    authoritySource: { kind: "astra-order", delegationId: CONTROL_PLANE_DELEGATION_ID, orderId: CONTROL_PLANE_ORDER_ID, principal: CONTROL_PLANE_PRINCIPAL },
    binding: { repoRoot: path.resolve(binding.repoRoot), branch: binding.branch, revision: binding.revision },
    ownership: { mode: "exclusive", writer: "build/tools/control_plane_writer.mjs", owner: CONTROL_PLANE_OWNER },
  };
  return validateAuthorityRecord(record);
}

function readJson(file, code = "CONTROL_PLANE_SCHEMA") {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (error) { fail(code, `invalid JSON at ${file}: ${error.message}`); }
}

function writeDirect(file, value, { exclusive = false } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const flags = exclusive ? "wx" : "w";
  const fd = fs.openSync(file, flags);
  try {
    const payload = Buffer.isBuffer(value) ? value : (typeof value === "string" ? value : json(value));
    fs.writeFileSync(fd, payload);
    fs.fsyncSync(fd);
  }
  finally { fs.closeSync(fd); }
}

function updatePending(file, pending) {
  writeDirect(file, pending);
}

function validateChanges(root, changes, binding) {
  if (!Array.isArray(changes) || !changes.length) fail("CONTROL_PLANE_SCHEMA", "C0 requires at least one change");
  const seen = new Set();
  const checked = [];
  for (const change of changes) {
    exactKeys(change, ["path", "expectedSha256", "content"], "change");
    const target = targetPath(root, change.path);
    if (seen.has(target.normalized)) fail("CONTROL_PLANE_PATH", `duplicate change path: ${target.normalized}`);
    seen.add(target.normalized);
    if (!(typeof change.content === "string" || Buffer.isBuffer(change.content))) fail("CONTROL_PLANE_SCHEMA", `content must be text or bytes: ${target.normalized}`);
    if (!(change.expectedSha256 === ABSENT || HEX64.test(String(change.expectedSha256)))) fail("CONTROL_PLANE_PREIMAGE", `invalid expected preimage for ${target.normalized}`);
    const current = fileSha256(target.resolved);
    if (current.toLowerCase() !== String(change.expectedSha256).toLowerCase()) fail("CONTROL_PLANE_PREIMAGE", `preimage mismatch for ${target.normalized}`, { expected: change.expectedSha256, actual: current });
    const bytes = Buffer.isBuffer(change.content) ? change.content : Buffer.from(change.content, "utf8");
    const postSha256 = sha256(bytes);
    if (target.normalized === "build/runtime/build1_authority.json") {
      const authority = JSON.parse(bytes.toString("utf8"));
      validateAuthorityRecord(authority, { binding });
    }
    checked.push({ path: target.normalized, resolved: target.resolved, expectedSha256: change.expectedSha256, postSha256, bytes });
  }
  return checked;
}

// Validate a prospective C1 source/test change set without writing anything.
// This is exported so a boundary order can prove exact-path acceptance while
// deliberately leaving the future source and test files absent.
export function validateExtensionChanges(root, changes = [], binding = null) {
  if (!Array.isArray(changes)) fail("CONTROL_PLANE_SCHEMA", "C1 changes must be an array");
  const seen = new Set();
  const checked = [];
  for (const change of changes) {
    exactKeys(change, ["path", "expectedSha256", "content"], "C1 change");
    const target = extensionTargetPath(root, change.path);
    if (!EXTENSION_SOURCE.has(target.normalized))
      fail("CONTROL_PLANE_PATH", `C1 boundary changes may not write proof/checkpoint artifacts: ${target.normalized}`);
    if (seen.has(target.normalized)) fail("CONTROL_PLANE_PATH", `duplicate C1 change path: ${target.normalized}`);
    seen.add(target.normalized);
    if (!(typeof change.content === "string" || Buffer.isBuffer(change.content))) fail("CONTROL_PLANE_SCHEMA", `C1 content must be text or bytes: ${target.normalized}`);
    if (!(change.expectedSha256 === ABSENT || HEX64.test(String(change.expectedSha256)))) fail("CONTROL_PLANE_PREIMAGE", `invalid expected C1 preimage for ${target.normalized}`);
    const current = fileSha256(target.resolved);
    if (current.toLowerCase() !== String(change.expectedSha256).toLowerCase()) fail("CONTROL_PLANE_PREIMAGE", `C1 preimage mismatch for ${target.normalized}`, { expected: change.expectedSha256, actual: current });
    const bytes = Buffer.isBuffer(change.content) ? change.content : Buffer.from(change.content, "utf8");
    checked.push({ path: target.normalized, resolved: target.resolved, expectedSha256: change.expectedSha256, postSha256: sha256(bytes), bytes });
  }
  return checked;
}

// Capture only immutable C0 anchors.  The target episode is represented by the exact
// unchanged attestation already committed in C0; C1 has no path capable of
// changing that scope.
function captureC0Anchors(root, c0) {
  const paths = [
    ".codex/proofs/C0.json",
    ".codex/worker-checkpoints/C0.json",
    "build/runtime/build1_authority.json",
  ];
  return {
    files: Object.fromEntries(paths.map(file => [file, fileSha256(path.join(root, ...file.split("/")))])),
    episodeStateUnchanged: c0.proof.episodeStateUnchanged,
    transactionId: c0.transaction.transactionId,
  };
}

function assertC0AnchorsUnchanged(root, before, c0) {
  const after = captureC0Anchors(root, c0);
  if (JSON.stringify(after) !== JSON.stringify(before)) fail("CONTROL_PLANE_INCONSISTENT", "C1 changed a protected C0 or acceptance episode anchor");
  return after;
}

function assertExtensionArtifactsAbsent(root) {
  for (const file of CONTROL_PLANE_EXTENSION_ALLOWED_PATHS) {
    const target = path.join(root, ...file.split("/"));
    if (fs.existsSync(target)) fail("CONTROL_PLANE_PREIMAGE", `C1 artifact or future source already exists: ${file}`);
  }
}

function assertExactSourcePostimages(root, declared) {
  if (!declared || typeof declared !== "object" || Array.isArray(declared))
    fail("CONTROL_PLANE_SCHEMA", "C1 evidence update requires output-budget source/test postimages");
  const keys = Object.keys(declared).sort();
  const expected = [...CONTROL_PLANE_EXTENSION_SOURCE_PATHS].sort();
  if (!sameArray(keys, expected))
    fail("CONTROL_PLANE_PATH", "C1 evidence update source/test postimage declaration is not exact", { actual: keys, expected });
  const observed = {};
  for (const file of CONTROL_PLANE_EXTENSION_SOURCE_PATHS) {
    const value = String(declared[file]);
    if (value !== ABSENT && !HEX64.test(value))
      fail("CONTROL_PLANE_PREIMAGE", `invalid declared C1 source/test postimage for ${file}`);
    const actual = fileSha256(path.join(root, ...file.split("/")));
    if (actual.toLowerCase() !== value.toLowerCase())
      fail("CONTROL_PLANE_PREIMAGE", `C1 source/test postimage mismatch for ${file}`, { expected: value, actual });
    observed[file] = actual;
  }
  return observed;
}

function c1PairPaths(root) {
  return {
    proofPath: path.join(root, ".codex/proofs/C1.json"),
    checkpointPath: path.join(root, ".codex/checkpoints/C1.json"),
  };
}

function readC1Pair(root, proofPreimageSha256, checkpointPreimageSha256) {
  const { proofPath, checkpointPath } = c1PairPaths(root);
  for (const [file, expected] of [[proofPath, proofPreimageSha256], [checkpointPath, checkpointPreimageSha256]]) {
    if (!HEX64.test(String(expected))) fail("CONTROL_PLANE_PREIMAGE", `invalid C1 evidence preimage for ${file}`);
    const actual = fileSha256(file);
    if (actual === ABSENT || actual.toLowerCase() !== String(expected).toLowerCase())
      fail("CONTROL_PLANE_PREIMAGE", `C1 evidence preimage mismatch for ${file}`, { expected, actual });
  }
  const proof = readJson(proofPath);
  const checkpoint = readJson(checkpointPath);
  if (proof.proofType !== "C1" || checkpoint.recordType !== "control-plane-extension-transaction")
    fail("CONTROL_PLANE_INCONSISTENT", "C1 evidence pair has an invalid discriminator");
  if (proof.transactionId !== checkpoint.transactionId)
    fail("CONTROL_PLANE_INCONSISTENT", "C1 proof/checkpoint transaction IDs differ");
  return { proofPath, checkpointPath, proof, checkpoint };
}

function assertUpdateAnchors(root, before, c0, sourcePostimages) {
  const after = captureC0Anchors(root, c0);
  if (JSON.stringify(after) !== JSON.stringify(before))
    fail("CONTROL_PLANE_INCONSISTENT", "C1 evidence update changed a protected C0 or acceptance episode anchor");
  assertExactSourcePostimages(root, sourcePostimages);
  return after;
}

function removeIfExists(file) {
  try { fs.rmSync(file, { force: true }); } catch {}
}

/**
 * Advance an existing C1 boundary record without recreating it.  This route
 * is deliberately pair-based: exact proof/checkpoint preimages are required,
 * both records are staged and revalidated, and a failed second rename rolls
 * the first rename back before the error is surfaced.
 */
export function writeControlPlaneExtensionEvidenceUpdate({
  root = process.cwd(),
  orderId = CONTROL_PLANE_C1_EVIDENCE_UPDATE_ORDER_ID,
  owner = CONTROL_PLANE_OWNER,
  delegationId = CONTROL_PLANE_DELEGATION_ID,
  expectedBinding,
  bindingResolver = resolveRepositoryBinding,
  proofPreimageSha256,
  checkpointPreimageSha256,
  outputBudgetPostimages,
  sourceTestPostimages,
  testsResults,
  unresolvedFailures = [],
  nextPermittedAction = "GAP-001 pending; await Astra before any output-budget source/test implementation order",
  transactionId = `C1-EVIDENCE-${crypto.randomUUID()}`,
  injectFailure = null,
} = {}) {
  if (orderId !== CONTROL_PLANE_C1_EVIDENCE_UPDATE_ORDER_ID || owner !== CONTROL_PLANE_OWNER || delegationId !== CONTROL_PLANE_DELEGATION_ID)
    fail("CONTROL_PLANE_AUTHORITY", "C1 evidence update rejected order, owner or delegation scope");
  if (!Array.isArray(unresolvedFailures)) fail("CONTROL_PLANE_SCHEMA", "C1 unresolvedFailures must be an array");
  const binding = bindingResolver(root);
  if (!expectedBinding || canonical(binding.repoRoot) !== canonical(expectedBinding.repoRoot) || binding.branch !== expectedBinding.branch || binding.revision !== expectedBinding.revision)
    fail("CONTROL_PLANE_BINDING", "live repository binding does not match the exact GAP-001 order");
  // The exact live binding was already checked above.  Reading C0 without a
  // second git probe keeps this pure fixture-capable while still requiring the
  // committed C0 transaction to carry a self-consistent binding.
  const c0 = readControlPlaneState(root, { resolveBinding: false });
  const c0Before = captureC0Anchors(root, c0);
  const sourceDeclaration = outputBudgetPostimages ?? sourceTestPostimages;
  const sourcePostimages = assertExactSourcePostimages(root, sourceDeclaration);
  const pair = readC1Pair(root, proofPreimageSha256, checkpointPreimageSha256);
  if (pair.proof.binding?.revision !== binding.revision || pair.checkpoint.binding?.revision !== binding.revision)
    fail("CONTROL_PLANE_BINDING", "C1 evidence pair binding is stale");
  if (pair.proof.delegationId !== delegationId || pair.checkpoint.delegationId !== delegationId)
    fail("CONTROL_PLANE_AUTHORITY", "C1 evidence pair delegation is stale or mismatched");
  if (injectFailure === "preflight") fail("CONTROL_PLANE_WRITE", "injected C1 staging failure");

  const update = {
    version: CONTROL_PLANE_C1_EVIDENCE_UPDATE_VERSION,
    recordType: "c1-evidence-update",
    orderId: CONTROL_PLANE_C1_EVIDENCE_UPDATE_ORDER_ID,
    owner,
    delegationId,
    capability: CONTROL_PLANE_C1_EVIDENCE_UPDATE_CAPABILITY,
    status: CONTROL_PLANE_C1_EVIDENCE_UPDATE_STATUS,
    transactionId,
    proofPreimageSha256: String(proofPreimageSha256).toLowerCase(),
    checkpointPreimageSha256: String(checkpointPreimageSha256).toLowerCase(),
    outputBudgetPostimages: sourcePostimages,
    testsResults: testsResults || { status: "not-supplied" },
    unresolvedFailures,
    nextPermittedAction,
    committedAt: now(),
  };
  const nextCheckpoint = { ...pair.checkpoint, evidenceUpdate: update };
  const checkpointBytes = Buffer.from(json(nextCheckpoint), "utf8");
  const nextCheckpointSha256 = sha256(checkpointBytes);
  const nextProof = { ...pair.proof, evidenceUpdate: update, checkpointSha256: nextCheckpointSha256 };
  const proofBytes = Buffer.from(json(nextProof), "utf8");
  const paths = c1PairPaths(root);
  const stageTag = `.c1-evidence-${process.pid}-${crypto.randomUUID()}`;
  const stagedCheckpoint = `${paths.checkpointPath}.${stageTag}.checkpoint.tmp`;
  const stagedProof = `${paths.proofPath}.${stageTag}.proof.tmp`;
  const backupCheckpoint = `${paths.checkpointPath}.${stageTag}.checkpoint.bak`;
  const backupProof = `${paths.proofPath}.${stageTag}.proof.bak`;
  let checkpointMoved = false;
  let proofMoved = false;
  let rollbackFailed = false;
  try {
    writeDirect(stagedCheckpoint, checkpointBytes);
    writeDirect(stagedProof, proofBytes);
    if (injectFailure === "staging") fail("CONTROL_PLANE_WRITE", "injected C1 staging failure");
    if (fileSha256(stagedCheckpoint).toLowerCase() !== sha256(checkpointBytes) || fileSha256(stagedProof).toLowerCase() !== sha256(proofBytes))
      fail("CONTROL_PLANE_WRITE", "C1 staged postimage mismatch");
    // Deterministic fault hooks exercise the same race checks used in normal
    // operation; they are only useful to the offline boundary matrix.
    if (injectFailure === "concurrent-preimage") {
      fs.writeFileSync(paths.proofPath, `${json(pair.proof)}\n`);
    }
    if (injectFailure === "anchor-change") {
      const c0Path = path.join(root, ".codex/proofs/C0.json");
      fs.writeFileSync(c0Path, `${json(c0.proof)}\n`);
    }
    // Detect changes made while staging, before any final path is moved.
    if (fileSha256(paths.proofPath).toLowerCase() !== String(proofPreimageSha256).toLowerCase() || fileSha256(paths.checkpointPath).toLowerCase() !== String(checkpointPreimageSha256).toLowerCase())
      fail("CONTROL_PLANE_BUSY", "C1 evidence pair changed concurrently before commit");
    assertUpdateAnchors(root, c0Before, c0, sourcePostimages);
    fs.renameSync(paths.checkpointPath, backupCheckpoint);
    checkpointMoved = true;
    if (injectFailure === "commit-checkpoint") fail("CONTROL_PLANE_WRITE", "injected C1 commit failure");
    fs.renameSync(stagedCheckpoint, paths.checkpointPath);
    if (injectFailure === "commit-proof") fail("CONTROL_PLANE_WRITE", "injected C1 commit failure");
    fs.renameSync(paths.proofPath, backupProof);
    proofMoved = true;
    fs.renameSync(stagedProof, paths.proofPath);
    if (fileSha256(paths.checkpointPath).toLowerCase() !== sha256(checkpointBytes) || fileSha256(paths.proofPath).toLowerCase() !== sha256(proofBytes))
      fail("CONTROL_PLANE_WRITE", "C1 final pair postimage mismatch");
    assertUpdateAnchors(root, c0Before, c0, sourcePostimages);
    return { proofPath: paths.proofPath, checkpointPath: paths.checkpointPath, proof: nextProof, checkpoint: nextCheckpoint, c0AnchorsBefore: c0Before, c0AnchorsAfter: captureC0Anchors(root, c0) };
  } catch (error) {
    // Best-effort rollback is part of the fail-closed pair protocol.  If a
    // rollback itself fails, leave the original backups and surface that fact.
    try {
      if (proofMoved) removeIfExists(paths.proofPath);
      if (checkpointMoved) removeIfExists(paths.checkpointPath);
      if (proofMoved && fs.existsSync(backupProof)) fs.renameSync(backupProof, paths.proofPath);
      if (checkpointMoved && fs.existsSync(backupCheckpoint)) fs.renameSync(backupCheckpoint, paths.checkpointPath);
    } catch (rollbackError) {
      rollbackFailed = true;
      error.code = "CONTROL_PLANE_ROLLBACK";
      error.rollbackError = rollbackError.message;
    }
    throw error;
  } finally {
    removeIfExists(stagedCheckpoint); removeIfExists(stagedProof);
    if (!rollbackFailed) { removeIfExists(backupCheckpoint); removeIfExists(backupProof); }
  }
}

export const writeC1EvidenceUpdateTransaction = writeControlPlaneExtensionEvidenceUpdate;

export function readControlPlaneState(root = process.cwd(), { resolveBinding = true } = {}) {
  const pending = path.join(root, ".codex/worker-checkpoints/C0.pending.json");
  const checkpoint = path.join(root, ".codex/worker-checkpoints/C0.json");
  if (fs.existsSync(pending)) fail("CONTROL_PLANE_PENDING", "C0 has a pending or inconsistent transaction");
  if (!fs.existsSync(checkpoint)) fail("CONTROL_PLANE_MISSING", "C0 checkpoint is absent");
  const transaction = readJson(checkpoint);
  if (transaction.schemaVersion !== 1 || transaction.recordType !== "control-plane-transaction" || transaction.status !== "committed") fail("CONTROL_PLANE_INCONSISTENT", "C0 checkpoint is not a committed transaction");
  const binding = resolveBinding ? resolveRepositoryBinding(root) : transaction.binding;
  if (transaction.binding?.repoRoot !== binding.repoRoot || transaction.binding?.branch !== binding.branch || transaction.binding?.revision !== binding.revision) fail("CONTROL_PLANE_BINDING", "C0 checkpoint binding does not match live binding");
  const authority = readJson(path.join(root, "build/runtime/build1_authority.json"));
  validateAuthorityRecord(authority, { binding });
  const proofFile = path.join(root, ".codex/proofs/C0.json");
  if (!fs.existsSync(proofFile)) fail("CONTROL_PLANE_INCONSISTENT", "C0 proof is absent");
  const proof = readJson(proofFile);
  if (proof.schemaVersion !== 1 || proof.proofType !== "C0" || proof.transactionId !== transaction.transactionId) fail("CONTROL_PLANE_INCONSISTENT", "C0 proof does not match the committed transaction");
  return { transaction, authority, proof };
}

export function writeControlPlaneTransaction({
  root = process.cwd(),
  orderId = CONTROL_PLANE_ORDER_ID,
  owner = CONTROL_PLANE_OWNER,
  delegationId = CONTROL_PLANE_DELEGATION_ID,
  expectedBinding,
  bindingResolver = resolveRepositoryBinding,
  changes,
  episodeStateUnchanged,
  staleReconciliation,
  testsResults,
  packetHead = null,
  unresolvedFailures = [],
  nextPermittedAction = "Await Astra review before any downstream order",
  transactionId = crypto.randomUUID(),
  resume = false,
} = {}) {
  if (orderId !== CONTROL_PLANE_ORDER_ID || owner !== CONTROL_PLANE_OWNER || delegationId !== CONTROL_PLANE_DELEGATION_ID) fail("CONTROL_PLANE_AUTHORITY", "C0 writer rejected order/owner/delegation scope");
  const binding = bindingResolver(root);
  if (!expectedBinding || canonical(binding.repoRoot) !== canonical(expectedBinding.repoRoot) || binding.branch !== expectedBinding.branch || binding.revision !== expectedBinding.revision)
    fail("CONTROL_PLANE_BINDING", "live repository binding does not match the exact Astra order");
  const checked = validateChanges(root, changes, binding);
  if (packetHead !== null && packetHead !== binding.revision) fail("CONTROL_PLANE_BINDING", "packet HEAD does not match the live source revision");
  if (!Array.isArray(unresolvedFailures)) fail("CONTROL_PLANE_SCHEMA", "unresolvedFailures must be an array");
  const pendingPath = path.join(root, ".codex/worker-checkpoints/C0.pending.json");
  const checkpointPath = path.join(root, ".codex/worker-checkpoints/C0.json");
  const proofPath = path.join(root, ".codex/proofs/C0.json");
  let pending;
  if (fs.existsSync(pendingPath)) {
    const existing = readJson(pendingPath);
    if (!resume || existing.transactionId !== transactionId || existing.orderId !== orderId || existing.owner !== owner || existing.delegationId !== delegationId || existing.status === "committed")
      fail("CONTROL_PLANE_BUSY", "an existing C0 pending checkpoint owns the writer");
    if (existing.binding?.revision !== binding.revision || existing.binding?.branch !== binding.branch || canonical(existing.binding?.repoRoot) !== canonical(binding.repoRoot))
      fail("CONTROL_PLANE_BINDING", "pending C0 checkpoint has a mismatched repository binding");
    pending = existing;
    // A same-owner retry may only reconcile the writer's own preflight failure
    // before any target path was written.  Preserve the stale record in the
    // journal; never silently relabel a partially-applied transaction.
    if (pending.status === "inconsistent" && pending.error?.code === "CONTROL_PLANE_WRITE" && !pending.journal.some(row => row.phase === "path-written")) {
      pending.changedPaths = checked.map(item => ({ path: item.path, expectedSha256: item.expectedSha256, postSha256: item.postSha256 }));
      pending.status = "pending";
      pending.journal.push({ phase: "same-owner-preimage-reconciled", at: now(), priorError: pending.error });
      delete pending.error;
      updatePending(pendingPath, pending);
    }
  } else {
    pending = {
      schemaVersion: 1,
      recordType: "control-plane-transaction",
      status: "pending",
      orderId,
      owner,
      delegationId,
      transactionId,
      binding,
      packetHead: packetHead || binding.revision,
      changedPaths: checked.map(item => ({ path: item.path, expectedSha256: item.expectedSha256, postSha256: item.postSha256 })),
      testsResults: testsResults || { status: "not-supplied" },
      unresolvedFailures,
      nextPermittedAction,
      journal: [{ phase: "prepared", at: now() }],
    };
    writeDirect(pendingPath, pending, { exclusive: true });
  }
  try {
    pending.journal.push({ phase: "preflight-validated", at: now() });
    updatePending(pendingPath, pending);
    for (const item of checked) {
      writeDirect(item.resolved, item.bytes);
      const actual = fileSha256(item.resolved);
      if (actual.toLowerCase() !== item.postSha256.toLowerCase()) fail("CONTROL_PLANE_WRITE", `postimage mismatch for ${item.path}`);
      pending.journal.push({ phase: "path-written", path: item.path, at: now() });
      updatePending(pendingPath, pending);
    }
    pending.status = "committed";
    pending.journal.push({ phase: "commit-ready", at: now() });
    updatePending(pendingPath, pending);
    fs.renameSync(pendingPath, checkpointPath);
    const proof = {
      schemaVersion: 1,
      proofType: "C0",
      transactionId,
      orderId,
      owner,
      delegationId,
      binding,
      changedPaths: pending.changedPaths,
      transactionHistory: pending.journal,
      packetHead: pending.packetHead,
      testsResults: pending.testsResults,
      unresolvedFailures: pending.unresolvedFailures,
      nextPermittedAction: pending.nextPermittedAction,
      episodeStateUnchanged: episodeStateUnchanged || { status: "not-supplied" },
      staleReconciliation: staleReconciliation || { status: "not-supplied" },
      testsResults: testsResults || { status: "not-supplied" },
      checkpointSha256: fileSha256(checkpointPath),
      committedAt: now(),
    };
    writeDirect(proofPath, proof);
    return { transaction: pending, proof, checkpointPath, proofPath };
  } catch (error) {
    if (fs.existsSync(pendingPath)) {
      try {
        pending.status = "inconsistent";
        pending.error = { code: error.code || "CONTROL_PLANE_WRITE", message: error.message };
        pending.journal.push({ phase: "inconsistent", at: now(), code: pending.error.code });
        updatePending(pendingPath, pending);
      } catch {}
    }
    throw error;
  }
}

/**
 * Publish the C1 writer-extension boundary record.  The boundary transaction
 * writes only `.codex/proofs/C1.json` and `.codex/checkpoints/C1.json`; future
 * output-budget source/test changes are validated, but intentionally not
 * materialized by this order.  A later Astra order may consume the literal
 * C1 contract through the same exported validator.
 */
export function writeControlPlaneExtensionTransaction({
  root = process.cwd(),
  orderId = CONTROL_PLANE_EXTENSION_ORDER_ID,
  owner = CONTROL_PLANE_OWNER,
  delegationId = CONTROL_PLANE_DELEGATION_ID,
  expectedBinding,
  bindingResolver = resolveRepositoryBinding,
  changes = [],
  packetHead = null,
  testsResults,
  unresolvedFailures = [],
  nextPermittedAction = "Await Astra review before any C1 implementation order",
  transactionId = `C1-${crypto.randomUUID()}`,
} = {}) {
  if (orderId !== CONTROL_PLANE_EXTENSION_ORDER_ID && orderId !== CONTROL_PLANE_C1_ORDER_ID)
    fail("CONTROL_PLANE_AUTHORITY", "C1 extension writer rejected order scope");
  if (owner !== CONTROL_PLANE_OWNER || delegationId !== CONTROL_PLANE_DELEGATION_ID)
    fail("CONTROL_PLANE_AUTHORITY", "C1 extension writer rejected owner or delegation scope");
  if (!Array.isArray(unresolvedFailures)) fail("CONTROL_PLANE_SCHEMA", "C1 unresolvedFailures must be an array");

  const binding = bindingResolver(root);
  if (!expectedBinding || canonical(binding.repoRoot) !== canonical(expectedBinding.repoRoot) || binding.branch !== expectedBinding.branch || binding.revision !== expectedBinding.revision)
    fail("CONTROL_PLANE_BINDING", "live repository binding does not match the exact Astra C1 order");
  if (packetHead !== null && packetHead !== binding.revision) fail("CONTROL_PLANE_BINDING", "C1 packet HEAD does not match the live source revision");

  // C0 must be valid before C1 can be considered.  This also rejects any
  // pending/inconsistent C0 transaction and prevents a C1 order from becoming
  // an alternate authority path.
  const c0 = readControlPlaneState(root);
  const c0Before = captureC0Anchors(root, c0);
  assertExtensionArtifactsAbsent(root);
  const checked = validateExtensionChanges(root, changes, binding);

  const sourceStatus = CONTROL_PLANE_EXTENSION_SOURCE_PATHS.map(file => ({
    path: file,
    status: "ABSENT",
    sha256: ABSENT,
  }));
  const changedPaths = checked.map(item => ({ path: item.path, expectedSha256: item.expectedSha256, postSha256: item.postSha256, materialized: false }));
  const tests = testsResults || { status: "not-supplied" };
  const checkpointPath = path.join(root, ".codex/checkpoints/C1.json");
  const proofPath = path.join(root, ".codex/proofs/C1.json");
  const checkpoint = {
    schemaVersion: CONTROL_PLANE_EXTENSION_VERSION,
    recordType: "control-plane-extension-transaction",
    extensionType: "writer-boundary",
    status: "committed",
    orderId: CONTROL_PLANE_EXTENSION_ORDER_ID,
    requestedOrderId: orderId,
    owner,
    delegationId,
    capability: CONTROL_PLANE_EXTENSION_CAPABILITY,
    transactionId,
    binding,
    packetHead: packetHead || binding.revision,
    authorizedPaths: [...CONTROL_PLANE_EXTENSION_ALLOWED_PATHS],
    futureSourcePaths: sourceStatus,
    changedPaths,
    testsResults: tests,
    unresolvedFailures,
    nextPermittedAction,
    c0Anchors: c0Before,
    forbiddenActions: [...CONTROL_PLANE_EXTENSION_FORBIDDEN_ACTIONS],
    committedAt: now(),
  };
  // Exclusive creation is intentional: an existing C1 artifact is never
  // overwritten or retried implicitly.
  writeDirect(checkpointPath, checkpoint, { exclusive: true });
  const checkpointSha256 = fileSha256(checkpointPath);
  const proof = {
    schemaVersion: CONTROL_PLANE_EXTENSION_VERSION,
    proofType: "C1",
    extensionType: "writer-boundary",
    transactionId,
    orderId: CONTROL_PLANE_EXTENSION_ORDER_ID,
    requestedOrderId: orderId,
    owner,
    delegationId,
    capability: CONTROL_PLANE_EXTENSION_CAPABILITY,
    binding,
    packetHead: checkpoint.packetHead,
    authorizedPaths: [...CONTROL_PLANE_EXTENSION_ALLOWED_PATHS],
    futureSourcePaths: sourceStatus,
    changedPaths,
    transactionHistory: [{ phase: "preflight-validated", at: checkpoint.committedAt }, { phase: "checkpoint-written", path: ".codex/checkpoints/C1.json", at: checkpoint.committedAt }, { phase: "proof-written", path: ".codex/proofs/C1.json", at: now() }],
    testsResults: tests,
    unresolvedFailures,
    nextPermittedAction,
    c0AnchorsBefore: c0Before,
    episodeStateUnchanged: c0Before.episodeStateUnchanged,
    forbiddenActions: [...CONTROL_PLANE_EXTENSION_FORBIDDEN_ACTIONS],
    checkpointSha256,
    committedAt: now(),
  };
  writeDirect(proofPath, proof, { exclusive: true });
  const c0After = assertC0AnchorsUnchanged(root, c0Before, c0);
  if (fileSha256(checkpointPath) !== checkpointSha256) fail("CONTROL_PLANE_WRITE", "C1 checkpoint changed after commit");
  if (CONTROL_PLANE_EXTENSION_SOURCE_PATHS.some(file => fileSha256(path.join(root, ...file.split("/"))) !== ABSENT)) fail("CONTROL_PLANE_WRITE", "C1 boundary unexpectedly materialized a future source/test path");
  return { transaction: checkpoint, proof, checkpointPath, proofPath, c0AnchorsBefore: c0Before, c0AnchorsAfter: c0After };
}

export const writeC1ExtensionTransaction = writeControlPlaneExtensionTransaction;
