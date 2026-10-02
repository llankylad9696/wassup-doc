import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {renameWithRetry} from "./files.mjs";

const hashBytes = value => crypto.createHash("sha256").update(value).digest("hex");
const evidenceDirectory = root => path.join(root, "build", "gate_evidence");
const evidencePath = (root, hash) => {
  if (typeof hash !== "string" || !/^[0-9a-f]{64}$/.test(hash))
    throw new Error("gate validation evidence reference must be a lowercase SHA-256 hash");
  return path.join(evidenceDirectory(root), `${hash}.json`);
};

export function storeGateEvidence(root, evidence) {
  if (!evidence || typeof evidence !== "object" || Array.isArray(evidence))
    throw new Error("gate validation evidence must be an object");
  const bytes = Buffer.from(`${JSON.stringify(evidence)}\n`, "utf8");
  const hash = hashBytes(bytes);
  const destination = evidencePath(root, hash);
  fs.mkdirSync(path.dirname(destination), {recursive: true});
  if (fs.existsSync(destination)) {
    verifyGateEvidenceBytes(root, hash);
    return hash;
  }
  const temp = `${destination}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, bytes, {flag: "wx"});
  try { fs.linkSync(temp, destination); }
  catch (error) {
    if (error.code !== "EEXIST") throw error;
    verifyGateEvidenceBytes(root, hash);
  } finally { fs.rmSync(temp, {force: true}); }
  return hash;
}

export function verifyGateEvidenceBytes(root, hash) {
  const file = evidencePath(root, hash);
  let bytes;
  try { bytes = fs.readFileSync(file); }
  catch (error) { throw new Error(`gate validation evidence ${hash} is missing or unreadable: ${error.message}`); }
  if (hashBytes(bytes) !== hash) throw new Error(`gate validation evidence hash mismatch: ${hash}`);
  return bytes;
}

export function verifyGateEvidence(root, hash) {
  const file = evidencePath(root, hash);
  let descriptor;
  try {
    if (!fs.lstatSync(file).isFile()) throw new Error("evidence path is not a regular file");
    descriptor = fs.openSync(file, "r");
    const state = fs.fstatSync(descriptor), digest = crypto.createHash("sha256"), chunk = Buffer.allocUnsafe(1024 * 1024);
    let position = 0;
    while (position < state.size) {
      const count = fs.readSync(descriptor, chunk, 0, Math.min(chunk.length, state.size - position), position);
      if (count <= 0) throw new Error("unexpected end of evidence file");
      digest.update(chunk.subarray(0, count));
      position += count;
    }
    if (digest.digest("hex") !== hash) throw new Error(`gate validation evidence hash mismatch: ${hash}`);
    return true;
  } catch (error) {
    if (error.message.includes("hash mismatch")) throw error;
    throw new Error(`gate validation evidence ${hash} is missing or unreadable: ${error.message}`);
  } finally { if (descriptor !== undefined) fs.closeSync(descriptor); }
}

export function resolveGateEvidence(root, hash) {
  const bytes = verifyGateEvidenceBytes(root, hash);
  try {
    const evidence = JSON.parse(bytes.toString("utf8"));
    if (!evidence || typeof evidence !== "object" || Array.isArray(evidence)) throw new Error("evidence root must be an object");
    return evidence;
  } catch (error) { throw new Error(`gate validation evidence ${hash} is invalid JSON: ${error.message}`); }
}

// Resolve and hash-check each unique evidence object without retaining large reports in memory.
export function verifyManifestGateEvidence(root, manifest) {
  if (!Array.isArray(manifest?.delegatedApprovals)) throw new Error("gate delegatedApprovals must be an array");
  const checked = new Set();
  for (const [index, approval] of manifest.delegatedApprovals.entries()) {
    if (!approval || typeof approval !== "object" || Array.isArray(approval)) throw new Error(`gate delegated approval ${index} is malformed`);
    if (Object.hasOwn(approval, "validationEvidence")) throw new Error(`gate delegated approval ${index} embeds validationEvidence; migrate it to the content-addressed store`);
    const hash = approval.validationEvidenceHash;
    if (typeof hash !== "string" || !/^[0-9a-f]{64}$/.test(hash)) throw new Error(`gate delegated approval ${index} lacks a valid validationEvidenceHash`);
    if (!checked.has(hash)) {
      verifyGateEvidence(root, hash);
      checked.add(hash);
    }
  }
  return true;
}

export function writeGateManifestAtomic(file, manifest) {
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(manifest, null, 2)}\n`);
  renameWithRetry(temp, file, {removeSourceOnFailure: true});
}
