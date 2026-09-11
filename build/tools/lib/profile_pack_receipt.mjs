import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const PROFILE_PACK_RECEIPT = "build/intelligence/profile_pack_receipt.json";
const SHA256_RE = /^[a-f0-9]{64}$/i;
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const json = file => JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));

// Kept dependency-light so any truth-boundary consumer (including production proof) can verify
// ProfilePack provenance without creating a circular dependency on profile_pack.mjs, which itself
// evaluates completed production proofs.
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
