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
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const ROOT = process.cwd();
const SWEEPS = [
  {
    name: "deepseek",
    findings: path.join(ROOT, "build", "DEEPSEEK_SWEEP_FINDINGS.md"),
    state: path.join(ROOT, "build", "audit", "deepseek_sweep_state.json"),
  },
  {
    name: "opencode",
    findings: path.join(ROOT, "build", "OPENCODE_SWEEP_FINDINGS.md"),
    state: path.join(ROOT, "build", "audit", "opencode_sweep_state.json"),
  },
];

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

function readJson(file) {
  if (!fs.existsSync(file)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

// The sweep's own state record goes stale the moment a file is edited: the sha256 it reviewed is
// no longer the sha256 on disk. Matching timestamps alone is therefore NOT sufficient -- a file
// fixed after its last sweep still has a timestamp-matching block describing the pre-fix bytes.
// Verified against the live tree: this check is what separates "reviewed and still unfixed" from
// "reviewed, then fixed, awaiting re-sweep".
function sha256File(file) {
  try {
    return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  } catch {
    return null;
  }
}

// A findings doc is a flat sequence of "## <path> -- <ISO timestamp>" blocks.
function parseBlocks(markdown) {
  const blocks = [];
  const re = /^## (\S+) -- (\S+)$/gm;
  const heads = [...markdown.matchAll(re)];
  for (let i = 0; i < heads.length; i += 1) {
    const start = heads[i].index + heads[i][0].length;
    const end = i + 1 < heads.length ? heads[i + 1].index : markdown.length;
    blocks.push({
      file: heads[i][1],
      at: heads[i][2],
      body: markdown.slice(start, end).trim(),
    });
  }
  return blocks;
}

// Only findings produced by the most recent review of the bytes currently on disk are actionable.
// Anything older described a previous version of the file.
function currentBlocks(sweep) {
  if (!fs.existsSync(sweep.findings)) return { current: [], staleCount: 0, missingState: true };
  const state = readJson(sweep.state);
  const files = state?.files && typeof state.files === "object" ? state.files : null;
  if (!files) return { current: [], staleCount: 0, missingState: true };

  const blocks = parseBlocks(fs.readFileSync(sweep.findings, "utf8"));
  const current = [];
  let staleCount = 0;
  let fixedSinceReview = 0;
  const liveHashes = new Map();
  for (const block of blocks) {
    const record = files[block.file];
    // No state record at all means the sweep no longer tracks this path (file deleted/renamed).
    if (!record || record.lastReviewedAt !== block.at) {
      staleCount += 1;
      continue;
    }
    if (!liveHashes.has(block.file)) liveHashes.set(block.file, sha256File(path.join(ROOT, block.file)));
    const live = liveHashes.get(block.file);
    // File edited since this review -- the findings describe bytes that no longer exist on disk.
    if (!live || live !== record.sha256) {
      fixedSinceReview += 1;
      continue;
    }
    current.push({ ...block, sweep: sweep.name, sha256: record.sha256, model: record.model });
  }
  return { current, staleCount, fixedSinceReview, missingState: false };
}

const SEVERITY_RE = /^\s*- \*\*\[(high|medium|low)\b/i;
function severityOf(line) {
  const match = line.match(SEVERITY_RE);
  return match ? match[1].toLowerCase() : "";
}

function main() {
  const all = [];
  let totalStale = 0;
  let totalFixedSince = 0;
  for (const sweep of SWEEPS) {
    const { current, staleCount, fixedSinceReview, missingState } = currentBlocks(sweep);
    if (missingState) {
      console.error(`triage_findings: skipping ${sweep.name} -- findings or state file unreadable`);
      continue;
    }
    totalStale += staleCount;
    totalFixedSince += fixedSinceReview;
    all.push(...current);
  }

  const selected = all.filter((b) => !fileFilter.length || fileFilter.some((f) => b.file.includes(f)));
  const byFile = new Map();
  for (const block of selected) {
    if (!byFile.has(block.file)) byFile.set(block.file, []);
    byFile.get(block.file).push(block);
  }

  if (statsOnly) {
    console.log(`current findings blocks:      ${selected.length}`);
    console.log(`superseded blocks skipped:    ${totalStale}`);
    console.log(`edited-since-review skipped:  ${totalFixedSince}`);
    console.log(`files with current findings:  ${byFile.size}`);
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

  console.log(
    `\n--- ${printedFindings} current finding(s) across ${byFile.size} file(s); ${totalStale} stale block(s) skipped ---`
  );
}

main();
