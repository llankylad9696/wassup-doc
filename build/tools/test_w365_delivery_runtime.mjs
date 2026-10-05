import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {FIXTURE_RANGE_LABEL, assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {createPActualMediaReviewTransport} from "./lib/p_actual_media_review.mjs";
import {createLunaTransportFixture,makeLunaReceipt} from "./fixtures/p_luna_transport_fixture.mjs";
import {hashCodexValue} from "./lib/codex_admission_catalogue.mjs";
import {admitLunaOutputBudget} from "./lib/p_luna_routes.mjs";

const fixtureEpisode = () => assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-")[0]);
const digest = value => import("node:crypto").then(({default: crypto}) => crypto.createHash("sha256").update(value).digest("hex"));
async function materializePacket(root) {
  const frame = Buffer.from("fixture frame bytes"), audio = Buffer.from("fixture wav bytes");
  fs.writeFileSync(path.join(root, "frame.jpg"), frame); fs.writeFileSync(path.join(root, "stem.wav"), audio);
  const frameHash = await digest(frame), audioHash = await digest(audio);
  return {frameHash,audioHash,packet:{itemId:"assembled-final",path:"frame.jpg",sha256:frameHash,mediaType:"video/mp4",framePackets:[{path:"frame.jpg",sha256:frameHash,mediaType:"image/jpeg"}],audioStems:[{path:"stem.wav",sha256:audioHash,mediaType:"audio/wav",source:"P11-audited-chapter-audio"}]}};
}

test("synthetic native service injection, not installed media qualification", async () => {
  const fixture=createLunaTransportFixture({taskName:"p12-independent-review",base:process.cwd()}),root=fixture.root;
  try {
    const episode = fixtureEpisode(), context = fixture.context;
    context.services.measureCodexInput=async ({request,model,accountId,transport})=>{
      assert.equal(transport,"codex-session");assert.deepEqual(request.modalities,["image/jpeg","audio/wav"]);assert.ok(Array.isArray(request.packets)&&request.packets.length>0);assert.equal(request.reservationTokens,8100);
      const capability=await fixture.capability({model,accountId,transport});
      const body={inputTokens:32,source:"codex-cli-offline-v1",requestHash:hashCodexValue(request),launcherHash:capability.launcherHash,model,accountId,transport,coverage:"complete-model-request",measuredAt:capability.observedAt,expiresAt:capability.expiresAt};
      return {...body,evidenceHash:hashCodexValue(body),preparedRequestId:"fixture-p12-packet-measurement"};
    };
    const unavailable = createPActualMediaReviewTransport({context, routeClients: {lunaClient: {call: async () => { throw new Error("text route must not be promoted to media review"); }}}});
    await assert.rejects(() => unavailable({episodeId: episode, runId: context.runId, scope: "P12_FINAL", packets: [{}]}), error => error.code === "AUTH_UNAVAILABLE");

    const {frameHash,audioHash,packet}=await materializePacket(root), producerId = "producer-session", producerRequestId = "producer-request";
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
    const result = await transport({episodeId: episode, runId: context.runId, scope: "P12_FINAL", packets: [packet], producerId, producerRequestId});
    assert.equal(result.responseId, "review-response");
    assert.equal(dispatched,1);
    const noBudgetServices={...context.services,codexOutputCapability:undefined};let noBudgetCalls=0;const noBudgetContext={...context,services:noBudgetServices};const noBudget=createPActualMediaReviewTransport({context:noBudgetContext,routeClients:{getTaskSpec:fixture.taskSpec},services:{...noBudgetServices,actualMediaReviewTransport:async()=>{noBudgetCalls++;}}});await assert.rejects(()=>noBudget({episodeId:episode,runId:context.runId,scope:"P12_FINAL",packets:[packet],producerId,producerRequestId}),error=>error.errorClass==="output-budget-rejected");assert.equal(noBudgetCalls,0);
    fs.writeFileSync(path.join(root, "frame.jpg"), "changed");
    await assert.rejects(() => transport({episodeId: episode, runId: context.runId, scope: "P12_FINAL", packets: [packet], producerId, producerRequestId}), error => error.code === "STALE_CHECKPOINT");
  } finally { fixture.cleanup(); }
});

test("current bounded P12 media session fails closed before transport", async () => {
  const fixture=createLunaTransportFixture({taskName:"p12-independent-review",base:process.cwd(),admissionClass:"bounded-response-v1"}),root=fixture.root,context=fixture.context;
  try {
    const {packet}=await materializePacket(root),episode=fixtureEpisode();let dispatched=0;
    context.services.actualMediaReviewIdentity=async()=>({accountId:"codex-a",transport:"codex-session",sessionId:"reviewer-session"});
    const review=createPActualMediaReviewTransport({context,routeClients:{getTaskSpec:fixture.taskSpec},services:{...context.services,actualMediaReviewTransport:async()=>{dispatched++;throw new Error("must not reach transport");}}});
    await assert.rejects(()=>review({episodeId:episode,runId:context.runId,scope:"P12_FINAL",packets:[packet],producerId:"producer-session",producerRequestId:"producer-request"}),error=>error.code==="output-budget-rejected"&&error.errorClass==="output-budget-rejected"&&error.admissionReason==="SESSION_ADMISSION_UNQUALIFIED");
    assert.equal(dispatched,0);
    assert.equal(fs.existsSync(path.join(root,"build/runtime/pipeline",episode,"runs",context.runId,"luna-routes.json")),false);
  } finally {fixture.cleanup();}
});

test("bounded media request is rejected for exec before preparation", async () => {
  const fixture=createLunaTransportFixture({taskName:"p12-independent-review",base:process.cwd(),admissionClass:"bounded-response-v1"}),context=fixture.context;let preparations=0;
  try {
    context.services.prepareBoundedCodexRequest=async()=>{preparations++;throw new Error("bounded preparation must not run");};
    await assert.rejects(()=>admitLunaOutputBudget({context,taskName:"p12-independent-review",accountId:"codex-a",transport:"codex-exec",requestedOutputTokens:6000,request:{modality:"audio",audio:[]}}),error=>error.code==="output-budget-rejected"&&error.admissionReason==="MODALITY_MEASUREMENT_UNQUALIFIED");
    assert.equal(preparations,0);
  } finally {fixture.cleanup();}
});
