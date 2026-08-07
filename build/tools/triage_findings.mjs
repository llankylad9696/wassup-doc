#!/usr/bin/env node
// CURRENT-FINDINGS FILTER (2026-08-05): the two sweep findings files
// (build/DEEPSEEK_SWEEP_FINDINGS.md, build/OPENCODE_SWEEP_FINDINGS.md) are append-only by design,
// so every time a file is fixed and re-swept, its OLD findings stay in the document forever. The
// measured cost of that during the chunk2 triage pass was severe: 62 false positives against 32
// real bugs across 31 files, and the dominant FP category by far was a reviewer re-litigating a
// defect that had already been fixed hours earlier ("already fixed in current code; inline comment
// documents the exact fix"). With deepseek_sweep.mjs --loop now running continuously, that pile
// only grows.
//
// Both sweeps already record, per file, the sha256 they last reviewed and when
// (build/audit/*_sweep_state.json). A findings block is therefore CURRENT only if its timestamp
// matches that file's lastReviewedAt -- i.e. it was produced by the most recent review of the
// bytes that are on disk right now. Every earlier block describes a previous version of the file
// and must not be triaged again.
//
// Deliberately OUTSIDE the gated pipeline, exactly like deepseek_sweep.mjs/opencode_sweep.mjs:
// no stage_runner, no verifyGateIntegrity, no npm script, and NOT registered in
// lib/gate_integrity.mjs (test_architecture_regressions.mjs only requires registration for files
// an npm script actually invokes). It is read-only -- it never edits source, findings, or state.
//
// Usage:
//   node build/tools/triage_findings.mjs                 # current findings, all files, both sweeps
//   node build/tools/triage_findings.mjs --files a.mjs,b.mjs
//   node build/tools/triage_findings.mjs --severity high # high only (also: medium, low)
//   node build/tools/triage_findings.mjs --stats         # per-file current-vs-stale counts only
// The parse/current/stale logic moved to build/audit/outstanding_findings.mjs (2026-08-05) so the
// sweep loops can gate on the SAME answer this tool prints -- they now refuse to re-sweep while
// anything is outstanding, which only works if "outstanding" means one thing. The copy that lived
// here had two bugs the shared version fixes: it matched review timestamps exactly (the sweeps
// stamped the findings doc and the state record ~1ms apart, so 91 of 120 current findings read as
// superseded) and its heading regex only matched deepseek's format, so every opencode finding ever
// written was invisible here.
import { outstandingFindings, SEVERITY_RE } from "../audit/outstanding_findings.mjs";

const ROOT = process.cwd();

const argv = process.argv.slice(2);
function flag(name) {
  const eq = argv.find((a) => a.startsWith(`${name}=`));
  if (eq) return eq.slice(name.length + 1);
  const idx = argv.indexOf(name);
  if (idx >= 0 && argv[idx + 1] && !argv[idx + 1].startsWith("--")) return argv[idx + 1];
  return "";
}
const statsOnly = argv.includes("--stats");
const severityFilter = flag("--severity").toLowerCase();
const fileFilter = flag("--files")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

function severityOf(line) {
  const match = line.match(SEVERITY_RE);
  return match ? match[1].toLowerCase() : "";
}

function main() {
  const { current: confirmed, provisional, superseded: totalStale, fixedSinceReview: totalFixedSince, bySweep } =
    outstandingFindings(ROOT);
  // CONFIRMED vs PROVISIONAL (2026-08-07, Phase 2.2). Only confirmed findings hold the sweep loop,
  // but provisional ones are still real output that a human may want to look at -- hiding them here
  // would just move the 198-entry backlog out of sight rather than making it tractable. Default is
  // confirmed-only so triage leads with what is actually load-bearing; --provisional adds the rest,
  // --provisional-only shows just the unconfirmed set.
  const provisionalOnly = process.argv.includes("--provisional-only");
  const withProvisional = provisionalOnly || process.argv.includes("--provisional");
  const all = provisionalOnly ? provisional : (withProvisional ? [...confirmed, ...provisional] : confirmed);
  for (const [name, info] of Object.entries(bySweep)) {
    if (info.unreadable) console.error(`triage_findings: skipping ${name} -- findings or state file unreadable`);
  }

  const selected = all.filter((b) => !fileFilter.length || fileFilter.some((f) => b.file.includes(f)));
  const byFile = new Map();
  for (const block of selected) {
    if (!byFile.has(block.file)) byFile.set(block.file, []);
    byFile.get(block.file).push(block);
  }

  if (statsOnly) {
    console.log(`confirmed findings blocks:    ${confirmed.length}`);
    console.log(`provisional findings blocks:  ${provisional.length}  (seen once; not blocking, re-reviewed for a 2nd sighting)`);
    console.log(`selected blocks (this run):   ${selected.length}`);
    console.log(`superseded blocks skipped:    ${totalStale}`);
    console.log(`edited-since-review skipped:  ${totalFixedSince}`);
    console.log(`files with selected findings: ${byFile.size}`);
    return;
  }

  let printedFindings = 0;
  for (const file of [...byFile.keys()].sort()) {
    const blocks = byFile.get(file);
    const lines = [];
    for (const block of blocks) {
      for (const line of block.body.split("\n")) {
        if (!SEVERITY_RE.test(line)) continue;
        if (severityFilter && severityOf(line) !== severityFilter) continue;
        lines.push(`  [${block.sweep}${block.model ? `/${block.model}` : ""}] ${line.trim()}`);
      }
    }
    if (!lines.length) continue;
    printedFindings += lines.length;
    console.log(`\n## ${file}`);
    for (const line of lines) console.log(line);
  }

  const scope = provisionalOnly ? "provisional" : (withProvisional ? "confirmed + provisional" : "confirmed");
  const hint = withProvisional ? "" : `; ${provisional.length} provisional block(s) hidden -- add --provisional to see them`;
  console.log(
    `\n--- ${printedFindings} ${scope} finding(s) across ${byFile.size} file(s); ${totalStale} stale block(s) skipped${hint} ---`
  );
}

main();
