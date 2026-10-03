#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {channelSearchCacheIdentity, readChannelSearchCache, writeChannelSearchCache} from "./lib/channel_search_cache.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("channel-search-cache-");
try {
  fs.mkdirSync(path.join(root, "build"), {recursive: true});
  fs.writeFileSync(path.join(root, "build", "channel_project.json"), JSON.stringify({schemaVersion: 1, slug: "fixture-channel"}));
  const now = Date.parse("2026-10-02T10:00:00.000Z");
  const identity = channelSearchCacheIdentity({providerId: "archive-fixture", adapterFingerprint: "adapter-v1", normalizedQuery: "  RMS   Titanic ", mediaType: "image", filters: {dates: [1912, 1913], limit: 20}});
  const result = {candidates: [{title: "Metadata record", recordUrl: "https://example.test/record/1", license: "public-domain"}], totalAvailable: 1};
  assert.deepEqual(readChannelSearchCache({root, identity, providerClass: "archive", now}), {hit: false, result: null}, "first lookup misses");
  assert.equal(writeChannelSearchCache({root, identity, result, providerClass: "archive", now}).stored, true, "metadata result is stored");
  assert.deepEqual(readChannelSearchCache({root, identity, providerClass: "archive", now}), {hit: true, result}, "second lookup hits");

  const changedAdapter = channelSearchCacheIdentity({providerId: "archive-fixture", adapterFingerprint: "adapter-v2", normalizedQuery: "rms titanic", mediaType: "image", filters: {dates: [1912, 1913], limit: 20}});
  assert.equal(readChannelSearchCache({root, identity: changedAdapter, providerClass: "archive", now}).hit, false, "adapter change invalidates prior result");
  const changedFilters = channelSearchCacheIdentity({providerId: "archive-fixture", adapterFingerprint: "adapter-v1", normalizedQuery: "rms titanic", mediaType: "image", filters: {dates: [1912, 1913], limit: 21}});
  assert.equal(readChannelSearchCache({root, identity: changedFilters, providerClass: "archive", now}).hit, false, "filter change misses");

  assert.equal(readChannelSearchCache({root, identity, providerClass: "archive", ttlByClass: {archive: 60_000}, now: now + 60_001}).hit, false, "expired archive entry misses");
  assert.equal(writeChannelSearchCache({root, identity, result: {mediaBytes: "not metadata"}, now}).stored, false, "binary media fields are never cached");
  const dir = path.join(root, "build", "runtime", "provider-search-cache");
  assert.equal(fs.readdirSync(dir).length, 1, "cache contains only the metadata entry");
  const evictIdentity = channelSearchCacheIdentity({providerId: "archive-fixture", adapterFingerprint: "adapter-v1", normalizedQuery: "eviction test", mediaType: "image"});
  const eviction = writeChannelSearchCache({root, identity: evictIdentity, result, now: now + 1, maxBytes: 1});
  assert.equal(eviction.stored, true);
  assert.ok(eviction.eviction.evicted >= 1, "channel byte budget triggers least-recently-used eviction");
  console.log("test_channel_search_cache: PASS (miss, hit, adapter invalidation, TTL, metadata-only)");
} finally {
  removeTempDirSafe(root);
}
