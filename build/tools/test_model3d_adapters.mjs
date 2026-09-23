#!/usr/bin/env node
import assert from "node:assert/strict";
import {candidateIdentitySha256} from "./lib/candidate_identity.mjs";
import {credential} from "./lib/env.mjs";
import {
  buildNASA3DIndex,
  searchNASA3DIndex,
  buildPolyHavenIndex,
  searchPolyHavenIndex,
  mapSmithsonianModel3d,
} from "./lib/model3d_adapters.mjs";
import {model3dReviewArtifact, model3dRightsEligible} from "./lib/model3d_asset_class.mjs";

const nasaTree = {
  tree: [
    {path: "spacecraft/Orion/orion.glb", type: "blob", size: 4096},
    {path: "spacecraft/Orion/orion.stl", type: "blob", size: 2048},
    {path: "spacecraft/Orion/readme.txt", type: "blob", size: 80},
    {path: "images/orion.png", type: "blob", size: 512},
    {path: "earth/earth.gltf", type: "blob", size: 1024, polygonCount: 12345},
  ],
};
const nasaIndex = buildNASA3DIndex(nasaTree);
assert.equal(nasaIndex.length, 3, "NASA index must retain only glTF/GLB/STL blobs");
assert.throws(() => buildNASA3DIndex({truncated: true, tree: nasaTree.tree}), /truncated/, "NASA must refuse an incomplete GitHub tree");
const nasa = searchNASA3DIndex(nasaIndex, "Orion spacecraft", {limit: 5});
assert.equal(nasa.length, 2, "NASA keyword search must rank matching model files");
assert.equal(nasa[0].mediaType, "model3d");
assert.equal(nasa[0].format, "glb");
assert.equal(nasa[0].provider, "nasa-3d");
assert.equal(nasa[0].providerAssetId, "NASA-3D-Resources:spacecraft/Orion/orion.glb");
assert.equal(nasa[0].sourceUrl, "https://raw.githubusercontent.com/nasa/NASA-3D-Resources/main/spacecraft/Orion/orion.glb");
assert.equal(nasa[0].rights.license, "NASA media usage guidelines / public domain");
assert.equal(nasa[0].rights.attribution, "NASA");
assert.equal(nasa[0].rights.commercialUse, true);
assert.equal(nasa[0].rights.endorsementRestriction, true);
assert.match(nasa[0].rights.endorsementRestrictionNote, /no-endorsement|endorse/i);
assert.equal(nasa[0].license, "public-domain");

const nasaIdentity = candidateIdentitySha256(nasa[0]);
assert.equal(nasaIdentity, candidateIdentitySha256({...nasa[0]}), "candidate identity must be stable for a NASA model");
assert.notEqual(nasaIdentity, candidateIdentitySha256({...nasa[0], sourceUrl: `${nasa[0].sourceUrl}?different=1`}), "source URL remains part of model identity");

const polyIndex = buildPolyHavenIndex({
  models: {
    astronaut: {name: "Astronaut", license: "CC0", tags: ["space", "suit"], files: {gltf: "https://cdn.polyhaven.com/astronaut.gltf"}, geometry: {polygons: 180000}},
    restricted: {name: "Restricted", license: "CC BY", files: {gltf: "https://cdn.polyhaven.com/restricted.gltf"}},
  },
  hdris: [{id: "night-sky", name: "Night Sky HDRI", license: "CC0", format: "hdr", files: {hdr: "https://cdn.polyhaven.com/night-sky.hdr"}, tags: ["space", "lighting"]}],
  textures: [{id: "moon-rock", name: "Moon Rock Texture", license: "CC0", format: "jpg", files: {jpg: "https://cdn.polyhaven.com/moon-rock.jpg"}, tags: ["moon", "surface"]}],
});
assert.equal(polyIndex.length, 3, "Poly Haven index must reject non-CC0 rows");
assert.equal(searchPolyHavenIndex([{provider: "polyhaven", providerAssetId: "missing-file", title: "Space", assetType: "model", rights: {license: "CC0", commercialUse: true}, files: {}}], "space").length, 0, "Poly Haven rows without a direct file URL must remain ineligible");
const poly = searchPolyHavenIndex(polyIndex, "space", {limit: 5});
assert.equal(poly.length, 2, "Poly Haven keyword search must cover models and HDRIs");
assert(poly.every(row => row.mediaType === "model3d" && row.rights.license === "CC0" && row.rights.commercialUse === true));
assert(poly.some(row => row.assetType === "model" && row.format === "gltf"));
assert(poly.some(row => row.assetType === "hdri" && row.format === "hdr"));

const smithsonianCc0 = mapSmithsonianModel3d({
  id: "si-3d-1",
  title: "Open Spacecraft",
  content: {
    descriptiveNonRepeating: {
      record_link: "https://www.si.edu/object/open-spacecraft",
      online_media: {media: [
        {content: "https://api.si.edu/media/open-spacecraft.glb", usage: "CC0", rights: "CC0", format: "glb"},
      ]},
    },
    freetext: {notes: [{content: "A 3D spacecraft model"}], name: [{content: "Smithsonian"}]},
  },
}, "spacecraft");
assert(smithsonianCc0 && smithsonianCc0.mediaType === "model3d");
assert.equal(smithsonianCc0.license, "cc0");
assert.equal(smithsonianCc0.rights.commercialUse, true);
assert(mapSmithsonianModel3d({
  id: "si-3d-format-only",
  title: "Format-identified model",
  content: {
    descriptiveNonRepeating: {
      online_media: {media: [{content: "https://api.si.edu/media/asset?id=format-only", mime: "model/gltf+json", usage: "CC0"}]},
    },
  },
}, "format-only"), "Smithsonian MIME metadata must identify a CC0 model when URL has no model suffix");
assert.equal(mapSmithsonianModel3d({
  id: "si-3d-format-only",
  content: {descriptiveNonRepeating: {online_media: {media: [{content: "https://api.si.edu/media/asset?id=format-only", mime: "model/gltf+json", usage: "CC0"}]}}},
}, "format-only").format, "gltf", "Smithsonian model format must be preserved from MIME metadata");
assert.equal(mapSmithsonianModel3d({id: "si-3d-2", content: {descriptiveNonRepeating: {online_media: {media: [{content: "https://api.si.edu/media/restricted.glb", usage: "Open Access", rights: "Rights Reserved"}]}}}}, "spacecraft"), null, "Smithsonian non-CC0 models must be rejected");
assert.equal(model3dRightsEligible({provider: "polyhaven", mediaType: "model3d", license: "CC BY", rights: {license: "CC BY", commercialUse: true}}), false, "non-CC0 Poly Haven-style model rights must be rejected");
assert.equal(model3dRightsEligible({provider: "nasa-3d", mediaType: "model3d", license: "NASA media usage guidelines / public domain", rights: {license: "NASA media usage guidelines / public domain", commercialUse: true}}), true, "NASA public-domain rights must be eligible");

assert.equal(credential({FREESOUND_CLIENT_ID: "legacy"}, "FREESOUND_API_KEY"), "legacy");
assert.equal(credential({Openrouter_API_KEY: "legacy-openrouter"}, "OPENROUTER_API_KEY"), "legacy-openrouter");
assert.equal(credential({ALIBABA_DASHSCOPE_BASE_URL: "https://legacy.example"}, "ALIBABA_DASHSCOPE_OPENAI_COMPATIBLE_BASE_URL"), "https://legacy.example");
assert.equal(credential({UNSPLASH_ACCESS_KEY: "canonical", UNSPLASH_APPLICATION_ID: "legacy-id", UNSPLASH_SECRET_KEY: "secret-only"}, "UNSPLASH_ACCESS_KEY"), "canonical", "canonical key wins over a legacy alias");
assert.equal(credential({UNSPLASH_APPLICATION_ID: "legacy-id", UNSPLASH_SECRET_KEY: "secret-only"}, "UNSPLASH_ACCESS_KEY"), "legacy-id", "Unsplash application id is the supported legacy alias");
assert.equal(credential({UNSPLASH_SECRET_KEY: "secret-only"}, "UNSPLASH_ACCESS_KEY"), "", "Unsplash secret is not interchangeable with the access key");

assert.deepEqual(model3dReviewArtifact({mediaType: "model3d"}), {artifactType: "turntable-contact-sheet", file: null, status: "TODO_W17_TURNTABLE_CONTACT_SHEET"});
console.log("MODEL3D ADAPTER TEST PASS: NASA tree/index/rights, Poly Haven CC0 filtering, Smithsonian CC0 filtering, candidate identity, review hook, and credential aliases.");
