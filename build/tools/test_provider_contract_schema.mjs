#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {tmpdir} from "node:os";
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
check("unreviewed remote query limits cannot qualify while reviewed absent limits retain the engine cap", () => {
  const contract = loadProviderContract(root, "wikimedia");
  const unreviewed = structuredClone(contract);
  unreviewed.queryLimitEvidence = {status:"unreviewed", evidenceRef:null, sourceSha256:null, reviewedAt:null, statement:"Docs were not reviewed.", unit:null};
  unreviewed.documentedMaxQueryChars = null;
  unreviewed.effectiveMaxQueryChars = null;
  unreviewed.routeState = "QUALIFIED";
  assert.equal(validateProviderContract(unreviewed).ok, false);
  assert.equal(contract.queryLimitEvidence.status, "not-documented");
  assert.equal(contract.documentedMaxQueryChars, null);
  assert.equal(contract.effectiveMaxQueryChars, contract.engineSafetyCap);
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
  const contract = loadProviderContract(root, "wikimedia");
  contract.queryLimitApplies = true;
  contract.documentedMaxQueryChars = 8;
  contract.effectiveMaxQueryChars = 8;
  contract.engineSafetyCap = 8;
  contract.qualificationProbe.query = "bridge";
  contract.queryLimitEvidence = {...contract.queryLimitEvidence, status:"documented", statement:"The reviewed source documents an eight-character limit."};
  contract.routeState = "QUALIFIED";
  contract.costPolicy = {billingClass:"free", incrementalCostUsd:0, currency:"USD", evidenceRef:contract.queryLimitEvidence.evidenceRef};
  contract.ineligibleReasons = [];
  assert.throws(() => buildQueryVariant({contract, query: "query too long"}), error => error.code === "CAPABILITY_UNAVAILABLE");
});
check("malformed route state fails contract validation", () => {
  const contract = loadProviderContract(root, "fixture-local");
  contract.routeState = "UNKNOWN";
  assert.equal(validateProviderContract(contract).ok, false);
});
await checkAsync("searchProvider blocks an isolated ineligible contract before dispatch", async () => {
  const fixtureRoot = fs.mkdtempSync(path.join(tmpdir(), "provider-ineligible-"));
  const configDir = path.join(fixtureRoot, "build", "config");
  fs.mkdirSync(configDir, {recursive:true});
  const blockedWikimedia = structuredClone(contracts.providers.wikimedia);
  blockedWikimedia.contract.routeState = "INELIGIBLE";
  blockedWikimedia.contract.ineligibleReasons = ["query limit evidence remains unreviewed"];
  blockedWikimedia.contract.queryLimitEvidence = {status:"unreviewed", evidenceRef:null, sourceSha256:null, reviewedAt:null, statement:"Official query-limit evidence has not been reviewed.", unit:null};
  blockedWikimedia.contract.documentedMaxQueryChars = null;
  blockedWikimedia.contract.effectiveMaxQueryChars = null;
  const contractDoc = {schemaVersion:1, engineSafetyCaps:{wikimedia:96}, errorClasses:contracts.errorClasses, providers:{wikimedia:blockedWikimedia}};
  const registry = JSON.parse(fs.readFileSync(path.join(root,"build/config/provider_registry.json"),"utf8"));
  fs.writeFileSync(path.join(configDir,"provider_contracts.json"),JSON.stringify(contractDoc));
  fs.writeFileSync(path.join(configDir,"provider_registry.json"),JSON.stringify(registry));
  const previous = process.cwd();
  try {
    process.chdir(fixtureRoot);
    await assert.rejects(() => searchProvider("wikimedia", "documentary search", {
      env: {DOCUMENTARY_USER_AGENT: "W362 fixture", WIKIMEDIA_ACCESS_TOKEN: "fixture-token"},
      requestJson: async () => { throw new Error("an unreviewed route must not dispatch"); },
    }), error => error.code === "CAPABILITY_UNAVAILABLE");
  } finally {
    process.chdir(previous);
    fs.rmSync(fixtureRoot,{recursive:true,force:true});
  }
});

if (errors.length) {
  console.error(`\nPROVIDER CONTRACT SCHEMA FAIL: ${errors.length} check(s).`);
  process.exit(1);
}
console.log("\nPROVIDER CONTRACT SCHEMA PASS");
