#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {buildQueryVariant, contractHash, loadProviderContract, validateProviderContract, validateQueryVariant} from "./lib/provider_contracts.mjs";
import {searchProvider, supportedProviderIds} from "./lib/provider_clients.mjs";
import {validate} from "./lib/schema_check.mjs";

const root = process.cwd();
const contracts = JSON.parse(fs.readFileSync(path.join(root, "build/config/provider_contracts.json"), "utf8"));
const candidateSchema = JSON.parse(fs.readFileSync(path.join(root, "build/schemas/CandidateV2.schema.json"), "utf8"));
const querySchema = JSON.parse(fs.readFileSync(path.join(root, "build/schemas/QueryVariantV1.schema.json"), "utf8"));
const errors = [];
const check = (name, run) => {
  try { run(); console.log(`  ok   ${name}`); }
  catch (error) { errors.push(`${name}: ${error.message}`); console.error(`  FAIL ${name}\n       ${error.message}`); }
};
const checkAsync = async (name, run) => {
  try { await run(); console.log(`  ok   ${name}`); }
  catch (error) { errors.push(`${name}: ${error.message}`); console.error(`  FAIL ${name}\n       ${error.message}`); }
};

console.log("PROVIDER CONTRACT SCHEMA");
check("config retains schema-v1 legacy envelope and adds engine safety caps", () => {
  assert.equal(contracts.schemaVersion, 1);
  assert.ok(contracts.engineSafetyCaps && typeof contracts.engineSafetyCaps === "object");
  assert.ok(Array.isArray(contracts.errorClasses) && contracts.errorClasses.length > 0);
});
check("contracts cover every executable provider without removing entries", () => {
  for (const providerId of supportedProviderIds) assert.ok(contracts.providers[providerId], `${providerId} contract was removed`);
  for (const providerId of supportedProviderIds) {
    const contract = loadProviderContract(root, providerId);
    const result = validateProviderContract(contract);
    assert.deepEqual(result.errors, [], `${providerId}: ${result.errors.join("; ")}`);
  }
});
check("missing query-limit documentation leaves a route ineligible", () => {
  const ineligible = Object.values(contracts.providers).map(row => row.contract).filter(contract => contract?.queryLimitApplies);
  assert.ok(ineligible.length > 0);
  for (const contract of ineligible) {
    assert.equal(contract.documentedMaxQueryChars, null, contract.providerId);
    assert.equal(contract.effectiveMaxQueryChars, null, contract.providerId);
    assert.ok(["INELIGIBLE", "DISABLED"].includes(contract.routeState), contract.providerId);
    assert.ok(contract.ineligibleReasons.length, contract.providerId);
  }
});
check("fixture-local is explicitly local and does not invent a provider query limit", () => {
  const contract = loadProviderContract(root, "fixture-local");
  assert.equal(contract.routeState, "QUALIFIED");
  assert.equal(contract.request.method, "LOCAL");
  assert.equal(contract.queryLimitApplies, false);
  assert.equal(contract.documentedMaxQueryChars, null);
  assert.equal(validateProviderContract(contract).ok, true);
});
check("contract hash is deterministic", () => {
  const contract = loadProviderContract(root, "fixture-local");
  assert.equal(contractHash(contract), contractHash(structuredClone(contract)));
});
check("CandidateV2 and QueryVariantV1 schemas are strict and use only checked keywords", () => {
  for (const [name, schema] of [["CandidateV2", candidateSchema], ["QueryVariantV1", querySchema]]) {
    const result = validate({}, schema);
    assert.ok(result.length, `${name} must reject the empty object`);
    assert.equal(result.some(message => /does not implement|Refusing to validate/.test(message)), false, `${name} must use implemented keywords`);
  }
  assert.deepEqual(validate({schemaVersion: "1.0.0"}, querySchema).some(message => /additional property/.test(message)), false);
});
check("query variants carry exact query, protected context, limits, contract hash, and cursor", () => {
  const contract = loadProviderContract(root, "fixture-local");
  const variant = buildQueryVariant({contract, query: "fixture search", queryKind: "fixture", filters: {mediaType: "video"}, cursor: null});
  assert.deepEqual(validate(variant, querySchema), []);
  assert.deepEqual(validateQueryVariant(variant), {ok: true, errors: []});
  assert.equal(variant.protectedContext.exactQuery, "fixture search");
  assert.equal(variant.documentedMaxQueryChars, null);
  assert.equal(variant.effectiveMaxQueryChars, null);
  assert.match(variant.contractHash, /^[a-f0-9]{64}$/);
  assert.match(variant.canonicalKey, /^[a-f0-9]{64}$/);
});
check("query filters fail closed when a provider has not declared support", () => {
  const contract = loadProviderContract(root, "fixture-local");
  assert.throws(() => buildQueryVariant({contract, query: "fixture search", filters: {unknownFilter: "x"}}), error => error.code === "CAPABILITY_UNAVAILABLE");
});
check("documented effective limit is enforced", () => {
  const contract = loadProviderContract(root, "fixture-local");
  contract.queryLimitApplies = true;
  contract.documentedMaxQueryChars = 8;
  contract.effectiveMaxQueryChars = 8;
  contract.routeState = "QUALIFIED";
  assert.throws(() => buildQueryVariant({contract, query: "query too long"}), error => error.code === "CAPABILITY_UNAVAILABLE");
});
check("malformed route state fails contract validation", () => {
  const contract = loadProviderContract(root, "fixture-local");
  contract.routeState = "UNKNOWN";
  assert.equal(validateProviderContract(contract).ok, false);
});
await checkAsync("searchProvider blocks an ineligible route before dispatch", async () => {
  await assert.rejects(() => searchProvider("wikimedia", "documentary search"), error => error.code === "CAPABILITY_UNAVAILABLE");
});

if (errors.length) {
  console.error(`\nPROVIDER CONTRACT SCHEMA FAIL: ${errors.length} check(s).`);
  process.exit(1);
}
console.log("\nPROVIDER CONTRACT SCHEMA PASS");
