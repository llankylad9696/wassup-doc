import assert from "node:assert/strict";
import { buildComparativeBatch, parseComparativeResponse } from "./lib/comparative_media_review.mjs";

const b64 = Buffer.from("valid-image-bytes").toString("base64");
const entries = [
  { candidate: { id: "a" }, mimeType: "image/jpeg", base64: b64, prompt: "beat a" },
  { candidate: { id: "b" }, mimeType: "image/png", base64: b64, prompt: "beat b" },
];
const batch = buildComparativeBatch(entries);
assert.equal(batch.candidateIds.join(","), "a,b");
assert.equal(batch.media.length, 2);
assert.match(batch.userText, /candidateId="a"/);
assert.equal(buildComparativeBatch([{ ...entries[0] }]), null);
assert.equal(buildComparativeBatch(entries.map(row => ({ ...row, mimeType: "video/mp4" }))), null);
assert.equal(buildComparativeBatch([...entries, { candidate: { id: "c" }, mimeType: "image/jpeg", base64: b64, prompt: "c" }, { candidate: { id: "d" }, mimeType: "image/jpeg", base64: b64, prompt: "d" }, { candidate: { id: "e" }, mimeType: "image/jpeg", base64: b64, prompt: "e" }]), null);

const parsed = parseComparativeResponse({ verdicts: [
  { candidateId: "b", verdict: { scorecard: { semantic: 7 } } },
  { candidateId: "a", verdict: { scorecard: { semantic: 8 } } },
] }, ["a", "b"]);
assert.equal(parsed.ok, true);
assert.deepEqual(parsed.verdicts.map(row => row.candidateId), ["a", "b"]);
assert.equal(parseComparativeResponse({ verdicts: [{ candidateId: "a", verdict: {} }] }, ["a", "b"]).ok, false);
assert.equal(parseComparativeResponse({ verdicts: [{ candidateId: "a", verdict: {} }, { candidateId: "a", verdict: {} }] }, ["a", "b"]).ok, false);
assert.equal(parseComparativeResponse({ verdicts: [{ candidateId: "x", verdict: {} }, { candidateId: "b", verdict: {} }] }, ["a", "b"]).ok, false);
assert.equal(parseComparativeResponse([{ candidateId: "a", verdict: {} }], ["a"]).ok, false);
console.log("test_comparative_media_review: PASS");
