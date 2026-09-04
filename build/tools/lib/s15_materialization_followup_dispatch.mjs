import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const SHA256 = /^[a-f0-9]{64}$/i;
const norm = value => String(value || "").replaceAll("\\", "/").trim();
const lower = value => String(value || "").trim().toLowerCase();
const fileSha256 = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

function fail(reason) { return {ok: false, reason}; }

export function s15MaterializationFollowupDispatchPath(recoveryId) {
  const value = String(recoveryId || "").trim();
  if (!/^[A-Za-z0-9._-]{8,200}$/.test(value)) return null;
  return `build/runtime/maintenance/s15_materialization_followup_dispatch_summary.${value}.json`;
}

/**
 * Resolve only the dispatch summary explicitly sealed by a materialization-follow-up marker.
 * The ordinary global S15 summary is never a fallback or child target. Only the deterministic
 * per-recovery path (or a caller-supplied explicitly permitted in-root path) and SHA can enter.
 * Bytes are rehashed on every call so a workflow token cannot outlive summary drift.
 */
export function readS15MaterializationFollowupDispatch({
  root = process.cwd(), marker = null, episode = "", jobId = "", batchHash = "",
  permittedPaths = [],
} = {}) {
  if (marker?.schemaVersion !== 1 || marker?.mode !== "frontier" || marker?.reviewScope !== "materialization-follow-up")
    return fail("materialization follow-up marker is missing or malformed");
  const markerJobId = String(marker?.jobId || "").trim();
  if (!episode || marker.episode !== episode || !markerJobId || (jobId && markerJobId !== jobId) || !batchHash || marker.batchHash !== batchHash)
    return fail("materialization follow-up marker is stale or foreign");
  const recoveryId = String(marker.recoveryId || "").trim();
  const frontierDigest = lower(marker.frontierDigest);
  const expectedSha256 = lower(marker.dispatchSummarySha256);
  const relative = norm(marker.dispatchSummaryPath);
  if (!recoveryId || !SHA256.test(frontierDigest)) return fail("materialization follow-up marker recovery identity is missing or malformed");
  if (!relative || !SHA256.test(expectedSha256)) return fail("materialization follow-up marker dispatch summary path/SHA is missing or malformed");

  const derivedPath = s15MaterializationFollowupDispatchPath(recoveryId);
  // The mutable global S15 summary is a parent planning input only. It is never an admissible
  // materialization-follow-up consumer target, even if forged with the child summary kind.
  const allowed = new Set([norm(derivedPath), ...(Array.isArray(permittedPaths) ? permittedPaths.map(norm) : [])].filter(Boolean));
  if (!allowed.has(relative)) return fail("materialization follow-up dispatch summary path is not explicitly permitted");
  const base = path.resolve(root), file = path.resolve(root, relative);
  if (file === base || !file.startsWith(`${base}${path.sep}`)) return fail("materialization follow-up dispatch summary path escapes the workspace");
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return fail("materialization follow-up dispatch summary is missing");
  const actualSha256 = fileSha256(file).toLowerCase();
  if (actualSha256 !== expectedSha256) return fail("materialization follow-up dispatch summary bytes drifted");
  let summary;
  try { summary = JSON.parse(fs.readFileSync(file, "utf8")); }
  catch { return fail("materialization follow-up dispatch summary is unreadable"); }
  if (summary?.kind !== "s15-materialization-followup-dispatch-summary-v1" || summary?.status !== "read-only-plan" ||
      summary?.episode !== episode || summary?.jobId !== markerJobId || summary?.stage !== "S15" || summary?.batchHash !== batchHash ||
      summary?.recoveryId !== recoveryId || lower(summary?.frontierDigest) !== frontierDigest)
    return fail("materialization follow-up dispatch summary identity is foreign or not a read-only plan");
  if (summary.transmissionOpened !== false || Number(summary.providerCalls || 0) !== 0 || Number(summary.networkRequests || 0) !== 0 ||
      summary.adaptiveWidening !== false || summary.broadReplayForbidden !== true)
    return fail("materialization follow-up dispatch summary weakens the sealed no-widening/no-transmission contract");
  const candidateRelative = norm(summary.candidateBatchPath);
  const candidateExpectedSha = lower(summary.candidateBatchSha256);
  const candidateFile = candidateRelative ? path.resolve(root, candidateRelative) : null;
  if (!candidateFile || candidateFile === base || !candidateFile.startsWith(`${base}${path.sep}`) || !SHA256.test(candidateExpectedSha) ||
      !fs.existsSync(candidateFile) || !fs.statSync(candidateFile).isFile() || fileSha256(candidateFile).toLowerCase() !== candidateExpectedSha)
    return fail("materialization follow-up candidate batch seal is missing, foreign, or drifted");
  let candidates;
  try { candidates = JSON.parse(fs.readFileSync(candidateFile, "utf8")); }
  catch { return fail("materialization follow-up candidate batch is unreadable"); }
  if (candidates?.episode !== episode || candidates?.batchHash !== batchHash)
    return fail("materialization follow-up candidate batch identity is foreign");
  return {ok: true, path: relative, file, sha256: actualSha256, summary, candidates};
}
