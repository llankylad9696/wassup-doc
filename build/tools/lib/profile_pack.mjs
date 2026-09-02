import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {assertValid} from "./schema_check.mjs";
import {resolveCreativeContract} from "./creative_director.mjs";
import {loadCompletedProductionJobs, validateProductionProofJob} from "./production_proof.mjs";

export const PROFILE_PACK_SCHEMA_VERSION = 1;
export const PROFILE_PACK_RECEIPT = "build/intelligence/profile_pack_receipt.json";
const SHA256_RE = /^[a-f0-9]{64}$/i;
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const json = file => JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
const stable = value => Array.isArray(value) ? value.map(stable) : value && typeof value === "object"
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value;
const canonicalJson = value => `${JSON.stringify(stable(value), null, 2)}\n`;

function atomicWrite(file, bytes) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const tmp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmp, bytes);
  fs.renameSync(tmp, file);
}

function activeWork(root) {
  for (const relative of ["production/inbox", "production/jobs"]) {
    const dir = path.join(root, relative);
    if (!fs.existsSync(dir)) continue;
    if (fs.readdirSync(dir, {withFileTypes: true}).some(entry => entry.isDirectory() && !entry.name.startsWith("."))) return relative;
  }
  return null;
}

function expectedOutputs(pack) {
  const profileMarkdown = pack.profileMarkdown.endsWith("\n") ? pack.profileMarkdown : `${pack.profileMarkdown}\n`;
  return [
    {path: "production/CHANNEL_PROFILE.md", bytes: profileMarkdown},
    {path: "build/intelligence/channel_profile.json", bytes: canonicalJson(pack.intelligence)},
  ];
}

export function validateProfilePack(root, pack) {
  const packSchema = json(path.join(root, "build/schemas/profile_pack.schema.json"));
  const channelSchema = json(path.join(root, "build/schemas/channel_profile.schema.json"));
  assertValid(pack, packSchema, "ProfilePack");
  assertValid(pack.intelligence, channelSchema, "ProfilePack.intelligence");
  if (pack.intelligence?.qualification?.synthetic === true) throw new Error("ProfilePack refuses synthetic qualification channel intelligence; a real channel pack must be project-owned data");
  const name = String(pack.channel?.name || "").trim();
  const match = String(pack.profileMarkdown || "").match(/^[-*]\s*Name:\s*(.+?)\s*$/m);
  if (!match || match[1].trim() !== name) throw new Error("ProfilePack profileMarkdown must contain '- Name: <channel>' matching channel.name");
  const contract = resolveCreativeContract(root, {channelProfile: pack.intelligence});
  return {
    ok: true,
    packId: pack.packId,
    channelId: pack.channelId,
    channelName: name,
    creativeContractSha256: contract.contractSha256,
  };
}

export function validateProfilePackReceipt(root, receipt = null) {
  const file = path.join(root, ...PROFILE_PACK_RECEIPT.split("/"));
  const doc = receipt || (fs.existsSync(file) ? json(file) : null);
  const errors = [];
  if (!doc || doc.schemaVersion !== 1 || doc.kind !== "profile-pack-workspace-initialization") errors.push("ProfilePack provenance receipt is missing or malformed");
  if (doc?.realCanaryProof !== false) errors.push("ProfilePack initialization receipt must not claim real-canary proof");
  if (!SHA256_RE.test(String(doc?.packSha256 || ""))) errors.push("ProfilePack receipt has no pack hash");
  if (!String(doc?.packId || "").trim() || !String(doc?.channelId || "").trim() || !String(doc?.channelName || "").trim()) errors.push("ProfilePack receipt identity is incomplete");
  const expectedPaths = ["build/intelligence/channel_profile.json", "production/CHANNEL_PROFILE.md"];
  const actualPaths = (doc?.outputs || []).map(output => String(output?.path || "").replaceAll("\\", "/")).sort();
  if (JSON.stringify(actualPaths) !== JSON.stringify(expectedPaths)) errors.push("ProfilePack receipt must bind exactly the canonical channel profile and channel-intelligence paths");
  for (const output of doc?.outputs || []) {
    const relative = String(output?.path || "").replaceAll("\\", "/");
    if (!relative || path.isAbsolute(relative) || relative.split("/").includes("..") || !SHA256_RE.test(String(output?.sha256 || ""))) {
      errors.push("ProfilePack receipt contains a malformed output binding");
      continue;
    }
    const target = path.join(root, ...relative.split("/"));
    if (!fs.existsSync(target) || !fs.statSync(target).isFile() || sha(fs.readFileSync(target)) !== output.sha256) errors.push(`ProfilePack output is missing or stale: ${relative}`);
  }
  return {ok: errors.length === 0, errors, receipt: doc};
}

export function initializeProfilePackWorkspace({root = process.cwd(), pack, packBytes = null, sourceLabel = "inline", now = () => new Date().toISOString()} = {}) {
  const validation = validateProfilePack(root, pack);
  const busy = activeWork(root);
  if (busy) throw new Error(`ProfilePack initialization refused while unfinished production work exists in ${busy}`);
  const sourceBytes = packBytes == null ? Buffer.from(canonicalJson(pack)) : Buffer.from(packBytes);
  const packSha256 = sha(sourceBytes);
  const receiptFile = path.join(root, ...PROFILE_PACK_RECEIPT.split("/"));
  if (fs.existsSync(receiptFile)) {
    const existing = json(receiptFile);
    const checked = validateProfilePackReceipt(root, existing);
    if (checked.ok && existing.packSha256 === packSha256 && existing.channelId === pack.channelId) return existing;
    throw new Error("ProfilePack initialization refused because an incompatible or stale provenance receipt already exists");
  }
  const outputs = expectedOutputs(pack);
  for (const output of outputs) {
    const file = path.join(root, ...output.path.split("/"));
    if (fs.existsSync(file) && !fs.readFileSync(file).equals(Buffer.from(output.bytes))) {
      throw new Error(`ProfilePack initialization refuses to overwrite existing channel-owned data: ${output.path}`);
    }
  }
  for (const output of outputs) {
    const file = path.join(root, ...output.path.split("/"));
    if (!fs.existsSync(file)) atomicWrite(file, output.bytes);
  }
  const receipt = {
    schemaVersion: 1,
    kind: "profile-pack-workspace-initialization",
    truthBoundary: "Workspace/profile provenance only. This receipt is not a real S0-S30 canary and never satisfies production proof.",
    realCanaryProof: false,
    packId: pack.packId,
    channelId: pack.channelId,
    channelName: validation.channelName,
    packSha256,
    sourceLabel: String(sourceLabel || "inline"),
    creativeContractSha256: validation.creativeContractSha256,
    initializedAt: now(),
    outputs: outputs.map(output => ({path: output.path, sha256: sha(fs.readFileSync(path.join(root, ...output.path.split("/"))))})),
  };
  atomicWrite(receiptFile, canonicalJson(receipt));
  const checked = validateProfilePackReceipt(root, receipt);
  if (!checked.ok) throw new Error(`ProfilePack receipt validation failed: ${checked.errors.join("; ")}`);
  return receipt;
}

export function evaluateProfilePackRealCanary({root = process.cwd()} = {}) {
  const checked = validateProfilePackReceipt(root);
  if (!checked.ok) return {schemaVersion: 1, status: "NOT_YET_PROVEN", eligible: false, failures: checked.errors, qualifyingJobs: []};
  const receipt = checked.receipt;
  const outputs = Object.fromEntries((receipt.outputs || []).map(row => [row.path, row.sha256]));
  const profileSha = outputs["production/CHANNEL_PROFILE.md"] || null;
  const intelligenceSha = outputs["build/intelligence/channel_profile.json"] || null;
  const qualifyingJobs = [];
  const rejected = [];
  for (const job of loadCompletedProductionJobs(root)) {
    const proof = validateProductionProofJob(job);
    if (!proof.ok) { rejected.push({jobId: job?.jobId || null, errors: proof.errors}); continue; }
    const context = proof.proof?.context || {};
    const matches = context.channel === receipt.channelName && context.intakeProfileSha256 === profileSha && context.channelIntelligenceSha256 === intelligenceSha;
    if (matches) qualifyingJobs.push({jobId: proof.jobId, episode: proof.episode, contextId: proof.contextId, engineCommit: proof.engineCommit});
    else rejected.push({jobId: proof.jobId, errors: ["real production proof belongs to a different ProfilePack channel/profile identity"]});
  }
  const eligible = qualifyingJobs.length > 0;
  return {
    schemaVersion: 1,
    status: eligible ? "REAL_PROFILEPACK_CANARY_ELIGIBLE" : "NOT_YET_PROVEN",
    eligible,
    truthBoundary: "Eligibility requires an actual completed real-production proof whose embedded channel/profile hashes match this ProfilePack receipt. Initialization or synthetic qualification never qualifies.",
    channelId: receipt.channelId,
    packSha256: receipt.packSha256,
    qualifyingJobs,
    rejectedJobs: rejected,
    failures: eligible ? [] : ["no completed real S0-S30 production-proof job matches this ProfilePack identity"],
  };
}
