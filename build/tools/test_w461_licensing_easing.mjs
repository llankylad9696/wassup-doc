import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {normalizeArchivalCandidate, searchUsgs, searchDpla} from "./lib/providers/archival_sources.mjs";
import {disqualify} from "./lib/candidate_eligibility.mjs";
import {searchProvider, searchProviderPage} from "./lib/provider_clients.mjs";
import {fillSfxLibrary} from "./sfx_library_fill.mjs";
import {AUDIO_CLASS_ADAPTERS} from "./lib/p_audio_sourcing.mjs";
import {readJson} from "./lib/files.mjs";

const base = {providerId: "item", mediaType: "image", recordUrl: "https://example.test/record", downloadUrl: "https://example.test/image.jpg", creator: "Creator", width: 4000};
const allowed = ["public-domain", "https://creativecommons.org/publicdomain/zero/1.0/", "https://creativecommons.org/licenses/by/4.0/"];
const refused = ["CC-BY-NC 4.0", "CC-BY-ND 4.0", "CC-BY-NC-SA", "In Copyright", "Undetermined", "unknown", "https://rightsstatements.org/vocab/InC/1.0/", "https://rightsstatements.org/vocab/UND/1.0/", "public-domain; third-party rights holder", "CC0; copyrighted", "public-domain; © Example Corp"];
for (const provider of ["usgs", "noaa-photo", "dpla"]) {
  for (const rawRights of allowed) {
    const row = normalizeArchivalCandidate(provider, "image", {...base, rawRights});
    assert.match(row.attribution, /Creator/);
    assert.ok(row.attribution.includes(base.recordUrl));
    assert.equal(disqualify({mediaType: "image"}, row), null);
  }
  for (const rawRights of refused) {
    // DPLA records without open-licence evidence stay candidates for the fair-use basis (user ruling 2026-10-23); agencies do not.
    if (provider === "dpla") { const row = normalizeArchivalCandidate(provider, "image", {...base, rawRights}); assert.equal(row.rightsStatus, "review-required", rawRights); assert.equal(row.rights.usable, false); continue; }
    assert.throws(() => normalizeArchivalCandidate(provider, "image", {...base, rawRights}), /rights-not-usable/);
    assert.match(disqualify({}, {...base, provider, rawRights, license: "public-domain"}), /rights not usable/);
  }
  assert.throws(() => normalizeArchivalCandidate(provider, "image", {...base, rawRights: "No reproduction without written permission"}), /rights-not-usable/);
  assert.throws(() => normalizeArchivalCandidate(provider, "image", {...base, rawRights: "CC0", rightsHolder: "Third Party Inc"}), /third-party/);
  assert.throws(() => normalizeArchivalCandidate(provider, "image", {...base, rawRights: "CC-BY", creator: ""}), /creator and source/);
}
for (const provider of ["usgs", "noaa-photo"]) {
  const row = normalizeArchivalCandidate(provider, "image", {...base, creator: ""});
  assert.equal(row.license, "public-domain");
  assert.equal(row.creator, provider === "usgs" ? "USGS" : "NOAA");
  assert.ok(row.attribution.includes(base.recordUrl));
}
assert.throws(() => normalizeArchivalCandidate("dpla", "image", {...base, rawRights: "CC-BY", creator: ""}), /creator and source/);
const usgs = await searchUsgs("earthquake", {requestJson: async () => ({items: [
  {id: "good", title: "Earthquake", webLink: base.recordUrl, image: base.downloadUrl},
  {id: "bad", title: "Earthquake", webLink: base.recordUrl, image: base.downloadUrl, credits: "Third-party copyrighted photo"},
]})});
assert.deepEqual(usgs.candidates.map(row => row.providerId), ["good"]);
const dpla = await searchDpla("image", {env: {DPLA_API_KEY: "fixture"}, limit: 1, requestJson: async () => ({docs: [
  {id: "bad", rights: allowed[2], sourceResource: {rights: "In Copyright", creator: "Creator"}, object: base.downloadUrl},
  {id: "good", rights: allowed[2], sourceResource: {creator: "Creator"}, object: base.downloadUrl, mediaMaster: base.downloadUrl, isShownAt: base.recordUrl},
]})});
assert.deepEqual(dpla.candidates.map(row => row.providerId), ["good"]);
for (const id of ["usgs", "noaa-photo", "dpla"]) {
  const contract = JSON.parse(fs.readFileSync("build/config/provider_contracts.json")).providers[id].contract;
  assert.equal(contract.costPolicy.billingClass, "free");
  assert.equal(contract.costPolicy.incrementalCostUsd, 0);
  assert.ok(JSON.parse(fs.readFileSync("build/config/provider_docs_audit.json")).providers[id].licensingDecision.evidenceRef);
}
for (const name of ["provider_contracts", "provider_registry", "provider_docs_audit", "provider_capabilities", "audio_source_classes"]) {
  const file = `build/config/${name}.json`;
  assert.deepEqual(readJson(file), JSON.parse(fs.readFileSync(file)), `${name}: runtime reader must retain the complete configuration`);
}

const root = fs.mkdtempSync(path.join(process.cwd(), ".tmp-w461-"));
try {
  fs.mkdirSync(path.join(root, "build/config"), {recursive: true});
  fs.mkdirSync(path.join(root, "production"));
  const policy = JSON.parse(fs.readFileSync("build/config/disk_budget.json"));
  const policyFile = path.join(root, "build/config/disk_budget.json");
  fs.writeFileSync(policyFile, JSON.stringify(policy));
  const manifest = path.join(root, "production/OWNED_SFX_LIBRARY.json");
  fs.writeFileSync(manifest, JSON.stringify({cues: [], review: {reviewedCueNames: []}, status: "empty-bootstrap-kit"}));
  let downloads = 0, detailCalls = 0, restricted = false;
  const fetchImpl = async url => {
    if (String(url).includes("/search/")) {
      assert.match(new URL(url).searchParams.get("filter"), /Creative Commons 0/);
      return Response.json({results: [{id: 1}, {id: 2}]});
    }
    if (String(url).includes("/sounds/")) {
      detailCalls++;
      const id = String(url).includes("/1/") ? 1 : 2;
      return Response.json({id, username: "Uploader", license: id === 1 && !restricted ? allowed[1] : "CC-BY-NC", duration: 1,
        description: "whoosh", tags: ["whoosh"], previews: {"preview-hq-mp3": "https://cdn.freesound.org/preview.mp3"}});
    }
    downloads++; return new Response(Buffer.from("fixture audio"));
  };
  const options = {root, query: "whoosh", kind: "whoosh", limit: 2, assetClass: "sfx", env: {FREESOUND_API_KEY: "fixture"}, fetchImpl};
  assert.deepEqual(await fillSfxLibrary(options), {added: ["1"], reused: [], refused: ["2"]});
  assert.deepEqual(await fillSfxLibrary(options), {added: [], reused: ["1"], refused: ["2"]});
  assert.equal(downloads, 1);
  assert.equal(detailCalls, 4);
  const library = JSON.parse(fs.readFileSync(manifest));
  assert.equal(library.cues[0].assetClass, "sfx");
  assert.match(library.cues[0].provenance.sha256, /^[a-f0-9]{64}$/);
  assert.ok(library.review.reviewedCueNames.includes(library.cues[0].name));
  let networkCalls = 0;
  const network = async () => { networkCalls++; throw new Error("Production must remain offline"); };
  const oldFetch = globalThis.fetch;
  globalThis.fetch = network;
  try {
    const sourced = await AUDIO_CLASS_ADAPTERS["freesound-sfx"]({demand: {query: "whoosh"}, context: {root}});
    assert.equal(sourced.candidates.length, 1);
    assert.match(sourced.candidates[0].directUrl, /^file:/);
    for (const search of [searchProvider, searchProviderPage]) {
      const result = await search("freesound", "whoosh", {root, mediaType: "sfx", requestJson: network});
      assert.equal(result.candidates.length, 1);
      assert.match(result.candidates[0].downloadUrl, /^file:/);
      assert.equal(result.candidates[0].license, "cc0");
    }
  } finally { globalThis.fetch = oldFetch; }
  assert.equal(networkCalls, 0);
  fs.appendFileSync(path.join(root, library.cues[0].file), "changed");
  await assert.rejects(() => searchProvider("freesound", "whoosh", {root}), /hash mismatch/);
  restricted = true;
  assert.deepEqual((await fillSfxLibrary(options)).refused, ["1", "2"]);
  assert.equal((await searchProvider("freesound", "whoosh", {root})).candidates.length, 0);
  policy.smallAssetPersistence.maxTotalBytes = 1;
  fs.writeFileSync(policyFile, JSON.stringify(policy));
  await assert.rejects(() => fillSfxLibrary(options), /budget exceeded/);
  policy.smallAssetPersistence.maxTotalBytes = 100;
  policy.smallAssetPersistence.maxFileBytes = 1;
  fs.writeFileSync(policyFile, JSON.stringify(policy));
  await assert.rejects(() => fillSfxLibrary(options), /per-file budget exceeded/);
  await assert.rejects(() => fillSfxLibrary({...options, assetClass: undefined}), /Declare/);
} finally { fs.rmSync(root, {recursive: true, force: true}); }
console.log("W461 licensing easing: PASS (rights, credits, cost, local-only production, fill idempotency, provenance, revocation and budgets)");
