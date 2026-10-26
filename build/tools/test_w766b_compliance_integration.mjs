import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
import {buildMonetizationReadinessReport, segmentsFromAllocation, segmentsFromGraph} from "./lib/platform_compliance.mjs";
import {advertiserFriendlyOpeningSampleTimes, buildAdvertiserFriendlyReview, validateAdvertiserFriendlyReview} from "./lib/final_watchthrough.mjs";
import {normalizePolicyPage} from "./youtube_policy_watch.mjs";
import {runDaily} from "./maintenance_daily.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const writeJson = (root, relative, value) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
  return file;
};

const archive = {candidateId: "archive-1", mediaType: "video", providerId: "archive", sourceItemKey: "archive-source", uploaderKey: "archive-uploader"};
const boundSources = {caption: "claim-source-1"};
const allocation = {beats: [
  {beatId: "catalog-beat", wordStartMs: 0, wordEndMs: 1000, candidateId: archive.candidateId, treatmentId: "catalog:annotation", contentKind: "catalog-overlay",
    parameterOptions: [{name: "caption", value: "A source-bound label"}, {name: "catalogSlotBindingSources", value: boundSources}]},
  {beatId: "decorative-transition", wordStartMs: 1000, wordEndMs: 2000, candidateId: archive.candidateId, treatmentId: "decorative-transition", contentKind: "transition", parameterOptions: []},
]};
const allocationSegments = segmentsFromAllocation({allocation, candidates: [archive], registry: {treatments: [{id: "catalog:annotation", category: "catalog-overlay"}, {id: "decorative-transition", category: "transition"}]}});
assert.equal(allocationSegments[0].hasOriginalElement, true, "P07 counts the selected catalog annotation only when its selected slot has a bound source ID");
assert.equal(allocationSegments[1].hasOriginalElement, false, "an unbound decorative transition does not count as an original element");
const overlaySegments = segmentsFromAllocation({allocation: {beats: []}, candidates: [archive], registry: {treatments: [{id: "media-only-overlay", category: "catalog-overlay"}, {id: "claim-bound-overlay", category: "catalog-overlay"}]},
  overlays: {overlays: [
    {optionId: "media-only-overlay", beatId: "media-only", selectedCandidateId: archive.candidateId, treatmentId: "media-only-overlay", contentKind: "catalog-overlay", wordStartMs: 0, wordEndMs: 1000, sourceRef: "checked-media-source"},
    {optionId: "claim-bound-overlay", beatId: "claim-bound", selectedCandidateId: archive.candidateId, treatmentId: "claim-bound-overlay", contentKind: "catalog-overlay", wordStartMs: 1000, wordEndMs: 2000, claimRef: "claim-source-2"},
  ]}});
assert.equal(overlaySegments[0].hasOriginalElement, false, "checked media lineage alone does not turn a decorative overlay into an original element");
assert.equal(overlaySegments[1].hasOriginalElement, true, "a claim-bound overlay contributes its own source-backed original element");

const graphSegments = segmentsFromGraph({graph: {nodes: [
  {nodeId: "catalog-node", kind: "visual", assetId: "catalog-asset", contentKind: "catalog-overlay", startSec: 0, endSec: 1,
    treatmentParameters: {complianceEvidence: {catalogSlotBindings: {caption: "A source-bound label"}, catalogSlotBindingSources: boundSources}}},
  {nodeId: "transition-node", kind: "visual", assetId: "transition-asset", contentKind: "transition", startSec: 1, endSec: 2, treatmentParameters: {complianceEvidence: {sourceRef: "checked-media-source"}}},
  {nodeId: "claim-node", kind: "visual", assetId: "transition-asset", contentKind: "catalog-overlay", startSec: 2, endSec: 3, treatmentParameters: {complianceEvidence: {claimRef: "claim-source-2"}}},
]}, manifest: {assets: [
  {assetId: "catalog-asset", candidateId: archive.candidateId, mediaType: "video", providerId: "archive"},
  {assetId: "transition-asset", candidateId: archive.candidateId, mediaType: "video", providerId: "archive"},
]}});
assert.equal(graphSegments[0].hasOriginalElement, true, "P10 keeps the checked slot sources inside the graph node's treatment parameters");
assert.equal(graphSegments[1].hasOriginalElement, false, "P10 media lineage alone does not count as bound overlay content");
assert.equal(graphSegments[2].hasOriginalElement, true, "P10 preserves source-backed claim refs for overlays");

const timing = advertiserFriendlyOpeningSampleTimes(2500);
assert.deepEqual(timing, {startMs: 0, endMs: 2500, times: [0, 1, 2]}, "opening frames cover the full opening at one frame per second");
const finalSha256 = "a".repeat(64), openingFrames = [{timestampSeconds: 0, sha256: "b".repeat(64)}, {timestampSeconds: 1, sha256: "c".repeat(64)}, {timestampSeconds: 2, sha256: "f".repeat(64)}];
const advertiserFriendlyReview = buildAdvertiserFriendlyReview({finalSha256, runtimeMs: 2500, producerRunId: "p12-producer", reviewerRunId: "p12-independent-reviewer", openingFrames,
  openingAudioSha256: "d".repeat(64), wholeVideoSampleCount: 3, sampleReviews: ["beat-a", "beat-b", "beat-c"].map(beatId => ({beatId,
    categories: {graphicImagery: "none", sensitiveEvents: "none", shockingContent: "none", profanity: "none"}, findings: []}))});
const validation = validateAdvertiserFriendlyReview(advertiserFriendlyReview, {finalSha256, runtimeMs: 2500, producerRunId: "p12-producer", reviewerRunId: "p12-independent-reviewer",
  openingFrames, openingAudioSha256: advertiserFriendlyReview.openingAudioSha256, wholeVideoSampleCount: 3, beatIds: ["beat-a"]});
assert.equal(validation.ok, true, validation.errors.join("; "));

const policy = JSON.parse(fs.readFileSync(path.join(ROOT, "build/config/platform_compliance_policy.json"), "utf8"));
const readiness = buildMonetizationReadinessReport({runtimeMs: 2500, finalSha256, policy: policy.defaults,
  segments: [{startMs: 0, endMs: 2500, origin: "original", contentKind: "catalog-overlay", hasOriginalElement: true}],
  originality: {violations: [], metrics: {originalElementShare: 1, originalElementDurationMs: 2500}},
  templating: {violations: [], metrics: {priorEpisodeCount: 0, treatmentSequenceJaccard: 0, titleTokenJaccard: 0, scriptNgramOverlap: 0}},
  synthetic: {containsSyntheticMedia: false, reasons: [], descriptionLines: []}, packaging: {violations: []},
  alignment: {words: [{text: "Opening words", startMs: 0, endMs: 2500}], audio: {durationMs: 2500}},
  titleVariants: [{text: "A safe title"}], thumbnailTexts: ["A safe thumbnail"], advertiserFriendlyReview, policySourceSnapshots: [], policySources: [], now: new Date("2026-10-26T12:00:00Z")});
assert.equal(readiness.sections.find(row => row.id === "advertiser-friendly").status, "PASS", "P12 advertiser-friendly evidence is accepted by monetization readiness");

const graphicFinding = {...advertiserFriendlyReview, status: "FAIL", graphicImagery: "finding", findings: [{category: "graphicImagery", timestampSeconds: 1.25, beatId: "beat-a", detail: "Graphic injury imagery is visible in this frame."}]};
const graphicValidation = validateAdvertiserFriendlyReview(graphicFinding, {finalSha256, runtimeMs: 2500, producerRunId: "p12-producer", reviewerRunId: "p12-independent-reviewer",
  openingFrames, openingAudioSha256: advertiserFriendlyReview.openingAudioSha256, wholeVideoSampleCount: 3, beatIds: ["beat-a"]});
assert.equal(graphicValidation.ok, false);
assert.equal(graphicValidation.defect.timestamp, 1.25, "a graphic finding carries its exact timestamp into the P12 targeted-repair defect");
assert.equal(graphicValidation.defect.beatId, "beat-a");
const staleValidation = validateAdvertiserFriendlyReview(advertiserFriendlyReview, {finalSha256: "e".repeat(64), runtimeMs: 2500, producerRunId: "p12-producer", reviewerRunId: "p12-independent-reviewer",
  openingFrames, openingAudioSha256: advertiserFriendlyReview.openingAudioSha256, wholeVideoSampleCount: 3, beatIds: ["beat-a"]});
assert.equal(staleValidation.ok, false);
assert.ok(staleValidation.errors.some(error => /current final hash/.test(error)), "a stale final hash is refused");

const maintenanceRoot = makeTestTempDir("w766b-maintenance-policy-");
try {
  const url = "https://policy.example/youtube-monetization";
  const previous = normalizePolicyPage("<main><p>Original YouTube monetization requirements.</p></main>");
  const changedPage = "<main><p>Revised YouTube monetization requirements.</p></main>";
  writeJson(maintenanceRoot, "build/config/platform_compliance_policy.json", {schemaVersion: "PlatformCompliancePolicyV1", sources: [{url}]});
  writeJson(maintenanceRoot, "build/config/youtube_policy_snapshots.json", {schemaVersion: 1, sources: [{url, snapshotDate: "2026-10-19", sha256: `sha256:${hash(previous)}`, normalizedText: previous}]});
  const maintenance = await runDaily({root: maintenanceRoot, now: new Date("2026-10-26T12:00:00Z"), onlineCheck: async () => false, youtubePolicyFixturePages: {[url]: changedPage}});
  assert.equal(maintenance.youtubePolicyWatch.status, "CHANGE_DETECTED", "offline fixture mode still runs the daily policy watch");
  const snapshot = JSON.parse(fs.readFileSync(path.join(maintenanceRoot, "build/runtime/maintenance/youtube_policy_snapshots.json"), "utf8"));
  assert.equal(snapshot.sources[0].sha256, `sha256:${hash(normalizePolicyPage(changedPage))}`, "the maintenance step writes the normalized page's content hash");
  const orders = JSON.parse(fs.readFileSync(path.join(maintenanceRoot, "build/runtime/maintenance/youtube_policy_orders.json"), "utf8"));
  assert.equal(orders.orders.length, 1);
  assert.equal(orders.orders[0].type, "youtube-policy-change-review");
  assert.equal(orders.orders[0].status, "OPEN");
} finally { removeTempDirSafe(maintenanceRoot); }

console.log("test_w766b_compliance_integration: PASS");
