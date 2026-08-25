#!/usr/bin/env node
import {compileS15RestoredResidualSupervisorHandoff} from "./lib/s15_restored_residual_supervisor_handoff.mjs";

const args = process.argv.slice(2);
const value = flag => {
  const index = args.indexOf(flag);
  return index >= 0 ? String(args[index + 1] || "").trim() : "";
};
const jobId = value("--job-id");
if (!jobId) throw new Error("usage: node build/tools/compile_s15_restored_residual_continuation.mjs --job-id <canonical-job-id>");

const options = {root: process.cwd(), jobId};
const optionalPath = (flag, key) => {
  const supplied = value(flag);
  if (supplied) options[key] = supplied;
};
optionalPath("--snapshot", "snapshotPath");
optionalPath("--candidates", "candidatesPath");
optionalPath("--selections", "selectionsPath");
optionalPath("--history-manifest", "historyManifestPath");
optionalPath("--gaps", "gapsPath");
optionalPath("--typed-recovery", "typedRecoveryPath");
optionalPath("--plan-summary", "planSummaryPath");
optionalPath("--exact-summary", "exactSummaryPath");
optionalPath("--manifest", "manifestPath");

const result = compileS15RestoredResidualSupervisorHandoff(options);
process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
