import path from "node:path";
import {verifyShardProvenance} from "../lib/render_providers/provenance.mjs";
import {appendReuseLedgerRow} from "./reuse_ledger.mjs";
import {renderChunkIdentity} from "./render_fingerprint.mjs";

const HASH=/^[a-f0-9]{64}$/i;

/** Build cloud units with the same content identity as the local chapter renderer. */
export function buildCloudRenderShards({root,chapters,renderGraphHash,deliveryProfileHash,rendererHash,gpu=true}={}){
  if(!Array.isArray(chapters)||!chapters.length)throw new TypeError("cloud render requires chapter inputs");
  if(![renderGraphHash,deliveryProfileHash,rendererHash].every(value=>HASH.test(String(value||""))))throw new TypeError("cloud render identity hashes are required");
  return chapters.map(chapter=>{
    const frameStart=chapter.frameStart,frameEnd=chapter.frameEnd;
    const identity=renderChunkIdentity({root,chapterDir:path.resolve(root,chapter.path),chapterId:chapter.id,chapterInputHash:chapter.inputFingerprint,graphHash:renderGraphHash,deliveryProfileHash,rendererHash,gpu,frameStart,frameEnd});
    return {shardId:chapter.id,chapterId:chapter.id,chapterInputFingerprint:chapter.inputFingerprint,frameRange:[frameStart,frameEnd],frameCount:frameEnd-frameStart+1,expectedFrameCount:chapter.totalFrameCount,renderIdentity:identity};
  });
}

function validHit(result,shard){
  return !!result&&result.shardId===shard.shardId&&result.chapterId===shard.chapterId&&result.renderIdentity?.identitySha256===shard.renderIdentity.identitySha256&&
    result.frameRange?.[0]===shard.frameRange[0]&&result.frameRange?.[1]===shard.frameRange[1]&&result.frameCount===shard.frameCount&&
    Number.isInteger(result.expectedFrameCount)&&result.frameCount===result.expectedFrameCount&&HASH.test(String(result.outputSha256||""))&&
    (result.provenance?.renderIdentity?.identitySha256===shard.renderIdentity.identitySha256);
}

/** Reuse only complete provenance-bound shards, then run the ordinary full coverage verifier. */
export async function renderCloudShards({shards,renderShard,readCachedShard=async()=>null,writeCachedShard=async()=>{},verify=verifyShardProvenance,ledgerPath=null,identity={}}={}){
  if(!Array.isArray(shards)||!shards.length||typeof renderShard!=="function")throw new TypeError("cloud shard rendering requires shards and a renderer");
  const results=[];
  for(const shard of shards){
    let result=await readCachedShard(shard);
    const reused=validHit(result,shard);
    if(!reused){result=await renderShard(shard);if(!result||result.renderIdentity?.identitySha256!==shard.renderIdentity.identitySha256)throw new Error(`cloud shard ${shard.shardId} provenance identity mismatch`);await writeCachedShard(shard,result);}
    if(ledgerPath)appendReuseLedgerRow({ledgerPath,row:{step:"cloud-render",unitId:`chapter-${shard.chapterId}`,identitySha256:shard.renderIdentity.identitySha256,outcome:reused?"hit":"ran",missReason:null,componentDigests:shard.renderIdentity.componentDigests}});
    results.push(result);
  }
  verify(results,{...identity,expectedShardIds:shards.map(row=>row.shardId),expectedFrameCount:shards[0].expectedFrameCount});
  const summary={total:results.length,hits:results.filter((_,index)=>validHit(results[index],shards[index])).length};
  console.log(`Cloud render reuse hit rate: ${summary.hits}/${summary.total} (${Math.round(summary.hits/summary.total*100)}%)`);
  return results;
}

export function verifyCloudShardCoverage(results,shards,identity={}){
  if(!Array.isArray(results)||!Array.isArray(shards)||results.length!==shards.length)throw new Error("cloud shard coverage has a gap or duplicate");
  for(const shard of shards){const matches=results.filter(row=>row.shardId===shard.shardId);if(matches.length!==1||!validHit(matches[0],shard))throw new Error(`cloud shard ${shard.shardId} has a coverage or identity mismatch`);}
  const workspaces=new Set(results.map(row=>row.workspaceId).filter(Boolean));if(workspaces.size>1)throw new Error("cloud shard workspace mismatch");
  return verifyShardProvenance(results,{...identity,expectedShardIds:shards.map(row=>row.shardId),expectedFrameCount:shards[0]?.expectedFrameCount});
}
