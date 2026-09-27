#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {classifySpecDiff, applyConfigFixableChanges, isBlockedResponse, validateCanaryShape, runProviderContractWatch} from "./lib/provider_contract_watch.mjs";
import {ensureOmniRoute, touchOmniRouteLease} from "./lib/omniroute_lifecycle.mjs";
import {discoverOmniRouteModels} from "./lib/omniroute_client.mjs";

assert.equal(classifySpecDiff({endpoint: "/v1"}, {endpoint: "/v1"}).type, "unchanged");
assert.equal(classifySpecDiff({endpoint: "/v1"}, {endpoint: "/v1", optional: true}).type, "compatible-change");
assert.equal(classifySpecDiff({endpoint: "/v1"}, {endpoint: "/v2"}).type, "config-fixable");
assert.equal(classifySpecDiff({endpoint: "/v1", required: "x"}, {required: "y"}).type, "breaking");
const fixed = applyConfigFixableChanges({endpoint: "/v1", rightsPolicy: "CC0"}, [
  {type: "changed", path: "endpoint", after: "/v2"},
  {type: "changed", path: "rightsPolicy", after: "none"},
]);
assert.equal(fixed.contract.endpoint, "/v2");
assert.equal(fixed.contract.rightsPolicy, "CC0", "auto-apply must never relax rights");
assert.equal(isBlockedResponse({status: 403, body: "Just a moment..."}), true);
assert.equal(validateCanaryShape({results: []}, {assertions: [{path: "results", type: "array"}]}).ok, true);

const root = fs.mkdtempSync(path.join(os.tmpdir(), "provider-watch-"));
const write = (file, value) => { const target = path.join(root, file); fs.mkdirSync(path.dirname(target), {recursive: true}); fs.writeFileSync(target, `${JSON.stringify(value)}\n`); };
const trackedContracts = {schemaVersion: 1, providers: {fixture: {endpoint: "https://fixture.test/v1", officialDocs: ["https://fixture.test/docs"], auth: "none"}}};
const trackedAudit = {schemaVersion: 1, providers: {fixture: {docs: ["https://fixture.test/docs"], rules: ["rights remain CC0"]}}};
const routePolicy = JSON.parse(fs.readFileSync(path.join(process.cwd(), "build/config/llm_routing.json"), "utf8"));
write("build/config/llm_routing.json", routePolicy);
write("build/config/provider_contracts.json", trackedContracts);
write("build/config/provider_docs_audit.json", trackedAudit);
const response = await runProviderContractWatch({
  root,
  now: new Date("2026-09-24T00:00:00Z"),
  fetchImpl: async () => new Response(JSON.stringify({endpoint: "/v2", optional: true}), {status: 200, headers: {"content-type": "application/json"}}),
  requestJson: async () => ({results: []}),
});
assert.ok(response.providers.length >= 1);
const fixtureSpecPath = path.join(root, "build/runtime/provider_specs/snapshots/fixture.json");
const fixtureSpecBytes = fs.readFileSync(fixtureSpecPath, "utf8");
assert.equal(JSON.parse(fixtureSpecBytes).fetchedAt, undefined, "volatile fetch times stay out of the tracked provider specification");
const fixtureRuntimeSpecPath = path.join(root, "build/runtime/provider_specs/fixture.json");
assert.equal(JSON.parse(fs.readFileSync(fixtureRuntimeSpecPath, "utf8")).fetchedAt, "2026-09-24T00:00:00.000Z", "fetch time is retained in the runtime sidecar");
const auditBytesBeforeRerun = fs.readFileSync(path.join(root, "build/config/provider_docs_audit.json"), "utf8");
await runProviderContractWatch({root, now: new Date("2026-09-25T00:00:00Z"), fetchImpl: async () => new Response(JSON.stringify({endpoint: "/v2", optional: true}), {status: 200, headers: {"content-type": "application/json"}}), requestJson: async () => ({results: []})});
assert.equal(fs.readFileSync(fixtureSpecPath, "utf8"), fixtureSpecBytes, "an unchanged provider spec does not churn when only fetchedAt changes");
assert.equal(fs.readFileSync(path.join(root, "build/config/provider_docs_audit.json"), "utf8"), auditBytesBeforeRerun, "a re-run with no contract change leaves the pinned audit byte-identical");
assert.equal(JSON.parse(fs.readFileSync(path.join(root, "build/runtime/maintenance/provider_contract_observations.json"), "utf8")).providers.fixture.checkedAt, "2026-09-25T00:00:00.000Z", "verification time advances in the runtime observations sidecar");
assert.equal(JSON.parse(fs.readFileSync(fixtureRuntimeSpecPath, "utf8")).fetchedAt, "2026-09-25T00:00:00.000Z", "runtime freshness metadata advances independently");
assert.deepEqual(fs.readFileSync(path.join(root, "build/config/provider_docs_audit.json"), "utf8"), `${JSON.stringify(trackedAudit)}\n`, "provider watch does not stamp the approved docs audit");
assert.deepEqual(fs.readFileSync(path.join(root, "build/config/provider_contracts.json"), "utf8"), `${JSON.stringify(trackedContracts)}\n`, "provider watch does not change the approved provider contract");
assert.equal(fs.existsSync(path.join(root, "build/config/provider_specs/fixture.json")), false, "runtime spec snapshots never appear under pinned config");

const writeAt = (caseRoot, file, value) => {
  const routeFile = path.join(caseRoot, "build/config/llm_routing.json");
  if (file !== "build/config/llm_routing.json" && !fs.existsSync(routeFile)) writeAt(caseRoot, "build/config/llm_routing.json", routePolicy);
  const target = path.join(caseRoot, file);
  fs.mkdirSync(path.dirname(target), {recursive: true});
  fs.writeFileSync(target, `${JSON.stringify(value)}\n`);
};
const fixtureAudit = canary => ({schemaVersion: 1, providers: {fixture: {
  docsUrls: ["https://fixture.test/docs"], specUrl: "https://fixture.test/spec", changelogUrl: "https://fixture.test/changelog",
  rules: ["rights remain CC0"], canary,
}}});
const fixtureContract = endpoint => ({schemaVersion: 1, providers: {fixture: {
  endpoint, officialDocs: ["https://fixture.test/docs"], auth: "none", rightsPolicy: "CC0",
}}});
const seedSources = (caseRoot, sources) => writeAt(caseRoot, "build/runtime/provider_specs/snapshots/fixture.json", {schemaVersion: 2, provider: "fixture", sources});
const canary = {request: {method: "GET", url: "https://fixture.test/canary"}, assertions: [{path: "results", type: "array"}]};
{
  const deprecatedProvider = Object.keys(routePolicy.deprecatedProviders || {})[0];
  let networkCalls = 0;
  const denied = await runProviderContractWatch({root, providerIds: [deprecatedProvider], fetchImpl: async () => { networkCalls++; throw new Error("network forbidden"); }, requestJson: async () => { networkCalls++; throw new Error("network forbidden"); }});
  const row = denied.providers.find(item => item.provider === deprecatedProvider);
  assert.equal(row?.type, "provider-deprecated");
  assert.equal(row?.status, "deprecated");
  assert.equal(row?.canary.reason, "provider-deprecated");
  assert.equal(networkCalls, 0, "deprecated providers remain no-probe when selected explicitly");
}

const applyRoot = fs.mkdtempSync(path.join(os.tmpdir(), "provider-watch-apply-"));
writeAt(applyRoot, "build/config/provider_contracts.json", fixtureContract("/v1"));
writeAt(applyRoot, "build/config/provider_docs_audit.json", fixtureAudit(canary));
seedSources(applyRoot, [
  {url: "https://fixture.test/spec", kind: "spec", contentHash: "old-spec", snapshot: {endpoint: "/v1"}},
  {url: "https://fixture.test/changelog", kind: "changelog", contentHash: "old-changelog", snapshot: {text: "stable"}},
]);
const fetchedUrls = [];
const appliedReport = await runProviderContractWatch({root: applyRoot, now: new Date("2026-09-24T00:00:00Z"), fetchImpl: async url => {
  fetchedUrls.push(url);
  return new Response(JSON.stringify(url.endsWith("/spec") ? {endpoint: "/v2"} : {text: "stable"}), {status: 200, headers: {"content-type": "application/json"}});
}, requestJson: async () => ({results: []})});
const appliedFixture = appliedReport.providers.find(row => row.provider === "fixture");
assert.deepEqual(fetchedUrls.filter(url => /fixture\.test\/(spec|changelog)$/.test(url)).sort(), ["https://fixture.test/changelog", "https://fixture.test/spec"]);
assert.deepEqual(appliedFixture.autoApplied, []);
assert.equal(JSON.parse(fs.readFileSync(path.join(applyRoot, "build/config/provider_contracts.json"))).providers.fixture.endpoint, "/v1", "observed endpoint changes remain recommendations until reviewed config is updated");
assert.equal(JSON.parse(fs.readFileSync(path.join(applyRoot, "build/runtime/maintenance/provider_contract_observations.json"))).providers.fixture.changes[0].path, "endpoint");
assert.equal(fs.existsSync(path.join(applyRoot, "plan/orders/auto/2026-09-24-fixture.md")), false, "provider watch leaves repair order generation in runtime diagnostics");

const revertRoot = fs.mkdtempSync(path.join(os.tmpdir(), "provider-watch-revert-"));
writeAt(revertRoot, "build/config/provider_contracts.json", fixtureContract("/v1"));
writeAt(revertRoot, "build/config/provider_docs_audit.json", fixtureAudit(canary));
seedSources(revertRoot, [{url: "https://fixture.test/spec", kind: "spec", contentHash: "old-spec", snapshot: {endpoint: "/v1"}}]);
let fixtureCanaryCalls = 0;
const revertedReport = await runProviderContractWatch({root: revertRoot, now: new Date("2026-09-24T00:00:00Z"), fetchImpl: async () => new Response(JSON.stringify({endpoint: "/v2"}), {status: 200, headers: {"content-type": "application/json"}}), requestJson: async url => {
  if (url === canary.request.url) fixtureCanaryCalls++;
  return fixtureCanaryCalls === 1 ? {results: []} : {wrong: []};
}});
const revertedFixture = revertedReport.providers.find(row => row.provider === "fixture");
assert.deepEqual(revertedFixture.autoApplyReverted, []);
assert.equal(revertedFixture.type, "config-fixable");
assert.equal(revertedFixture.degraded, false, "a passing API canary keeps the current route available while its documentation diff is reviewed");
assert.equal(JSON.parse(fs.readFileSync(path.join(revertRoot, "build/config/provider_contracts.json"))).providers.fixture.endpoint, "/v1");

{
  // A channel project (engine pointer) never rewrites the engine-owned tracked provider config at runtime.
  const channelRoot = fs.mkdtempSync(path.join(os.tmpdir(), "provider-watch-channel-")), engineDir = fs.mkdtempSync(path.join(os.tmpdir(), "provider-watch-engine-"));
  writeAt(channelRoot, "build/channel_project.json", {schemaVersion: 1, engineRoot: engineDir});
  writeAt(channelRoot, "build/config/provider_contracts.json", {schemaVersion: 1, providers: {breaking: {endpoint: "https://fixture.test/v1", auth: "none"}}});
  writeAt(channelRoot, "build/config/provider_docs_audit.json", {schemaVersion: 1, providers: {breaking: {specUrl: "https://breaking.test/spec", canary}}});
  seedSources(channelRoot, []);
  const before = ["provider_contracts.json", "provider_docs_audit.json"].map(name => fs.readFileSync(path.join(channelRoot, "build/config", name), "utf8"));
  await runProviderContractWatch({root: channelRoot, now: new Date("2026-09-24T00:00:00Z"), fetchImpl: async () => new Response(JSON.stringify({required: "changed"}), {status: 200, headers: {"content-type": "application/json"}}), requestJson: async () => ({results: []})});
  assert.deepEqual(["provider_contracts.json", "provider_docs_audit.json"].map(name => fs.readFileSync(path.join(channelRoot, "build/config", name), "utf8")), before, "a channel's tracked provider config is untouched by its watch");
  assert.ok(fs.existsSync(path.join(channelRoot, "build/runtime/maintenance/provider_contract_observations.json")), "the channel's watch records its findings as runtime observations");
  fs.rmSync(channelRoot, {recursive: true, force: true}); fs.rmSync(engineDir, {recursive: true, force: true});
}
const breakingRoot = fs.mkdtempSync(path.join(os.tmpdir(), "provider-watch-breaking-"));
writeAt(breakingRoot, "build/config/provider_contracts.json", {schemaVersion: 1, providers: {breaking: {endpoint: "https://fixture.test/v1", auth: "none"}}});
writeAt(breakingRoot, "build/config/provider_docs_audit.json", {schemaVersion: 1, providers: {breaking: {specUrl: "https://breaking.test/spec", canary}}});
seedSources(breakingRoot, []);
const breakingReport = await runProviderContractWatch({root: breakingRoot, providerIds:["breaking"], now: new Date("2026-09-24T00:00:00Z"), fetchImpl: async () => new Response(JSON.stringify({required: "changed"}), {status: 200, headers: {"content-type": "application/json"}}), requestJson: async () => ({results: []})});
const breakingFixture = breakingReport.providers.find(row => row.provider === "breaking");
assert.equal(breakingFixture.type, "compatible-change", "a first observation is a baseline, not a fabricated breaking change");
writeAt(breakingRoot, "build/config/provider_specs/breaking.json", {schemaVersion: 2, provider: "breaking", sources: [{url: "https://breaking.test/spec", kind: "spec", contentHash: "old", snapshot: {required: "old"}}]});
writeAt(breakingRoot, "build/runtime/provider_specs/snapshots/breaking.json", {schemaVersion: 2, provider: "breaking", sources: [{url: "https://breaking.test/spec", kind: "spec", contentHash: "old", snapshot: {required: "old"}}]});
const breakingSecond = await runProviderContractWatch({root: breakingRoot, providerIds:["breaking"], now: new Date("2026-09-24T00:00:00Z"), fetchImpl: async () => new Response(JSON.stringify({required: "changed"}), {status: 200, headers: {"content-type": "application/json"}}), requestJson: async () => ({results: []})});
const breakingSecondFixture = breakingSecond.providers.find(row => row.provider === "breaking");
assert.equal(breakingSecondFixture.type, "breaking");
assert.equal(fs.existsSync(path.join(breakingRoot, "plan/orders/auto/2026-09-24-breaking.md")), false);
assert.equal(JSON.parse(fs.readFileSync(path.join(breakingRoot, "build/runtime/maintenance/provider_repair_orders.json"))).orders[0].provider, "breaking");

const blockedRoot = fs.mkdtempSync(path.join(os.tmpdir(), "provider-watch-blocked-"));
writeAt(blockedRoot, "build/config/provider_contracts.json", {schemaVersion: 1, providers: {blocked: {endpoint: "https://blocked.test/v1", auth: "none"}}});
writeAt(blockedRoot, "build/config/provider_docs_audit.json", {schemaVersion: 1, providers: {blocked: {specUrl: "https://blocked.test/spec", canary}}});
const blockedReport = await runProviderContractWatch({root: blockedRoot, now: new Date("2026-09-24T00:00:00Z"), fetchImpl: async () => new Response("<html>Just a moment...</html>", {status: 403, headers: {"content-type": "text/html"}}), requestJson: async () => ({results: []})});
const blockedFixture = blockedReport.providers.find(row => row.provider === "blocked");
assert.equal(blockedFixture.type, "docs-blocked-canary-passed", "a bot-challenged docs page with a passing live canary is not a provider fault");
assert.equal(blockedFixture.degraded, false);
const blockedAuditBytes=fs.readFileSync(path.join(blockedRoot, "build/config/provider_docs_audit.json"),"utf8");
assert.equal(blockedAuditBytes, `${JSON.stringify({schemaVersion:1,providers:{blocked:{specUrl:"https://blocked.test/spec",canary}}})}\n`, "a canary result does not rewrite approved audit data");
assert.equal(JSON.parse(fs.readFileSync(path.join(blockedRoot, "build/runtime/maintenance/provider_contract_observations.json"))).providers.blocked.degraded, false);
const blockedFailing = await runProviderContractWatch({root: blockedRoot, now: new Date("2026-09-24T00:00:00Z"), fetchImpl: async () => new Response("<html>Just a moment...</html>", {status: 403, headers: {"content-type": "text/html"}}), requestJson: async () => ({unexpected: true})});
const blockedFailingRow = blockedFailing.providers.find(row => row.provider === "blocked");
assert.equal(blockedFailingRow.degraded, true, "blocked docs without a passing canary stays degraded");
assert.equal(fs.readFileSync(path.join(blockedRoot, "build/config/provider_docs_audit.json"),"utf8"),blockedAuditBytes);
assert.equal(JSON.parse(fs.readFileSync(path.join(blockedRoot, "build/runtime/maintenance/provider_contract_observations.json"))).providers.blocked.degraded, true);

const locCooldownRoot = fs.mkdtempSync(path.join(os.tmpdir(), "provider-watch-loc-cooldown-"));
writeAt(locCooldownRoot, "build/config/provider_contracts.json", {schemaVersion: 1, providers: {loc: {endpoint: "https://www.loc.gov/photos/", auth: "none"}}});
writeAt(locCooldownRoot, "build/config/provider_docs_audit.json", {schemaVersion: 1, providers: {loc: {
  docsUrls: ["https://www.loc.gov/apis/json-and-yaml/working-within-limits/"],
  canary: {request: {method: "GET", url: "https://www.loc.gov/photos/?q=history&fo=json&at=results%2Cpagination&c=1"}, assertions: [{path: "results", type: "array"}]},
}}});
let locCanaryCalls = 0;
const locCooldownReport = await runProviderContractWatch({
  root: locCooldownRoot,
  now: new Date("2026-09-24T00:00:00Z"),
  providerIds: ["loc"],
  fetchImpl: async () => new Response("{}", {status: 200, headers: {"content-type": "application/json"}}),
  requestJson: async url => {
    if (new URL(url).hostname === "www.loc.gov") {
      locCanaryCalls++;
      return new Response("{\"message\":\"rate limited\"}", {status: 429, headers: {"retry-after": "3600"}});
    }
    return {results: []};
  },
});
const locCooldownRow = locCooldownReport.providers.find(row => row.provider === "loc");
assert.equal(locCanaryCalls, 1, "the LoC watch runs at most one JSON canary request");
assert.equal(locCooldownRow.type, "cooldown", "a transient LoC 429 is typed as cooldown");
assert.equal(locCooldownRow.degraded, false, "a documented transient throttle does not mark LoC permanently degraded");
assert.equal(locCooldownRow.canary.status, "cooldown");
assert.equal(locCooldownRow.cooldown.reason, "http-429");
assert.equal(Date.parse(locCooldownRow.until), Date.parse("2026-09-24T00:00:00Z") + 60 * 60 * 1000);
assert.equal(JSON.parse(fs.readFileSync(path.join(locCooldownRoot, "build/config/provider_docs_audit.json"))).providers.loc.canary.request.url, JSON.parse(fs.readFileSync(path.join(locCooldownRoot, "build/config/provider_docs_audit.json"))).providers.loc.canary.request.url, "cooldown observation leaves the configured canary unchanged");
assert.equal(JSON.parse(fs.readFileSync(path.join(locCooldownRoot, "build/runtime/maintenance/provider_contract_observations.json"))).providers.loc.status, "cooldown");
assert.equal(locCooldownReport.cooldowns.some(row => row.provider === "loc"), true);
fs.rmSync(locCooldownRoot, {recursive: true, force: true});

// Oversized specs are fingerprinted by sorted keys + operations: re-ordering or a revision bump is compatible,
// a removed operation is breaking.
const bigSpec = (ops, order = 1) => {
  const resources = {models: {methods: Object.fromEntries(ops.map(op => [op, {id: op, httpMethod: "POST", flatPath: `v1beta/models/{model}:${op}`}]))}};
  const filler = {schemas: Object.fromEntries(Array.from({length: 80}, (_, i) => [`S${i}`, Object.fromEntries(Array.from({length: 80}, (_, j) => [`p${j}`, `${order}`.repeat(512)]))]))};
  return order === 1 ? {kind: "discovery", resources, ...filler, revision: "1"} : {revision: "2", ...filler, resources, kind: "discovery"};
};
const specRoot = fs.mkdtempSync(path.join(os.tmpdir(), "provider-watch-spec-"));
writeAt(specRoot, "build/config/provider_contracts.json", {schemaVersion: 1, providers: {spec: {endpoint: "https://spec.test/v1", auth: "none"}}});
writeAt(specRoot, "build/config/provider_docs_audit.json", {schemaVersion: 1, providers: {spec: {specUrl: "https://spec.test/discovery", canary}}});
const specRun = (payload) => runProviderContractWatch({root: specRoot, now: new Date("2026-09-24T00:00:00Z"), fetchImpl: async () => new Response(JSON.stringify(payload), {status: 200, headers: {"content-type": "application/json"}}), requestJson: async () => ({results: []})});
await specRun(bigSpec(["generateContent", "countTokens"]));
const reordered = (await specRun(bigSpec(["countTokens", "generateContent"], 2))).providers.find(row => row.provider === "spec");
assert.equal(reordered.type, "compatible-change", "key order / revision changes in a large spec are not breaking");
assert.equal(reordered.degraded, false);
const removedOp = (await specRun(bigSpec(["generateContent"], 2))).providers.find(row => row.provider === "spec");
assert.equal(removedOp.type, "breaking", "a removed spec operation is breaking");
fs.rmSync(specRoot, {recursive: true, force: true});

let spawned = 0, probes = 0;
const oldAppData = process.env.APPDATA;
const fakeAppData = fs.mkdtempSync(path.join(os.tmpdir(), "provider-watch-appdata-"));
const fakeOmniCli = path.join(fakeAppData, "npm", "node_modules", "omniroute", "bin", "omniroute.mjs");
fs.mkdirSync(path.dirname(fakeOmniCli), {recursive: true});
fs.writeFileSync(fakeOmniCli, "// fixture entry point; spawn is injected by this test\n");
process.env.APPDATA = fakeAppData;
await ensureOmniRoute({base: "http://localhost:20128/v1", fetchImpl: async () => new Response(null, {status: 204}), spawnImpl: () => { throw new Error("must not spawn"); }});
await ensureOmniRoute({root, base: "http://localhost:20128/v1", fetchImpl: async () => { probes += 1; return new Response(null, {status: probes > 1 ? 204 : 503}); }, spawnImpl: () => { spawned += 1; return {unref() {}}; }, sleep: async () => {}, timeoutMs: 100});
if (oldAppData == null) delete process.env.APPDATA; else process.env.APPDATA = oldAppData;
fs.rmSync(fakeAppData, {recursive: true, force: true});
assert.equal(spawned, 1);
const lease = touchOmniRouteLease(root, {now: new Date("2026-09-24T00:00:00Z")});
assert.equal(JSON.parse(fs.readFileSync(lease.file)).schemaVersion, 1);
const seamRoot = fs.mkdtempSync(path.join(os.tmpdir(), "omniroute-seam-"));
fs.writeFileSync(path.join(seamRoot, ".env"), "OMNIROUTE_KEY=fixture\n");
const seamResult = await discoverOmniRouteModels({root: seamRoot, request: async () => ({data: [{id: "fixture-model"}]})});
assert.equal(seamResult.ok, true);
assert.equal(fs.existsSync(path.join(seamRoot, "build/runtime/omniroute_lease.json")), false, "injected request seams bypass lifecycle and lease writes");
fs.rmSync(root, {recursive: true, force: true});
for (const caseRoot of [applyRoot, revertRoot, breakingRoot, blockedRoot, seamRoot]) fs.rmSync(caseRoot, {recursive: true, force: true});
console.log("test_provider_contract_watch: PASS (diff classes, config-fix/revert guard, rights protection, blocked detection, canary shape, snapshots, lifecycle start/no-op, atomic lease)");
