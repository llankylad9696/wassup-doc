import fs from "node:fs";
import path from "node:path";

export const CHANNEL_DEFERRED_RECEIPT = "build/runtime/engine_deferred_validation.json";

export function deferredReceiptPath(root, engineTreeHash) {
  if (!/^[0-9a-f]{64}$/i.test(String(engineTreeHash || ""))) throw new TypeError("deferred receipt path requires a SHA-256 engine tree hash");
  return path.join(root, "build/runtime/deferred_validation", `${engineTreeHash}.json`);
}

function validReceipt(receipt, engineTreeHash = null) {
  return Boolean(receipt && typeof receipt === "object" && !Array.isArray(receipt)
    && receipt.schemaVersion === 1 && /^[0-9a-f]{64}$/i.test(String(receipt.engineTreeHash || ""))
    && (!engineTreeHash || receipt.engineTreeHash === engineTreeHash)
    && /^[0-9a-f]{40}$/i.test(String(receipt.sourceCommit || ""))
    && ["running", "passed", "failed"].includes(receipt.status)
    && typeof receipt.startedAt === "string" && Number.isFinite(Date.parse(receipt.startedAt))
    && (receipt.endedAt === null || typeof receipt.endedAt === "string" && Number.isFinite(Date.parse(receipt.endedAt)))
    && Array.isArray(receipt.failedTests) && receipt.failedTests.every(test => typeof test === "string")
    && typeof receipt.logPath === "string" && receipt.logPath.length > 0);
}

export function readDeferredReceipt(root, engineTreeHash) {
  let receipt;
  try { receipt = JSON.parse(fs.readFileSync(deferredReceiptPath(root, engineTreeHash), "utf8")); }
  catch { return null; }
  return validReceipt(receipt, engineTreeHash) ? receipt : null;
}

function adoptionEvidence(channelRoot) {
  const adoption = JSON.parse(fs.readFileSync(path.join(channelRoot, "build/runtime/engine_release_adoption.json"), "utf8"));
  if (!/^[0-9a-f]{64}$/i.test(String(adoption?.engineTreeHash || ""))
      || typeof adoption.releaseFile !== "string"
      || !/^build\/releases\/[A-Za-z0-9._-]+\.json$/.test(adoption.releaseFile)) {
    throw new Error("engine release adoption identity is malformed");
  }
  const evidencePath = path.join(channelRoot, ...adoption.releaseFile.split("/"));
  const evidence = JSON.parse(fs.readFileSync(evidencePath, "utf8"));
  if (evidence.engineTreeHash !== adoption.engineTreeHash || evidence.releaseFile !== adoption.releaseFile) {
    throw new Error("engine release adoption and evidence identity differ");
  }
  return {adoption, evidence};
}

export function engineFullSuiteStatus(channelRoot) {
  let current;
  try { current = adoptionEvidence(channelRoot); }
  catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
  if (!current.evidence.fastPath) return null;
  let receipt;
  try { receipt = JSON.parse(fs.readFileSync(path.join(channelRoot, CHANNEL_DEFERRED_RECEIPT), "utf8")); }
  catch { return "pending"; }
  if (!validReceipt(receipt, current.adoption.engineTreeHash)) return "pending";
  return receipt.status;
}

export function assertEngineFullyValidated(channelRoot) {
  if (!fs.existsSync(path.join(channelRoot, "build/runtime/engine_release_adoption.json"))) return {fastPath: false};
  const current = adoptionEvidence(channelRoot);
  if (!current.evidence.fastPath) return {fastPath: false};
  let receipt;
  try { receipt = JSON.parse(fs.readFileSync(path.join(channelRoot, CHANNEL_DEFERRED_RECEIPT), "utf8")); }
  catch { throw new Error("ENGINE_FULL_SUITE_PENDING deferred full-suite receipt is missing"); }
  if (!validReceipt(receipt, current.adoption.engineTreeHash)) {
    throw new Error("ENGINE_FULL_SUITE_PENDING deferred full-suite receipt is missing or malformed");
  }
  if (receipt.status === "running") throw new Error("ENGINE_FULL_SUITE_PENDING deferred full suite is running");
  if (receipt.status === "failed") throw new Error(`ENGINE_FULL_SUITE_FAILED ${receipt.failedTests.join(",") || "no failed test names were recorded"}`);
  return {fastPath: true, status: "passed"};
}
