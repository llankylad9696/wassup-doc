#!/usr/bin/env node
// FREEZE AND VALIDATE THE ACCEPTED MEDIA SELECTION (2026-08-08).
//
// The accepted selection is expensive: real reviewer judgements over real media. Re-earning it on
// every fixture run costs money and remote calls for an answer that has not changed. Freezing it is
// only safe if the frozen artifact records exactly what it is an answer to -- so this tool stores
// the two identities lib/selection_identity.mjs defines and refuses to replay either one once its
// own inputs move.
//
//   node build/tools/selection_golden.mjs           # verify the current state against the golden
//   node build/tools/selection_golden.mjs --accept  # freeze the current accepted state AS the golden
//
// TWO IDENTITIES, REPORTED SEPARATELY, because they fail for different reasons and cost different
// amounts to repair. A stale semantic identity means verdicts must be re-bought from a model. A
// stale final-selection identity means only the deterministic assignment must be recomputed, and
// every paid verdict still stands. Collapsing them would price the cheap failure like the expensive
// one -- and, far worse, would let a rubric change hide behind an unchanged assignment.
import fs from "node:fs";
import path from "node:path";
import { verifyGateIntegrity } from "./lib/gate_integrity.mjs";
import { episodeFrom } from "./lib/stage_journal.mjs";
import { resolveCurrentAdaptiveContract } from "./lib/creative_director.mjs";
import {
  semanticReviewInputHash, finalSelectionInputHash, goldenFileFor,
  reviewFloorPolicyVersion, eligibilityPolicyVersion, frontierPolicyVersion, selectionPolicyVersion,
} from "./lib/selection_identity.mjs";
verifyGateIntegrity("selection_golden.mjs");

const ROOT = process.cwd();
const ACCEPT = process.argv.includes("--accept");
const REVIEW_DIR = path.join(ROOT, "assets", "history", "_review");
const SELECTIONS = path.join(REVIEW_DIR, "selections.json");
const CANDIDATES = path.join(REVIEW_DIR, "candidates.json");
// Resolved per episode once the batch's own identity is known -- see goldenFileFor for why this is
// deliberately not kept beside the review staging it was computed from.
let GOLDEN = null;

function currentInitialReviewBudgetBySection() {
  const contract = resolveCurrentAdaptiveContract(ROOT);
  return Object.fromEntries(Object.entries(contract.values.sections).map(([section, values]) => [section, values.review.initialCandidatesPerBeat]));
}

const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const rel = (file) => path.relative(ROOT, file).replaceAll("\\", "/");

function die(message) {
  console.error(`selection_golden: ${message}`);
  process.exit(1);
}

/** Everything the two identities need, read from the artifacts that actually recorded it. */
function describeCurrentState() {
  for (const file of [SELECTIONS, CANDIDATES]) if (!fs.existsSync(file)) die(`missing ${rel(file)} -- there is no accepted selection to freeze or validate`);
  const selections = readJson(SELECTIONS);
  const sheet = readJson(CANDIDATES);

  // An artifact that cannot name its episode cannot be bound to a golden at all.
  const episode = episodeFrom(ROOT, sheet.episode || "");
  if (!episode) die("cannot resolve the episode identity for this batch -- a golden must be attributable to an episode, never frozen against a blank one");
  GOLDEN = goldenFileFor(ROOT, episode);

  const semantic = {};
  const beats = [];
  const initialReviewBudgetBySection = currentInitialReviewBudgetBySection();
  for (const [name, item] of Object.entries(selections.items || {})) {
    const record = sheet.items?.[name];
    if (!record) die(`selections name beat "${name}", which is not in the candidate batch -- refusing to freeze a selection whose own inputs are missing`);
    const candidate = (record.candidates || []).find((c) => c.id === item.pick);
    if (!candidate) die(`beat "${name}" selected "${item.pick}", which is not in its candidate pool -- refusing to freeze an unverifiable pick`);

    const contentSha256 = candidate.reviewEvidence?.artifactSha256 || null;
    if (!contentSha256) die(`beat "${name}" has no reviewed-artifact hash -- the bytes a verdict judged are the one thing a semantic golden cannot be built without`);
    // Reviewer authorship must survive into the golden: a frozen verdict that cannot name its model
    // is exactly the unattestable evidence history:review already refuses.
    const authoredBy = item.authoredBy || {};
    if (!authoredBy.model) die(`beat "${name}" records no reviewer model -- a frozen verdict must be able to name what judged it`);

    semantic[name] = {
      inputHash: semanticReviewInputHash({
        record,
        candidate: { contentSha256, mediaType: candidate.mediaType, segment: candidate.segment ?? null },
        reviewer: {
          rubricSha256: authoredBy.promptSha256 || null,
          reviewSchemaVersion: selections.schemaVersion ?? null,
          model: authoredBy.model,
          provider: authoredBy.provider || null,
        },
      }),
      // Stored beside the hash so a mismatch can be explained rather than merely announced, and so
      // attribution is recoverable from the golden itself rather than only from a live re-read.
      reviewer: { provider: authoredBy.provider || null, model: authoredBy.model },
      mediaContentSha256: contentSha256,
      reviewTier: item.reviewTier || "strict",
      weighted: (selections.candidateVerdicts?.[name] || []).find((v) => v.id === item.pick)?.weighted ?? null,
    };

    const allocation = Number(record.timelineEndSec) - Number(record.timelineStartSec);
    beats.push({
      name,
      semanticVerdicts: (selections.candidateVerdicts?.[name] || []).map((v) => v.contentHash).filter(Boolean),
      selectedContentSha256: contentSha256,
      reviewTier: item.reviewTier || "strict",
      minWidth: record.minWidth ?? null,
      mediaType: record.mediaType ?? null,
      width: candidate.width ?? null,
      height: candidate.height ?? null,
      duration: candidate.duration ?? null,
      allocationSec: Number.isFinite(allocation) ? Number(allocation.toFixed(3)) : null,
    });
  }

  if (!beats.length) die("the selection is empty -- nothing to freeze");

  return {
    episode,
    batchHash: selections.batchHash ?? null,
    semantic,
    finalSelectionInputHash: finalSelectionInputHash({ episode, beats, initialReviewBudgetBySection }),
    policies: {
      floor: reviewFloorPolicyVersion(),
      eligibility: eligibilityPolicyVersion(),
      frontier: frontierPolicyVersion({ initialReviewBudgetBySection }),
      selection: selectionPolicyVersion(),
    },
  };
}

function freeze(state) {
  const golden = {
    schemaVersion: 1,
    episode: state.episode,
    batchHash: state.batchHash,
    // NO TIMESTAMP, NO RUN ID. They would differ on every run and make the golden look invalidated
    // by the mere act of re-running it, which is the opposite of what a golden is for. Provenance
    // that genuinely matters -- which model judged what -- is inside the semantic entries.
    policies: state.policies,
    finalSelectionInputHash: state.finalSelectionInputHash,
    semantic: Object.fromEntries(Object.entries(state.semantic).sort(([a], [b]) => a.localeCompare(b))),
  };
  fs.mkdirSync(path.dirname(GOLDEN), { recursive: true });
  fs.writeFileSync(GOLDEN, `${JSON.stringify(golden, null, 2)}\n`);
  console.log(`GOLDEN FROZEN ${rel(GOLDEN)}`);
  console.log(`  episode                  ${golden.episode}`);
  console.log(`  finalSelectionInputHash  ${golden.finalSelectionInputHash}`);
  console.log(`  semantic verdicts        ${Object.keys(golden.semantic).length}`);
  for (const [key, value] of Object.entries(golden.policies)) console.log(`  policy:${key.padEnd(12)}     ${value}`);
}

function verify(state) {
  if (!fs.existsSync(GOLDEN)) die(`no golden at ${rel(GOLDEN)} -- run with --accept to freeze the accepted selection first`);
  const golden = readJson(GOLDEN);
  const problems = [];

  // Episode first: a golden from another episode is not stale, it is the wrong artifact entirely.
  if (String(golden.episode || "").toUpperCase() !== String(state.episode).toUpperCase()) {
    problems.push({ scope: "episode", detail: `golden belongs to ${golden.episode || "(none)"}, current state is ${state.episode}` });
  }

  for (const [key, value] of Object.entries(state.policies)) {
    if (golden.policies?.[key] !== value) problems.push({ scope: `policy:${key}`, detail: `${golden.policies?.[key] || "(absent)"} -> ${value}` });
  }

  const goldenBeats = new Set(Object.keys(golden.semantic || {}));
  const currentBeats = new Set(Object.keys(state.semantic));
  for (const name of goldenBeats) if (!currentBeats.has(name)) problems.push({ scope: `semantic:${name}`, detail: "frozen beat is absent from the current selection" });
  for (const name of currentBeats) if (!goldenBeats.has(name)) problems.push({ scope: `semantic:${name}`, detail: "current beat is absent from the golden" });
  for (const name of currentBeats) {
    if (!goldenBeats.has(name)) continue;
    const was = golden.semantic[name], now = state.semantic[name];
    if (was.inputHash !== now.inputHash) problems.push({ scope: `semantic:${name}`, detail: "the reviewer's question changed -- this verdict must be re-bought" });
    else if (!was.reviewer?.model) problems.push({ scope: `semantic:${name}`, detail: "frozen verdict names no reviewer model" });
  }

  if (golden.finalSelectionInputHash !== state.finalSelectionInputHash) {
    problems.push({ scope: "finalSelection", detail: "the deterministic assignment inputs changed -- the assignment must be recomputed, but the semantic verdicts above stand on their own" });
  }

  const semanticStale = problems.some((p) => p.scope.startsWith("semantic:") || p.scope === "policy:floor");
  console.log(`GOLDEN ${problems.length ? "MISMATCH" : "VALID"} ${rel(GOLDEN)} (${golden.episode})`);
  console.log(`  semantic review golden   ${semanticStale ? "INVALIDATED" : "REUSABLE"} (${Object.keys(state.semantic).length} verdicts)`);
  console.log(`  final selection golden   ${golden.finalSelectionInputHash === state.finalSelectionInputHash ? "REUSABLE" : "INVALIDATED"}`);
  for (const problem of problems) console.error(`  ${problem.scope}: ${problem.detail}`);
  if (problems.length) process.exit(1);
  // Attribution is not merely present in the live artifacts -- it is recoverable from the frozen one,
  // which is what an offline replay actually reads.
  const attributed = Object.values(golden.semantic).filter((v) => v.reviewer?.model).length;
  console.log(`  reviewer attribution     ${attributed}/${Object.keys(golden.semantic).length} verdicts name their model`);
}

const state = describeCurrentState();
if (ACCEPT) freeze(state); else verify(state);
