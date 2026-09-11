#!/usr/bin/env node
import path from "node:path";
import {fileURLToPath} from "node:url";
import {publishProductionJob} from "./lib/production_job_submission.mjs";

export function runProductionSubmitCli({root = process.cwd(), args = process.argv.slice(2)} = {}) {
  const value = name => {
    const index = args.indexOf(name);
    if (index < 0 || index + 1 >= args.length || String(args[index + 1]).startsWith("--")) return "";
    return args[index + 1];
  };
  const jobId = value("--job-id"), episode = value("--episode") || null, audio = value("--audio"), script = value("--script");
  if (!jobId || !audio || !script) throw new Error('usage: production_submit.mjs --job-id <id> [--episode EP###] --audio "C:\\path\\voice.mp3" --script "C:\\path\\script.md"');
  return publishProductionJob({root, jobId, episode, audio, script});
}

function main() {
  try { process.stdout.write(`${JSON.stringify(runProductionSubmitCli(), null, 2)}\n`); }
  catch (error) { console.error(`PRODUCTION SUBMIT FAILED: ${error.message}`); process.exitCode = 2; }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
