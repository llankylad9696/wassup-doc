import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
import {
  assessOriginality, buildMonetizationReadinessReport, complianceReceipt, loadComplianceContentClasses, loadPlatformCompliance,
  segmentsFromGraph, syntheticDisclosure,
} from "./lib/platform_compliance.mjs";
import {validate as validateSchema} from "./lib/schema_check.mjs";
import {normalizePolicyPage, runYoutubePolicyWatch} from "./youtube_policy_watch.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const hash = value => `sha256:${crypto.createHash("sha256").update(value).digest("hex")}`;
const writeJson = (root, relative, value) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
  return file;
};

const classIndex = loadComplianceContentClasses({root: ROOT});
const hasClass = kind => classIndex.byName.has(String(kind).trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""));
const emittedKinds = [
  // W755b P04 semantic fill kinds.
  "footage", "still", "designed", "generated",
  // W755b source mediaType / inventory kinds and aliases emitted by P04/P07.
  "video", "open-video", "image", "photo", "open-photo", "document", "archival-image", "archival-still", "map", "diagram", "data", "model3d", "model", "3d", "glb", "gltf",
  // W751/W753/W756 timed catalog and media layers from W766 decision 1.
  "catalog-segment", "catalog-overlay", "kinetic-text", "chart-data", "map", "model3d", "cutout", "audio-reactive", "lower-third", "credit-label", "caption", "ai-reconstruction", "remotion-sidecar", "narration-only-black", "transition",
  // P10 graph audio layers are projected with audio scope for the source breakdown.
  "music", "sfx", "ambience",
];
for (const kind of emittedKinds) assert.ok(hasClass(kind), `content kind ${kind} needs a table row or alias`);
const demandSchema = JSON.parse(fs.readFileSync(path.join(ROOT, "build/schemas/P04DemandSetV1.schema.json"), "utf8"));
const p04FillKinds = Object.keys(demandSchema.properties.requirements.items.properties.counts.properties).filter(kind => kind !== "evidenceCard");
for (const kind of p04FillKinds) assert.ok(hasClass(kind), `P04 must keep table coverage for emitted fill kind ${kind}`);
const catalogIndex = JSON.parse(fs.readFileSync(path.join(ROOT, "build/config/hyperframes_catalog_index.json"), "utf8"));
const catalogEmissions = [...new Set(catalogIndex.items.flatMap(item => [item.type, ...(Array.isArray(item.category) ? item.category : [item.category])]).filter(Boolean))];
for (const kind of catalogEmissions) assert.ok(hasClass(kind), `catalog selection kind/category ${kind} needs a table row or alias`);
const fillRungContentKind = {"real-footage": "footage", "reviewed-still": "still", "catalog-treatment": "catalog-segment", "generated-illustration": "generated-illustration"};
assert.deepEqual(Object.keys(fillRungContentKind), ["real-footage", "reviewed-still", "catalog-treatment", "generated-illustration"]);
for (const [rung, kind] of Object.entries(fillRungContentKind)) assert.ok(hasClass(kind), `fill ladder rung ${rung} must map to a table row`);
for (const row of classIndex.table.classes) assert.ok(row.basis.trim(), `${row.kind} row records its source basis`);

const policy = loadPlatformCompliance({root: ROOT, profile: {channelId: "titanic-works"}});
const lockedPolicy = execFileSync("git", ["show", "HEAD:build/config/platform_compliance_policy.json"], {cwd: ROOT, encoding: "utf8"});
const lockedHash = execFileSync("git", ["show", "HEAD:build/config/platform_compliance_locks.json"], {cwd: ROOT, encoding: "utf8"});
assert.equal(fs.readFileSync(path.join(ROOT, "build/config/platform_compliance_policy.json"), "utf8"), lockedPolicy, "the platform policy stays byte-identical to the dispatched HEAD");
assert.equal(fs.readFileSync(path.join(ROOT, "build/config/platform_compliance_locks.json"), "utf8"), lockedHash, "the protected policy lock stays byte-identical to the dispatched HEAD");
assert.equal(policy.policyHash, JSON.parse(lockedHash).locks["titanic-works"].policyHash);

const catalog = segmentsFromGraph({root: ROOT,
  graph: {nodes: [{nodeId: "catalog-node", kind: "visual", assetId: "catalog-asset", contentKind: "catalog-segment", startSec: 0, endSec: 4,
    boundEvidenceSlots: [{slotId: "claim", evidenceRef: "sha256:fixture"}]}]},
  manifest: {assets: [{assetId: "catalog-asset", candidateId: "designed:fixture", kind: "designed", mediaType: "designed", providerId: "designed"}]}});
assert.equal(catalog[0].origin, "original");
assert.equal(catalog[0].hasOriginalElement, true, "a catalog segment with bound evidence counts as original");

const decoratedThirdParty = segmentsFromGraph({root: ROOT,
  graph: {nodes: [
    {nodeId: "base", kind: "visual", assetId: "footage-asset", contentKind: "footage", startSec: 0, endSec: 5},
    {nodeId: "transition", kind: "visual", assetId: "transition-asset", contentKind: "transition", startSec: 0, endSec: 5},
  ]},
  manifest: {assets: [
    {assetId: "footage-asset", candidateId: "commons-1", mediaType: "video", providerId: "wikimedia", providerItemId: "commons-1"},
    {assetId: "transition-asset", candidateId: "transition-1", mediaType: "designed", providerId: "designed"},
  ]}});
assert.equal(decoratedThirdParty[0].origin, "third-party");
assert.equal(decoratedThirdParty[0].hasOriginalElement, false, "a catalog transition does not launder third-party footage");
assert.equal(decoratedThirdParty[1].hasOriginalElement, false);

const overlayUnion = segmentsFromGraph({root: ROOT,
  graph: {nodes: [
    {nodeId: "base", kind: "visual", assetId: "footage-asset", contentKind: "footage", startSec: 0, endSec: 5},
    {nodeId: "overlay", kind: "visual", assetId: "overlay-asset", contentKind: "catalog-overlay", startSec: 1, endSec: 3,
      boundEvidenceSlots: [{slotId: "fact", evidenceRef: "sha256:evidence-1"}]},
  ]},
  manifest: {assets: [
    {assetId: "footage-asset", candidateId: "commons-1", mediaType: "video", providerId: "wikimedia"},
    {assetId: "overlay-asset", candidateId: "overlay-1", mediaType: "designed", providerId: "designed"},
  ]}});
assert.ok(overlayUnion.some(row => row.contentKind === "footage" && row.startMs === 1000 && row.endMs === 3000 && row.hasOriginalElement),
  "bound original overlay marks only its overlapping third-party interval");
const overlayMetrics = assessOriginality({segments: overlayUnion, narration: [{startMs: 0, endMs: 5000}], runtimeMs: 5000, quotedWordShare: 0, policy: policy.policy}).metrics;
assert.equal(overlayMetrics.originalElementDurationMs, 2000, "overlap union counts the covered interval once without extending it");
assert.equal(overlayMetrics.originalElementShare, 0.4);

const unknown = () => segmentsFromGraph({root: ROOT, graph: {nodes: [{kind: "visual", assetId: "asset-1", contentKind: "new-unregistered-layer", startSec: 0, endSec: 2}]},
  manifest: {assets: [{assetId: "asset-1", mediaType: "image", providerId: "wikimedia"}]}});
assert.throws(unknown, error => error.code === "PLATFORM_COMPLIANCE_CONTENT_KIND_UNKNOWN");
const allTimedLayers = segmentsFromGraph({root: ROOT, graph: {nodes: [
  {kind: "visual", assetId: "visual-asset", contentKind: "footage", startSec: 0, endSec: 2},
  {kind: "music", assetId: "audio-asset", startSec: 0, endSec: 2},
]}, manifest: {assets: [
  {assetId: "visual-asset", candidateId: "footage-1", mediaType: "video", providerId: "wikimedia"},
  {assetId: "audio-asset", candidateId: "music-1", kind: "music", mediaType: "audio", providerId: "licensed-music"},
]}});
assert.equal(allTimedLayers.length, 2, "timed graph layers are projected regardless of the node kind");
assert.equal(allTimedLayers[1].projectionScope, "audio");

const generated = segmentsFromGraph({root: ROOT, graph: {nodes: [{kind: "visual", assetId: "generated-asset", contentKind: "generated-illustration", sourceType: "generated-residual", startSec: 0, endSec: 3}]},
  manifest: {assets: [{assetId: "generated-asset", candidateId: "generated-1", kind: "image", mediaType: "image", providerId: "openai", generated: true}]}});
const generatedDisclosure = syntheticDisclosure({segments: generated, policy: policy.policy});
assert.equal(generatedDisclosure.containsSyntheticMedia, true);
assert.ok(generatedDisclosure.reasons.includes("generated-illustration"));
assert.ok(generatedDisclosure.descriptionLines.some(line => /AI-generated illustrations/i.test(line)));

const watchRoot = makeTestTempDir("w766-youtube-policy-watch-");
try {
  const url = "https://policy.example/monetization";
  const before = normalizePolicyPage("<main><p>Original monetization policy.</p></main>");
  writeJson(watchRoot, "build/config/platform_compliance_policy.json", {schemaVersion: "PlatformCompliancePolicyV1", sources: [{url}]});
  writeJson(watchRoot, "build/config/youtube_policy_snapshots.json", {schemaVersion: 1, sources: [{url, snapshotDate: "2026-10-19", sha256: hash(before), normalizedText: before}]});
  const watch = await runYoutubePolicyWatch({root: watchRoot, now: new Date("2026-10-26T12:00:00Z"), fixturePages: {[url]: "<main><p>Revised monetization policy.</p></main>"}});
  assert.equal(watch.status, "CHANGE_DETECTED");
  assert.equal(watch.changedSourceCount, 1);
  const snapshots = JSON.parse(fs.readFileSync(path.join(watchRoot, "build/runtime/maintenance/youtube_policy_snapshots.json"), "utf8"));
  assert.equal(snapshots.sources[0].status, "changed");
  const order = JSON.parse(fs.readFileSync(path.join(watchRoot, "build/runtime/maintenance/youtube_policy_orders.json"), "utf8"));
  assert.equal(order.orders.length, 1);
  assert.equal(order.orders[0].type, "youtube-policy-change-review");
  assert.ok(order.orders[0].changes[0].diff.removed.includes("Original monetization policy."));
  assert.ok(order.orders[0].changes[0].diff.added.includes("Revised monetization policy."));
  // 2026-10-27 live false positives: a per-request numeric token line and a per-request locale. Neither is a policy change.
  assert.equal(normalizePolicyPage("<main><p>Policy text.</p><div>6263531690988025489</div></main>"),
    normalizePolicyPage("<main><p>Policy text.</p><div>3532729786902572434</div></main>"), "a bare per-request number is not policy text");
  assert.ok(normalizePolicyPage("<p>Videos must be 12 minutes; see section 2024.</p>").includes("2024"), "numbers inside sentences are kept");
  const seenHeaders = [];
  const tokenRoot = makeTestTempDir("w766-youtube-policy-token-");
  try {
    const page = "<main><p>Stable policy.</p></main>";
    writeJson(tokenRoot, "build/config/platform_compliance_policy.json", {schemaVersion: "PlatformCompliancePolicyV1", sources: [{url}]});
    writeJson(tokenRoot, "build/config/youtube_policy_snapshots.json", {schemaVersion: 1, sources: [{url, snapshotDate: "2026-10-26", sha256: hash(normalizePolicyPage(`${page}<div>111111111111111111</div>`)), normalizedText: normalizePolicyPage(`${page}<div>111111111111111111</div>`)}]});
    const fetchImpl = async (_url, init) => { seenHeaders.push(init?.headers || {}); return {ok: true, status: 200, text: async () => `${page}<div>222222222222222222</div>`}; };
    const stable = await runYoutubePolicyWatch({root: tokenRoot, now: new Date("2026-10-27T01:00:00Z"), fetchImpl});
    assert.equal(stable.changedSourceCount, 0, "a token-only difference is no change");
    assert.match(String(seenHeaders[0]["accept-language"] || ""), /^en/, "policy pages are fetched in English");
  } finally { removeTestTempDir(tokenRoot); }
} finally { removeTestTempDir(watchRoot); }

function removeTestTempDir(root) { removeTempDirSafe(root); }

const policySources = JSON.parse(fs.readFileSync(path.join(ROOT, "build/config/platform_compliance_policy.json"), "utf8")).sources;
const readinessSnapshots = policySources.map(source => ({url: source.url, snapshotDate: "2026-10-26", sha256: hash(source.url), status: "current"}));
const finalSha256 = "f".repeat(64), sourceRecord = {id: "cc-by-excerpt", rightsBasis: "open-license", rightsEvidence: "CC BY 4.0 attribution license",
  credit: {text: "Creator Label"}, source: {title: "Harbour Chart", owner: "Creator Label", url: "https://example.org/chart"}, narrationQuote: "A quoted phrase"};
const textSynthetic = {containsSyntheticMedia: false, reasons: [], descriptionLines: [policy.policy.synthetic.descriptionLines.narration]};
const reportArgs = {segments: [{startMs: 0, endMs: 1000, origin: "original", contentKind: "catalog-segment", hasOriginalElement: true}], runtimeMs: 1000,
  originality: {violations: [], metrics: {originalElementShare: 1, originalElementDurationMs: 1000}},
  templating: {violations: [], metrics: {priorEpisodeCount: 0, treatmentSequenceJaccard: 0, titleTokenJaccard: 0, scriptNgramOverlap: 0}}, synthetic: textSynthetic,
  packaging: {violations: []}, policy: policy.policy, alignment: {words: [{text: "Opening", startMs: 0, endMs: 1000}], audio: {durationMs: 1000}},
  titleVariants: [{text: "A safe title"}], thumbnailTexts: ["A safe thumbnail"], metadataDescription: textSynthetic.descriptionLines.join("\n"),
  advertiserFriendlyReview: {status: "PASS", finalSha256, startMs: 0, endMs: 1000, graphicImagery: "none", sensitiveEvents: "none", producerRunId: "producer", reviewerRunId: "reviewer"},
  copyrightAssets: [sourceRecord], clipUseRecords: [sourceRecord], creditsDocumentText: "", policySourceSnapshots: readinessSnapshots, policySources, finalSha256,
  now: new Date("2026-10-26T12:00:00Z")};
const missingCreditReport = buildMonetizationReadinessReport(reportArgs);
assert.equal(missingCreditReport.sections.find(row => row.id === "credits-completeness").status, "FAIL", "missing CC-BY credit fails readiness");
assert.equal(missingCreditReport.status, "FAIL");
const missingAdReviewReport = buildMonetizationReadinessReport({...reportArgs,
  creditsDocumentText: "Creator Label; Harbour Chart; https://example.org/chart; CC BY 4.0", advertiserFriendlyReview: null});
assert.equal(missingAdReviewReport.sections.find(row => row.id === "advertiser-friendly").status, "FAIL", "missing first-thirty-seconds review evidence fails closed");
const creditedReport = buildMonetizationReadinessReport({...reportArgs,
  creditsDocumentText: "Creator Label; Harbour Chart; https://example.org/chart; CC BY 4.0"});
assert.equal(creditedReport.sections.find(row => row.id === "credits-completeness").status, "PASS");
assert.equal(creditedReport.status, "PASS", "complete evidence yields a passing readiness report");
const receipt = complianceReceipt({episodeId: "EP901", runId: "w766-fixture", policyHash: policy.policyHash, policy: policy.policy,
  originality: reportArgs.originality, templating: reportArgs.templating, synthetic: textSynthetic, packaging: reportArgs.packaging,
  readinessReport: creditedReport, policySourceSnapshots: creditedReport.policySourceSnapshots});
assert.equal(receipt.status, "PASS");
const receiptSchema = JSON.parse(fs.readFileSync(path.join(ROOT, "build/schemas/PlatformComplianceReceiptV1.schema.json"), "utf8"));
assert.deepEqual(validateSchema(receipt, receiptSchema), []);

console.log("test_w766_compliance_classes: PASS");
