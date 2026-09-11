#!/usr/bin/env node
// Owned-library review author (2026-07-28, replicable-workflow tool). GATE_FILES_HARDCODED --
// same direct/manual entry point pattern as author_storyboard_draft.mjs and
// author_grocery_media_plan.mjs: no live STAGE_RUN_ID at author time, so it cannot call
// verifyGateIntegrity() itself; its hash pin still protects it, drift caught by
// verify_library_review.mjs (the actual gate) on the next run.
//
// PROBLEM THIS SOLVES: S11 (owned-library-review) requires a hand-authored library_review.json
// with a per-item independent-media-critic verdict for every owned-library plan item, even when
// media_library_census.mjs found zero local candidates for all of them (the common case for a
// channel with no durable owned-library content yet). Hand-typing ~200 near-identical
// documented-miss verdicts per episode is pure mechanical transcription with no editorial
// judgment involved when candidateIds is empty; this tool does that transcription. Any item that
// DOES have real local candidates is left for the agent to review by hand (this tool only ever
// fills in a documented-miss verdict when the inventory itself already shows zero candidates --
// it never invents an "owned-selected" pick).
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { episodeFrom } from "./lib/stage_journal.mjs";
import { requireActingAgent } from "./lib/agent_identity.mjs";
import { libraryReviewContractSha256, reviewProvenance } from "./lib/library_review_integrity.mjs";
import { atomicWriteJson } from "./lib/atomic_output.mjs";

const ROOT = process.cwd();
const EPISODE = episodeFrom(ROOT, process.argv.find(arg => /^EP\d{3}$/i.test(arg)) || process.env.EPISODE_ID || "");
if (!EPISODE) { console.error("usage: node build/tools/author_library_review.mjs EPxxx"); process.exit(2); }

const REVIEW_ROOT = path.join(ROOT, "assets", "history", "_review");
const PLAN = path.join(ROOT, "build", "media_plan.json");
const INVENTORY = path.join(REVIEW_ROOT, "library_inventory.json");
const OUT = path.join(REVIEW_ROOT, "library_review.json");
const runId=String(process.env.STAGE_RUN_ID||"").trim();
if(!runId)throw new Error("owned-library review author must run through stage_runner");
const authorAgent=requireActingAgent(process.env,{allowUser:false});
const sha=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

const plan = JSON.parse(fs.readFileSync(PLAN, "utf8"));
// The EPISODE argument used to be validated and then never used again -- build/media_plan.json is
// the single active episode's plan, so invoking this tool with one episode id while a DIFFERENT
// episode's plan sat in build/ authored documented-miss verdicts against the wrong plan silently.
// Bind the argument to the plan it is actually about (2026-08-06).
if (String(plan.episode || "").toUpperCase() !== EPISODE.toUpperCase()) {
  console.error(`author_library_review: asked for ${EPISODE} but build/media_plan.json is ${plan.episode || "(no episode field)"} -- refusing to author verdicts against another episode's plan`);
  process.exit(1);
}
const inventory = JSON.parse(fs.readFileSync(INVENTORY, "utf8"));
const ownedItems = plan.items.filter(item => item.tier === "owned-library");

const items = {};
const manualReviewNeeded = [];
// The honest shape of a zero-candidate finding, in the terms the inventory actually recorded.
function buildMissReason(item, record, inventory) {
  const roots = (inventory.searchedRoots || []).map(r => `${r.root}${r.role ? ` (${r.role})` : ""}`).join(", ");
  const considered = Number.isInteger(record.inventoryConsidered) ? record.inventoryConsidered : (inventory.files || []).length;
  const kindCompatible = Number.isInteger(record.kindCompatibleCount) ? record.kindCompatibleCount : 0;
  const excluded = record.deterministicExclusions || [];
  if (!excluded.length) {
    return `No owned-library asset is even the right media kind for this ${item.mediaType} allocation: ${considered} asset(s) were inventoried across ${roots}, ${kindCompatible} matched the requested media kind, and none remained. Nothing local was withheld from review -- there was nothing to review.`;
  }
  const byRole = [...new Set(excluded.map((row) => row.role))].join(", ");
  return `No owned-library asset can serve this ${item.mediaType} "${item.productionClass}" allocation: ${considered} asset(s) were inventoried across ${roots}, ${kindCompatible} matched the requested media kind, and all ${excluded.length} of those were excluded deterministically by declared media role (${byRole}) because they are not assets that depict a subject. This is a categorical role mismatch recorded from collection provenance, not a semantic judgement about their content -- no independent critic reviewed them, and none is claimed to have.`;
}

for (const item of ownedItems) {
  const record = inventory.items?.[item.name];
  if (!record) { manualReviewNeeded.push(`${item.name}: no inventory record`); continue; }
  const candidateIds = record.candidateIds || [];
  if (candidateIds.length === 0) {
    if (item.outcome !== "documented-miss") { manualReviewNeeded.push(`${item.name}: plan expects ${item.outcome} but inventory found zero candidates -- needs manual attention`); continue; }
    items[item.name] = {
      outcome: "documented-miss",
      // SAY WHAT WAS ACTUALLY FOUND. "Zero candidates" was true but incomplete once role
      // compatibility existed: an item can have no candidates because the roots hold nothing of the
      // right kind, or because everything of the right kind is categorically the wrong kind of asset
      // (a decorative backdrop offered to an evidence beat). Those are different findings and the
      // miss should state which one it is, with counts.
      reason: buildMissReason(item, record, inventory),
      reviewedCandidates: [],
      reviewProvenance: reviewProvenance({kind:"deterministic-zero-candidate",agent:authorAgent,runId}),
    };
  } else {
    // Real candidates exist: this tool never auto-selects them. Leave for manual review.
    manualReviewNeeded.push(`${item.name}: ${candidateIds.length} real local candidate(s) found -- requires manual independent review, not auto-authored`);
  }
}

if (manualReviewNeeded.length) {
  console.error("AUTHOR LIBRARY REVIEW: some items need manual review, not auto-authored:");
  for (const line of manualReviewNeeded) console.error(`  - ${line}`);
  if (Object.keys(items).length === 0) process.exit(1);
  console.error(`Wrote documented-miss verdicts for the other ${Object.keys(items).length} zero-candidate items; resolve the above manually before verify_library_review.mjs will pass.`);
}

// Merge onto any existing library_review.json rather than overwriting it wholesale: a prior run
// (or a human) may have already hand-authored real verdicts for items with genuine local
// candidates, and this tool must never discard that manual work -- it only ever fills in the
// zero-candidate documented-miss entries it is responsible for.
let existingItems = {};
let priorBatchHash = null;
if (fs.existsSync(OUT)) {
  try {
    const prior = JSON.parse(fs.readFileSync(OUT, "utf8"));
    if (prior && prior.items && typeof prior.items === "object") existingItems = prior.items;
    priorBatchHash = prior?.batchHash ?? null;
  } catch { /* corrupt/unreadable prior file -- proceed with a fresh document */ }
}
// PRECEDENCE FIX (2026-08-06): this used to spread `items` LAST, so the generic auto-authored
// documented-miss verdict overwrote whatever was already recorded for that item -- including a
// verdict a human had hand-written for a zero-candidate item (a real reason naming what was
// searched for and why nothing local qualifies). That is exactly the manual work the comment above
// promises never to discard. An existing entry now wins... unless the prior document was written
// for a DIFFERENT inventory batch, in which case it describes a superseded candidate set and must
// be regenerated rather than silently carried forward as if it still applied.
const priorIsStale = priorBatchHash !== inventory.batchHash;
const mergedItems = priorIsStale ? { ...existingItems, ...items } : { ...items, ...existingItems };
if (priorIsStale && Object.keys(existingItems).length) console.error(`AUTHOR LIBRARY REVIEW: prior library_review.json was authored for batch ${priorBatchHash ?? "(none)"} but the inventory is batch ${inventory.batchHash} -- regenerating this tool's documented-miss verdicts over the stale ones.`);

const document = {
  schemaVersion: 2,
  episode: plan.episode,
  plan: path.relative(ROOT,PLAN),
  planSha256: sha(PLAN),
  inventory: path.relative(ROOT,INVENTORY),
  inventorySha256: sha(INVENTORY),
  batchHash: inventory.batchHash,
  reviewContractSha256: libraryReviewContractSha256({episode:plan.episode,planSha256:sha(PLAN),inventorySha256:sha(INVENTORY),inventoryBatchHash:inventory.batchHash}),
  authorAgent,
  authorRunId: runId,
  authorRole: "review-draft-author",
  authoredAt: new Date().toISOString(),
  items: mergedItems,
};
fs.mkdirSync(REVIEW_ROOT, { recursive: true });
atomicWriteJson(OUT,document);
console.log(`OWNED LIBRARY REVIEW AUTHORED: ${Object.keys(items).length} documented-miss verdicts -> ${path.relative(ROOT, OUT)}`);
