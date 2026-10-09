import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {pStageDependencyErrors,pStageReceiptContentIdentity} from "./lib/p_stage_runtime.mjs";
import {pRecoveryMemoEligibility} from "./lib/p_recovery_resolver.mjs";

const episode=assertFixtureEpisode(`EP9${String((process.pid+2)%100).padStart(2,"0")}`),digest=value=>`sha256:${crypto.createHash("sha256").update(value).digest("hex")}`;
test("B2 accepts identical upstream content and retains legacy receipt-hash fallback",()=>{
  const previous={episodeId:episode,jobId:"fixture-job",runId:"run-a",stageId:"P02",outputs:[{role:"alignment",sha256:digest("same")} ]};
  const next={episodeId:episode,jobId:"fixture-job",runId:"run-a",stageId:"P03",dependencies:[{stageId:"P02",receiptPath:`build/runtime/pipeline/${episode}/receipts/P02.json`,receiptHash:digest("old receipt"),contentIdentity:pStageReceiptContentIdentity(previous)}]};
  assert.deepEqual(pStageDependencyErrors({receipt:next,previousReceipt:previous,previousReceiptHash:digest("new receipt")}),[]);
  const legacy={...next,dependencies:[{...next.dependencies[0],contentIdentity:undefined}]};delete legacy.dependencies[0].contentIdentity;
  assert.deepEqual(pStageDependencyErrors({receipt:legacy,previousReceipt:previous,previousReceiptHash:digest("new receipt")}),["stage dependency receipt hash is stale"]);
  legacy.dependencies[0].receiptHash=digest("new receipt");
  assert.deepEqual(pStageDependencyErrors({receipt:legacy,previousReceipt:previous,previousReceiptHash:digest("new receipt")}),[]);
});
test("incomplete B7 identity cannot reuse a validator result",()=>{
  assert.equal(pRecoveryMemoEligibility({stageId:"P02",identityComplete:false,footprintVerified:true}),false);
});
