import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
import {writePackagingFixture} from "./lib/test_packaging_fixture.mjs";
import {buildYouTubeMetadata} from "./lib/youtube_packaging.mjs";
import {assessPackaging, assessTemplating, complianceReceipt, episodeSignature, loadPlatformCompliance} from "./lib/platform_compliance.mjs";
import {appendEpisodeSignature, readEpisodeSignatures} from "./lib/episode_signatures.mjs";
import {validateP12} from "./lib/p_stage_gates.mjs";

const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const write = (root, relative, value) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`);
  return file;
};
const repoRoot = process.cwd();

test("metadata carries locked synthetic disclosure and audience settings", () => {
  const root = makeTestTempDir("w688d-metadata-");
  try {
    const fixture = writePackagingFixture({root, episode: "EP901", finalSha256: hash("final")});
    const patterns = JSON.parse(fs.readFileSync(path.join(root, fixture.patternsPath), "utf8"));
    const draft = JSON.parse(fs.readFileSync(path.join(root, "videos/EP901/youtube_metadata.json"), "utf8"));
    const disclosureLines = ["Narration is an AI-generated voice reading our original script.", "Some scenes are AI-generated reconstructions and are labelled on screen."];
    const metadata = buildYouTubeMetadata({episode: "EP901", finalSha256: hash("final"), draft: {...draft, packagingPatterns: patterns}, locale: "en-GB",
      chapters: {chapters: [{timestamp: "0:00", title: "The bridge"}]}, thumbnailManifest: {packagingPatterns: fixture.patternBinding, thumbnails: fixture.thumbnails},
      compliance: {policy: {audience: {madeForKids: false}}, synthetic: {containsSyntheticMedia: true, descriptionLines: disclosureLines}}});
    assert.equal(metadata.status.containsSyntheticMedia, true);
    assert.equal(metadata.status.selfDeclaredMadeForKids, false);
    assert.ok(metadata.description.includes("Disclosure\n"));
    for (const line of disclosureLines) assert.ok(metadata.description.includes(line));
    assert.ok(metadata.description.indexOf("Disclosure") < metadata.description.indexOf("Sources & credits"));
    assert.throws(() => buildYouTubeMetadata({episode: "EP901", draft, chapters: {chapters: []}, thumbnailManifest: {thumbnails: []}}), error => error.code === "PLATFORM_COMPLIANCE_MISSING");
  } finally { removeTempDirSafe(root); }
});

test("forbidden title terms and thumbnail sources outside the cut fail packaging", () => {
  const {policy} = loadPlatformCompliance({root: repoRoot, profile: {channel_id: "titanic-works"}});
  const result = assessPackaging({title: "The gore behind the bridge", description: "An engineering account of a bridge mechanism.", tags: ["engineering"],
    thumbnailTexts: ["Bridge at risk"], thumbnailSourceHashes: ["thumbnail-source"], cutAssetHashes: ["cut-source"], policy});
  assert.ok(result.violations.some(row => row.rule === "titleThumbnailForbiddenTerms"));
  assert.ok(result.violations.some(row => row.rule === "thumbnailSourceMustAppearInCut"));
});

test("templating rejects a stored match and accepts a distinct signature; P13 append is idempotent", () => {
  const root = makeTestTempDir("w688d-signatures-");
  try {
    const {policy} = loadPlatformCompliance({root: repoRoot, profile: {channel_id: "titanic-works"}});
    const prior = episodeSignature({treatmentSequence: ["map", "annotation", "data", "model3d"], title: "Bridge engineering revealed",
      scriptText: "Engineers changed the bridge system after the river rose above the old gate.", thumbnailTexts: ["Bridge at risk"], policy});
    assert.equal(appendEpisodeSignature({root, channelId: "fixture-channel", episodeId: "EP901", runId: "run-prior", signature: prior}), 1);
    const previousRows = readEpisodeSignatures({root, channelId: "fixture-channel", limit: policy.templating.compareLastEpisodes});
    const repeated = assessTemplating({signature: prior, priorSignatures: previousRows.map(row => row.signature), policy});
    assert.ok(repeated.violations.length > 0);
    const distinct = episodeSignature({treatmentSequence: ["ledger", "portrait", "satellite", "timeline"], title: "Why the northern spillway endured",
      scriptText: "A different reservoir formed during winter, and later crews rebuilt its outlet using stone gates.", thumbnailTexts: ["Northern reservoir"], policy});
    assert.deepEqual(assessTemplating({signature: distinct, priorSignatures: previousRows.map(row => row.signature), policy}).violations, []);
    assert.equal(appendEpisodeSignature({root, channelId: "fixture-channel", episodeId: "EP902", runId: "run-current", signature: distinct}), 1);
    assert.equal(appendEpisodeSignature({root, channelId: "fixture-channel", episodeId: "EP902", runId: "run-current", signature: distinct}), 0);
    assert.equal(readEpisodeSignatures({root, channelId: "fixture-channel", limit: 20}).filter(row => row.episodeId === "EP902" && row.runId === "run-current").length, 1);
  } finally { removeTempDirSafe(root); }
});

test("P12 requires a valid passing compliance receipt", async () => {
  const root = makeTestTempDir("w688d-p12-gate-");
  try {
    for (const relative of ["build/config/platform_compliance_policy.json", "build/config/platform_compliance_locks.json"]) {
      const source = path.join(repoRoot, relative), destination = path.join(root, relative);
      fs.mkdirSync(path.dirname(destination), {recursive: true});
      fs.copyFileSync(source, destination);
    }
    const episode = "EP903", runId = "run-compliance-fixture", policyRelative = "build/config/platform_compliance_policy.json";
    const context = {root, episode, runId, stageRunId: "p12-fixture", profile: {channel_id: "titanic-works"},
      runConfig: {inputHashes: {[policyRelative]: `sha256:${hash(fs.readFileSync(path.join(root, policyRelative)))}`}}};
    const missing = await validateP12({context, outputs: [], phase: "post"});
    assert.ok(missing.errors.includes("PLATFORM_COMPLIANCE_RECEIPT_MISSING"));
    const loaded = loadPlatformCompliance({root, profile: context.profile});
    const receipt = complianceReceipt({episodeId: episode, runId, policyHash: loaded.policyHash, policy: loaded.policy,
      packaging: {violations: [{rule: "titleThumbnailForbiddenTerms", actual: "gore", limit: "absent", atMs: null}]}});
    write(root, `videos/${episode}/delivery/platform_compliance_receipt.json`, receipt);
    const failed = await validateP12({context, outputs: [], phase: "post"});
    assert.ok(failed.errors.includes("PLATFORM_COMPLIANCE_VIOLATION titleThumbnailForbiddenTerms"));
  } finally { removeTempDirSafe(root); }
});

test("thumbnail reference from P08 counts as in the cut after P10 enhancement re-binds its bytes", async () => {
  const {p12CutAssetHashes} = await import("./lib/p12_delivery_supplier.mjs");
  const original = hash("p08-selected"), enhanced = hash("p10-enhanced"), other = hash("unused");
  const renderGraph = {nodes: [{nodeId: "n1", kind: "visual", assetId: "asset-1"}]};
  const renderAssets = {assets: [{assetId: "asset-1", candidateId: "cand-1", sourceHash: enhanced}]};
  const selectedAssets = {assets: [{assetId: "asset-1", candidateId: "cand-1", sourceHash: original}, {assetId: "asset-2", candidateId: "cand-2", sourceHash: other}]};
  const cut = p12CutAssetHashes({renderGraph, renderAssets, selectedAssets});
  assert.deepEqual(cut, [enhanced, original]);
  const packagingPolicy = {packaging: {thumbnailSourceMustAppearInCut: true}, sensitive: {titleThumbnailForbiddenTerms: []}};
  assert.deepEqual(assessPackaging({title: "Fixture", thumbnailSourceHashes: [original], cutAssetHashes: cut, policy: packagingPolicy}).violations, []);
  assert.ok(assessPackaging({title: "Fixture", thumbnailSourceHashes: [other], cutAssetHashes: cut, policy: packagingPolicy}).violations
    .some(row => row.rule === "thumbnailSourceMustAppearInCut"), "a selected asset the graph never uses is not in the cut");
});
