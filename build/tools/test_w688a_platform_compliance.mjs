import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {
  segmentsFromAllocation,
  assessOriginality, assessPackaging, assessTemplating, complianceReceipt, episodeSignature,
  loadPlatformCompliance, syntheticDisclosure,
} from "./lib/platform_compliance.mjs";
import {approvalContentHash, approveChannelProfile} from "./lib/channel_profile_validator.mjs";
import {validate as validateSchema} from "./lib/schema_check.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const profile = {channelId: "titanic-works"};
const resolved = loadPlatformCompliance({root: ROOT, profile});
const lockFile = JSON.parse(fs.readFileSync(path.join(ROOT, "build/config/platform_compliance_locks.json"), "utf8"));
assert.equal(resolved.channelId, "titanic-works");
assert.equal(resolved.policyHash, lockFile.locks[profile.channelId].policyHash);
assert.throws(() => loadPlatformCompliance({root: ROOT, profile: {channelId: "not-listed"}}), error => error.code === "PLATFORM_COMPLIANCE_MISSING");

const temp = path.join(ROOT, `.tmp-w688a-platform-compliance-${process.pid}`);
const configDir = path.join(temp, "build", "config");
try {
  fs.mkdirSync(configDir, {recursive: true});
  const policyPath = path.join(ROOT, "build/config/platform_compliance_policy.json");
  const locksPath = path.join(ROOT, "build/config/platform_compliance_locks.json");
  const tampered = JSON.parse(fs.readFileSync(policyPath, "utf8"));
  tampered.byChannel[profile.channelId].originality.maxThirdPartyShotMs++;
  fs.writeFileSync(path.join(configDir, "platform_compliance_policy.json"), JSON.stringify(tampered));
  fs.copyFileSync(locksPath, path.join(configDir, "platform_compliance_locks.json"));
  assert.throws(() => loadPlatformCompliance({root: temp, profile}), error => error.code === "PLATFORM_COMPLIANCE_LOCK_MISMATCH");
} finally {
  const resolvedTemp = path.resolve(temp);
  assert.ok(resolvedTemp.startsWith(`${ROOT}${path.sep}`), "test cleanup remains inside this worktree");
  fs.rmSync(resolvedTemp, {recursive: true, force: true});
}

const fullNarration = [{startMs: 0, endMs: 100000}];
const origin = resolved.policy.originality;
const tp = (startMs, endMs, sourceItemKey, uploaderKey = sourceItemKey) => ({startMs, endMs, origin: "third-party", sourceItemKey, uploaderKey, hasOriginalElement: false});
const own = (startMs, endMs) => ({startMs, endMs, origin: "original", sourceItemKey: null, uploaderKey: null, hasOriginalElement: true});
const rules = rows => rows.map(row => row.rule);

let result = assessOriginality({segments: [tp(0, 12000, "shot", "uploader"), own(12000, 200000)], narration: [{startMs: 0, endMs: 200000}], runtimeMs: 200000, policy: resolved.policy});
assert.deepEqual(rules(result.violations), ["maxThirdPartyShotMs"]);

const longRun = Array.from({length: 9}, (_, index) => tp(index * 5000, (index + 1) * 5000, `item-${index}`, `uploader-${index}`));
result = assessOriginality({segments: [...longRun, own(45000, 300000)], narration: [{startMs: 0, endMs: 300000}], runtimeMs: 300000, policy: resolved.policy});
assert.deepEqual(rules(result.violations), ["maxThirdPartyRunMs"]);

result = assessOriginality({segments: [tp(0, 5000, "short", "short-uploader"), own(5000, 100000)], narration: [{startMs: 5000, endMs: 100000}], runtimeMs: 100000, policy: resolved.policy});
assert.deepEqual(rules(result.violations), ["maxUnnarratedThirdPartyMs"]);

result = assessOriginality({segments: [tp(0, 10000, "ten-percent-item", "ten-percent-uploader"), own(10000, 100000)], narration: fullNarration, runtimeMs: 100000, policy: resolved.policy});
assert.deepEqual(rules(result.violations), ["maxSourceItemShare"]);

const compliantSegments = [
  ...Array.from({length: 8}, (_, index) => tp(index * 5000, (index + 1) * 5000, `compliant-item-${index}`, `compliant-uploader-${index}`)),
  own(40000, 100000),
];
assert.equal(assessOriginality({segments: compliantSegments, narration: fullNarration, runtimeMs: 100000, policy: resolved.policy}).violations.length, 0);

const prior = episodeSignature({
  treatmentSequence: ["map-route", "callout", "chart", "lower-third"], title: "A Lost Ship Reaches Its Last Port",
  scriptText: "captains reported damage after repeated flooding entered every lower compartment before sunrise",
  thumbnailTexts: ["The Final Voyage"],
});
const repeated = episodeSignature({
  treatmentSequence: ["map-route", "callout", "chart", "lower-third"], title: "A Lost Ship Reaches Its Last Port",
  scriptText: "captains reported damage after repeated flooding entered every lower compartment before sunrise",
  thumbnailTexts: ["The Final Voyage"],
});
assert.deepEqual(new Set(rules(assessTemplating({signature: repeated, priorSignatures: [prior], policy: resolved.policy}).violations)),
  new Set(["maxTreatmentSequenceJaccard", "maxTitleTokenJaccard", "maxScriptNgramOverlap", "distinctThumbnailText"]));
const distinct = episodeSignature({
  treatmentSequence: ["diagram", "evidence-card", "data-panel", "map-locator"], title: "How Harbour Engineers Prevented Collapse",
  scriptText: "engineers measured pressure beneath the eastern pier while workers reinforced damaged support columns overnight",
  thumbnailTexts: ["A Harbour Under Pressure"],
});
assert.equal(assessTemplating({signature: distinct, priorSignatures: [prior], policy: resolved.policy}).violations.length, 0);

const reconstructed = syntheticDisclosure({segments: [{sourceType: "ai-reconstruction", generated: true}], audioPlan: {}, policy: resolved.policy});
assert.equal(reconstructed.containsSyntheticMedia, true);
assert.equal(reconstructed.descriptionLines.length, 2);
const noSynthetic = syntheticDisclosure({segments: [], audioPlan: {}, policy: resolved.policy});
assert.equal(noSynthetic.containsSyntheticMedia, false);
assert.deepEqual(noSynthetic.descriptionLines, [resolved.policy.synthetic.descriptionLines.narration]);

const packaging = assessPackaging({title: "Murder at the Dam", description: "A documentary overview", tags: [], thumbnailTexts: [],
  thumbnailSourceHashes: ["missing-hash"], cutAssetHashes: [], policy: resolved.policy});
assert.deepEqual(new Set(rules(packaging.violations)), new Set(["titleThumbnailForbiddenTerms", "thumbnailSourceMustAppearInCut"]));

const approvalStatement = "I approve this channel profile proposal.";
const approvalDate = "2026-10-19";
const approval = {statement: approvalStatement, approvedAt: approvalDate, contentHash: approvalContentHash(approvalStatement, approvalDate)};
const unlistedProposal = {channelId: "unlisted-channel", status: "PROPOSED", visualSignature: {}, fallbackPolicy: {}};
assert.throws(() => approveChannelProfile({proposal: unlistedProposal, userApproval: approval, registrySnapshot: {}}), error => error.code === "PLATFORM_COMPLIANCE_MISSING");

const receipt = complianceReceipt({episodeId: "fixture-episode", runId: "fixture-run", policyHash: resolved.policyHash, policy: resolved.policy,
  originality: {violations: []}, templating: {violations: []}, synthetic: noSynthetic, packaging: {violations: []}});
assert.equal(receipt.status, "PASS");
assert.equal(receipt.receiptHash, `sha256:${crypto.createHash("sha256").update(JSON.stringify(Object.fromEntries(Object.entries(receipt).filter(([key]) => key !== "receiptHash").sort(([a], [b]) => a.localeCompare(b))))).digest("hex")}`,
  "receipt hash binds its canonical payload");
const schema = JSON.parse(fs.readFileSync(path.join(ROOT, "build/schemas/PlatformComplianceReceiptV1.schema.json"), "utf8"));
assert.deepEqual(validateSchema(receipt, schema), []);

// P07 allocation rows carry word timing (wordStartMs/wordEndMs); a row without measurable timing fails closed.
const allocationSegments = segmentsFromAllocation({allocation: {beats: [{candidateId: "pexels-1", treatmentId: "video", wordStartMs: 0, wordEndMs: 12000}]}, candidates: [{candidateId: "pexels-1", providerId: "pexels"}], overlays: {overlays: []}, registry: {}});
assert.equal(allocationSegments.length, 1);
assert.equal(allocationSegments[0].origin, "third-party");
assert.equal(allocationSegments[0].endMs - allocationSegments[0].startMs, 12000);
assert.throws(() => segmentsFromAllocation({allocation: {beats: [{candidateId: "pexels-1", treatmentId: "video"}]}, candidates: [], overlays: {overlays: []}, registry: {}}), error => error.code === "MISSING_FIELD");

console.log("test_w688a_platform_compliance: PASS");
