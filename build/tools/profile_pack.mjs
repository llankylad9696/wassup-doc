#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {evaluateProfilePackRealCanary, initializeProfilePackWorkspace, validateProfilePack, validateProfilePackReceipt} from "./lib/profile_pack.mjs";

export function runProfilePackCli({root = process.cwd(), args = process.argv.slice(2)} = {}) {
  const [operation, supplied] = args;
  if (operation === "verify") return validateProfilePackReceipt(root);
  if (operation === "canary") return evaluateProfilePackRealCanary({root});
  if (!["validate", "init"].includes(operation) || !supplied) throw new Error("usage: profile_pack.mjs validate|init <profile-pack.json> | verify | canary");
  const file = path.resolve(root, supplied);
  const rootPath = path.resolve(root);
  if (file === rootPath || !file.startsWith(`${rootPath}${path.sep}`) || !fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error("ProfilePack path must be an existing file inside the workspace");
  const bytes = fs.readFileSync(file);
  const pack = JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, ""));
  if (operation === "validate") return validateProfilePack(root, pack);
  return initializeProfilePackWorkspace({root, pack, packBytes: bytes, sourceLabel: path.relative(root, file).replaceAll("\\", "/")});
}

function main() {
  try {
    const result = runProfilePackCli();
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    if ((process.argv[2] === "verify" && result.ok !== true) || (process.argv[2] === "canary" && result.eligible !== true)) process.exitCode = 2;
  }
  catch (error) { console.error(error.message); process.exitCode = 2; }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
