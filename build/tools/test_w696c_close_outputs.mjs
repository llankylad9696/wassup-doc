#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
import {appendLedgerEntry} from "./lib/run_ledger.mjs";
import {buildEpisodeReport} from "./lib/episode_close_report.mjs";
import {buildCommunityPost, buildStudioSheet, resolvePackageArtifacts} from "./lib/studio_upload_sheet.mjs";
import {complianceReceipt} from "./lib/platform_compliance.mjs";
import {produceP13} from "./lib/p_delivery_adapters.mjs";
import {DELIVERY_FILES} from "./lib/delivery_integrity.mjs";

const episode = assertFixtureEpisode("EP" + 9 + "96", "create W696c close-output fixture");
const root = makeTestTempDir("w696c-close-output-");
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const write = (relative, value) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`);
  return file;
};
const fileSha = relative => sha(fs.readFileSync(path.join(root, relative)));
const binding = relative => ({path: relative, sha256: fileSha(relative)});
const runId = `run-v1-${sha("w696c-close-output-fixture")}`;
const registryRuleId = "p13-studio-sheet-community-post-episode-report";
const finalPath = `videos/${episode}/${episode}_FINAL.mp4`;
const chapterPath = `videos/${episode}/chapters/chapter-one/render.mp4`;
const verificationPath = `build/runtime/pipeline/${episode}/runs/${runId}/delivery/verification.json`;
const packagePath = `build/runtime/pipeline/${episode}/runs/${runId}/delivery/package.json`;

function packageFixture({omitMadeForKids = false} = {}) {
  const chapterDoc = {schemaVersion: 1, chapters: [{index: 1, title: "Opening", startSec: 0, endSec: 30, timestamp: "0:00"}]};
  const thumbnailRows = [1, 2, 3].map(index => {
    const relative = `videos/${episode}/thumbnails/variant-${index}.jpg`;
    write(relative, `thumbnail ${index}`);
    return {variantId: `Variant ${index}`, path: relative, sha256: fileSha(relative)};
  });
  const compliance = {containsSyntheticMedia: true, syntheticReasons: ["First verbatim synthetic reason.", "Second verbatim synthetic reason."]};
  if (!omitMadeForKids) compliance.madeForKids = false;
  const youtubeMetadata = {
    titleVariants: [{text: "The fixture's primary title"}, {text: "The alternate fixture title"}],
    description: "This is the first sentence from the verified package. It continues with another sentence.\n\nChapters\n0:00 Opening",
    tags: ["fixture", "engineering"], categoryId: "27", language: "en-GB", seriesName: "Fixture Series",
  };
  const documents = {
    chapters: chapterDoc,
    thumbnails: {schemaVersion: 1, episode, runId, producerRunId: "fixture-p12", thumbnails: thumbnailRows},
    endScreen: {window: {startSec: 10, endSec: 30, durationSec: 20}, reservedSlots: [{slot: "subscribe"}, {slot: "watch-next"}]},
    cards: {recommended: [{atSec: 15, anchorChapter: "Opening", targetType: "video-or-playlist"}]},
    youtubeMetadata,
    platformComplianceReceipt: compliance,
    rightsJson: {schemaVersion: 1, episode, assets: []},
  };
  const textDocs = {
    captionsSrt: "1\n00:00:00,000 --> 00:00:01,000\nFixture caption\n",
    captionsVtt: "WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nFixture caption\n",
    pinnedCommentDraft: "Which part of this episode stood out to you?\n",
    creditsMarkdown: "Fixture credits and rights record.\n",
  };
  const artifacts = {};
  for (const [role, value] of Object.entries(documents)) {
    const relative = `videos/${episode}/delivery/${role}.json`;
    write(relative, value);
    artifacts[role] = binding(relative);
  }
  for (const [role, value] of Object.entries(textDocs)) {
    const relative = role === "captionsSrt" ? `videos/${episode}/${episode}.srt` : role === "captionsVtt" ? `videos/${episode}/${episode}.vtt` :
      role === "pinnedCommentDraft" ? `videos/${episode}/delivery/pinned_comment_draft.md` : `videos/${episode}/delivery/credits.md`;
    write(relative, value);
    artifacts[role] = binding(relative);
  }
  const packageDoc = {schemaVersion: "P12DeliveryPackageV1", episodeId: episode, runId, finalSha256: fileSha(finalPath), artifacts};
  write(packagePath, packageDoc);
  return packageDoc;
}

try {
  const compliance = complianceReceipt({episodeId: episode, runId, policyHash: `sha256:${sha("policy")}`,
    policy: {audience: {madeForKids: false}}, syntheticDisclosure: {containsSyntheticMedia: true, reasons: ["Reason from disclosure."]}});
  assert.deepEqual(compliance.syntheticReasons, ["Reason from disclosure."], "compliance receipt hashes and retains synthetic reasons");
  write(finalPath, "verified final video fixture");
  const packageDoc = packageFixture();
  const verifiedFinal = {path: finalPath, sha256: fileSha(finalPath)};
  const verifiedPackage = resolvePackageArtifacts({root, episode, packageDoc: {...packageDoc, verifiedFinal}});
  const sheet = buildStudioSheet({root, episode, packageDoc: verifiedPackage});
  const sectionOrder = ["Files to upload", "Title", "Description", "Tags", "Category", "Language", "Audience: made for kids",
    "Altered or synthetic content", "Visibility suggestion", "Chapters check", "End screen elements and timing", "Cards", "Playlist",
    "Pinned comment", "Credits and rights", "Rights to confirm before upload", "Checklist"];
  const headings = [...sheet.matchAll(/^## (.+)$/gmu)].map(match => match[1]);
  assert.deepEqual(headings, sectionOrder, "Studio sheet sections are ordered as specified");
  for (const value of [finalPath, verifiedFinal.sha256, "Variant 1", "The fixture's primary title", "The alternate fixture title",
    "This is the first sentence from the verified package.", "fixture", "27", "en-GB", "No", "First verbatim synthetic reason.",
    "Second verbatim synthetic reason.", "Private, then schedule", "First timestamp: 00:00", "subscribe", "Opening", "Fixture Series", "None",
    "Which part of this episode stood out to you?", packageDoc.artifacts.creditsMarkdown.path]) assert.ok(sheet.includes(value), `sheet includes ${value}`);

  const missingAudience = packageFixture({omitMadeForKids: true});
  const missingAudiencePackage = resolvePackageArtifacts({root, episode, packageDoc: {...missingAudience, verifiedFinal}});
  assert.throws(() => buildStudioSheet({root, episode, packageDoc: missingAudiencePackage}), /platformComplianceReceipt\.madeForKids/,
    "the made-for-kids value fails closed by field name");
  assert.ok(sheet.includes("- First verbatim synthetic reason.\n- Second verbatim synthetic reason."), "synthetic-content reasons are copied verbatim");
  packageFixture();

  const communityOne = buildCommunityPost({packageDoc: verifiedPackage});
  const communityTwo = buildCommunityPost({packageDoc: verifiedPackage});
  assert.equal(communityOne, communityTwo, "community post generation is deterministic");
  assert.ok(communityOne.includes("The fixture's primary title"));
  assert.ok(communityOne.includes("This is the first sentence from the verified package."));
  assert.ok(communityOne.includes("Which part of this episode stood out to you?"));

  write(`research/${episode}/authoring_run.json`, {schemaVersion: "AuthoringRunFixtureV1", status: "complete"});
  appendLedgerEntry({root, episodeId: episode, runId, stageId: "P07", attempt: 1,
    startedAt: "2026-10-20T10:00:00.000Z", endedAt: "2026-10-20T10:00:02.000Z", wallClockMs: 2000,
    modelCalls: [{route: "fixture-route", model: "gpt-6-luna", inputTokens: 12, outputTokens: 8, costUsd: 0.001}],
    providerCalls: {fixtureProvider: 2}, bytesWritten: 1024, bytesDeleted: 128, status: "complete"});
  const reportResult = buildEpisodeReport({root, episode, runId});
  const report = JSON.parse(fs.readFileSync(path.join(root, reportResult.jsonPath), "utf8"));
  assert.equal(report.stages.find(row => row.stageId === "P07").calls.model, 1, "report contains ledger-backed stage metrics");
  assert.equal(report.stages.find(row => row.stageId === "P00").status, "no ledger entries", "stages without ledger entries are not shown as zero");
  assert.equal(report.authoringRun.status, "present");
  assert.match(fs.readFileSync(path.join(root, reportResult.markdownPath), "utf8"), /no ledger entries/u);

  const chapterBytes = "verified chapter fixture";
  write(chapterPath, chapterBytes);
  write(`videos/${episode}/chapters/render_manifest.json`, {episodeId: episode, runId, chapters: [{id: "chapter-one", path: chapterPath, sha256: fileSha(chapterPath)}]});
  const assemblyPath = `build/runtime/pipeline/${episode}/runs/${runId}/delivery/assembly.json`;
  write(assemblyPath, {assemblyRunId: "assembly-fixture"});
  const verification = {episode, status: "delivery-verified", assemblyRunId: "assembly-fixture", final: verifiedFinal,
    packaging: {p12Package: binding(packagePath)}};
  write(verificationPath, verification);
  write(`build/runtime/pipeline/${episode}/receipts/P12.json`, {episodeId: episode, jobId: "job-fixture", runId, stageId: "P12", stageRunId: "stage-p12",
    gate: {status: "PASS"}, outputs: [{role: "verification", path: verificationPath, sha256: fileSha(verificationPath), payloadSchema: "DeliveryVerificationV3"}]});
  write(`videos/${episode}/delivery/episode_signature.json`, {schemaVersion: "EpisodeSignatureV1", episodeId: episode, runId,
    signature: {treatmentNgrams: [], titleTokens: ["fixture"], scriptNgrams: [], thumbnailTexts: ["fixture"]}});
  const context = {root, episode, jobId: "job-fixture", runId, stageId: "P13", stageRunId: "stage-p13", profile: {channel_id: "fixture-channel"},
    policy: {retainFinalVideo: true}};
  const services = {
    recordChannelMemory: () => {},
    finalizeEpisode: ({verification: activeVerification}) => {
      const completion = {schemaVersion: 3, episode, status: "production-delivery-complete", assemblyRunId: activeVerification.assemblyRunId,
        deliveryVerification: {path: verificationPath, sha256: fileSha(verificationPath)}, final: activeVerification.final};
      write(DELIVERY_FILES.complete, completion);
      return {completion};
    },
    revokeDelegation: () => ({status: "REVOKED"}),
    assertNoActiveBuildDelegation: () => true,
    validateClose: () => true,
    writeRetentionReceipt: ({completion, p13Purge, runId: activeRunId}) => {
      const receipt = {schemaVersion: "PRetentionReceiptV1", episodeId: episode, runId: activeRunId,
        completionHash: fileSha(DELIVERY_FILES.complete), verificationHash: completion.deliveryVerification.sha256,
        final: completion.final, purgeReceiptHash: p13Purge.receiptHash, status: p13Purge.status};
      write(`build/retention/receipts/${episode}.json`, receipt);
      return receipt;
    },
  };
  await produceP13(context, services);
  const closeManifestPath = `videos/${episode}/CLOSE_OUTPUTS.json`;
  const closeManifest = JSON.parse(fs.readFileSync(path.join(root, closeManifestPath), "utf8"));
  assert.equal(closeManifest.schemaVersion, "CloseOutputsV1", "P13 writes all close output files and binds their sha256 values");
  assert.deepEqual(closeManifest.files.map(row => row.path), [
    `videos/${episode}/STUDIO_UPLOAD_SHEET.md`, `videos/${episode}/COMMUNITY_POST.md`,
    `videos/${episode}/EPISODE_REPORT.json`, `videos/${episode}/EPISODE_REPORT.md`,
  ]);
  for (const row of closeManifest.files) assert.equal(fileSha(row.path), row.sha256, `${row.path} hash is recorded accurately`);
  console.log(`${registryRuleId}: P13 writes all close output files and binds their sha256 values; W696c close outputs PASS.`);
} finally {
  const tempBase = path.resolve(os.tmpdir()) + path.sep;
  assert.ok(path.resolve(root).startsWith(tempBase));
  removeTempDirSafe(root);
}
