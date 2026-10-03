#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {serializeResearchMerge, verifyAndMergeResearchDelta, writeResearchMergeTransaction} from "./lib/research_evidence.mjs";
import {mergeResearchEpisode} from "./merge_research_evidence.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("s06-live-research-");
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const episode = `EP${"7".repeat(3)}`;
const queryPlanSha256 = "a".repeat(64);
const queryPlan = {
  schemaVersion: 1,
  episode,
  domainStrategy: "generic",
  items: [
    {id: "q-hoover-crest", query: "What is the official length of Hoover Dam's crest?"},
    {id: "q-unverified-date", query: "Did the fictional project open in 1911?"},
  ],
};
const claimsLedger = {
  schema: "claim-ledger.v1",
  topic: "fixture research",
  access_date: "2026-09-25",
  status_definitions: {
    verified: "Directly supported by a primary or official source.",
    disputed: "Conflicting primary or official sources remain.",
    unverifiable: "The proposition could not be established from accessible primary evidence.",
  },
  status_counts: {verified: 1, disputed: 0, unverifiable: 0},
  claims: [{
    id: "C57",
    status: "verified",
    claim: "Existing fixture claim remains unchanged.",
    safe_wording: "Existing fixture claim remains unchanged.",
    support: [{source_id: "S57", source_url: "https://example.gov/record", quoted_passage: "Existing fixture quotation.", locator: "Record p.1", source_tier: "Tier 1", confidence: "high", access_date: "2026-09-25"}],
  }],
};
const sourcesLedger = {
  schema: "source-register.v1", // the real channel sources schema (Video 1 merge failed on the wrong one, 2026-09-27)
  topic: "fixture research",
  access_date: "2026-09-25",
  source_tier_guide: "Tier 1 means primary or official institutional sources.",
  sources: [{id: "S57", title: "Existing official record", url: "https://example.gov/record", publisher: "Example Government", tier: "Tier 1", type: "official record", locator: "Record p.1", accessed: "2026-09-25", supports: ["C57"]}],
};
const fakeSearch = async query => query.includes("Hoover Dam") ? [{
  title: "Hoover Dam dimensions",
  url: "https://www.usbr.gov/projects/hoover",
  publisher: "Bureau of Reclamation",
  tier: "Tier 1",
  type: "official project specification",
  primaryOfficial: true,
}] : [];
const searchResults = [];
for (const item of queryPlan.items) searchResults.push({queryId: item.id, results: await fakeSearch(item.query)});
let fetchCalls = 0;
const fakeFetch = async (url, options) => {
  fetchCalls++;
  assert.equal(url, "https://www.usbr.gov/projects/hoover");
  assert.equal(options.redirect, "manual", "source retrieval does not follow unchecked redirects");
  return new Response("<html><body><p>Hoover Dam's crest is 1,244 feet long.</p></body></html>", {
    status: 200,
    headers: {"content-type": "text/html; charset=utf-8"},
  });
};
const delta = {
  schemaVersion: 1,
  episode,
  queryPlanSha256,
  searchResults,
  queryResults: [
    {queryId: "q-hoover-crest", status: "verified", claimIds: ["candidate-c1"]},
    {queryId: "q-unverified-date", status: "unverifiable", claimIds: ["candidate-c2"], reason: "No primary or official source established the proposed 1911 opening date."},
  ],
  claims: [
    {
      id: "candidate-c1", query_id: "q-hoover-crest", status: "verified",
      claim: "Hoover Dam's crest is 1,244 feet long.",
      safe_wording: "Hoover Dam's crest is 1,244 feet long.",
      support: [{source_id: "candidate-s1", source_url: "https://www.usbr.gov/projects/hoover", quoted_passage: "Hoover Dam's crest is 1,244 feet long.", locator: "Dimensions table, crest length row", source_tier: "Tier 1", confidence: "high", access_date: "2026-09-26"}],
    },
    {
      id: "candidate-c2", query_id: "q-unverified-date", status: "unverifiable",
      claim: "The fictional project opened in 1911.", safe_wording: "The fictional project opened in 1911.", support: [],
      reason: "No primary or official source established the proposed 1911 opening date.",
    },
  ],
  sources: [{id: "candidate-s1", title: "Hoover Dam dimensions", url: "https://www.usbr.gov/projects/hoover", publisher: "Bureau of Reclamation", tier: "Tier 1", type: "official project specification", locator: "Dimensions table", accessed: "2026-09-26", supports: ["candidate-c1"]}],
};

try {
  const originalClaim = structuredClone(claimsLedger.claims[0]);
  const merged = await verifyAndMergeResearchDelta({
    root, episode, queryPlan, expectedQueryPlanSha256: queryPlanSha256, delta,
    claimsLedger, sourcesLedger, fetchImpl: fakeFetch, now: new Date("2026-09-26T10:00:00.000Z"),
    candidateLedgerDeltaSha256: hash(JSON.stringify(delta)),
  });
  assert.equal(fetchCalls, 1, "each unique candidate source page is fetched once");
  assert.deepEqual(merged.claimsLedger.claims[0], originalClaim, "existing claim rows are immutable");
  assert.equal(merged.claimsLedger.claims[1].id, "C58", "final claim ids are assigned without colliding with the existing ledger");
  assert.equal(merged.claimsLedger.claims[1].status, "verified", "a retrieved exact official quote verifies the supported claim");
  assert.equal(merged.claimsLedger.claims[1].support[0].access_date, "2026-09-26", "access date is assigned by the deterministic verifier");
  assert.equal(merged.claimsLedger.claims[2].status, "unverifiable", "unsupported claims remain unverified");
  assert.equal(merged.claimsLedger.status_counts.verified, 2);
  assert.equal(merged.claimsLedger.status_counts.unverifiable, 1);
  assert.deepEqual(merged.sourcesLedger.sources.at(-1).supports, ["C58"], "source and claim references are reciprocal after id assignment");
  assert.equal(merged.evidenceResearch.classification, "unresolved-evidence");
  assert.equal(merged.evidenceResearch.unmatchedFactualSentences[0].queryId, "q-unverified-date");

  const malformed = structuredClone(delta);
  malformed.claims[1].id = malformed.claims[0].id;
  await assert.rejects(() => verifyAndMergeResearchDelta({
    episode, queryPlan, expectedQueryPlanSha256: queryPlanSha256, delta: malformed,
    claimsLedger, sourcesLedger, fetchImpl: fakeFetch,
  }), /malformed or duplicated/);

  const collidingExistingId = structuredClone(delta);
  collidingExistingId.claims[0].id = "C57";
  collidingExistingId.queryResults[0].claimIds[0] = "C57";
  collidingExistingId.sources[0].supports[0] = "C57";
  await assert.rejects(() => verifyAndMergeResearchDelta({
    episode, queryPlan, expectedQueryPlanSha256: queryPlanSha256, delta: collidingExistingId,
    claimsLedger, sourcesLedger, fetchImpl: fakeFetch,
  }), /collides with an existing immutable claim/);
  assert.deepEqual(claimsLedger.claims[0], originalClaim, "rejected deltas do not mutate the caller's existing claim rows");

  const unsupportedQuote = structuredClone(delta);
  unsupportedQuote.queryResults = [{queryId: "q-hoover-crest", status: "verified", claimIds: ["candidate-c1"]}, {queryId: "q-unverified-date", status: "unverifiable", claimIds: ["candidate-c2"], reason: "No official support."}];
  unsupportedQuote.claims = [unsupportedQuote.claims[0]];
  unsupportedQuote.claims[0].support[0].quoted_passage = "A quote that is not present on the official page.";
  unsupportedQuote.queryResults[1].claimIds = [];
  unsupportedQuote.claims[0].support[0].source_id = "candidate-s1";
  const missingQuote = await verifyAndMergeResearchDelta({
    episode, queryPlan: {...queryPlan, items: [queryPlan.items[0]]}, expectedQueryPlanSha256: queryPlanSha256,
    delta: {...unsupportedQuote, searchResults: [searchResults[0]], queryResults: [unsupportedQuote.queryResults[0]]},
    claimsLedger, sourcesLedger, fetchImpl: async () => new Response("Official page content with unrelated facts.", {status: 200, headers: {"content-type": "text/plain"}}),
  });
  assert.equal(missingQuote.claimsLedger.claims.at(-1).status, "unverifiable", "a worker's unsupported verified label is downgraded when the quote is absent from the fetched page");
  assert.match(missingQuote.claimsLedger.claims.at(-1).reason, /could not be confirmed verbatim/);

  const claimsOriginal = `\uFEFF${JSON.stringify(claimsLedger, null, 2).replace(/\n/g, "\r\n")}\r\n`;
  const sourcesOriginal = `${JSON.stringify(sourcesLedger, null, 2).replace(/\n/g, "\r\n")}\r\n`;
  const researchOriginal = `${JSON.stringify({schemaVersion: 1, episode, mode: "query-plan-only"}, null, 2).replace(/\n/g, "\r\n")}\r\n`;
  const serialized = serializeResearchMerge({claimsOriginal, sourcesOriginal, researchOriginal, result: merged});
  assert(serialized.claims.startsWith("\uFEFF"), "ledger BOM is preserved");
  assert(serialized.claims.includes("\r\n") && !serialized.claims.replace(/\r\n/g, "").includes("\n"), "ledger CRLF line endings are preserved");
  for (const relative of [`research/${episode}/claims.json`, `research/${episode}/sources.json`, `research/${episode}/evidence_research.json`]) {
    fs.mkdirSync(path.dirname(path.join(root, relative)), {recursive: true});
  }
  fs.writeFileSync(path.join(root, "research", episode, "claims.json"), claimsOriginal);
  fs.writeFileSync(path.join(root, "research", episode, "sources.json"), sourcesOriginal);
  fs.writeFileSync(path.join(root, "research", episode, "evidence_research.json"), researchOriginal);
  writeResearchMergeTransaction({root, episode, outputs: [
    [`research/${episode}/claims.json`, serialized.claims],
    [`research/${episode}/sources.json`, serialized.sources],
    [`research/${episode}/evidence_research.json`, serialized.research],
  ]});
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, "research", episode, "claims.json"), "utf8").replace(/^\uFEFF/, "")).status_counts.verified, 2, "verified delta and recomputed status counts commit through the ledger transaction");
  assert.equal(fs.existsSync(path.join(root, "research", episode, "evidence_merge.pending.json")), false, "successful merge removes its transaction checkpoint");

  const episodeLedgerRoot = path.join(root, "research", "episodes", episode);
  fs.mkdirSync(episodeLedgerRoot, {recursive: true});
  const currentQueryPlanFile = path.join(root, "research", episode, "evidence_queries.json");
  const currentQueryBytes = Buffer.from(`${JSON.stringify(queryPlan, null, 2)}\n`);
  fs.writeFileSync(currentQueryPlanFile, currentQueryBytes);
  const currentDelta = {...delta, queryPlanSha256: hash(currentQueryBytes)};
  fs.writeFileSync(path.join(root, "research", episode, "candidate_ledger_delta.json"), `${JSON.stringify(currentDelta, null, 2)}\n`);
  fs.writeFileSync(path.join(root, "research", episode, "evidence_research.json"), `${JSON.stringify({schemaVersion: 1, episode, queryPlanSha256: hash(currentQueryBytes)}, null, 2)}\n`);
  fs.mkdirSync(path.join(root, "build", "intelligence"), {recursive: true});
  fs.writeFileSync(path.join(root, "build", "intelligence", "channel_profile.json"), `${JSON.stringify({research:{claimsFile:"research/episodes/EP###/claims.json",sourcesFile:"research/episodes/EP###/sources.json"}}, null, 2)}\n`);
  fs.writeFileSync(path.join(episodeLedgerRoot, "claims.json"), `${JSON.stringify(claimsLedger, null, 2)}\n`);
  fs.writeFileSync(path.join(episodeLedgerRoot, "sources.json"), `${JSON.stringify(sourcesLedger, null, 2)}\n`);
  const routed = await mergeResearchEpisode({
    root, inputPath: `research/${episode}/candidate_ledger_delta.json`, fetchImpl: fakeFetch,
    now: new Date("2026-09-26T10:00:00.000Z"),
  });
  assert.equal(routed.claimsRelative, `research/episodes/${episode}/claims.json`, "ledger paths resolve through channel_research placeholders");
  assert.equal(routed.unresolvedCount, 1, "episode-ledger route preserves unresolved query state");
  assert.equal(JSON.parse(fs.readFileSync(path.join(episodeLedgerRoot, "claims.json"), "utf8")).status_counts.verified, 2, "profile-resolved episode claim ledger receives the verified merge");
  console.log("test_research_evidence: PASS (injected search/fetch, verified merge, unresolved retention, malformed/id-collision rejection, immutable claims, CRLF transaction)");
} finally {
  const resolved = path.resolve(root), base = path.resolve(os.tmpdir()) + path.sep;
  if (!resolved.startsWith(base)) throw new Error(`refusing to remove research fixture outside temp root: ${resolved}`);
  removeTempDirSafe(resolved);
}
