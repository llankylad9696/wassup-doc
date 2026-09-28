#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {runStaleStateSweep} from "../../build/tools/lib/stale_state.mjs";

function countsBy(rows, field) {
  const counts = new Map();
  for (const row of rows) {
    const rawValue = String(row?.[field] || "unknown");
    const value = field === "action" ? rawValue.split(":", 1)[0] : rawValue;
    counts.set(value, (counts.get(value) || 0) + 1);
  }
  return [...counts].sort(([left], [right]) => left.localeCompare(right));
}

function renderCounts(rows) {
  return rows.length ? rows.map(([name, count]) => `${name}:${count}`).join(",") : "none";
}

export function formatSweepSummary(report, reportPath) {
  const actions = Array.isArray(report?.actions) ? report.actions : [];
  return `stale-state phase=${report?.phase || "unknown"} inspected=${Number(report?.inspected) || 0} cleaned=${Number(report?.cleaned) || 0} classes=${renderCounts(countsBy(actions, "ruleId"))} actions=${renderCounts(countsBy(actions, "action"))} report=${String(reportPath).replaceAll("\\", "/")}`;
}

export function writeShipSweepReport(engineRoot, phase, report, now = new Date()) {
  const folder = path.join(engineRoot, "build/runtime/ship_reports");
  fs.mkdirSync(folder, {recursive: true});
  const stamp = now.toISOString().replaceAll(":", "-").replaceAll(".", "-");
  const safePhase = String(phase).replace(/[^A-Za-z0-9_-]/g, "-");
  const file = path.join(folder, `${stamp}-${safePhase}-${process.pid}-${crypto.randomUUID()}.json`);
  fs.writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`, {flag: "wx"});
  return path.relative(engineRoot, file).replaceAll("\\", "/");
}

export function runShipSweep({engineRoot = process.cwd(), sweepRoot = process.cwd(), phase = "manual", deep = true, now = new Date(), run = runStaleStateSweep} = {}) {
  const result = run({root: path.resolve(sweepRoot), deep, phase, now});
  const report = {root: path.resolve(sweepRoot), phase, ...result};
  const reportPath = writeShipSweepReport(engineRoot, phase, report, now);
  return {report, reportPath, summary: formatSweepSummary(report, reportPath)};
}

function main() {
  const args = process.argv.slice(2);
  const value = name => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : null; };
  const result = runShipSweep({engineRoot: value("--engine-root") || process.cwd(), sweepRoot: value("--root") || process.cwd(), phase: value("--phase") || "manual", deep: !args.includes("--quick")});
  console.log(result.summary);
  if (result.report.actions.some(row => row.action === "retained-error")) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
