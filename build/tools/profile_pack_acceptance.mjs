#!/usr/bin/env node
import path from "node:path";
import {fileURLToPath} from "node:url";
import {verifyProfilePackNewChannelAcceptance, writeProfilePackNewChannelAcceptance, PROFILE_PACK_ACCEPTANCE_RELATIVE} from "./lib/profile_pack_acceptance.mjs";
import fs from "node:fs";
import {spawnSync} from "node:child_process";

export function runProfilePackAcceptanceCli(operation, {root = process.cwd()} = {}) {
  if (!new Set(["accept", "verify"]).has(operation)) throw new Error("usage: node build/tools/profile_pack_acceptance.mjs accept|verify");
  if (operation === "accept") return writeProfilePackNewChannelAcceptance({root});
  const file = path.join(root, ...PROFILE_PACK_ACCEPTANCE_RELATIVE.split("/"));
  if (!fs.existsSync(file)) return {ok: false, failures: [`${PROFILE_PACK_ACCEPTANCE_RELATIVE} is missing`]};
  const doc = JSON.parse(fs.readFileSync(file, "utf8"));
  const result = spawnSync("git", ["-c", `safe.directory=${path.resolve(root)}`, "-C", root, "rev-parse", "HEAD"], {encoding: "utf8", windowsHide: true, shell: false});
  const head = result.status === 0 ? String(result.stdout || "").trim().toLowerCase() : "";
  return verifyProfilePackNewChannelAcceptance(root, {doc, head});
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = runProfilePackAcceptanceCli(process.argv[2] || "verify");
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    if (!result.ok) process.exitCode = 2;
  } catch (error) { console.error(error.message); process.exitCode = 2; }
}
