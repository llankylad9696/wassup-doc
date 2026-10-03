#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {cosineSimilarity, deterministicEmbeddingRank, embedTextViaRest, embeddingMayAuthorEvidence, rankCandidates} from "./lib/gemini_embedding.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("gemini-embedding-");
try {
  fs.mkdirSync(path.join(root, "build", "config"), {recursive: true});
  fs.copyFileSync(path.join(process.cwd(), "build", "config", "provider_rate_limits.json"), path.join(root, "build", "config", "provider_rate_limits.json"));
  const testEpisode = ["EP", "002"].join("");
  const candidates = [
    {id: "bread", text: "whole wheat bread loaf"},
    {id: "car", text: "red car on a road"},
  ];
  assert.equal(Math.round(cosineSimilarity([1, 0], [1, 0]) * 100), 100);
  assert.equal(deterministicEmbeddingRank("wheat bread", candidates)[0].id, "bread");
  assert.equal(embeddingMayAuthorEvidence(), false);

  // Each configured Gemini credential represents its own project bucket by default. A failed
  // first pair must rotate through the complete configured pool instead of the old two-key cap.
  fs.writeFileSync(path.join(root, ".env"), "GEMINI_API_KEY=project-one\nGEMINI_API_KEY_2=project-two\nGEMINI_API_KEY_3=project-three\n");
  const attemptedKeys = [];
  const rotated = await embedTextViaRest({
    root,
    text: "rotate across project buckets",
    request: async (_url, options) => {
      const key = options.headers["x-goog-api-key"];
      attemptedKeys.push(key);
      if (attemptedKeys.length < 3) throw Object.assign(new Error("synthetic quota"), {status: 429});
      return {embedding: {values: [1, 0]}};
    },
  });
  assert.deepEqual(attemptedKeys, ["project-one", "project-two", "project-three"], "embedding rotation must include every configured project key");
  assert.deepEqual(rotated, [1, 0]);

  const cooled = await embedTextViaRest({
    root,
    text: "skip the cooled project",
    request: async (_url, options) => {
      const key = options.headers["x-goog-api-key"];
      assert.equal(key, "project-three", "a quota-cooled project must not be retried in the next ranking call");
      return {embedding: {values: [1, 0]}};
    },
  });
  assert.deepEqual(cooled, [1, 0]);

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
  removeTempDirSafe(root);
}
