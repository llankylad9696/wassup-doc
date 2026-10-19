import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {buildQueryVariant, loadProviderContract} from "./lib/provider_contracts.mjs";
import {runDiscoveryFrontier} from "./lib/provider_frontier.mjs";
import {mediaProviderLimit} from "./lib/provider_rate_limits.mjs";
import {reserveMediaProviderToken} from "./lib/host_rate_limiter.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const base = Date.parse("2026-10-13T08:00:00.000Z");
const hour = 3_600_000;
const page = () => ({rawResponseHash: hash("raw"), page: {cursor: null, nextCursor: null, rawResponseHash: hash("raw")}, candidates: []});
const fixture = loadProviderContract(ROOT, "fixture-local");
const wikimedia = loadProviderContract(ROOT, "wikimedia");
const identity = {adapterFingerprint: hash("w537 adapter"), corpusFingerprint: hash("w537 corpus")};

function setup(name) {
  const root = fs.mkdtempSync(path.join(ROOT, "build", `.tmp-w537-${name}-`));
  fs.mkdirSync(path.join(root, "build/config"), {recursive: true});
  for (const file of ["maintenance_policy.json", "provider_registry.json"]) fs.copyFileSync(path.join(ROOT, "build/config", file), path.join(root, "build/config", file));
  const policy = JSON.parse(fs.readFileSync(path.join(ROOT, "build/config/provider_rate_limits.json"), "utf8"));
  policy.mediaAcquisition.searchConcurrency.timeBudget.runDeadlineMs = 1;
  policy.mediaAcquisition.searchConcurrency.perProvider["fixture-local"] = 2;
  policy.mediaProviderLimits["fixture-local"] = {effective: [{name: "hour", limit: 2, windowMs: hour}]};
  policy.mediaProviderLimits.wikimedia = {effective: [{name: "hour", limit: 10, windowMs: hour}]};
  fs.writeFileSync(path.join(root, "build/config/provider_rate_limits.json"), JSON.stringify(policy));
  return root;
}

for (const [providerId, expectedWindows] of Object.entries({
  europeana: [{name: "pace", limit: 10, windowMs: 1000}, {name: "hour", limit: 45000, windowMs: 3600000}],
  smithsonian: [{name: "pace", limit: 1, windowMs: 1000}, {name: "hour", limit: 900, windowMs: 3600000}],
  wikimedia: [{name: "pace", limit: 3, windowMs: 1000}, {name: "minute", limit: 180, windowMs: 60000}],
  "commons-agency": [{name: "pace", limit: 3, windowMs: 1000}, {name: "minute", limit: 180, windowMs: 60000}],
  dpla: [{name: "pace", limit: 3, windowMs: 1000}],
})) {
  assert.deepEqual(mediaProviderLimit(ROOT, providerId)?.windows, expectedWindows, `${providerId} uses its measured effective limits`);
}
assert.equal(mediaProviderLimit(ROOT, "wikimedia").sharedBucket, "wikimedia-account");
assert.equal(mediaProviderLimit(ROOT, "commons-agency").sharedBucket, "wikimedia-account");

const sharedRoot = setup("shared-account");
try {
  const stateDir = path.join(sharedRoot, "build/runtime/media-provider-limiter");
  const wikimediaLimit = mediaProviderLimit(ROOT, "wikimedia");
  const commonsLimit = mediaProviderLimit(ROOT, "commons-agency");
  const windows = [{name: "pace", limit: 1, windowMs: 1000}];
  const first = await reserveMediaProviderToken({providerId: wikimediaLimit.sharedBucket || "wikimedia", windows, stateDir, now: base});
  const second = await reserveMediaProviderToken({providerId: commonsLimit.sharedBucket || "commons-agency", windows, stateDir, now: base});
  assert.equal(first.allowed, true);
  assert.equal(second.allowed, false, "archival-provider-measured-limits: commons-agency observes the Wikimedia reservation in the shared bucket");
} finally { fs.rmSync(sharedRoot, {recursive: true, force: true}); }

const malformedRoot = setup("malformed-shared-bucket");
try {
  const file = path.join(malformedRoot, "build/config/provider_rate_limits.json");
  const policy = JSON.parse(fs.readFileSync(file, "utf8"));
  policy.mediaProviderLimits.wikimedia.sharedBucket = "Wikimedia account";
  fs.writeFileSync(file, JSON.stringify(policy));
  assert.throws(() => mediaProviderLimit(malformedRoot, "wikimedia"), /media provider limit is malformed for wikimedia/);
} finally { fs.rmSync(malformedRoot, {recursive: true, force: true}); }

function query(contract, requirementId) { return buildQueryVariant({contract, query: `fixture media ${requirementId}`, requirementId}); }
function args(root, name, clock, providers) {
  const ids = ["one", "two", "three", "other"];
  return {root, runId: `run-v1-${hash(name)}`, reuseIdentity: hash(`reuse ${name}`), now: () => clock.value,
    requirements: ids.map(requirementId => ({requirementId, purpose: "fixture"})),
    queries: ["one", "two", "three"].map(id => query(fixture, id)).concat(query(wikimedia, "other")), providers};
}

const root = setup("refill");
try {
  const clock = {value: base}, calls = [], providers = {
    "fixture-local": {...identity, searchPage: async (_id, _query, options) => { calls.push(["limited", options.requirementId, clock.value]); return page(); }},
    wikimedia: {...identity, searchPage: async (_id, _query, options) => { calls.push(["other", options.requirementId, clock.value]); return page(); }},
  };
  const first = await runDiscoveryFrontier({...args(root, "refill", clock, providers), runDeadlineMs: 0});
  assert.equal(first.status, "deferred");
  assert.equal(first.nextEligibleAt, new Date(base + hour).toISOString(), "past-deadline deferral uses exact refill");
  assert.equal(calls.filter(row => row[0] === "limited").length, 2, "hourly cap is enforced before dispatch");
  assert.equal(calls.filter(row => row[0] === "other").length, 1, "another provider continues while this one is full");
  clock.value = base + hour - 1;
  const early = await runDiscoveryFrontier({...args(root, "refill", clock, providers), runDeadlineMs: 0});
  assert.equal(early.status, "deferred");
  assert.equal(calls.filter(row => row[0] === "limited").length, 2);
  clock.value = base + hour;
  const resumed = await runDiscoveryFrontier({...args(root, "refill", clock, providers), runDeadlineMs: 0});
  assert.equal(resumed.status, "terminal");
  assert.equal(calls.filter(row => row[0] === "limited").length, 3, "provider resumes at exact refill");
} finally { fs.rmSync(root, {recursive: true, force: true}); }

const waitRoot = setup("wait");
try {
  const clock = {value: base}, issued = [], waits = [];
  const providers = {
    "fixture-local": {...identity, searchPage: async () => { issued.push(["limited", clock.value]); return page(); }},
    wikimedia: {...identity, searchPage: async () => { issued.push(["other", clock.value]); return page(); }},
  };
  const result = await runDiscoveryFrontier({...args(waitRoot, "wait", clock, providers), runDeadlineMs: hour,
    waitUntil: async at => { assert.equal(issued.filter(row => row[0] === "other").length, 1); waits.push(at); clock.value = at; }});
  assert.equal(result.status, "terminal");
  assert.deepEqual(waits, [base + hour], "wait is for the exact refill and only after ready providers finish");
  assert.equal(issued.filter(row => row[0] === "limited" && row[1] < base + hour).length, 2);
} finally { fs.rmSync(waitRoot, {recursive: true, force: true}); }

const globalRoot = setup("global");
try {
  const file = path.join(globalRoot, "build/config/provider_rate_limits.json");
  const policy = JSON.parse(fs.readFileSync(file, "utf8"));
  policy.mediaAcquisition.searchConcurrency.maxGlobal = 1;
  policy.mediaAcquisition.searchConcurrency.defaultPerProvider = 1;
  policy.mediaAcquisition.searchConcurrency.perProvider = Object.fromEntries(Object.keys(policy.mediaAcquisition.searchConcurrency.perProvider).map(id => [id, 1]));
  fs.writeFileSync(file, JSON.stringify(policy));
  const clock = {value: base}; let active = 0, peak = 0;
  const searchPage = async () => { active++; peak = Math.max(peak, active); await new Promise(resolve => setTimeout(resolve, 1)); active--; return page(); };
  const providers = {"fixture-local": {...identity, searchPage}, wikimedia: {...identity, searchPage}};
  const result = await runDiscoveryFrontier({...args(globalRoot, "global", clock, providers), runDeadlineMs: 0});
  assert.equal(result.status, "deferred");
  assert.equal(peak, 1, "global cap includes all providers");
  assert.ok(result.queryLedger.some(row => row.providerId === "wikimedia"), "global cap cannot skip a later provider");
} finally { fs.rmSync(globalRoot, {recursive: true, force: true}); }

const retryRoot = setup("retry");
try {
  const clock = {value: base}; let calls = 0;
  const providers = {
    "fixture-local": {...identity, searchPage: async () => { calls++; if (calls === 1) throw Object.assign(new Error("429"), {status: 429, headers: {"Retry-After": "7200"}}); return page(); }},
    wikimedia: {...identity, searchPage: async () => page()},
  };
  const input = args(retryRoot, "retry", clock, providers);
  input.queries = input.queries.filter(row => row.requirementId === "one");
  const first = await runDiscoveryFrontier({...input, runDeadlineMs: 0});
  assert.equal(first.nextEligibleAt, new Date(base + 2 * hour).toISOString(), "Retry-After wins over the bucket");
  const bucketDir = path.join(retryRoot, "build/runtime/media-provider-limiter");
  const beforeRetry = await reserveMediaProviderToken({providerId: "fixture-local", windows: [{name: "hour", limit: 2, windowMs: hour}], stateDir: bucketDir, now: base + hour});
  assert.equal(beforeRetry.allowed, false, "Retry-After also drains durable bucket");
  assert.equal(beforeRetry.nextEligibleAt, new Date(base + 2 * hour).toISOString());
  clock.value = base + hour;
  await runDiscoveryFrontier({...input, runDeadlineMs: 0});
  assert.equal(calls, 1);
  clock.value = base + 2 * hour;
  const recovered = await runDiscoveryFrontier({...input, runDeadlineMs: 0});
  assert.equal(recovered.status, "terminal");
  assert.equal(calls, 2);
} finally { fs.rmSync(retryRoot, {recursive: true, force: true}); }
console.log("test_w537_media_pacing: passed");
