#!/usr/bin/env node
import {compileS15RestoredResidualContinuation} from "./lib/s15_restored_residual_continuation.mjs";

const args = process.argv.slice(2);
const value = flag => {
  const index = args.indexOf(flag);
  return index >= 0 ? String(args[index + 1] || "").trim() : "";
};
const jobId = value("--job-id");
if (!jobId) throw new Error("usage: node build/tools/compile_s15_restored_residual_continuation.mjs --job-id <canonical-job-id>");

const result = compileS15RestoredResidualContinuation({
  root: process.cwd(),
  jobId,
  ...(value("--snapshot") ? {snapshotPath: value("--snapshot")} : {}),
  ...(value("--candidates") ? {candidatesPath: value("--candidates")} : {}),
  ...(value("--selections") ? {selectionsPath: value("--selections")} : {}),
  ...(value("--history-manifest") ? {historyManifestPath: value("--history-manifest")} : {}),
  ...(value("--gaps") ? {gapsPath: value("--gaps")} : {}),
  ...(value("--typed-recovery") ? {typedRecoveryPath: value("--typed-recovery")} : {}),
  ...(value("--plan-summary") ? {planSummaryPath: value("--plan-summary")} : {}),
  ...(value("--exact-summary") ? {exactSummaryPath: value("--exact-summary")} : {}),
  ...(value("--manifest") ? {manifestPath: value("--manifest")} : {}),
});
process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
