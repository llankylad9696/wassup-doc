import path from "node:path";
import {computeBatchHash} from "./lib/batch_hash.mjs";
import {readJson, writeJson} from "./lib/files.mjs";

/** Validate the scratch batch and prepare a provider-free empty-review result. */
export function preparePoolSliceReview({root = process.cwd(), episode, reviewDirectory} = {}) {
  const candidatesFile = path.join(reviewDirectory, "candidates.json");
  const shortlistFile = path.join(reviewDirectory, "shortlist.json");
  const selectionsFile = path.join(reviewDirectory, "selections.json");
  const sheet = readJson(candidatesFile);
  const shortlist = readJson(shortlistFile);
  if (!sheet || sheet.episode !== episode || sheet.batchHash !== computeBatchHash(sheet) ||
      shortlist?.batchHash !== sheet.batchHash || !shortlist.items || typeof shortlist.items !== "object") {
    throw new Error("pool slice review inputs are stale, foreign, or malformed");
  }
  const names = Object.keys(shortlist.items).sort();
  for (const name of names) {
    const ids = shortlist.items[name];
    if (!Array.isArray(ids) || !ids.length || ids.some(id => !sheet.items?.[name]?.candidates?.some(candidate => candidate.id === id))) {
      throw new Error(`pool slice review shortlist is invalid for ${name}`);
    }
  }
  if (!names.length) {
    writeJson(selectionsFile, {
      schemaVersion: 1,
      kind: "pool-slice-review-summary.v1",
      episode,
      batchHash: sheet.batchHash,
      reviewerRole: "independent-media-critic",
      status: "no-reviewable-candidates",
      items: {},
    });
  }
  return {root, episode, reviewDirectory, sheet, shortlist, names, selectionsFile};
}

/** Confirm every shortlisted allocation has a current scratch review result. */
export function validatePoolSliceReviewOutput(review) {
  const selections = readJson(review.selectionsFile);
  if (selections?.batchHash !== review.sheet.batchHash || !selections.items || typeof selections.items !== "object") return false;
  if (!review.names.length) return selections.status === "no-reviewable-candidates" && Object.keys(selections.items).length === 0;
  return review.names.every(name => Boolean(selections.items[name]));
}
