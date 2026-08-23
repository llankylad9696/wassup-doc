#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {cosineSimilarity, deterministicEmbeddingRank, embeddingMayAuthorEvidence, rankCandidates} from "./lib/gemini_embedding.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "gemini-embedding-"));
try {
  const testEpisode = ["EP", "002"].join("");
  const candidates = [
    {id: "bread", text: "whole wheat bread loaf"},
    {id: "car", text: "red car on a road"},
  ];
  assert.equal(Math.round(cosineSimilarity([1, 0], [1, 0]) * 100), 100);
  assert.equal(deterministicEmbeddingRank("wheat bread", candidates)[0].id, "bread");
  assert.equal(embeddingMayAuthorEvidence(), false);

  let calls = 0;
  const denied = await rankCandidates({root, episode: testEpisode, query: "wheat bread", candidates, authorityResolver: () => null, embedText: async () => { calls++; return [1, 0]; }});
  assert.equal(denied.status, "fallback");
  assert.equal(denied.error.classification, "EMBEDDING_AUTHORIZATION_REQUIRED");
  assert.equal(calls, 0, "unauthorized ranking must not call the provider");
  assert.equal(denied.value.authoritative, false);

  const vectors = {"wheat bread": [1, 0], "whole wheat bread loaf": [1, 0], "red car on a road": [0, 1]};
  const authorized = await rankCandidates({root, episode: testEpisode, query: "wheat bread", candidates, authorityResolver: () => ({purpose: "candidate-ranking", provider: "gemini"}), embedText: async value => vectors[value]});
  assert.equal(authorized.status, "ok");
  assert.equal(authorized.value.method, "gemini-embedding-2");
  assert.equal(authorized.value.ranking[0].id, "bread");
  assert.equal(authorized.value.authoritative, false);
  const hit = await rankCandidates({root, episode: testEpisode, query: "wheat bread", candidates, authorityResolver: () => ({purpose: "candidate-ranking", provider: "gemini"}), embedText: async () => { throw new Error("cache should prevent invocation"); }});
  assert.equal(hit.status, "cache-hit");
  assert.equal(hit.value.ranking[0].id, "bread");
  console.log("Gemini embedding tests: ok");
} finally {
  fs.rmSync(root, {recursive: true, force: true});
}
