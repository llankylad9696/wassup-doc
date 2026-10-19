import assert from "node:assert/strict";
import {protectedTextQuery} from "./lib/provider_frontier.mjs";
import {PROTECTED_TEXT_QUERY_KINDS} from "./lib/provider_protected_context.mjs";
import {buildQueryVariant, loadProviderContract} from "./lib/provider_contracts.mjs";
import {contractFamily} from "./lib/query_builders/shared.mjs";

// 2026-10-13: spatial/map/audio/model3d/data variants inherit structured context; W653 converts them to exact-query before admission.
const structured = {mode: "structured", exactQuery: null, entities: ["Hoover Dam"], places: ["Black Canyon"], eras: [], exclusions: []};
for (const kind of PROTECTED_TEXT_QUERY_KINDS) assert.equal(protectedTextQuery({queryKind: kind, protectedContext: structured}), true, `${kind} keeps protected admission`);
for (const kind of ["map", "audio", "model3d", "data", "spatial", "domain"]) assert.equal(protectedTextQuery({queryKind: kind, protectedContext: structured}), false, `${kind} is not a protected text query`);
assert.equal(protectedTextQuery({queryKind: "text", protectedContext: {mode: "none"}}), false);
assert.equal(protectedTextQuery({queryKind: "text"}), false);

assert.equal(contractFamily({providerId: "dpla", engineSafetyClass: "archival"}), "archival");
assert.equal(contractFamily({providerId: "trove", engineSafetyClass: "archival"}), "archival");
assert.equal(contractFamily({providerId: "usgs-3dep"}), "map");
assert.equal(contractFamily({providerId: "wikidata"}), "data");

const fixtureContract = loadProviderContract(process.cwd(), "fixture-local");
const minimalStructured = {mode: "structured", exactQuery: null, entities: ["Hoover Dam"], places: [], eras: [], exclusions: []};
const spatialVariant = buildQueryVariant({contract: fixtureContract, query: "Hoover Dam coordinates", queryKind: "map", protectedContext: minimalStructured});
assert.equal(spatialVariant.protectedContext.mode, "exact-query");
assert.equal(spatialVariant.protectedContext.exactQuery, "Hoover Dam coordinates");
assert.throws(
  () => buildQueryVariant({contract: fixtureContract, query: "Hoover Dam archives", queryKind: "archival", protectedContext: minimalStructured}),
  error => error.code === "qualification-evidence-stale" && /adopted provider qualification projection is missing/.test(error.message),
  "archival structured context passes the text-kind guard and reaches the independent qualification gate",
);
console.log("test_p04_protected_kinds: PASS");
