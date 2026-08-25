#!/usr/bin/env node
import path from "node:path";
import {fileURLToPath} from "node:url";

import {
  AutopilotSupervisor,
  readTerminalRepairAuthority,
} from "./lib/autopilot_supervisor.mjs";
import {
  createAutopilotExecutor,
  createReasoningAdapter,
  WATCH_STOP_STATUSES,
  watchDelayFor,
} from "./autopilot.mjs";
import {runWithS15RestoredResidualPreflight} from "./lib/autopilot_s15_restored_residual_preflight.mjs";

export function createS15RestoredResidualAutopilot({root = process.cwd()} = {}) {
  return new AutopilotSupervisor({
    root,
    executor: createAutopilotExecutor({root}),
    reasoningAdapter: createReasoningAdapter({root}),
  });
}

export function runS15RestoredResidualAutopilotOnce({
  supervisor,
  dryRun = false,
  relinquishOnEngineNotReady = false,
  authorityResolver = readTerminalRepairAuthority,
} = {}) {
  return runWithS15RestoredResidualPreflight({
    supervisor,
    options: {dryRun, relinquishOnEngineNotReady},
    authorityResolver,
  });
}

function main() {
  const root = process.cwd();
  const args = process.argv.slice(2);
  const watch = args.includes("--watch");
  const once = args.includes("--once");
  const dryRun = args.includes("--dry-run") || args.includes("--plan");
  if (!watch && !once && !dryRun) {
    throw new Error("usage: node build/tools/autopilot_s15_resume.mjs --once|--watch|--dry-run");
  }
  const supervisor = createS15RestoredResidualAutopilot({root});
  const run = () => runS15RestoredResidualAutopilotOnce({
    supervisor,
    dryRun,
    relinquishOnEngineNotReady: watch,
  });
  const first = run();
  console.log(JSON.stringify(first));
  if (!watch || WATCH_STOP_STATUSES.includes(first?.status)) return;
  const schedule = delay => setTimeout(() => {
    let result;
    try {
      result = run();
      console.log(JSON.stringify(result));
    } catch (error) {
      console.error(error.message);
      result = {status: "watch-error"};
    }
    if (!WATCH_STOP_STATUSES.includes(result?.status)) schedule(watchDelayFor(result));
  }, delay);
  schedule(watchDelayFor(first));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
