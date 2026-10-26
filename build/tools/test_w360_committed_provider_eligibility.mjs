#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import {FIXTURE_RANGE_LABEL, isFixtureEpisode} from "./lib/fixture_episode.mjs";
import {loadProviderContract, validateProviderContract} from "./lib/provider_contracts.mjs";
import {validateQualificationReceipt} from "./lib/provider_qualification_evidence.mjs";

assert.equal(isFixtureEpisode(FIXTURE_RANGE_LABEL.split("-")[0]), true);
const root = process.cwd();
const registry = JSON.parse(fs.readFileSync(`${root}/build/config/provider_registry.json`,"utf8"));
const contracts = JSON.parse(fs.readFileSync(`${root}/build/config/provider_contracts.json`,"utf8"));
const audit = JSON.parse(fs.readFileSync(`${root}/build/config/provider_docs_audit.json`,"utf8"));
const mediaTiers = new Set(["historical-api","open-media-api","stock-api","logo-api","youtube-transformative","geodata-api"]);
const expected = ["brandfetch","commons-agency","dpla","dvids","europeana","freesound","internet-archive","klipy","loc","logo-dev","nara","nasa","nasa-3d","nasa-svs","noaa-photo","openverse","pexels","pixabay","polyhaven","sketchfab","smithsonian","unsplash","usgs","usgs-3dep","web-discovery","wikimedia","youtube"].sort();
const derivedIds = registry.providers.filter(row=>row.id!=="fixture-local"&&row.enabled===true&&mediaTiers.has(row.tier)).map(row=>row.id).sort();
assert.deepEqual(derivedIds,expected,"enabled real-provider census changed");
assert.ok(registry.providers.some(row=>row.id==="trove"&&row.enabled===false),"Trove remains registered and disabled");
// sketchfab: enabled by W756 (2026-10-25, model3d provider).
// Routes verified by the director keyed live probe on 2026-10-04 (DPLA and Pexels 2026-10-13, W535); the rest are tracked in plan/POST_VIDEO1_BACKLOG.md (W361).
const committedEligible = new Set();
for (const id of expected) {
  const contract=contracts.providers[id]?.contract;
  assert.ok(contract,`${id} contract missing`);
  const validation=validateProviderContract(contract);
  assert.deepEqual(validation.errors,[],`${id}: ${validation.errors.join("; ")}`);
  const row=audit.providers?.[id];
  if(contract.routeState==="QUALIFIED"&&contract.costPolicy?.billingClass==="free"&&row?.status==="healthy") {
    const receipt=JSON.parse(fs.readFileSync(`${root}/plan/orders/W287/receipts/${id}.live.receipt.json`,"utf8"));
    assert.equal(validateQualificationReceipt({receipt,contract}).ok,true,`${id} receipt does not bind current evidence`);
    committedEligible.add(id);
  }
}
assert.deepEqual([...committedEligible].sort(),["brandfetch","commons-agency","dpla","dvids","europeana","internet-archive","nara","nasa","nasa-3d","nasa-svs","openverse","pexels","pixabay","polyhaven","smithsonian","unsplash","usgs-3dep","web-discovery","wikimedia","youtube"],"committed provider contract, docs and receipt evidence is incomplete");
console.log("test_w360_committed_provider_eligibility: PASS");
