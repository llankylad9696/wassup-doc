import assert from "node:assert/strict";
import { buildReviewFunnel } from "./lib/review_funnel.mjs";

const content = "a".repeat(64);
const intent = "b".repeat(64);
const candidate = {
  id: "pexels:1", provider: "pexels", providerId: "1", mediaType: "image",
  width: 1920, height: 1080, duration: null, relevanceScore: 91,
  queryPass: 1, queryRole: "literal-subject",
  reviewEvidence: { batchHash: "c".repeat(64), sourceSha256: "d".repeat(64), mediaSha256: content, artifactSha256: content },
  reviewInputSha256: intent, localReviewMedia: "_review/media.jpg",
};
const result = buildReviewFunnel({
  candidateSheet: { batchHash: "e".repeat(64), items: { beat: { beatId: "beat", candidates: [candidate, { id: "pexels:2", provider: "pexels" }] } } },
  shortlist: { items: { beat: ["pexels:1", "missing"] } },
  ledgerEntries: [{ provider: "pexels", providerId: "1", contentSha256: content, reviewInputSha256: intent, authoredBy: { model: "reviewer" }, ledgerKey: "lk" }],
});
assert.equal(result.candidateCount, 2);
assert.equal(result.packetCount, 1);
assert.equal(result.exactLedgerEligible, 1);
assert.equal(result.allocations.beat.shortlistCount, 1);
assert.deepEqual(result.allocations.beat.missingShortlistIds, ["missing"]);
assert.equal(result.allocations.beat.packets[0].ledger.eligible, true);
assert.equal(result.allocations.beat.packets[0].selectionAllowed, false);

const noExact = buildReviewFunnel({ candidateSheet: { items: { beat: { candidates: [candidate] } } }, shortlist: { items: { beat: [candidate.id] } }, ledgerEntries: [] });
assert.equal(noExact.exactLedgerEligible, 0);
assert.equal(noExact.allocations.beat.packets[0].ledger.eligible, false);
console.log("test_review_funnel: PASS");
