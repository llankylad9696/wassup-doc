#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {CHANNEL_PERFORMANCE_ACCEPTANCE_RELATIVE, evaluateChannelPerformanceAcceptance, verifyChannelPerformanceAcceptance, writeChannelPerformanceAcceptance} from "./lib/channel_performance_acceptance.mjs";

export function runChannelPerformanceAcceptanceCli(operation, {root = process.cwd()} = {}) {
  if (!new Set(["status", "accept", "verify"]).has(operation)) throw new Error("usage: node build/tools/channel_performance_acceptance.mjs status|accept|verify");
  if (operation === "status") return evaluateChannelPerformanceAcceptance({root});
  if (operation === "accept") return writeChannelPerformanceAcceptance({root});
  const file = path.join(root, ...CHANNEL_PERFORMANCE_ACCEPTANCE_RELATIVE.split("/"));
  if (!fs.existsSync(file)) return {ok: false, failures: [`${CHANNEL_PERFORMANCE_ACCEPTANCE_RELATIVE} is missing`]};
  const doc = JSON.parse(fs.readFileSync(file, "utf8"));
  const result = spawnSync("git", ["-c", `safe.directory=${path.resolve(root)}`, "-C", root, "rev-parse", "HEAD"], {encoding: "utf8", windowsHide: true, shell: false});
  const head = result.status === 0 ? String(result.stdout || "").trim().toLowerCase() : "";
  return verifyChannelPerformanceAcceptance(root, {doc, head});
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = runChannelPerformanceAcceptanceCli(process.argv[2] || "status");
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    if ((process.argv[2] || "status") === "status" ? result.eligible !== true : result.ok !== true) process.exitCode = 2;
  } catch (error) { console.error(error.message); process.exitCode = 2; }
}
