import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {evaluateProfilePackRealCanary, PROFILE_PACK_RECEIPT, validateProfilePackReceipt} from "./profile_pack.mjs";

export const PROFILE_PACK_ACCEPTANCE_KIND = "profilepack-real-canary-mechanism";
export const PROFILE_PACK_ACCEPTANCE_RELATIVE = "build/runtime/acceptance/profilepack-real-canary.json";

const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const norm = value => String(value || "").replaceAll("\\", "/");
const readJson = file => JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
const atomicJson = (file, value) => {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const tmp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(tmp, file);
};

function gitHead(root) {
  const result = spawnSync("git", ["-c", `safe.directory=${path.resolve(root)}`, "-C", root, "rev-parse", "HEAD"], {encoding: "utf8", windowsHide: true, shell: false});
  const head = result.status === 0 ? String(result.stdout || "").trim().toLowerCase() : null;
  if (!/^[a-f0-9]{40}$/.test(String(head || ""))) throw new Error("ProfilePack acceptance requires a current Git HEAD");
  return head;
}

function completedJobEvidence(root, jobId) {
  const parent = path.join(root, "production", "completed");
  if (!fs.existsSync(parent)) throw new Error("ProfilePack acceptance has no completed production root");
  const matches = [];
  for (const entry of fs.readdirSync(parent, {withFileTypes: true})) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const file = path.join(parent, entry.name, "job.json");
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) continue;
    try { if (readJson(file)?.jobId === jobId) matches.push(file); } catch { /* unreadable jobs cannot be proof */ }
  }
  if (matches.length !== 1) throw new Error(`ProfilePack acceptance requires exactly one completed canonical job for ${jobId}; found ${matches.length}`);
  const file = matches[0];
  return {path: norm(path.relative(root, file)), sha256: sha(fs.readFileSync(file))};
}

export function verifyProfilePackCanaryAcceptance(root, {doc, head, canaryEvaluator = evaluateProfilePackRealCanary} = {}) {
  const failures = [];
  const currentHead = String(head || "").toLowerCase();
  const profile = validateProfilePackReceipt(root);
  if (!profile.ok) failures.push(...profile.errors);
  let live = null;
  try { live = canaryEvaluator({root}); }
  catch (error) { failures.push(`ProfilePack real-canary evaluator failed: ${error.message}`); }
  if (live?.eligible !== true) failures.push(...(live?.failures || ["no real ProfilePack canary is eligible"]));
  const currentQualifiers = (live?.qualifyingJobs || []).filter(row => String(row?.engineCommit || "").toLowerCase() === currentHead);
  if (!currentQualifiers.length) failures.push("no qualifying real ProfilePack canary is bound to current exact HEAD");
  const acceptedJob = currentQualifiers.find(row => row.jobId === doc?.qualifyingJob?.jobId);
  if (!acceptedJob) failures.push("ProfilePack acceptance receipt is not bound to a current qualifying real job");
  if (profile.ok && doc?.profilePack?.channelId !== profile.receipt.channelId) failures.push("ProfilePack acceptance channelId differs from the live provenance receipt");
  if (profile.ok && doc?.profilePack?.packSha256 !== profile.receipt.packSha256) failures.push("ProfilePack acceptance pack hash differs from the live provenance receipt");
  if (live && doc?.profilePack?.channelId !== live.channelId) failures.push("ProfilePack acceptance channelId differs from the real-canary evaluator");
  if (live && doc?.profilePack?.packSha256 !== live.packSha256) failures.push("ProfilePack acceptance pack hash differs from the real-canary evaluator");
  return {ok: failures.length === 0, failures, live, qualifyingJob: acceptedJob || null};
}

export function writeProfilePackCanaryAcceptance({root = process.cwd(), head = null, canaryEvaluator = evaluateProfilePackRealCanary, now = () => new Date().toISOString()} = {}) {
  const git = String(head || gitHead(root)).toLowerCase();
  const profile = validateProfilePackReceipt(root);
  if (!profile.ok) return {ok: false, failures: profile.errors, receipt: null};
  const live = canaryEvaluator({root});
  const qualifiers = (live?.qualifyingJobs || []).filter(row => String(row?.engineCommit || "").toLowerCase() === git);
  if (live?.eligible !== true || !qualifiers.length) return {ok: false, failures: [...(live?.failures || []), "no qualifying real ProfilePack canary is bound to current exact HEAD"], receipt: null};
  const selected = [...qualifiers].sort((a, b) => String(a.jobId).localeCompare(String(b.jobId)))[0];
  const profileFile = path.join(root, ...PROFILE_PACK_RECEIPT.split("/"));
  const jobEvidence = completedJobEvidence(root, selected.jobId);
  const receipt = {
    schemaVersion: 1,
    status: "PASS",
    kind: PROFILE_PACK_ACCEPTANCE_KIND,
    gitHead: git,
    checks: [
      {id: "profilepack-provenance-current", status: "PASS"},
      {id: "real-s0-s30-canary-matches-profilepack", status: "PASS"},
      {id: "canary-engine-is-current-head", status: "PASS"},
    ],
    evidence: [
      {path: PROFILE_PACK_RECEIPT, sha256: sha(fs.readFileSync(profileFile))},
      jobEvidence,
    ],
    profilePack: {channelId: profile.receipt.channelId, packId: profile.receipt.packId, packSha256: profile.receipt.packSha256},
    qualifyingJob: {jobId: selected.jobId, episode: selected.episode, contextId: selected.contextId, engineCommit: selected.engineCommit},
    acceptedAt: now(),
    truthBoundary: "Generic ProfilePack real-canary mechanism acceptance only. This receipt is not a Build-1 terminal requirement; initialization, synthetic qualification, unit fixtures, or a receipt without a completed prospective real-production proof cannot satisfy this verifier.",
  };
  const checked = verifyProfilePackCanaryAcceptance(root, {doc: receipt, head: git, canaryEvaluator});
  if (!checked.ok) return {ok: false, failures: checked.failures, receipt: null};
  const file = path.join(root, ...PROFILE_PACK_ACCEPTANCE_RELATIVE.split("/"));
  atomicJson(file, receipt);
  return {ok: true, failures: [], receipt, file: PROFILE_PACK_ACCEPTANCE_RELATIVE};
}
