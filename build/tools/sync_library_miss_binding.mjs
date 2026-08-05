#!/usr/bin/env node
// RESTAMP owned-library-miss plan/inventory BINDING WITHOUT RE-REVIEWING (2026-08-02, incident
// remediation). media_census.mjs binds every library_miss_<beat>_owned_miss.json to the CURRENT
// media_plan.json and library_inventory.json via whole-file sha256 (plan_binding.mjs). That is
// correct when the underlying local-library search result actually changed -- but plan.sha256 is a
// hash of the WHOLE plan file, so editing even one unrelated item (e.g. flipping five AI-generated
// beats' outcome/file fields) moves every OTHER item's expected planSha256 too, even though their
// owned-library search was never re-run and never should be. Confirmed live: this bricked all ~188
// owned-library-miss allocations (media:census went 0/193 ready) after five unrelated plan edits.
//
// This tool is a pure binding-sync, not a reviewer: for every documented-miss owned-library item, it
// re-derives the SAME reason/rejected/searchedRoots/candidateCount already on disk and only rewrites
// the plan/inventory hash fields -- but ONLY when the freshly-walked library_inventory.json still
// shows the exact same candidateIds for that item as before (i.e. the owned-library filesystem state
// for THIS item genuinely did not change). If candidateIds differ, this tool refuses that item and
// leaves it for a real independent re-review -- it never silently launders a stale verdict forward.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { verifyGateIntegrity } from "./lib/gate_integrity.mjs";
import { planBindingValid, planContentHashFile } from "./lib/plan_binding.mjs";

verifyGateIntegrity("sync_library_miss_binding.mjs");

const ROOT = process.cwd();
const REVIEW = path.join(ROOT, "assets", "history", "_review");
const PLAN_FILE = path.join(ROOT, "build", "media_plan.json");
const INVENTORY_FILE = path.join(REVIEW, "library_inventory.json");
const sha = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));

if (!fs.existsSync(PLAN_FILE)) throw new Error("missing build/media_plan.json");
if (!fs.existsSync(INVENTORY_FILE)) throw new Error("missing library_inventory.json -- run `npm run media:library` first to produce a current inventory");
const plan = read(PLAN_FILE);
const inventory = read(INVENTORY_FILE);
const inventorySha256 = sha(INVENTORY_FILE);
// The restamp below copies these two straight onto every synced doc. If the inventory lacks them,
// JSON.stringify drops the undefined fields and the doc silently loses its inventory provenance --
// exactly the kind of by-omission gap that leaves a downstream binding check evaluating nothing.
if (!inventory.batchHash || !inventory.producerRunId)
  throw new Error("library_inventory.json is missing batchHash/producerRunId -- re-run `npm run media:library` so the inventory carries its own provenance before restamping bindings against it");
// Computed once (not per-item): the plan file doesn't change mid-run, so hashing it inside the
// loop below just re-reads/re-hashes the same ~188-item file hundreds of times for no benefit.
const planSha256 = sha(PLAN_FILE);
const planContentSha256 = planContentHashFile(PLAN_FILE);

const items = fs.readdirSync(REVIEW).filter((f) => /^library_miss_.*_owned_miss\.json$/.test(f));
let synced = 0, skippedNoChange = 0, refused = 0;
const refusals = [];

for (const file of items) {
  const full = path.join(REVIEW, file);
  const doc = read(full);
  const itemName = doc.itemName;
  const planItem = (plan.items || []).find((i) => i.name === itemName);
  if (!planItem) { refusals.push(`${itemName}: no matching plan item (removed from plan?) -- leaving untouched`); refused++; continue; }

  // Already bound to the current plan/inventory -- nothing to do.
  if (planBindingValid(doc, PLAN_FILE) && doc.inventorySha256 === inventorySha256) { skippedNoChange++; continue; }

  const freshCandidateIds = inventory.items?.[itemName]?.candidateIds;
  if (!Array.isArray(freshCandidateIds)) { refusals.push(`${itemName}: not present in current library_inventory.json items -- cannot verify unchanged, needs real re-review`); refused++; continue; }
  const priorCandidateIds = (doc.rejected || []).map((r) => r.id).sort();
  const freshSorted = [...freshCandidateIds].sort();
  const candidateCountMatches = doc.candidateCount === freshCandidateIds.length;
  const idsMatch = JSON.stringify(priorCandidateIds) === JSON.stringify(freshSorted) || (doc.candidateCount === 0 && freshCandidateIds.length === 0);
  if (!candidateCountMatches || !idsMatch) { refusals.push(`${itemName}: owned-library candidates for this item changed (was ${doc.candidateCount}, now ${freshCandidateIds.length}) -- refusing to restamp, needs real independent re-review`); refused++; continue; }

  doc.planSha256 = planSha256;
  doc.planContentSha256 = planContentSha256;
  doc.inventorySha256 = inventorySha256;
  doc.inventoryBatchHash = inventory.batchHash;
  doc.inventoryProducerRunId = inventory.producerRunId;
  fs.writeFileSync(full, `${JSON.stringify(doc, null, 2)}\n`);
  synced++;
}

if (refusals.length) console.log(`REFUSED (needs real re-review, left untouched):\n- ${refusals.join("\n- ")}`);
console.log(`sync_library_miss_binding: ${synced} restamped, ${skippedNoChange} already current, ${refused} refused (content actually changed).`);
if (refused) process.exit(1);
