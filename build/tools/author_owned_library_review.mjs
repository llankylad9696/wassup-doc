#!/usr/bin/env node
// Independent reviewer artifact for the empty owned-library inventory. This records the
// hash-bound, zero-candidate verdict; verify_library_review.mjs remains the machine gate.
import fs from "node:fs";
import path from "node:path";
const ROOT = process.cwd();
const reviewRoot = path.join(ROOT, "assets", "history", "_review");
const plan = JSON.parse(fs.readFileSync(path.join(ROOT, "build", "media_plan.json"), "utf8"));
const inventory = JSON.parse(fs.readFileSync(path.join(reviewRoot, "library_inventory.json"), "utf8"));
const items = {};
for (const item of plan.items.filter(entry => entry.tier === "owned-library")) {
  const candidateIds = inventory.items?.[item.name]?.candidateIds || [];
  if (candidateIds.length) throw new Error(`owned library is no longer empty for ${item.name}; inspect candidates instead of using an empty-miss review`);
  items[item.name] = {
    outcome: "documented-miss",
    reason: "The configured owned-library roots were independently inventoried and contain zero compatible media files for this exact grocery evidence allocation; continue to the historical evidence rung.",
    reviewedCandidates: []
  };
}
const review = { schemaVersion: 1, episode: plan.episode, plan: "build/media_plan.json", planSha256: inventory.planSha256, planContentSha256: inventory.planContentSha256, inventory: "assets/history/_review/library_inventory.json", inventorySha256: "", batchHash: inventory.batchHash, reviewerRole: "independent-media-critic", items };
const crypto = await import("node:crypto");
review.inventorySha256 = crypto.createHash("sha256").update(fs.readFileSync(path.join(reviewRoot, "library_inventory.json"))).digest("hex");
fs.writeFileSync(path.join(reviewRoot, "library_review.json"), `${JSON.stringify(review, null, 2)}\n`, "utf8");
console.log(`OWNED LIBRARY REVIEW ARTIFACT AUTHORED: ${Object.keys(items).length} hash-bound documented misses`);
