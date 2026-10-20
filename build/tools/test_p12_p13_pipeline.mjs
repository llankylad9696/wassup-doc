#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {produceP12, produceP13, adaptIndependentDeliveryQa, acceptsP12ConcatCache} from "./lib/p_delivery_adapters.mjs";
import {validateP12, validateP13} from "./lib/p_stage_gates.mjs";
import {purgeP13RunMedia} from "./lib/episode_media_retention.mjs";
import {DELIVERY_FILES} from "./lib/delivery_integrity.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
import {validateProductionLunaPolicy,lunaPolicyHash} from "./lib/p_luna_routes.mjs";
import {readEpisodeSignatures} from "./lib/episode_signatures.mjs";

const episode = assertFixtureEpisode("EP" + 9 + "02", "create P12/P13 pipeline fixture");
const root = makeTestTempDir("p12-p13-pipeline-");
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const write = (relative, value) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`);
  return file;
};
const fileSha = relative => sha(fs.readFileSync(path.join(root, relative)));
const binding = relative => ({path: relative, sha256: fileSha(relative)});
const runId = `run-v1-${sha("p12-p13-fixture")}`;
const routing=JSON.parse(fs.readFileSync(path.join(process.cwd(),"build/config/llm_routing.json"),"utf8"));
const lunaPolicyCheck=validateProductionLunaPolicy(routing),lunaPolicy={group:lunaPolicyCheck.group,taskSpecs:lunaPolicyCheck.taskSpecs,policyHash:lunaPolicyHash(lunaPolicyCheck)};
const stageRunId = "stage-p12-fixture";
const finalRelative = `videos/${episode}/${episode}_FINAL.mp4`;
const chapterRelative = `videos/${episode}/chapters/chapter-one/render.mp4`;
const chapterManifestRelative = `videos/${episode}/chapters/render_manifest.json`;
const graphHash = sha("render graph fixture");

function review({scope, producer, reviewer, observedHash, id}) {
  const producerRow=Object.fromEntries(["model","provider","sessionId","requestId","accountId","executionHash"].filter(key=>producer?.[key]!==undefined).map(key=>[key,producer[key]]));
  let routeEvidence=null;
  if(reviewer.provider==="codex-subscription"){
    const responseText=JSON.stringify({verdict:"PASS",findings:[{itemId:scope==="P12_CHAPTERS"?"chapter:chapter-one":"assembled-final",code:"clear",severity:"info",evidenceRefs:["observed-media"]}]}),base={schemaVersion:1,taskName:"p12-independent-review",stageId:"P12",runId,policyHash:lunaPolicy.policyHash,logicalUnitId:id,selectedModel:"gpt-6-luna",provider:"codex-subscription",transport:reviewer.transport,accountId:reviewer.accountId,reasoningEffort:"high",returnedModel:"gpt-6-luna",modelEvidence:"provider-response",identitySource:"engine",sessionId:reviewer.sessionId,requestId:reviewer.requestId,responseId:`response-${id}`,providerRequestId:null,providerResponseId:null,promptHash:`sha256:${sha(id)}`,responseHash:`sha256:${sha(responseText)}`,rawResponseHash:null,usage:{available:false},outputBudget:{requestedOutputTokens:6000,providerOutputTokens:8100,dispatchOutputTokens:8100,reservedOutputTokens:8100,reservedHeadroomTokens:2100,reservationControl:"max_tokens",reservationSupported:true,admitted:true},admissionEvidenceHash:null,startedAt:new Date(0).toISOString(),completedAt:new Date(1).toISOString(),attempts:[{accountId:reviewer.accountId,provider:"codex-subscription",model:"gpt-6-luna",transport:reviewer.transport,status:"complete",code:null,startedAt:new Date(0).toISOString(),completedAt:new Date(1).toISOString(),eligibleAt:null,usage:{available:false}}]};
    const canonical=value=>JSON.stringify(value,(_,item)=>item&&typeof item==="object"&&!Array.isArray(item)?Object.fromEntries(Object.keys(item).sort().map(key=>[key,item[key]])):item);routeEvidence={...base,executionHash:`sha256:${sha(canonical(base))}`};
  }
  return {
    episodeId: episode, runId, reviewId: id, scope,
    producerIdentity: producerRow, reviewerIdentity: reviewer,
    route: {provider: reviewer.provider, model: reviewer.model, reasoningEffort: "high",...(reviewer.accountId?{accountId:reviewer.accountId,transport:reviewer.transport}:{})},
    ...(routeEvidence?{routeEvidence,accountId:reviewer.accountId,transport:reviewer.transport}:{}),
    inputHashes: {media: `sha256:${observedHash}`}, observedMediaHashes: [`sha256:${observedHash}`],
    findings: [{itemId: scope === "P12_CHAPTERS" ? "chapter:chapter-one" : "assembled-final", code: "clear", severity: "info", evidenceRefs: ["observed-media"]}],
    verdict: "PASS", requestId: reviewer.requestId, responseId: `response-${id}`, usage: {available: false}, reviewedAt: new Date().toISOString(),
  };
}

function setupP12({failedAudit = false} = {}) {
  const chapterBytes = "fixture chapter render";
  const chapterHash = sha(chapterBytes);
  write(chapterRelative, chapterBytes);
  write("build/render_graph.json", {schemaVersion: "RenderGraphV2", episodeId: episode, graphHash});
  write(`videos/${episode}/chapters/manifest.json`, {schemaVersion: "PChapterManifestV1", episodeId: episode, runId, chapters: [{id: "chapter-one", dur: 1, startMs: 0, endMs: 1000}]});
  write(chapterManifestRelative, {schemaVersion: "ChapterRenderManifestV1", episodeId: episode, runId, stageRunId: "stage-p11-fixture", renderGraphHash: graphHash, auditHash: sha("chapter-audit"),
    inputHashes: {renderGraph: graphHash}, chapters: [{id: "chapter-one", path: chapterRelative, sha256: chapterHash, inputFingerprint: sha("chapter-input"), durationMs: 1000, expectedDurationMs: 1000, fps: 30, codec: {video: "h264", audio: "aac"}, canvas: {width: 1920, height: 1080}, chapterAudioReceiptHash: sha("audio-receipt"), auditHash: sha("chapter-audit")} ]});
  const manifestHash = fileSha(chapterManifestRelative);
  const graph = {schemaVersion: "RenderGraphV2", episodeId: episode, graphHash};
  const chapterManifest = JSON.parse(fs.readFileSync(path.join(root, chapterManifestRelative), "utf8"));
  const chapterAudit = {schemaVersion: "PChapterAuditV1", episodeId: episode, runId, renderGraphHash: graphHash, chapterManifestHash: manifestHash,
    chapters: [{chapterId: "chapter-one", inputHash: sha("chapter-input"), checks: ["structure", "sequence", "text", "layout", "content", "media"].map(id => ({id, status: failedAudit && id === "content" ? "FAIL" : "PASS"})), pass: !failedAudit}], findings: failedAudit ? ["chapter-one: content audit failed"] : []};
  const producer = {model: "p-stage-runtime", provider: "engine", sessionId: "p11-producer", requestId: "p11-request"};
  let reviewIndex = 0, fixturePackageBinding = null; const p12Order = [];
  const services = {
    chapterManifest, renderGraph: graph,
    auditChapters: async () => chapterAudit,
    reviewMedia: async ({scope}) => {
      if (scope === "P12_CHAPTERS") return [{itemId: "chapter:chapter-one", sha256: `sha256:${chapterHash}`, path: chapterRelative}];
      const finalHash = fileSha(finalRelative);
      return [{itemId: "assembled-final", sha256: `sha256:${finalHash}`, path: finalRelative}];
    },
    review: async ({scope}) => {
      reviewIndex += 1;
      const reviewer = {model: "gpt-6-luna", provider: "codex-subscription", transport:"codex-session",accountId:"codex-b",sessionId: `luna-${reviewIndex}`, requestId: `luna-request-${reviewIndex}`};
      const observedHash = scope === "P12_CHAPTERS" ? chapterHash : fileSha(finalRelative);
      return review({scope, producer, reviewer, observedHash, id: `review-${reviewIndex}`});
    },
    concat: async () => {
      const finalBytes = "fixture assembled final";
      write(finalRelative, finalBytes);
      return {status: "PASS", adapterId: "p12-guarded-concat", stageRunId, assemblyRunId: "assembly-fixture", finalPath: finalRelative, finalHash: sha(finalBytes), producerIdentity: producer};
    },
    creativeAcceptance: async ({assembly, independentReview}) => {
      const reviewer = {model: "claude-opus-5-5", provider: "claude-local", sessionId: "opus-creative", requestId: "opus-request"};
      const receipt = review({scope: "P12_CREATIVE", producer: independentReview.reviewerIdentity, reviewer, observedHash: fileSha(finalRelative), id: "creative-review"});
      receipt.inputHashes = {assembly: `sha256:${sha(JSON.stringify(assembly))}`};
      return receipt;
    },
    auditFinalMedia: async () => { p12Order.push("final-media-audit"); return {status: "PASS"}; },
    watchthroughInputs: {scriptPackage: {beats: [{id: "fixture-beat"}]}, alignment: {words: [{wordId: "fixture-word"}]}, allocation: {beats: [{beatId: "fixture-beat"}]}, chapterIndex: {chapters: [{chapterId: "chapter-one"}]}},
    prepareP12FinalWatchthrough: async ({assembly}) => { p12Order.push("final-watchthrough"); return {sheet: {finalSha256: assembly.finalHash, samples: [{beat: "fixture-beat"}]},
      review: {finalSha256: assembly.finalHash, reviewerRunId: "watchthrough-reviewer", verdicts: [{verdict: "PASS", narrationVisualMatch: true, textOverflow: false,
        note: "shows: fixture frame | narration: the scene | verdict because: visible evidence supports this sample", observedNarration: "a visible fixture scene", authoredBy: {model: "qualified observer"}, reviewInputSha256: sha("watchthrough-sample")} ]}}; },
    packageDelivery: async ({context: active, assembly} = {}) => {
      p12Order.push("package");
      const chapters = {chapters: [{index: 1, title: "Opening", startSec: 0, endSec: 30, timestamp: "0:00"}]};
      const thumbnailRows = [1, 2, 3].map(index => {
        const relative = `videos/${episode}/thumbnails/fixture-${index}.jpg`;
        write(relative, `fixture thumbnail ${index}`);
        return {variantId: `Variant ${index}`, path: relative, sha256: fileSha(relative)};
      });
      const youtubeMetadata = {titleVariants: [{text: "A fixture title"}, {text: "A second fixture title"}],
        description: "The fixture package describes its verified project.\n\nChapters\n0:00 Opening", tags: ["fixture"], categoryId: "27", language: "en-GB",
        chapters: chapters.chapters, seriesName: "Fixture Series"};
      const documents = {
        chapters: {schemaVersion: 1, ...chapters},
        thumbnails: {schemaVersion: 1, episode, runId: active.runId, producerRunId: active.stageRunId, thumbnails: thumbnailRows},
        endScreen: {window: {startSec: 10, endSec: 30, durationSec: 20}, reservedSlots: [{slot: "subscribe"}, {slot: "watch-next"}]},
        cards: {recommended: [{atSec: 15, anchorChapter: "Opening", targetType: "video-or-playlist"}]},
        youtubeMetadata,
        platformComplianceReceipt: {madeForKids: false, containsSyntheticMedia: true, syntheticReasons: ["Fixture synthetic image disclosure"]},
        rightsJson: {schemaVersion: 1, episode, assets: []},
      };
      const textDocuments = {captionsSrt: "1\n00:00:00,000 --> 00:00:01,000\nFixture\n", captionsVtt: "WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nFixture\n",
        pinnedCommentDraft: "Which detail stood out to you?\n", creditsMarkdown: "Fixture credits and rights.\n"};
      const artifacts = {};
      for (const [role, value] of Object.entries(documents)) {
        const relative = `videos/${episode}/delivery/${role}.json`;
        write(relative, value); artifacts[role] = binding(relative);
      }
      for (const [role, value] of Object.entries(textDocuments)) {
        const ext = role === "captionsSrt" ? "srt" : role === "captionsVtt" ? "vtt" : role === "pinnedCommentDraft" ? "md" : "md";
        const relative = role === "captionsSrt" ? `videos/${episode}/${episode}.srt` : role === "captionsVtt" ? `videos/${episode}/${episode}.vtt` :
          role === "pinnedCommentDraft" ? `videos/${episode}/delivery/pinned_comment_draft.${ext}` : `videos/${episode}/delivery/credits.${ext}`;
        write(relative, value); artifacts[role] = binding(relative);
      }
      const packagePath = `build/runtime/pipeline/${episode}/runs/${active.runId}/delivery/package.json`;
      write(packagePath, {schemaVersion: "P12DeliveryPackageV1", episodeId: episode, runId: active.runId, finalSha256: assembly.finalHash, artifacts});
      fixturePackageBinding = binding(packagePath);
      return {status: "PASS", packageDoc: JSON.parse(fs.readFileSync(path.join(root, packagePath), "utf8"))};
    },
    verifyDelivery: async () => ({schemaVersion: 3, episode, status: "delivery-verified", verifiedAt: new Date().toISOString(), assemblyRunId: "assembly-fixture",
      route: binding(DELIVERY_FILES.route), runSummary: binding(DELIVERY_FILES.summary), runSummaryIdentity: binding(DELIVERY_FILES.identity), finalMediaPass: binding(DELIVERY_FILES.media),
      semanticQa: {...binding(DELIVERY_FILES.semantic), reviewSheet: binding(`build/semantic_qa/${episode}/review_sheet.json`)}, visualQa: binding(DELIVERY_FILES.visual), metadata: binding(DELIVERY_FILES.metadata),
      packaging: {p12Package: fixturePackageBinding}, uploadMaster: binding(`videos/${episode}/${episode}_UPLOAD_1440P.mp4`), finalWatchthrough: {pass: binding("build/final_watchthrough_pass.json"), reviewSheet: binding("build/semantic_qa/final_watchthrough_sheet.json"), review: binding("build/final_watchthrough_review.json")},
      final: {path: finalRelative, sha256: fileSha(finalRelative)}, executionMap: binding(DELIVERY_FILES.map)}),
    producerIdentity: producer,
  };
  for (const relative of [DELIVERY_FILES.media, DELIVERY_FILES.semantic, DELIVERY_FILES.visual, DELIVERY_FILES.metadata,
    `build/semantic_qa/${episode}/review_sheet.json`, `build/semantic_qa/final_watchthrough_sheet.json`,
    "build/final_watchthrough_pass.json", "build/final_watchthrough_review.json", `videos/${episode}/${episode}_UPLOAD_1440P.mp4`, DELIVERY_FILES.map]) write(relative, "fixture evidence");
  fs.mkdirSync(path.join(root,"build/config"),{recursive:true});fs.writeFileSync(path.join(root,"build/config/llm_routing.json"),`${JSON.stringify(routing)}\n`);
  const configBytes=fs.readFileSync(path.join(root,"build/config/llm_routing.json"));
  const context = {root, episode, jobId: "job-fixture", runId, stageRunId, stageId: "P12",policy:{productionLunaTransport:lunaPolicy},runConfig:{inputHashes:{"build/config/llm_routing.json":`sha256:${sha(configBytes)}`}}, serviceCapability: {pipelineId: "p00-p13-v1", stageId: "P12", episodeId: episode, runId, stageRunId}, services: {adapterTools: new Map()}};
  return {context, services, chapterManifest, chapterBytes, chapterHash, p12Order};
}

function p13Services(context, {interruptFirstPurge = false} = {}) {
  let purgeCalls = 0, finalizeCalls = 0, transientCalls = 0, memoryCalls = 0;
  return {
    get memoryCalls() { return memoryCalls; },
    recordChannelMemory: () => { memoryCalls += 1; },
    get purgeCalls() { return purgeCalls; }, get finalizeCalls() { return finalizeCalls; }, get transientCalls() { return transientCalls; },
    finalizeEpisode: ({verification, root: activeRoot}) => {
      finalizeCalls += 1;
      const verifyHash = fileSha(`build/runtime/pipeline/${episode}/runs/${runId}/delivery/verification.json`);
      const completion = {schemaVersion: 3, episode, status: "production-delivery-complete", completedAt: new Date().toISOString(), assemblyRunId: verification.assemblyRunId,
        deliveryVerification: {path: `build/runtime/pipeline/${episode}/runs/${runId}/delivery/verification.json`, sha256: verifyHash},
        route: binding(DELIVERY_FILES.route), runSummary: binding(DELIVERY_FILES.summary), runSummaryIdentity: binding(DELIVERY_FILES.identity), finalMediaPass: binding(DELIVERY_FILES.media),
        semanticQa: verification.semanticQa, visualQa: verification.visualQa, metadata: verification.metadata, packaging: verification.packaging,
        uploadMaster: binding(`videos/${episode}/${episode}_UPLOAD_1440P.mp4`), finalWatchthrough: verification.finalWatchthrough,
        final: verification.final, executionMap: verification.executionMap};
      write(DELIVERY_FILES.complete, completion);
      return {completion};
    },
    validateClose: () => true,
    purgeTransientEpisodeMedia: () => { transientCalls += 1; return {status: "PURGED", expectedArtifacts: []}; },
      purgeP13RunMedia: args => {
        purgeCalls += 1;
      return purgeP13RunMedia({...args, pauseAfterDeletes: interruptFirstPurge && purgeCalls === 1 ? 2 : null});
    },
    purgeEpisodeMedia: () => ({removedPaths: []}),
    revokeDelegation: () => ({status: "REVOKED"}),
    assertNoActiveBuildDelegation: () => true,
    readEpisodeMediaPurgeReceipt: () => ({schemaVersion: 1, episode, status: "PURGED"}),
    validateEpisodeMediaPurgeReceipt: () => ({status: "PURGED"}),
    writeRetentionReceipt: ({completion, p13Purge, runId: activeRunId}) => {
      const receipt = {schemaVersion: "PRetentionReceiptV1", episodeId: episode, runId: activeRunId,
        completionHash: fileSha(DELIVERY_FILES.complete), verificationHash: completion.deliveryVerification.sha256,
        final: completion.final, purgeReceiptHash: p13Purge.receiptHash, status: p13Purge.status};
      write(`build/retention/receipts/${episode}.json`, receipt);
      return receipt;
    },
  };
}

try {
  const {context: p12Context, services: p12AdapterServices, chapterManifest, chapterBytes, chapterHash, p12Order} = setupP12();
  const concatCache={schemaVersion:1,inputHash:"semantic-key",runId:"previous-run",finalPath:finalRelative,finalHash:sha("cached final"),oracle:{ok:true,subjectSha256:sha("cached final")},attestation:{outputSha256:sha("cached final")}};
  write(finalRelative,"cached final");
  assert.equal(acceptsP12ConcatCache({cached:concatCache,concatKey:"semantic-key",finalPath:finalRelative,root}),true,"matching concat bytes and inputs cross a run boundary");
  assert.equal(acceptsP12ConcatCache({cached:concatCache,concatKey:"changed-key",finalPath:finalRelative,root}),false,"changed concat inputs invalidate reuse");
  write(finalRelative,"tampered final");
  assert.equal(acceptsP12ConcatCache({cached:concatCache,concatKey:"semantic-key",finalPath:finalRelative,root}),false,"changed final bytes invalidate reuse");
  const p12Result = await produceP12(p12Context, p12AdapterServices);
  assert.deepEqual(p12Order, ["final-watchthrough", "final-media-audit", "package"], "P12 samples the current final before audit and packages only after both checks");
  assert.deepEqual(p12Result.outputs.map(row => row.role), ["chapter-audit", "reviews", "assembly", "verification"]);
  assert.equal(p12Result.outputs.find(row => row.role === "verification").payload.status, "delivery-verified");
  assert.deepEqual(p12Result.outputs.find(row => row.role === "chapter-audit").payload.findings, []);
  const finalReview=p12Result.outputs.find(row=>row.role==="reviews").payload.reviews.find(row=>row.scope==="P12_FINAL");
  let repeatedReviewCalls=0;
  const reusedFinalReview=await adaptIndependentDeliveryQa({context:p12Context,scope:"P12_FINAL",mediaManifest:{items:[{itemId:"assembled-final",sha256:`sha256:${fileSha(finalRelative)}`,path:finalRelative}]},reviewer:async()=>{repeatedReviewCalls++;throw new Error("exact final QA should reuse its authenticated review");},producerIdentity:p12AdapterServices.producerIdentity});
  assert.equal(repeatedReviewCalls,0,"identical final media and policy reuse P12 QA without another reviewer call");
  assert.equal(reusedFinalReview.requestId,finalReview.requestId);
  const p12Gate = await validateP12({context: {...p12Context, paths: {receipts: path.join(root, "build/runtime/pipeline", episode, "receipts")}},
    outputs: p12Result.outputs.map(row => ({role: row.role, payload: row.payload})), phase: "post"});
  assert.deepEqual(p12Gate, {ok: true, errors: []}, "P12 passes only with complete current chapter QA, independent review, assembly and delivery evidence");

  const blocked = setupP12({failedAudit: true});
  assert.equal(fs.readFileSync(path.join(root, chapterRelative), "utf8"), chapterBytes,
    "a later failed QA fixture must not replace the chapter bytes already bound by P12");
  assert.equal(fileSha(chapterRelative), chapterHash,
    "the P12-bound chapter hash remains exact until P13 freezes the chapter set");
  let concatCalls = 0;
  blocked.services.concat = async () => { concatCalls += 1; throw new Error("failed QA must not reach concat"); };
  await assert.rejects(() => produceP12(blocked.context, blocked.services), /chapter semantic\/visual QA failed/);
  assert.equal(concatCalls, 0, "failed chapter QA blocks P12 concat");

  const malformed = setupP12();
  const audit = malformed.services.auditChapters;
  malformed.services.auditChapters = async (...args) => { const row = structuredClone(await audit(...args)); delete row.findings; return row; };
  let malformedConcatCalls=0; malformed.services.concat=async()=>{malformedConcatCalls++;throw new Error("malformed audit must not reach concat");};
  await assert.rejects(()=>produceP12(malformed.context,malformed.services),/PChapterAuditV1 rejected.*findings/);
  assert.equal(malformedConcatCalls,0);

  const p13Context = {...p12Context, profile: {channel_id: "fixture-channel"}, stageId: "P13", stageRunId: "stage-p13-fixture", policy: {retainFinalVideo: true},
    serviceCapability: {pipelineId: "p00-p13-v1", stageId: "P13", episodeId: episode, runId, stageRunId: "stage-p13-fixture"}};
  const p12ReceiptPath = `build/runtime/pipeline/${episode}/receipts/P12.json`;
  fs.rmSync(path.join(root, p12ReceiptPath), {force: true});
  const p13WithoutReceipt = p13Services(p13Context);
  await assert.rejects(() => produceP13(p13Context, p13WithoutReceipt), /committed P12 receipt/);
  assert.equal(p13WithoutReceipt.purgeCalls, 0, "P13 cannot purge without a committed P12 receipt");

  const verification = p12Result.outputs.find(row => row.role === "verification").payload;
  const verificationPath = `build/runtime/pipeline/${episode}/runs/${runId}/delivery/verification.json`;
  const assemblyPath = `build/runtime/pipeline/${episode}/runs/${runId}/delivery/assembly.json`;
  write(assemblyPath, p12Result.outputs.find(row => row.role === "assembly").payload);
  write(p12ReceiptPath, {episodeId: episode, jobId: p12Context.jobId, runId, stageId: "P12", stageRunId,
    gate: {status: "PASS"}, outputs: [{role: "verification", path: verificationPath, sha256: fileSha(verificationPath), payloadSchema: "DeliveryVerificationV3"}]});
  write(`videos/${episode}/delivery/episode_signature.json`, {schemaVersion: "EpisodeSignatureV1", episodeId: episode, runId,
    signature: {treatmentNgrams: [], titleTokens: ["fixture"], scriptNgrams: [], thumbnailTexts: ["Fixture thumbnail"]}});

  const firstPurgePath = chapterManifest.chapters[0].path;
  assert.equal(fs.readFileSync(path.join(root, firstPurgePath), "utf8"), chapterBytes,
    "P13 freeze starts from the exact non-empty chapter render bytes that P12 reviewed");
  assert.equal(fileSha(firstPurgePath), chapterManifest.chapters[0].sha256,
    "P13 interruption starts only after P12-bound chapter bytes are still intact");
  const candidateMediaPath = `videos/${episode}/_work/${runId}/candidate.mp4`;
  write(candidateMediaPath, "run-owned candidate media");
  const retainedServices = p13Services(p13Context, {interruptFirstPurge: true});
  const resumed = await produceP13(p13Context, retainedServices);
  assert.equal(readEpisodeSignatures({root, channelId: "fixture-channel", limit: 20}).filter(row => row.episodeId === episode && row.runId === runId).length, 1,
    "P13 appends the exact P12 episode signature once for this delivered episode/run");
  assert.deepEqual(resumed.outputs.map(row => row.role), ["completion", "purge-receipt", "retention-receipt", "close"]);
  assert.equal(retainedServices.finalizeCalls, 1, "P13 persists delivery completion");
  assert.equal(retainedServices.memoryCalls, 1, "P13 records channel memory");
  assert.equal(retainedServices.transientCalls, 0, "P13 does not purge transient media");
  assert.equal(retainedServices.purgeCalls, 0, "P13 does not purge chapter or run media");
  assert.equal(fs.existsSync(path.join(root, firstPurgePath)), true, "P13 retains the chapter for a targeted rerender");
  assert.equal(fs.existsSync(path.join(root, candidateMediaPath)), true, "P13 retains run media for an asset swap");
  assert.equal(fs.existsSync(path.join(root, finalRelative)), true, "P13 retains the verified final video");
  assert.equal(resumed.outputs.find(row => row.role === "purge-receipt").payload.status, "RETAINED_AWAITING_CLEAR");
  assert.deepEqual(resumed.outputs.find(row => row.role === "purge-receipt").payload.removedPaths, []);
  assert.equal(fs.existsSync(path.join(root, `build/runtime/pipeline/${episode}/runs/${runId}/finalization/freeze.json`)), true, "P13 retains its checkpoint");
  const p13Gate = await validateP13({context: p13Context, outputs: resumed.outputs.map(row => ({role: row.role, payload: row.payload})), phase: "post"});
  assert.deepEqual(p13Gate, {ok: true, errors: []}, "P13 close binds delivery, retained media, final and current hashes");
  console.log("P12/P13 pipeline PASS: passing delivery verifies, failed QA blocks concat, P13 retains all working media until a confirmed clear.");
} finally {
  const tempBase = path.resolve(os.tmpdir()) + path.sep;
  assert.ok(path.resolve(root).startsWith(tempBase));
  removeTempDirSafe(root);
}
