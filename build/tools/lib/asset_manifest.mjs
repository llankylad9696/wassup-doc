import crypto from "node:crypto";
import {canonicalJson} from "./provider_contracts.mjs";

const hash=value=>crypto.createHash("sha256").update(value).digest("hex");
const canonicalText=value=>JSON.stringify(canonicalJson(value));
const text=value=>typeof value==="string"&&value.trim().length>0;
const lexical=(left,right)=>left<right?-1:left>right?1:0;

export function canonicalAssetManifest(rows){
  if(!Array.isArray(rows))throw new TypeError("asset manifest rows must be an array");
  const assetsByKey=new Map();
  for(const source of rows){
    if(!source||typeof source!=="object"||Array.isArray(source))throw new TypeError("asset manifest rows must be objects");
    const candidateId=source.candidateId,contentSha256=source.contentSha256||source.sourceHash,assetKind=source.assetKind||source.kind;
    if(!text(candidateId)||! /^[a-f0-9]{64}$/i.test(contentSha256||"")||!text(assetKind))throw new TypeError("asset rows require candidateId, contentSha256, and assetKind");
    const key=canonicalText({candidateId,contentSha256:contentSha256.toLowerCase(),assetKind});
    const row={...source,candidateId,contentSha256:contentSha256.toLowerCase(),assetKind};
    delete row.sourceHash;delete row.kind;
    const prior=assetsByKey.get(key);
    if(prior){
      for(const field of ["rightsReceiptHash","rightsReceipt","recipe"]){if(canonicalText(prior[field]??null)!==canonicalText(row[field]??null))throw new TypeError(`duplicate asset ${candidateId} has conflicting ${field}`);}
      continue;
    }
    assetsByKey.set(key,row);
  }
  const assets=[...assetsByKey.values()].sort((a,b)=>lexical(a.candidateId,b.candidateId)||lexical(a.contentSha256,b.contentSha256)||lexical(a.assetKind,b.assetKind));
  const canonical={schemaVersion:"PAssetManifestV1",assets};
  return {...canonical,manifestHash:hash(canonicalText(canonical))};
}
