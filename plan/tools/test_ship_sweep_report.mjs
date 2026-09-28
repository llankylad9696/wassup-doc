#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {formatSweepSummary, writeShipSweepReport} from "./ship_sweep_report.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "ship-sweep-report-"));
try {
  const report = {
    root: "fixture-channel",
    phase: "ship-before-autopilot-stop",
    sweepId: "fixture-sweep",
    inspected: 3,
    cleaned: 2,
    actions: [
      {ruleId: "dead-owner-lock", action: "removed"},
      {ruleId: "terminal-episode-media", action: "purged-media:4"},
      {ruleId: "terminal-episode-media", action: "purged-media:2"},
    ],
  };
  const reportPath = writeShipSweepReport(root, report.phase, report, new Date("2026-09-28T02:03:04.000Z"));
  assert.match(reportPath, /^build\/runtime\/ship_reports\//);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, reportPath), "utf8")), report, "the complete sweep JSON is persisted for review");
  const summary = formatSweepSummary(report, reportPath);
  assert.equal(summary.split(/\r?\n/).length, 1, "ship output is one line");
  assert.match(summary, /inspected=3 cleaned=2/);
  assert.match(summary, /classes=dead-owner-lock:1,terminal-episode-media:2/);
  assert.match(summary, /actions=purged-media:2,removed:1/);
  assert.match(summary, /build\/runtime\/ship_reports\//);
  console.log("test_ship_sweep_report: PASS (one-line class/action summary; full JSON retained)");
} finally {
  fs.rmSync(root, {recursive: true, force: true});
}
