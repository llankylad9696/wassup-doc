#!/usr/bin/env node
import path from "node:path";
import {fileURLToPath} from "node:url";
import {runOperatorUiHeadlessAcceptance} from "./lib/operator_ui_acceptance.mjs";

export async function runOperatorUiAcceptanceCli({root = process.cwd()} = {}) {
  return runOperatorUiHeadlessAcceptance({root});
}

async function main() {
  try { process.stdout.write(`${JSON.stringify(await runOperatorUiAcceptanceCli(), null, 2)}\n`); }
  catch (error) { console.error(error.message); process.exitCode = 2; }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
