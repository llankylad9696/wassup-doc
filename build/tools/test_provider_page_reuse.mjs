#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {channelSearchCacheFile, channelSearchCacheIdentity, readChannelSearchCache, writeChannelSearchCache} from "./lib/channel_search_cache.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("provider-page-reuse-");
try {
  fs.mkdirSync(path.join(root, "build"), {recursive: true});
  fs.writeFileSync(path.join(root, "build", "channel_project.json"), JSON.stringify({schemaVersion: 1, slug: "fixture-channel"}));
  const t0 = Date.parse("2026-10-02T10:00:00.000Z");
  const result = {items: [{title: "Metadata record", url: "https://example.test/record/1"}], count: 1};
  const identityFor = (providerId, filters = {}) => channelSearchCacheIdentity({providerId, adapterFingerprint: "adapter-v1", normalizedQuery: "same query", mediaType: "image", filters});

  for (const providerClass of ["stock", "default"]) {
    const identity = identityFor(`${providerClass}-provider`);
    assert.equal(writeChannelSearchCache({root, identity, result, providerClass, now: t0}).stored, true);
    assert.deepEqual(readChannelSearchCache({root, identity, providerClass, now: t0 + 6 * 24 * 60 * 60 * 1000}), {hit: true, result});
    assert.equal(readChannelSearchCache({root, identity, providerClass, now: t0 + 7 * 24 * 60 * 60 * 1000 + 1}).hit, false);
  }
  const archiveIdentity = identityFor("archive-provider");
  assert.equal(writeChannelSearchCache({root, identity: archiveIdentity, result, providerClass: "archive", now: t0}).stored, true);
  assert.equal(readChannelSearchCache({root, identity: archiveIdentity, providerClass: "archive", now: t0 + 29 * 24 * 60 * 60 * 1000}).hit, true);
  console.log("an identical search is reused for six days: PASS");

  const providerClients = fs.readFileSync(new URL("./lib/provider_clients.mjs", import.meta.url), "utf8");
  assert.match(providerClients, /channelSearchIdentity\(providerId, descriptor, normalizedOptions, contract\)/);
  assert.match(providerClients, /function channelSearchIdentity\(providerId, descriptor, options, contract\)/);
  assert.notEqual(channelSearchCacheFile({root, identity: identityFor("contract-provider", {contractSha256: "a"})}), channelSearchCacheFile({root, identity: identityFor("contract-provider", {contractSha256: "b"})}));
  console.log("a changed contract misses: PASS");

  const resultIdentity = identityFor("result-provider");
  for (const failed of [{error: "x"}, {ok: false}, {partial: true}, {truncated: true}, {rateLimited: true}]) {
    assert.deepEqual(writeChannelSearchCache({root, identity: resultIdentity, result: failed, now: t0}), {stored: false, reason: "not-cacheable-result"});
  }
  assert.equal(writeChannelSearchCache({root, identity: resultIdentity, result, now: t0}).stored, true);
  console.log("failed or partial results are never cached: PASS");

  const policyIdentity = identityFor("policy-provider");
  assert.equal(writeChannelSearchCache({root, identity: policyIdentity, result, providerClass: "stock", ttlByClass: {stock: 60_000}, now: t0}).stored, true);
  assert.equal(readChannelSearchCache({root, identity: policyIdentity, providerClass: "stock", ttlByClass: {stock: 60_000}, now: t0 + 60_001}).hit, false);
  console.log("an explicit policy TTL still overrides: PASS");
} finally {
  removeTempDirSafe(root);
}
