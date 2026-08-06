// OUTSTANDING-FINDINGS LEDGER (2026-08-05). Single shared answer to "what has a sweep reported that
// is still true of the bytes on disk right now?", used by triage_findings.mjs (to print them) and by
// both sweep --loop paths (to refuse to sweep again while any remain).
//
// WHY THIS EXISTS: the findings docs are append-only, so every time a file is fixed and re-swept its
// OLD findings stay in the document forever. Measured during the chunk2 triage: 62 false positives
// against 32 real bugs, dominated by reviewers re-litigating defects fixed hours earlier. A finding
// is CURRENT only if (a) it came from the most recent review of that file, and (b) the file's bytes
// have not changed since that review. Editing a file to fix it necessarily changes its hash, so
// "fixed" and "no longer outstanding" are the same fact -- no separate resolution ledger to keep in
// sync, and no way to mark something done without actually touching the code.
//
// TIMESTAMP TOLERANCE: the sweeps used to call new Date().toISOString() twice per review -- once for
// the findings-doc heading and once for the state record -- so the two differed by ~1ms and exact
// matching silently dropped 91 of 120 current findings. Both sweeps now stamp once and reuse it, but
// records written before that fix are still off by a millisecond, hence MATCH_TOLERANCE_MS. Keep it
// small: it exists to absorb a clock read, not to fuzzily associate unrelated reviews.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { activeAdjudications, lineStatesClaim } from "./adjudications.mjs";

const MATCH_TOLERANCE_MS = 2000;

export const SWEEPS = [
  { name: "deepseek", findings: "build/DEEPSEEK_SWEEP_FINDINGS.md", state: "build/audit/deepseek_sweep_state.json" },
  { name: "opencode", findings: "build/OPENCODE_SWEEP_FINDINGS.md", state: "build/audit/opencode_sweep_state.json" },
];

function readJson(file) {
  if (!fs.existsSync(file)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function sha256File(file) {
  try {
    return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  } catch {
    return null;
  }
}

// A findings doc is a flat sequence of block headings. The two sweeps write DIFFERENT headings:
//   deepseek: "## <path> -- <ISO timestamp>"
//   opencode: "## <path> (reviewed by <model>) -- <ISO timestamp>"
// The original parser (in triage_findings.mjs) only matched the first form, so every opencode
// finding ever written was invisible to triage -- 143KB of second-opinion review silently ignored.
// Both forms are matched here, which is the point of having one shared parser.
export function parseBlocks(markdown) {
  const blocks = [];
  const heads = [...markdown.matchAll(/^## (\S+)(?: \(reviewed by ([^)]*)\))? -- (\S+)$/gm)];
  for (let i = 0; i < heads.length; i += 1) {
    const start = heads[i].index + heads[i][0].length;
    const end = i + 1 < heads.length ? heads[i + 1].index : markdown.length;
    blocks.push({
      file: heads[i][1],
      headingModel: heads[i][2] || "",
      at: heads[i][3],
      body: markdown.slice(start, end).trim(),
    });
  }
  return blocks;
}

const sameReview = (a, b) => {
  if (a === b) return true;
  const ta = Date.parse(a);
  const tb = Date.parse(b);
  return Number.isFinite(ta) && Number.isFinite(tb) && Math.abs(ta - tb) <= MATCH_TOLERANCE_MS;
};

const SEVERITY_RE = /^\s*- \*\*\[(high|medium|low)\b/i;

/**
 * @returns {{current: Array, superseded: number, fixedSinceReview: number, bySweep: object}}
 *          `current` blocks carry {file, at, body, sweep, model, findingCount}.
 */
export function outstandingFindings(root) {
  const current = [];
  let superseded = 0;
  let fixedSinceReview = 0;
  let adjudicatedCount = 0;
  const bySweep = {};
  // Throws on a malformed register rather than defaulting to "suppress nothing": a register that
  // silently fails open would quietly resurrect adjudicated noise, and one that fails closed would
  // quietly bury real findings. Both are worse than stopping.
  const { live: adjudicated, lapsed } = activeAdjudications(root);

  for (const sweep of SWEEPS) {
    const findingsPath = path.join(root, sweep.findings);
    const state = readJson(path.join(root, sweep.state));
    const files = state?.files && typeof state.files === "object" ? state.files : null;
    if (!fs.existsSync(findingsPath) || !files) {
      bySweep[sweep.name] = { current: 0, unreadable: true };
      continue;
    }

    const liveHashes = new Map();
    let mine = 0;
    for (const block of parseBlocks(fs.readFileSync(findingsPath, "utf8"))) {
      const record = files[block.file];
      // No record means the sweep no longer tracks this path (file deleted or renamed).
      if (!record || !sameReview(record.lastReviewedAt, block.at)) {
        superseded += 1;
        continue;
      }
      if (!liveHashes.has(block.file)) liveHashes.set(block.file, sha256File(path.join(root, block.file)));
      const live = liveHashes.get(block.file);
      // Edited since the review -- these findings describe bytes that no longer exist on disk.
      if (!live || live !== record.sha256) {
        fixedSinceReview += 1;
        continue;
      }
      const findingLines = block.body.split("\n").filter((line) => SEVERITY_RE.test(line));
      // ADJUDICATED FALSE POSITIVES (2026-08-06) are dropped per-CLAIM, not per-file, so adjudicating
      // one wrong claim about a file leaves every other claim about it outstanding. An adjudication
      // only counts while the file's bytes are unchanged since it was made -- see adjudications.mjs
      // for why that keeps this from becoming a way to wave real bugs through.
      const adjudicatedClaims = adjudicated.get(block.file);
      const liveLines = adjudicatedClaims
        ? findingLines.filter((line) => !adjudicatedClaims.some((claim) => lineStatesClaim(line, claim)))
        : findingLines;
      adjudicatedCount += findingLines.length - liveLines.length;
      const findingCount = liveLines.length;
      // A block with no severity-tagged lines is an error notice (a truncated API response), not a
      // finding. It must not hold the loop hostage -- the sweep retries those on its own.
      if (!findingCount) continue;
      current.push({ ...block, sweep: sweep.name, model: record.model, findingCount, body: liveLines.join("\n") });
      mine += findingCount;
    }
    bySweep[sweep.name] = { current: mine, unreadable: false };
  }

  return { current, superseded, fixedSinceReview, adjudicated: adjudicatedCount, lapsedAdjudications: lapsed, bySweep };
}

export function outstandingSummary(root) {
  const { current, bySweep, adjudicated, lapsedAdjudications } = outstandingFindings(root);
  const total = current.reduce((sum, block) => sum + block.findingCount, 0);
  return { total, files: current.length, adjudicated, lapsedAdjudications: lapsedAdjudications.length, bySweep };
}

export { SEVERITY_RE };
