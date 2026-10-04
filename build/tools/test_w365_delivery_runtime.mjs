import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {FIXTURE_RANGE_LABEL, assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {createPActualMediaReviewTransport} from "./lib/p_actual_media_review.mjs";
import {createLunaTransportFixture,makeLunaReceipt} from "./fixtures/p_luna_transport_fixture.mjs";

const fixtureEpisode = () => assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-")[0]);
const digest = value => import("node:crypto").then(({default: crypto}) => crypto.createHash("sha256").update(value).digest("hex"));

test("P12 actual-media transport defers without a multimodal route and rejects stale packets", async () => {
  const fixture=createLunaTransportFixture({taskName:"p12-independent-review",base:process.cwd()}),root=fixture.root;
  try {
    const episode = fixtureEpisode(), context = fixture.context;
    const unavailable = createPActualMediaReviewTransport({context, routeClients: {lunaClient: {call: async () => { throw new Error("text route must not be promoted to media review"); }}}});
    await assert.rejects(() => unavailable({episodeId: episode, runId: context.runId, scope: "P12_FINAL", packets: [{}]}), error => error.code === "AUTH_UNAVAILABLE");

    const frame = Buffer.from("fixture frame bytes"), audio = Buffer.from("fixture wav bytes");
    fs.writeFileSync(path.join(root, "frame.jpg"), frame); fs.writeFileSync(path.join(root, "stem.wav"), audio);
    const frameHash = await digest(frame), audioHash = await digest(audio), producerId = "producer-session", producerRequestId = "producer-request";
    context.services.actualMediaReviewIdentity=async()=>({accountId:"codex-a",transport:"codex-session",sessionId:"reviewer-session"});
    let dispatched=0;
    const actualMediaReviewTransport = async request => {
      dispatched++;const {packets}=request;assert.equal(request.mayAccept,false);assert.equal(request.requestedOutputTokens,6000);assert.equal(request.outputBudget.providerOutputTokens,8100);
      assert.equal(packets[0].frames[0].sha256, `sha256:${frameHash}`);
      assert.equal(packets[0].audio[0].sha256, `sha256:${audioHash}`);
      assert.equal(fs.readFileSync(path.join(root,packets[0].frames[0].path)).toString(),"fixture frame bytes");assert.equal(fs.readFileSync(path.join(root,packets[0].audio[0].path)).toString(),"fixture wav bytes");
      const text=JSON.stringify({verdict:"PASS",findings:[{itemId:"assembled-final",code:"clear",severity:"info",evidenceRefs:["observed-media"]}]}),routeEvidence=makeLunaReceipt({context,taskName:"p12-independent-review",accountId:"codex-a",transport:"codex-session",sessionId:"reviewer-session",requestId:"review-request",responseId:"review-response",text,requestedOutputTokens:6000,providerOutputTokens:8100});
      return {producerId,producerRequestId,reviewerId:"reviewer-session",requestId:routeEvidence.requestId,responseId:routeEvidence.responseId,routeEvidence,route:{provider:"codex-subscription",model:"gpt-6-luna",transport:"codex-session",accountId:"codex-a",reasoningEffort:"high",mayAccept:false},mayAccept:false,observedAt:new Date().toISOString(),text,verdict:"PASS",findings:[{itemId:"assembled-final",code:"clear",severity:"info",evidenceRefs:["observed-media"]}],nativeReservationEvidenceHash:request.capabilityEvidenceHash,appliedReservation:{tokens:8100,requestHash:request.packetSetHash},observedMediaHashes:{frames:[frameHash],audio:[audioHash]}};
    };
    const transport = createPActualMediaReviewTransport({context, routeClients: {getTaskSpec:fixture.taskSpec}, services: {...context.services,actualMediaReviewTransport}});
    const packet = {itemId: "assembled-final", path: "frame.jpg", sha256: frameHash, mediaType: "video/mp4",
      framePackets: [{path: "frame.jpg", sha256: frameHash, mediaType: "image/jpeg"}],
      audioStems: [{path: "stem.wav", sha256: audioHash, mediaType: "audio/wav", source: "P11-audited-chapter-audio"}]};
    const result = await transport({episodeId: episode, runId: context.runId, scope: "P12_FINAL", packets: [packet], producerId, producerRequestId});
    assert.equal(result.responseId, "review-response");
    assert.equal(dispatched,1);
    const noBudgetServices={...context.services,codexOutputCapability:undefined};let noBudgetCalls=0;const noBudgetContext={...context,services:noBudgetServices};const noBudget=createPActualMediaReviewTransport({context:noBudgetContext,routeClients:{getTaskSpec:fixture.taskSpec},services:{...noBudgetServices,actualMediaReviewTransport:async()=>{noBudgetCalls++;}}});await assert.rejects(()=>noBudget({episodeId:episode,runId:context.runId,scope:"P12_FINAL",packets:[packet],producerId,producerRequestId}),error=>error.errorClass==="output-budget-rejected");assert.equal(noBudgetCalls,0);
    fs.writeFileSync(path.join(root, "frame.jpg"), "changed");
    await assert.rejects(() => transport({episodeId: episode, runId: context.runId, scope: "P12_FINAL", packets: [packet], producerId, producerRequestId}), error => error.code === "STALE_CHECKPOINT");
  } finally { fixture.cleanup(); }
});
