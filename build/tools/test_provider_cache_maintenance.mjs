#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { sweepExpiredProviderSearchCache } from "./lib/provider_clients.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("provider-cache-sweep-");
const dir = path.join(root, "build", "task_cache", "provider_search");
const old = path.join(dir, "fixture-old.json");
const fresh = path.join(dir, "fixture-fresh.json");
const temporary = path.join(dir, "fixture-current.tmp");
const nested = path.join(dir, "nested");
fs.mkdirSync(nested, {recursive: true});
fs.writeFileSync(old, "{}\n");
fs.writeFileSync(fresh, "{}\n");
fs.writeFileSync(temporary, "partial\n");
fs.writeFileSync(path.join(nested, "nested.json"), "{}\n");
const now = Date.parse("2026-08-17T12:00:00.000Z");
fs.utimesSync(old, new Date(now - 86_400_000), new Date(now - 86_400_000));
fs.utimesSync(fresh, new Date(now - 1_000), new Date(now - 1_000));

let result = sweepExpiredProviderSearchCache({root, now, ttlMs: 60_000, maxDeletes: 10, maxScans: 100});
assert.equal(result.deleted, 1, "only the expired JSON entry is deleted");
assert.equal(result.expired, 1);
assert.equal(fs.existsSync(old), false);
assert.equal(fs.existsSync(fresh), true, "fresh entries remain current");
assert.equal(fs.existsSync(temporary), true, "temporary entries are never deleted");
assert.equal(fs.existsSync(path.join(nested, "nested.json")), true, "nested files are outside the sweep scope");

result = sweepExpiredProviderSearchCache({root, now, ttlMs: 60_000, maxDeletes: 10, maxScans: 100});
assert.equal(result.deleted, 0, "a second sweep is idempotent");

for (const name of ["a.json", "b.json", "c.json"]) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, "{}\n");
  fs.utimesSync(file, new Date(now - 86_400_000), new Date(now - 86_400_000));
}
result = sweepExpiredProviderSearchCache({root, now, ttlMs: 60_000, maxDeletes: 1, maxScans: 100});
assert.equal(result.deleted, 1, "deletion work is bounded");
assert.equal(result.bounded, true);

removeTempDirSafe(root);
console.log("test_provider_cache_maintenance: PASS (expired JSON only, bounded, scoped, idempotent)");
