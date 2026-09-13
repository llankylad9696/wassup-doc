#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const root = process.cwd();
const tool = path.join(root, "build", "tools", "author_build1_fixture_review_pack.mjs");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "build1-fixture-review-pack-"));
const worklistFile = path.join(temp, "worklist.json");
const outputFile = path.join(temp, "responses.json");
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const unit = (key, mustShow, candidateId, mediaType = "image") => ({
  worklistEntrySha256: hash(key),
  allocationId: `alloc-${key}`,
  candidateId: `fixture-local:${candidateId}`,
  mediaType,
  candidate: mediaType === "video" ? {duration: 8} : {},
  record: {mustShow: [mustShow], mustAvoid: [], timelineEndSec: 2},
});

const worklist = {
  schemaVersion: 1,
  unsigned: true,
  containsReviewerVerdicts: false,
  providerCalls: 0,
  reviewContractSha256: "c".repeat(64),
  units: [
    unit("exact-tins", "rows of rectangular pull-tab canned fish tins with seafood imagery", "stacked-tuna-tins"),
    unit("exact-aisle", "a forward-moving view past canned food on supermarket shelves", "tuna-tins-video", "video"),
    unit("near-tins", "canned fish on a generic display", "stacked-tuna-tins"),
    unit("near-shelves", "supermarket shelves with assorted goods", "tuna-tins-video", "video"),
  ],
};
fs.writeFileSync(worklistFile, `${JSON.stringify(worklist, null, 2)}\n`);
try {
  const run = spawnSync(process.execPath, [tool, "--worklist", worklistFile, "--output", outputFile], {
    cwd: root,
    encoding: "utf8",
    shell: false,
  });
  assert.equal(run.status, 0, `author tool failed:\n${run.stdout}\n${run.stderr}`);
  const output = JSON.parse(fs.readFileSync(outputFile, "utf8"));
  const responses = Object.values(output.responses || {});
  assert.equal(responses.length, worklist.units.length);
  const byKey = new Map(responses.map(row => [row.worklistEntrySha256, row.response]));
  const exactTins = byKey.get(worklist.units[0].worklistEntrySha256);
  const exactAisle = byKey.get(worklist.units[1].worklistEntrySha256);
  const nearTins = byKey.get(worklist.units[2].worklistEntrySha256);
  const nearShelves = byKey.get(worklist.units[3].worklistEntrySha256);
  assert.equal(exactTins.scorecard.semantic, 9.2, "exact canned-fish anchor must classify as tuna");
  assert.equal(exactAisle.scorecard.semantic, 9.2, "exact canned-food aisle anchor must classify as aisle");
  assert.equal(nearTins.scorecard.semantic, 3.2, "generic canned-fish near miss must remain rejected");
  assert.equal(nearShelves.scorecard.semantic, 3.2, "generic shelves near miss must remain rejected");
  assert.match(exactTins.reason, /directly establishes the requested subject/);
  assert.match(exactAisle.reason, /directly establishes the requested subject/);
  console.log("test_author_build1_fixture_review_pack: PASS (exact EP901 anchor families classify correctly; near misses remain fail-closed)");
} finally {
  fs.rmSync(temp, {recursive: true, force: true});
}
