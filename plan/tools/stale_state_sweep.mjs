#!/usr/bin/env node
import path from "node:path";
import {fileURLToPath} from "node:url";
import {runStaleStateSweep} from "../../build/tools/lib/stale_state.mjs";

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const flagValue = name => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : null; };
  const root = path.resolve(flagValue("--root") || process.cwd());
  const result = runStaleStateSweep({root, deep: !args.includes("--quick"), phase: flagValue("--phase") || "manual"});
  console.log(JSON.stringify({root, ...result}));
  if (result.actions.some(row => row.action === "retained-error")) process.exitCode = 1;
}
