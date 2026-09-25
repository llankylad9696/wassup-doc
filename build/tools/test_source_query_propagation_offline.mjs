#!/usr/bin/env node
import assert from "node:assert/strict";
import {
  createSourceQueryTelemetry,
  dispatchSourceQuery,
  sourceQueryDescriptor,
  validateSourceWorkItem,
} from "./lib/source_query_contract.mjs";

const descriptor = sourceQueryDescriptor({
  providerId: "brandfetch",
  queryKind: "domain",
  query: "SaraLeeBread.com.",
  operation: "brand-domain-lookup",
  endpoint: "https://api.brandfetch.io/v2/brands/domain/{domain}",
  requireQueryKind: true,
});
assert.deepEqual(descriptor, {
  providerId: "brandfetch",
  queryKind: "domain",
  query: "saraleebread.com",
  normalizedQuery: "saraleebread.com",
  operation: "brand-domain-lookup",
  endpoint: "https://api.brandfetch.io/v2/brands/domain/{domain}",
});

const identity = {
  requirementId: "singleton:item08_sara_lee_shot012_open-media",
  sourceWorkId: "S15D-SOURCE-offline-propagation",
  recoveryId: "S15R-EP742-offline-propagation",
  recoveryToken: "s15-source-offline-propagation",
  strategyFingerprint: "a".repeat(64),
  manifestSha256: "b".repeat(64),
  workOrderHash: "c".repeat(64),
};
const validated = validateSourceWorkItem({
  ...descriptor,
  ...identity,
  budget: {maxResults: 20},
});
assert.equal(validated.providerId, "brandfetch");
assert.equal(validated.queryKind, "domain");
assert.equal(validated.query, "saraleebread.com");
assert.equal(validated.budget.maxResults, 20);

const telemetry = createSourceQueryTelemetry();
telemetry.logicalSourceWorkUnits = 1;
let adapterCalls = 0;
const result = await dispatchSourceQuery({
  ...descriptor,
  adapter: async (query, options) => {
    adapterCalls += 1;
    assert.equal(query, "saraleebread.com");
    assert.deepEqual(options.queryContract, descriptor);
    return {candidates: [{id: "brandfetch:offline-sara-lee"}], totalAvailable: 1};
  },
  telemetry,
  options: {sourceQueryTrace: {...identity, phase: "provider-bound"}},
});
assert.equal(adapterCalls, 1);
assert.equal(result.candidates.length, 1);
assert.equal(telemetry.adapterInvocations, 1);
assert.equal(telemetry.providerResponses, 1);
assert.equal(telemetry.rowsReturned, 1);
assert.equal(telemetry.rowsNormalized, 1);
assert.deepEqual(telemetry.dispatchTrace, [{
  ...identity,
  phase: "adapter",
  provider: "brandfetch",
  queryKind: "domain",
  query: "saraleebread.com",
  operation: "brand-domain-lookup",
  endpoint: "https://api.brandfetch.io/v2/brands/domain/{domain}",
}]);

let rejectedAdapterCalls = 0;
await assert.rejects(() => dispatchSourceQuery({
  providerId: "brandfetch",
  queryKind: "keyword",
  query: "sara lee bread",
  operation: "brand-domain-lookup",
  endpoint: "https://api.brandfetch.io/v2/brands/domain/{domain}",
  adapter: async () => { rejectedAdapterCalls += 1; return {candidates: []}; },
  telemetry: createSourceQueryTelemetry(),
}), /does not support queryKind=keyword/);
assert.equal(rejectedAdapterCalls, 0, "typed query drift must fail before adapter invocation");

console.log("test_source_query_propagation_offline: PASS (domain identity preserved through validation, telemetry, and adapter boundary)");
