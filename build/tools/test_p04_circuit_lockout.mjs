import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {buildQueryVariant, loadProviderContract} from "./lib/provider_contracts.mjs";
import {DEFERRAL_SOURCES, deferFrontier} from "./lib/provider_frontier.mjs";
import {runDiscoveryFrontier} from "./p04_discovery.mjs";

// EP001 P04 2026-10-13: one transport failure per provider was amplified into 1,400+ circuit "failures" (cascade siblings,
// pacing waits, ladder-derived deferrals, every page of a fanned-out request), each pushing nextEligibleAt 80 s out, so
// wikimedia / commons-agency / pexels / smithsonian never sent another request. Only a provider's own answer moves its circuit.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const contract = loadProviderContract(ROOT, "fixture-local");
const testRoot = fs.mkdtempSync(path.join(ROOT, "build", ".tmp-p04-circuit-"));
try {
  fs.mkdirSync(path.join(testRoot, "build/config"), {recursive: true});
  for (const name of ["maintenance_policy.json", "provider_registry.json"]) fs.copyFileSync(path.join(ROOT, "build/config", name), path.join(testRoot, "build/config", name));
  let calls = 0;
  const provider = {
    adapterFingerprint: hash("fixture adapter v1"), corpusFingerprint: hash("fixture corpus v1"),
    searchPage: async () => {
      calls++;
      if (calls === 1) throw Object.assign(new Error("fixture socket hang up"), {code: "TRANSPORT_FAILURE"});
      return {rawResponseHash: hash("raw"), page: {cursor: null, nextCursor: null, rawResponseHash: hash("raw")}, candidates: []};
    },
  };
  const requirements = Array.from({length: 12}, (_, i) => ({requirementId: `requirement-${i}`, purpose: "fixture"}));
  const queries = requirements.map(row => buildQueryVariant({contract, query: `fixture media ${row.requirementId}`, requirementId: row.requirementId}));
  const runId = `run-v1-${hash("circuit-lockout")}`;
  const result = await runDiscoveryFrontier({root: testRoot, runId, reuseIdentity: hash("circuit lockout"), requirements, queries, providers: {"fixture-local": provider}});
  const dir = path.join(testRoot, "build/runtime/checkpoints", runId);
  const circuits = fs.readdirSync(dir).map(name => JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"))).filter(row => row.providerId === "fixture-local");
  assert.equal(circuits.length, 1, "one provider circuit");
  const [circuit] = circuits;
  assert.equal(circuit.attempts, 1, `one real provider failure must count once (got ${circuit.attempts}; cascade/pacing/derived deferrals must not count)`);
  assert.equal(circuit.observations.length, 1);
  assert.equal(circuit.observations[0].source, "request");
  assert.match(circuit.observations[0].message, /socket hang up/, "the circuit keeps the provider's real error message");
  assert.ok(["completed", "deferred", "terminal"].includes(result.status), result.status);
  if (result.status === "completed") assert.ok(calls > 1, "the provider was asked again once its circuit reopened");

  // Undeclared deferral sources are a hard failure (W541), never a silent default.
  assert.ok(Object.values(DEFERRAL_SOURCES).filter(row => row.countsAgainstProvider).length === 1, "only 'request' counts against a provider");
  assert.throws(() => deferFrontier({now: () => Date.now()}, {query: {providerId: "fixture-local"}, workUnitId: "w"}, new Error("x"), true, {source: "guess"}), /UNDECLARED_PATH|undeclared deferral source/);
  console.log(`test_p04_circuit_lockout: passed (status=${result.status}, provider calls=${calls}, circuit attempts=${circuit.attempts})`);
} finally { fs.rmSync(testRoot, {recursive: true, force: true}); }
