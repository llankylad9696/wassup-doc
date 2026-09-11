import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {assertValid} from "./schema_check.mjs";
import {resolveCreativeContract} from "./creative_director.mjs";
import {loadCompletedProductionJobs, validateProductionProofJob} from "./production_proof.mjs";
import {PROFILE_PACK_RECEIPT, validateProfilePackReceipt} from "./profile_pack_receipt.mjs";

export {PROFILE_PACK_RECEIPT, validateProfilePackReceipt} from "./profile_pack_receipt.mjs";

export const PROFILE_PACK_SCHEMA_VERSION = 1;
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
  const inbox = path.join(root, "production", "inbox");
  if (fs.existsSync(inbox) && fs.readdirSync(inbox, {withFileTypes: true}).some(entry => entry.isDirectory() && !entry.name.startsWith("."))) return "production/inbox";
  const jobs = path.join(root, "production", "jobs");
  if (fs.existsSync(jobs)) {
    for (const entry of fs.readdirSync(jobs, {withFileTypes: true})) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      // The jobs namespace can contain repo-owned writer/lease infrastructure. A production job is
      // published only by its job.json manifest; infrastructure directories must not make an idle
      // workspace look busy and thereby prevent a real channel bootstrap.
      const dir = path.join(jobs, entry.name);
      if (fs.existsSync(path.join(dir, "job.json"))) return "production/jobs";
      const children = fs.readdirSync(dir, {withFileTypes: true});
      const infrastructureOnly = children.length === 1 && children[0].isDirectory() && children[0].name === ".supervisor-lease";
      if (!infrastructureOnly) return "production/jobs";
    }
  }
  for (const relative of ["production/completed", "production/reservations"]) {
    const dir = path.join(root, relative);
    if (fs.existsSync(dir) && fs.readdirSync(dir, {withFileTypes: true}).some(entry => !entry.name.startsWith("."))) return relative;
  }
  return null;
}

function pristineCheckoutFile(root, relative) {
  const tracked = spawnSync("git", ["ls-files", "--error-unmatch", "--", relative], {cwd: root, encoding: "utf8", windowsHide: true, shell: false});
  if (tracked.status !== 0) return false;
  const clean = spawnSync("git", ["diff", "--quiet", "HEAD", "--", relative], {cwd: root, encoding: "utf8", windowsHide: true, shell: false});
  return clean.status === 0;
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
    if (fs.existsSync(file) && !fs.readFileSync(file).equals(Buffer.from(output.bytes)) && !pristineCheckoutFile(root, output.path)) {
      throw new Error(`ProfilePack initialization refuses to overwrite existing channel-owned data: ${output.path}`);
    }
  }
  for (const output of outputs) {
    const file = path.join(root, ...output.path.split("/"));
    if (!fs.existsSync(file) || !fs.readFileSync(file).equals(Buffer.from(output.bytes))) atomicWrite(file, output.bytes);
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
