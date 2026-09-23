#!/usr/bin/env node
// Usage: node engine/cli/engine_run.mjs --episode EP### [--mode validate|produce] [--from S01] [--to S30] [--out file]
// validate (default) is read-only against existing producer evidence; produce runs each stage's npm route first.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { PIPELINE_MODE, runPipeline } from "../runtime/engine_pipeline.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (!key.startsWith("--")) throw new Error(`unexpected argument ${key}`);
    args[key.slice(2)] = argv[i + 1];
    i += 1;
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
const mode = args.mode ?? PIPELINE_MODE.VALIDATE;
if (!Object.values(PIPELINE_MODE).includes(mode)) throw new Error(`unknown mode ${mode}`);
const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();

const report = await runPipeline({
  root,
  episode: args.episode,
  head,
  mode,
  from: args.from,
  to: args.to,
  log: (line) => console.error(line)
});

const out = args.out ?? path.join(".tmp", "engine_runs", args.episode, `${report.runIdentity}.json`);
fs.mkdirSync(path.dirname(path.resolve(root, out)), { recursive: true });
fs.writeFileSync(path.resolve(root, out), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ status: report.status, stoppedAt: report.stoppedAt, mode, episode: report.episode, report: out }));
process.exitCode = report.status === "succeeded" ? 0 : 2;
