import assert from "node:assert/strict";
import {buildQueryVariant, loadProviderContract, validateProviderContract} from "./lib/provider_contracts.mjs";
import {buildQueryVariants, canonicalQueryKey, validateQueryVariant, widenQueryVariant} from "./lib/query_builder.mjs";

const contract = loadProviderContract(process.cwd(), "fixture-local");
contract.queryLimitApplies = true;
contract.engineSafetyCap = 160;
contract.queryLimitEvidence = {
  status: "not-documented",
  evidenceRef: "https://docs.example.test/provider/search",
  sourceSha256: "a".repeat(64),
  reviewedAt: "2026-10-01T00:00:00.000Z",
  statement: "Reviewed official fixture documentation does not publish a query length limit.",
  unit: "characters",
};
contract.documentedMaxQueryChars = null;
contract.effectiveMaxQueryChars = contract.engineSafetyCap;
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
assert.equal(variant.documentedMaxQueryChars, null);
assert.equal(variant.effectiveMaxQueryChars, 160);
assert.ok(variant.query.length <= 160);
// Archive search ANDs every term (W495 live recall): archival variants carry entity + place, then the entity alone; the
// era stays in the requirement for P05 review and is not a query term.
for (const protectedTerm of [...protectedContext.entities, ...protectedContext.places]) assert.ok(variant.query.includes(protectedTerm));
assert.ok(!variant.query.includes("nineteen forty two"));
assert.deepEqual(variant.protectedContext, {...protectedContext, eras: [], exclusions: ["modern replica"]});
const ladder = buildQueryVariants({requirement, providerId: "fixture-local", contract, protectedContext});
assert.deepEqual(ladder.map(row => row.query), ["Harbor Commission Port Royal", "Harbor Commission"]);
assert.deepEqual(ladder[1].protectedContext, {...protectedContext, places: [], eras: [], exclusions: ["modern replica"]});
assert.deepEqual(variant.negativeContext, ["modern replica"]);
assert.equal(validateQueryVariant(variant).ok, true);
assert.throws(()=>buildQueryVariant({root:process.cwd(),episodeId:"EP001",contract,query:variant.query,queryKind:"text",protectedContext,negativeContext:protectedContext.exclusions}),error=>["qualification-evidence-stale","CAPABILITY_UNAVAILABLE","QUALIFICATION_LINEAGE_MIGRATION_REQUIRED"].includes(error.code),"direct structured construction requires installed adopted capability");
assert.throws(
  () => buildQueryVariant({contract, query: "x".repeat(contract.effectiveMaxQueryChars + 1)}),
  error => error.code === "CAPABILITY_UNAVAILABLE",
  "a protected query over a reviewed not-documented route's engine cap is rejected, not shortened",
);
assert.equal(canonicalQueryKey(variant), variant.canonicalKey);
const unprotected = {...variant, query: variant.query.replace("Harbor Commission ", "")};
unprotected.canonicalKey = canonicalQueryKey(unprotected);
unprotected.variantId = unprotected.canonicalKey.slice(0, 24);
assert.equal(validateQueryVariant(unprotected).ok, false);
assert.equal(buildQueryVariants({requirement, providerId: "fixture-local", contract, protectedContext})[0].canonicalKey, variant.canonicalKey);
assert.notEqual(buildQueryVariants({requirement: {...requirement, cursor: "page-3"}, providerId: "fixture-local", contract, protectedContext})[0].canonicalKey, variant.canonicalKey);

// Synonym widening applies to families whose queries carry beat words (stock); archival queries are anchors only.
const stockContract = {...structuredClone(contract), engineSafetyClass: "stock"};
const [stockVariant] = buildQueryVariants({requirement, providerId: "fixture-local", contract: stockContract, protectedContext});
const widened = widenQueryVariant({previous: stockVariant, step: "add-approved-synonyms", contract: stockContract});
assert.notEqual(widened.canonicalKey, stockVariant.canonicalKey);
assert.equal(widened.cursor, stockVariant.cursor);
assert.deepEqual(widened.negativeContext, stockVariant.negativeContext);
assert.ok(widened.query.startsWith(stockVariant.query));
assert.ok(widened.query.includes("Harbor Commission"));
assert.ok(widened.query.includes("Port Royal"));
assert.throws(() => widenQueryVariant({previous: widened, step: "add-approved-synonyms", contract: stockContract}), /duplicate|no change/i);
assert.throws(() => widenQueryVariant({previous: variant, step: "add-approved-synonyms", contract}), /duplicate|no change/i, "an anchors-only archival query has no approved synonym to add");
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
