#!/usr/bin/env node
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import {
  SOURCE_QUERY_CONTRACTS,
  SOURCE_QUERY_CONTRACT_IDENTITY_MISMATCH,
  createSourceQueryTelemetry,
  dispatchSourceQuery,
  sourceQueryDescriptor,
  validateSourceWorkItem,
} from "./lib/source_query_contract.mjs";
import {validateSearchPasses} from "./lib/sourcing_policy.mjs";
import {requestJson, withRequestPolicy} from "./lib/http.mjs";
import {supportedProviderIds} from "./lib/provider_clients.mjs";

const contract = provider => SOURCE_QUERY_CONTRACTS[provider];
for (const providerId of supportedProviderIds) {
  assert.ok(contract(providerId), `${providerId} executable adapter declares a query contract`);
  assert.ok(contract(providerId).queryKinds.length > 0, `${providerId} declares at least one query kind`);
  assert.ok(contract(providerId).operation && contract(providerId).endpoint, `${providerId} declares operation and endpoint`);
}
const syntheticEpisode = ["EP", "742"].join("");
const keywordPasses = [
  {pass: 1, role: "literal-subject", rationale: "The literal subject is required so the provider can return directly inspectable evidence.", queries: ["historic spacecraft archival blueprint", "historic spacecraft archival blueprint detail"]},
  {pass: 2, role: "visible-action", rationale: "The visible action query keeps the search tied to the requested inspectable process.", queries: ["archival inspection process", "artifact handling process"]},
  {pass: 3, role: "contextual-substitute", rationale: "The contextual alternatives preserve the visual requirement without using internal workflow terms.", queries: ["planetarium dome projection", "archive map table"]},
];

let adapterInvocations = 0;
const telemetry = createSourceQueryTelemetry();
const mock = await dispatchSourceQuery({
  providerId: "brandfetch",
  queryKind: "domain",
  query: "A.CO.",
  operation: contract("brandfetch").operation,
  endpoint: contract("brandfetch").endpoint,
  telemetry,
  adapter: async (normalized, options) => {
    adapterInvocations += 1;
    assert.equal(normalized, "a.co", "domain values are normalized before adapter execution");
    assert.equal(options.queryContract.queryKind, "domain");
    return {candidates: [{id: "mock:a.co"}], totalAvailable: 1, next: null, responseShape: "mock"};
  },
});
assert.equal(mock.candidates.length, 1, "typed Brandfetch domain reaches the mock adapter");
assert.equal(adapterInvocations, 1);
assert.equal(telemetry.adapterInvocations, 1);
assert.equal(telemetry.networkRequests, 0, "a mock adapter without HTTP has no network request");
assert.equal(telemetry.providerResponses, 1);
assert.equal(telemetry.rowsReturned, 1);

const networkServer = http.createServer((_request, response) => {
  response.writeHead(200, {"content-type": "application/json"});
  response.end(JSON.stringify({ok: true}));
});
await new Promise((resolve, reject) => { networkServer.once("error", reject); networkServer.listen(0, "127.0.0.1", resolve); });
const networkTelemetry = createSourceQueryTelemetry();
try {
  const address = networkServer.address();
  await withRequestPolicy({totalDeadlineMs: 2_000, telemetry: networkTelemetry}, () => requestJson(`http://127.0.0.1:${address.port}/telemetry`, {}, 1_000, 1));
} finally {
  networkServer.closeAllConnections?.();
  await new Promise(resolve => networkServer.close(resolve));
}
assert.equal(networkTelemetry.networkRequests, 1, "HTTP telemetry counts only an actual request crossing the network boundary");

await assert.rejects(() => dispatchSourceQuery({
  providerId: "brandfetch", queryKind: "domain", query: "not a hostname", operation: contract("brandfetch").operation,
  endpoint: contract("brandfetch").endpoint, telemetry,
  adapter: async () => { adapterInvocations += 1; return {candidates: [], totalAvailable: 0}; },
}), /hostname|malformed/);
assert.equal(adapterInvocations, 1, "malformed domains fail before adapter invocation");
assert.equal(telemetry.typedPreAdapterRejections, 1);

await assert.rejects(() => dispatchSourceQuery({
  providerId: "brandfetch", queryKind: "keyword", query: "historic spacecraft", operation: contract("brandfetch").operation,
  endpoint: contract("brandfetch").endpoint, telemetry, adapter: async () => { adapterInvocations += 1; return {candidates: [], totalAvailable: 0}; },
}), /does not support|queryKind/);
assert.equal(adapterInvocations, 1, "provider/queryKind mismatch fails before adapter invocation");

assert.equal(sourceQueryDescriptor({providerId: "brandfetch", queryKind: "domain", query: "x.co"}).normalizedQuery, "x.co", "short valid domains are accepted as domains");
assert.equal(sourceQueryDescriptor({providerId: "pexels", queryKind: "keyword", query: "historic spacecraft"}).queryKind, "keyword");
assert.equal(sourceQueryDescriptor({providerId: "pixabay", queryKind: "keyword", query: "historic spacecraft"}).queryKind, "keyword");
assert.equal(contract("nasa-svs").operation,"svs-search-and-item-detail");
assert.equal(contract("usgs-3dep").operation,"terrain-profile-and-dem-tiles");
assert.equal(sourceQueryDescriptor({providerId:"usgs-3dep",query:"river transect"}).endpoint,contract("usgs-3dep").endpoint);
assert.equal(validateSearchPasses({name: "fixture-item", mustShow: ["historic spacecraft"], visualIntent: "historic spacecraft visual evidence", searchPasses: keywordPasses}, "fixture-item").length, 0, "keyword paths retain existing search validation");
assert.ok(validateSearchPasses({name: "fixture-item", mustShow: ["historic spacecraft"], visualIntent: "historic spacecraft visual evidence", searchPasses: keywordPasses.map((pass, index) => index === 0 ? {...pass, queries: ["x", "y"]} : pass)}, "fixture-item").length > 0, "keyword length/term validation remains active");

const boundedSourceWork = {
  providerId: "brandfetch", queryKind: "domain", query: "freshbrand.co", operation: contract("brandfetch").operation, endpoint: contract("brandfetch").endpoint,
  requirementId: "fixture-requirement", sourceWorkId: "fixture-source-work", recoveryId: `S15R-${syntheticEpisode}-query-contract`, recoveryToken: "fixture-query-token", strategyFingerprint: "f".repeat(64),
  budget: {maxResults: 20}, manifestSha256: "a".repeat(64), workOrderHash: "b".repeat(64),
};
assert.equal(validateSourceWorkItem(boundedSourceWork).queryKind, "domain");
assert.throws(() => validateSourceWorkItem({...boundedSourceWork, recoveryId: "foreign"}), /recoveryId/);
assert.throws(() => validateSourceWorkItem({...boundedSourceWork, queryKind: undefined}), error => error?.code === SOURCE_QUERY_CONTRACT_IDENTITY_MISMATCH, "missing queryKind fails closed before the adapter");
assert.equal(telemetry.logicalSourceWorkUnits, 0, "logical units are not silently inferred from adapter calls");

const fetchSource = fs.readFileSync(path.join(process.cwd(), "build/tools/fetch_history_media.mjs"), "utf8");
const providerSource = fs.readFileSync(path.join(process.cwd(), "build/tools/lib/provider_clients.mjs"), "utf8");
const contractSource = fs.readFileSync(path.join(process.cwd(), "build/tools/lib/source_query_contract.mjs"), "utf8");
assert.match(fetchSource, /sourceQueryTelemetry/);
assert.match(providerSource, /dispatchSourceQuery/);
assert.match(fetchSource, /sourceQueryDescriptor\(\{providerId: job\.provider\.id/);
assert.match(fetchSource, /validateSourceJob/);
assert.doesNotMatch(fetchSource, /s15-deficiency|S15_EXACT_SOURCE|deficiencyManifest|scopedAcquisition/);
assert.match(fetchSource, /phase: "provider-bound"/);
assert.match(contractSource, /phase: "adapter"/);
assert.match(providerSource, /phase: "cache"/);
assert.doesNotMatch(fetchSource, /legacy-source-brand\.example|ownership_structure_shot003/);
assert.doesNotMatch(providerSource, new RegExp(`${syntheticEpisode}|legacy-source-brand\\.example|ownership_structure_shot003`));

console.log("test_source_query_contract: PASS (typed query dispatch, pre-adapter rejection, truthful telemetry, bounded source-work identity, and no channel-specific route)");
