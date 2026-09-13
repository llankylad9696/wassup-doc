#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {executeOperatorCommand, planOperatorCommand, projectOperatorState} from "./lib/operator_control.mjs";

export function runOperatorControlCli({root = process.cwd(), args = process.argv.slice(2)} = {}) {
  const [operation, supplied] = args;
  if (operation === "snapshot") return projectOperatorState({root});
  if (!["command", "plan"].includes(operation) || !supplied) throw new Error("usage: operator_control.mjs snapshot | plan <request.json> | command <request.json>");
  const file = path.resolve(root, supplied), rootPath = path.resolve(root);
  if (file === rootPath || !file.startsWith(`${rootPath}${path.sep}`) || !fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error("operator command request must be an existing file inside the workspace");
  const request = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  return operation === "plan" ? planOperatorCommand({root, request}) : executeOperatorCommand({root, request});
}

export function operatorControlCliExitCode(result) {
  return result?.execution && result.execution.ok !== true ? 2 : 0;
}

function main() {
  try {
    const result = runOperatorControlCli();
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    process.exitCode = operatorControlCliExitCode(result);
  }
  catch (error) { console.error(error.message); process.exitCode = 2; }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
