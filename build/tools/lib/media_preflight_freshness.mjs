import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const hashFile = file => fs.existsSync(file) ? sha256(fs.readFileSync(file)) : null;

/** Validate the shared S08 PASS stamp against the current episode and provider contracts. */
export function inspectMediaPreflightFreshness({root = process.cwd(), episode, nowMs = Date.now()} = {}) {
  const stampPath = path.join(root, "build/media_preflight_pass.json");
  const registryPath = path.join(root, "build/config/provider_registry.json");
  const contractsPath = path.join(root, "build/config/provider_contracts.json");
  const docsAuditPath = path.join(root, "build/config/provider_docs_audit.json");
  const actual = {
    registrySha256: hashFile(registryPath),
    contractsSha256: hashFile(contractsPath),
    providerDocsAuditSha256: hashFile(docsAuditPath),
  };
  const failures = [];
  let stamp = null;
  let stampSha256 = hashFile(stampPath);
  try {
    stamp = JSON.parse(fs.readFileSync(stampPath, "utf8"));
  } catch (error) {
    failures.push(fs.existsSync(stampPath) ? "stamp-json" : "stamp-missing");
  }

  if (stamp) {
    if (stamp.schemaVersion !== 4) failures.push("schemaVersion");
    if (stamp.status !== "PASS") failures.push(stamp.status === "FAIL" ? "provider-fail" : "status");
    if (String(stamp.episode || "").toUpperCase() !== String(episode || "").toUpperCase()) failures.push("episode");
    const at = Date.parse(stamp.at || ""), expiresAt = Date.parse(stamp.expiresAt || "");
    if (!Number.isFinite(at) || !Number.isFinite(expiresAt) || expiresAt <= at || expiresAt <= nowMs) failures.push("ttl");
    for (const field of ["registrySha256", "contractsSha256", "providerDocsAuditSha256"]) {
      if (!actual[field] || stamp[field] !== actual[field]) failures.push(field);
    }
    if (stamp.coverageVerified !== true) failures.push("coverageVerified");
    if (!Array.isArray(stamp.essentialIds) || new Set(stamp.essentialIds).size !== stamp.essentialIds.length ||
        stamp.essentialIds.some(id => typeof id !== "string" || !id.trim()) ||
        stamp.essentialIds.some((id, index) => index > 0 && stamp.essentialIds[index - 1] >= id)) failures.push("essentialIds");
    if (!Array.isArray(stamp.providers) || !Array.isArray(stamp.degraded)) failures.push("providers");
    else {
      const passRows = stamp.providers.every(provider => provider && typeof provider.id === "string" && provider.id.trim() &&
        provider.liveProbe === true && provider.status === "pass");
      const currentBatchRows = stamp.coverageMode === "current-batch" && stamp.providers.every(provider => provider &&
        typeof provider.id === "string" && provider.id.trim() && provider.liveProbe === false &&
        provider.status === "skipped" && provider.coveredByCurrentBatch === true);
      const degradedRows = stamp.degraded.every(provider => provider && typeof provider.id === "string" &&
        provider.liveProbe === false && ["fail", "skipped", "deferred"].includes(provider.status) && provider.essential === false);
      const essentialCovered = stamp.essentialIds.every(id => stamp.providers.some(provider => provider.id === id));
      const validCoverage = (stamp.coverageMode === "current-batch" && currentBatchRows) ||
        (stamp.coverageMode !== "current-batch" && stamp.providers.length > 0 && passRows);
      if (!degradedRows || !validCoverage || !essentialCovered) failures.push("providers");
    }
  }

  const uniqueFailures = [...new Set(failures)];
  const fingerprint = sha256(JSON.stringify({
    episode: String(episode || "").toUpperCase(),
    stampSha256,
    expiresAt: stamp?.expiresAt || null,
    actual,
    failures: uniqueFailures,
  }));
  return {
    ok: uniqueFailures.length === 0,
    failures: uniqueFailures,
    fingerprint,
    stampSha256,
    stamp,
  };
}
