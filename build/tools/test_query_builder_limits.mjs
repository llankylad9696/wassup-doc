import assert from "node:assert/strict";
import {loadProviderContract, validateProviderContract} from "./lib/provider_contracts.mjs";
import {buildQueryVariants, canonicalQueryKey, validateQueryVariant, widenQueryVariant} from "./lib/query_builder.mjs";

const contract = loadProviderContract(process.cwd(), "fixture-local");
contract.queryLimitApplies = true;
contract.documentedMaxQueryChars = 180;
contract.effectiveMaxQueryChars = 160;
contract.engineSafetyCap = 160;
contract.query.wideningSteps = ["add-approved-synonyms"];
contract.query.approvedSynonyms = {reconstruction: ["building"]};
contract.pagination.style = "cursor";
assert.equal(validateProviderContract(contract).ok, true);

const requirement = {
  requirementId: "req-harbor",
  query: "historic archival photograph of the very long harbor reconstruction with extra detail",
  filters: {mediaType: "image"},
  negativeContext: ["modern replica"],
  cursor: "page-2",
};
const protectedContext = {
  mode: "structured", exactQuery: null,
  entities: ["Harbor Commission"], places: ["Port Royal"], eras: ["nineteen forty two"], exclusions: ["modern replica"],
};
const [variant] = buildQueryVariants({requirement, providerId: "fixture-local", contract, protectedContext});
assert.equal(variant.documentedMaxQueryChars, 180);
assert.equal(variant.effectiveMaxQueryChars, 160);
assert.ok(variant.query.length <= 160);
for (const protectedTerm of [...protectedContext.entities, ...protectedContext.places, ...protectedContext.eras]) assert.ok(variant.query.includes(protectedTerm));
assert.deepEqual(variant.protectedContext, {...protectedContext, exclusions: ["modern replica"]});
assert.deepEqual(variant.negativeContext, ["modern replica"]);
assert.equal(validateQueryVariant(variant).ok, true);
assert.equal(canonicalQueryKey(variant), variant.canonicalKey);
const unprotected = {...variant, query: variant.query.replace("Harbor Commission ", "")};
unprotected.canonicalKey = canonicalQueryKey(unprotected);
unprotected.variantId = unprotected.canonicalKey.slice(0, 24);
assert.equal(validateQueryVariant(unprotected).ok, false);
assert.equal(buildQueryVariants({requirement, providerId: "fixture-local", contract, protectedContext})[0].canonicalKey, variant.canonicalKey);
assert.notEqual(buildQueryVariants({requirement: {...requirement, cursor: "page-3"}, providerId: "fixture-local", contract, protectedContext})[0].canonicalKey, variant.canonicalKey);

const widened = widenQueryVariant({previous: variant, step: "add-approved-synonyms", contract});
assert.notEqual(widened.canonicalKey, variant.canonicalKey);
assert.equal(widened.cursor, variant.cursor);
assert.deepEqual(widened.negativeContext, variant.negativeContext);
assert.ok(widened.query.startsWith(variant.query));
assert.ok(widened.query.includes("Harbor Commission"));
assert.ok(widened.query.includes("Port Royal"));
assert.ok(widened.query.includes("nineteen forty two"));
assert.throws(() => widenQueryVariant({previous: widened, step: "add-approved-synonyms", contract}), /duplicate|no change/i);
assert.throws(() => widenQueryVariant({previous: variant, step: "drop-entity", contract}), /not enumerated/i);
const [clamped] = buildQueryVariants({requirement: {...requirement, query: "detail ".repeat(30)}, providerId: "fixture-local", contract, protectedContext});
assert.ok(clamped.query.length <= 160);
assert.ok(clamped.query.includes("Harbor Commission"));
assert.throws(() => buildQueryVariants({requirement: {...requirement, filters: {date: "1942"}}, providerId: "fixture-local", contract, protectedContext}), /does not support filters/i);
assert.throws(() => buildQueryVariants({requirement, providerId: "not-fixture", contract, protectedContext}), /invalid provider contract/i);
assert.throws(() => buildQueryVariants({requirement, providerId: "fixture-local", contract: {...contract, engineSafetyClass: "unregistered"}, protectedContext}), /no query builder family/i);
for (const [engineSafetyClass, expectedKind] of [["archival", "archival"], ["stock", "stock"], ["map", "map"], ["data", "data"], ["nasa3d", "model3d"], ["audio", "audio"]]) {
  const familyContract = {...structuredClone(contract), engineSafetyClass};
  const [familyVariant] = buildQueryVariants({requirement: {...requirement, cursor: null}, providerId: "fixture-local", contract: familyContract, protectedContext});
  assert.equal(familyVariant.queryKind, expectedKind);
}

console.log("QUERY BUILDER LIMITS PASS: protected context, exclusions, contract and cursor identity, limits, canonical keys, and bounded widening verified");
