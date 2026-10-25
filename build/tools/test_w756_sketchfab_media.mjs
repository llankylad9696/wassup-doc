import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {deflateRawSync} from "node:zlib";
import {fileURLToPath} from "node:url";
import {buildSketchfabQueryProfile, downloadSketchfabModel, searchSketchfabModels, SKETCHFAB_MAX_ARCHIVE_BYTES, SKETCHFAB_MAX_FACE_COUNT} from "./lib/providers/sketchfab_media.mjs";
import {searchProvider, providerAdapterFingerprint} from "./lib/provider_clients.mjs";
import {loadProviderContract, validateProviderContract, contractHash} from "./lib/provider_contracts.mjs";
import {materializePProviderTransfer} from "./lib/p_provider_transfer.mjs";
import {materializeSketchfabTypedModel} from "./lib/p_production_media_services.mjs";
import {runLiveProbe} from "./provider_probe.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const testEnv = {SKETCHFAB_API_TOKEN: ["offline", "fixture", "credential"].join("-")};
const model = (overrides = {}) => ({
  uid: "model-uid-00000001",
  name: "Hoover Dam turbine detail",
  description: "A technical model of a hydroelectric dam turbine and spillway.",
  viewerUrl: "https://sketchfab.com/3d-models/hoover-dam-turbine-model-uid-00000001",
  isDownloadable: true,
  license: {slug: "cc-by", name: "CC Attribution 4.0", version: "4.0"},
  faceCount: 100000,
  vertexCount: 52000,
  likeCount: 9,
  user: {displayName: "Fixture Author", username: "fixture-author"},
  tags: [{name: "hydroelectric"}, {name: "dam"}],
  thumbnails: {images: [
    {url: "https://media.example.test/large.jpg", width: 1600, height: 900},
    {url: "https://media.example.test/medium.jpg", width: 1280, height: 720},
    {url: "https://media.example.test/small.jpg", width: 640, height: 480},
  ]},
  archives: {gltf: {size: 12_000_000}},
  ...overrides,
});

function searchResponse(rows) { return {results: rows, totalCount: rows.length, next: null}; }
function fixtureRequest(records) {
  const calls = [];
  const requestJson = async (url, options = {}) => {
    const parsed = new URL(url);
    calls.push({url: parsed.toString(), options});
    assert.equal(parsed.hostname, "api.sketchfab.com");
    assert.equal(parsed.searchParams.get("downloadable"), "true");
    assert.equal(parsed.searchParams.get("sort_by"), "relevance");
    assert.equal(parsed.searchParams.get("archives_max_face_count"), String(SKETCHFAB_MAX_FACE_COUNT));
    return typeof records === "function" ? records(parsed) : records;
  };
  return {requestJson, calls};
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function zip(entries) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const [name, value] of entries) {
    const fileName = Buffer.from(name), data = Buffer.from(value), compressed = deflateRawSync(data), crc = crc32(data);
    const local = Buffer.alloc(30 + fileName.length);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(compressed.length, 18); local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(fileName.length, 26); fileName.copy(local, 30);
    locals.push(local, compressed);
    const central = Buffer.alloc(46 + fileName.length);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(0x0800, 8); central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc, 16); central.writeUInt32LE(compressed.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(fileName.length, 28); central.writeUInt32LE((0o100644 * 65536) >>> 0, 38); central.writeUInt32LE(offset, 42); fileName.copy(central, 46);
    centrals.push(central);
    offset += local.length + compressed.length;
  }
  const centralBytes = Buffer.concat(centrals), localBytes = Buffer.concat(locals), eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBytes.length, 12); eocd.writeUInt32LE(localBytes.length, 16);
  return Buffer.concat([localBytes, centralBytes, eocd]);
}

function glbV2() {
  const json = Buffer.from(JSON.stringify({asset: {version: "2.0", generator: "W756 fixture"}}));
  const paddedLength = Math.ceil(json.length / 4) * 4, chunk = Buffer.alloc(paddedLength, 0x20);
  json.copy(chunk);
  const bytes = Buffer.alloc(20 + chunk.length);
  bytes.write("glTF", 0, "ascii"); bytes.writeUInt32LE(2, 4); bytes.writeUInt32LE(bytes.length, 8); bytes.writeUInt32LE(chunk.length, 12); bytes.writeUInt32LE(0x4e4f534a, 16); chunk.copy(bytes, 20);
  return bytes;
}

const contract = loadProviderContract(ROOT, "sketchfab");
assert.deepEqual(validateProviderContract(contract), {ok: true, errors: []});
assert.deepEqual(buildSketchfabQueryProfile({entity: "Hoover", requirement: {name: "Hoover Dam bridge and turbine"}}), {entity: "Hoover", classTerms: ["dam", "turbine", "bridge"], query: "Hoover dam turbine bridge"});

const wrongRights = [
  model({uid: "not-downloadable", isDownloadable: false}),
  model({uid: "non-commercial", license: "cc-by-nc"}),
  model({uid: "no-derivatives", license: "cc-by-nd"}),
  model({uid: "editorial", license: "ed"}),
  model({uid: "too-large", archives: {gltf: {size: SKETCHFAB_MAX_ARCHIVE_BYTES + 1}}}),
  model({uid: "too-many-faces", faceCount: SKETCHFAB_MAX_FACE_COUNT + 1}),
];
const lowRelevance = model({uid: "less-relevant", name: "Dam scenery", description: "A model near a river.", tags: [], likeCount: 800});
const {requestJson: recordedSearch, calls} = fixtureRequest(searchResponse([lowRelevance, ...wrongRights, model()]));
const found = await searchSketchfabModels("Hoover Dam", {root: ROOT, env: testEnv, requestJson: recordedSearch, requirement: {visualPlan: {subject: "Hoover Dam turbine"}}, licenseFilters: ["cc0", "by", "by-sa"]});
assert.equal(calls.length, 3);
assert.deepEqual(calls.map(row=>new URL(row.url).searchParams.get("license")),["cc0","by","by-sa"]);
assert.equal(found.candidates[0].uid, "model-uid-00000001", "relevance sorts ahead of likes");
assert.deepEqual(found.candidates[0].previewFrames, ["https://media.example.test/medium.jpg", "https://media.example.test/small.jpg"]);
assert.equal(found.candidates[0].rightsStatus, "KNOWN");
assert.equal(found.candidates[0].rights.evidenceUri, found.candidates[0].modelUrl);
assert.equal(found.candidates[0].requiredAttribution, "Hoover Dam turbine detail by Fixture Author, licensed CC BY 4.0, via Sketchfab");
assert.equal(found.candidates[0].faceCount, 100000);
assert.equal(found.candidates[0].vertexCount, 52000);
assert.equal(found.candidates[0].archiveSizeBytes, 12_000_000);
assert.match(found.rejected.find(row => row.uid === "non-commercial").reason, /non-commercial/);
assert.match(found.rejected.find(row => row.uid === "no-derivatives").reason, /no-derivatives/);
assert.match(found.rejected.find(row => row.uid === "editorial").reason, /editorial/);
assert.match(found.rejected.find(row => row.uid === "too-large").reason, /150 MB/);
assert.match(found.rejected.find(row => row.uid === "too-many-faces").reason, /2,000,000/);
assert.match(found.rejected.find(row => row.uid === "not-downloadable").reason, /not downloadable/);
assert.equal(found.rejected.find(row => row.uid === "not-downloadable").code,"NON_DOWNLOADABLE");
assert.equal(found.rejected.find(row => row.uid === "non-commercial").code,"RIGHTS_UNAVAILABLE");
await assert.rejects(searchSketchfabModels("Hoover Dam", {root: ROOT, env: testEnv, requestJson: recordedSearch, licenseFilters: ["st"]}), error => error.code === "SCHEMA_MISMATCH");

const apiError = status => Object.assign(new Error("recorded provider response"), {status, retryAfterMs: status === 429 ? 5000 : undefined});
await assert.rejects(searchSketchfabModels("Hoover Dam", {root: ROOT, env: testEnv, requestJson: async () => { throw apiError(401); }, licenseFilters: ["cc0","by","by-sa"]}), error => error.code === "AUTH_UNAVAILABLE");
await assert.rejects(searchSketchfabModels("Hoover Dam", {root: ROOT, env: testEnv, requestJson: async () => { throw apiError(403); }, licenseFilters: ["cc0","by","by-sa"]}), error => error.code === "AUTH_UNAVAILABLE");
await assert.rejects(searchSketchfabModels("Hoover Dam", {root: ROOT, env: testEnv, requestJson: async () => { throw apiError(429); }, licenseFilters: ["cc0","by","by-sa"]}), error => error.code === "RATE_LIMIT" && error.retryAfterMs === 5000);

const endpointModel = {...found.candidates[0], providerId: "sketchfab", provider: "sketchfab"};

fs.mkdirSync(path.join(ROOT, "build", "tmp"), {recursive: true});
const fixtureBase = fs.mkdtempSync(path.join(ROOT, "build", "tmp", "w756-sketchfab-test-"));
try {
  const glb = glbV2(), glbZip = zip([["scene.glb", glb], ["unused.txt", "not extracted"]]);
  const glbCandidate = {...endpointModel, uid: "glb-model-0001", providerItemId: "glb-model-0001"};
  const glbResult = await downloadSketchfabModel({
    candidate: glbCandidate, root: ROOT, destinationDir: path.relative(ROOT, path.join(fixtureBase, "glb-model")), env: testEnv,
    requestJson: async (url, options) => { assert.match(url, /\/models\/glb-model-0001\/download$/); assert.equal(options.headers.authorization, `Token ${testEnv.SKETCHFAB_API_TOKEN}`); return {gltf: {url: "https://sketchfab-prod-media.s3.amazonaws.com/archives/temporary-glb.zip", size: glbZip.length}}; },
    fetchArchiveImpl: async url => { assert.match(url, /temporary-glb\.zip/); return glbZip; },
  });
  assert.equal(glbResult.modelFormat, "glb");
  assert.equal(fs.readFileSync(glbResult.modelFile).toString("ascii", 0, 4), "glTF");
  assert.equal(glbResult.contentHash, crypto.createHash("sha256").update("scene.glb\0").update(crypto.createHash("sha256").update(glb).digest("hex")).update("\n").digest("hex"));
  assert.ok(!JSON.stringify(glbResult).includes("temporary-glb.zip"), "temporary archive URLs are never returned");
  assert.deepEqual(glbResult.extractedFiles, ["scene.glb"]);

  const gltf = Buffer.from(JSON.stringify({asset: {version: "2.0"}, buffers: [{uri: "scene.bin"}], images: [{uri: "textures/albedo.png"}]}));
  const gltfZip = zip([["scene.gltf", gltf], ["scene.bin", Buffer.from([1, 2, 3])], ["textures/albedo.png", Buffer.from([4, 5, 6])], ["unused.txt", "unused"]]);
  const gltfResult = await downloadSketchfabModel({
    candidate: {...endpointModel, uid: "gltf-model-0001", providerItemId: "gltf-model-0001"}, root: ROOT,
    destinationDir: path.relative(ROOT, path.join(fixtureBase, "gltf-model")), env: testEnv,
    requestJson: async () => ({gltf: {url: "https://sketchfab-prod-media.s3.amazonaws.com/archives/temporary-gltf.zip", size: gltfZip.length}}),
    fetchArchiveImpl: async () => gltfZip,
  });
  assert.equal(gltfResult.modelFormat, "gltf");
  assert.ok(fs.existsSync(path.join(path.dirname(gltfResult.modelFile), "scene.bin")));
  assert.ok(fs.existsSync(path.join(path.dirname(gltfResult.modelFile), "textures", "albedo.png")));
  assert.ok(!fs.existsSync(path.join(path.dirname(gltfResult.modelFile), "unused.txt")));
  assert.equal(gltfResult.extractedFiles.length, 3);
  await assert.rejects(downloadSketchfabModel({candidate: {...endpointModel, rights: {...endpointModel.rights, status: "UNKNOWN"}}, root: ROOT, destinationDir: path.relative(ROOT, path.join(fixtureBase, "refused")), env: testEnv, requestJson: async () => assert.fail("rights must block transfer before requesting download info")}), error => error.code === "RIGHTS_UNAVAILABLE");
  await assert.rejects(downloadSketchfabModel({candidate: {...endpointModel, faceCount: SKETCHFAB_MAX_FACE_COUNT + 1}, root: ROOT, destinationDir: path.relative(ROOT, path.join(fixtureBase, "oversize-faces")), env: testEnv, requestJson: async () => assert.fail("face count must block transfer before requesting download info")}), error => error.code === "TECHNICAL_REJECT");
} finally {
  assert.ok(path.resolve(fixtureBase).startsWith(`${path.resolve(ROOT, "build", "tmp")}${path.sep}`), "fixture cleanup must stay under build/tmp");
  fs.rmSync(fixtureBase, {recursive: true, force: true});
}

let pageCalls = 0;
const providerPage = await searchProvider("sketchfab", "Hoover Dam", {
  root: ROOT, env: testEnv, mediaType: "model3d", queryKind: "keyword", item: {name: "Hoover Dam turbine", mediaType: "model3d"},
  requestJson: async url => { pageCalls++; const parsed = new URL(url); assert.ok(["cc0", "by", "by-sa"].includes(parsed.searchParams.get("license"))); assert.equal(parsed.searchParams.get("downloadable"),"true"); return searchResponse([model()]); },
});
assert.equal(pageCalls, 3, "production search checks every allowed Creative Commons license filter");
assert.equal(providerPage.candidates.length, 1);
assert.equal(providerPage.candidates[0].candidateV2.mediaType, "model3d");
assert.equal(providerPage.candidates[0].candidateV2.rights.status, "KNOWN");
assert.equal(providerPage.candidates[0].candidateV2.rights.evidenceUri, endpointModel.modelUrl);
assert.deepEqual(providerPage.candidates[0].candidateV2.transferRecipe.providerMetadata.previewFrames, endpointModel.previewFrames);
assert.deepEqual(Object.fromEntries(providerPage.queryVariant.filters.map(row=>{let value=row.value;try{value=JSON.parse(value);}catch{}return[row.name,value];})),{
  downloadable:true,license:["cc0","by","by-sa"],maxArchiveSize:SKETCHFAB_MAX_ARCHIVE_BYTES,maxFaceCount:SKETCHFAB_MAX_FACE_COUNT,mediaType:"model3d",
},"P04 query identity binds downloadable, CC-license, face, archive, and media-type filters");
assert.equal(providerPage.candidates[0].faceCount, endpointModel.faceCount);
assert.equal(providerPage.candidates[0].vertexCount, endpointModel.vertexCount);
assert.match(providerPage.candidates[0].requiredAttribution, /licensed CC BY 4\.0, via Sketchfab/);

const transferRoot=fs.mkdtempSync(path.join(ROOT,"build","tmp","w756-sketchfab-materializer-"));
try {
  const fixtureGlb=glbV2(),fixtureArchive=zip([["scene.glb",fixtureGlb]]),candidate=providerPage.candidates[0].candidateV2;
  let registeredMaterialization=null;
  const transfer=await materializePProviderTransfer({
    context:{root:ROOT,contract,qualification:{providerId:"sketchfab",status:"QUALIFIED",contractHash:contractHash(contract)}},
    candidate,purpose:"fixture",destination:path.relative(ROOT,path.join(transferRoot,"selected.glb")),limits:{maxBytes:SKETCHFAB_MAX_ARCHIVE_BYTES,maxDurationMs:30_000},
    services:{materializeTyped:async args=>{
      registeredMaterialization=await materializeSketchfabTypedModel({root:ROOT,...args,env:testEnv,
        requestJson:async()=>({gltf:{url:"https://sketchfab-prod-media.s3.amazonaws.com/archives/typed-transfer.zip",size:fixtureArchive.length}}),
        fetchArchiveImpl:async()=>fixtureArchive,
      });
      return registeredMaterialization;
    }},
  });
  assert.equal(registeredMaterialization.itemId,candidate.providerItemId);
  assert.equal(registeredMaterialization.modelFormat,"glb");
  assert.equal(registeredMaterialization.sidecarsVerified,true);
  assert.equal(registeredMaterialization.rightsVerified,true);
  assert.equal(registeredMaterialization.credit.license,"cc-by");
  assert.equal(registeredMaterialization.credit.author,"Fixture Author");
  assert.equal(registeredMaterialization.credit.sourceUrl,candidate.rights.evidenceUri);
  assert.equal(transfer.destination,registeredMaterialization.modelFile);
  assert.equal(transfer.receipt.materializedHash,crypto.createHash("sha256").update(fixtureGlb).digest("hex"));
  assert.equal(transfer.receipt.recipe.providerMetadata.rightsMetadata.evidenceUri,candidate.rights.evidenceUri);
  assert.match(transfer.receipt.recipe.providerMetadata.rightsMetadata.statement,/Fixture Author/);
  assert.equal(providerAdapterFingerprint("sketchfab"),candidate.transferRecipe.adapterHash);
} finally {
  assert.ok(path.resolve(transferRoot).startsWith(`${path.resolve(ROOT,"build","tmp")}${path.sep}`));
  fs.rmSync(transferRoot,{recursive:true,force:true});
}

const probeArchive=zip([["probe.glb",glbV2()]]),probeCalls=[];
const originalFetch=globalThis.fetch;
globalThis.fetch=async(url,options={})=>{
  const parsed=new URL(url);probeCalls.push({url:parsed.toString(),options});
  if(parsed.hostname==="api.sketchfab.com"&&parsed.pathname==="/v3/search")return new Response(JSON.stringify(searchResponse([model()])),{status:200,headers:{"content-type":"application/json"}});
  if(parsed.hostname==="api.sketchfab.com"&&parsed.pathname.endsWith("/download"))return new Response(JSON.stringify({gltf:{url:"https://sketchfab-prod-media.s3.amazonaws.com/archives/probe.zip",size:probeArchive.length}}),{status:200,headers:{"content-type":"application/json"}});
  if(parsed.hostname==="sketchfab-prod-media.s3.amazonaws.com")return new Response(probeArchive,{status:200,headers:{"content-type":"application/zip","content-length":String(probeArchive.length)}});
  throw new Error("offline Sketchfab probe fixture received an unexpected URL");
};
let probe;
try { probe=await runLiveProbe({providerId:"sketchfab",contract,env:testEnv}); }
finally { globalThis.fetch=originalFetch; }
assert.equal(probe.verdict,"PASS",JSON.stringify(probe.error));
assert.equal(probeCalls.length,8,"qualification is limited to six license-filtered searches, one download-info request, and one archive fetch");
assert.ok(probeCalls.slice(0,6).every(row=>row.options.headers.authorization===`Token ${testEnv.SKETCHFAB_API_TOKEN}`));
assert.ok(probeCalls[6].options.headers.authorization===`Token ${testEnv.SKETCHFAB_API_TOKEN}`);
assert.equal(probeCalls[7].options.headers.authorization,undefined,"the temporary S3 archive URL is fetched without forwarding the API token");
assert.ok(probe.rightsEvidencePaths.some(value=>value.endsWith(".rights")));
assert.ok(probe.technicalEvidencePaths.some(value=>value.endsWith(".downloadProof.archiveBytes")));
assert.equal(probe.declaredLimits.pageSize,10);

console.log("test_w756_sketchfab_media: PASS");
