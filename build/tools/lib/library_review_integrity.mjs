import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const HASH=/^[a-f0-9]{64}$/i;
const ID=/^[a-z0-9][a-z0-9._:+-]{0,119}$/i;
const stable=value=>JSON.stringify(value&&typeof value==="object"&&!Array.isArray(value)?Object.fromEntries(Object.keys(value).sort().map(key=>[key,value[key]])):value);

export function libraryReviewContractSha256({episode,planSha256,inventorySha256,inventoryBatchHash}) {
  if(!/^EP\d{3,}$/i.test(episode||"")||![planSha256,inventorySha256,inventoryBatchHash].every(value=>HASH.test(value||"")))throw new Error("library review contract identity is malformed");
  return crypto.createHash("sha256").update(stable({kind:"owned-library-review-contract-v2",episode:episode.toUpperCase(),inventoryBatchHash,inventorySha256,planSha256})).digest("hex");
}

export function reviewProvenance({kind,agent,runId}) {
  const normalized=String(agent||"").trim().toLowerCase(),run=String(runId||"").trim();
  if(!["deterministic-zero-candidate","independent-semantic-review"].includes(kind)||!ID.test(normalized)||["unknown","default","unset"].includes(normalized)||!ID.test(run))throw new Error("library review provenance is malformed");
  return {kind,agent:normalized,runId:run};
}

export function validateReviewProvenance(value,{semanticRequired=false,inventoryProducerRunId="",verifierRunId=""}={}) {
  let provenance;
  try { provenance=reviewProvenance(value||{}); } catch(error) { return {ok:false,reason:error.message}; }
  if(semanticRequired&&provenance.kind!=="independent-semantic-review")return {ok:false,reason:"real candidates require independent semantic review provenance"};
  if(provenance.runId===String(inventoryProducerRunId||""))return {ok:false,reason:"review provenance reuses the inventory producer run"};
  if(provenance.runId===String(verifierRunId||""))return {ok:false,reason:"review author and verifier must use distinct runs"};
  return {ok:true,provenance};
}

export function validateLibraryReviewEvidence(root,episode,attestationRelative="assets/history/_review/library_review_attestation.json") {
  const file=relative=>path.join(root,relative),sha=target=>crypto.createHash("sha256").update(fs.readFileSync(target)).digest("hex"),read=target=>JSON.parse(fs.readFileSync(target,"utf8"));
  try {
    const planFile=file("build/media_plan.json"),inventoryFile=file("assets/history/_review/library_inventory.json"),reviewFile=file("assets/history/_review/library_review.json"),attestationFile=file(attestationRelative);
    const plan=read(planFile),inventory=read(inventoryFile),review=read(reviewFile),attestation=read(attestationFile),planSha256=sha(planFile),inventorySha256=sha(inventoryFile),reviewSha256=sha(reviewFile);
    const contract=libraryReviewContractSha256({episode:plan.episode,planSha256,inventorySha256,inventoryBatchHash:inventory.batchHash});
    if(String(plan.episode||"").toUpperCase()!==episode || inventory.episode!==episode || inventory.planSha256!==planSha256 || review.schemaVersion!==2 || review.episode!==episode || review.planSha256!==planSha256 || review.inventorySha256!==inventorySha256 || review.batchHash!==inventory.batchHash || review.reviewContractSha256!==contract || !review.authorAgent || !review.authorRunId || review.authorRunId===inventory.producerRunId) return {ok:false,reason:"library review plan, inventory, contract, or author identity is stale"};
    if(attestation.schemaVersion!==2 || attestation.episode!==episode || attestation.planSha256!==planSha256 || attestation.inventorySha256!==inventorySha256 || attestation.inventoryBatchHash!==inventory.batchHash || attestation.inventoryProducerRunId!==inventory.producerRunId || attestation.reviewSha256!==reviewSha256 || attestation.reviewContractSha256!==contract || attestation.reviewAuthorAgent!==review.authorAgent || attestation.reviewAuthorRunId!==review.authorRunId || !attestation.verifierAgent || !attestation.verifierRunId) return {ok:false,reason:"library review attestation is stale, incomplete, or misattributed"};
    const authors=[];
    for(const item of (plan.items||[]).filter(row=>row.tier==="owned-library")) {
      const record=inventory.items?.[item.name],verdict=review.items?.[item.name];
      if(!record||!verdict)return {ok:false,reason:`library review item ${item.name} is missing current inventory or verdict evidence`};
      const state=validateReviewProvenance(verdict.reviewProvenance,{semanticRequired:(record.candidateIds||[]).length>0||item.outcome==="owned-selected",inventoryProducerRunId:inventory.producerRunId,verifierRunId:attestation.verifierRunId});
      if(!state.ok)return {ok:false,reason:`library review item ${item.name}: ${state.reason}`};
      authors.push(state.provenance);
    }
    const keys=rows=>[...new Set((rows||[]).map(row=>`${row.kind}:${row.agent}:${row.runId}`))].sort();
    if(JSON.stringify(keys(authors))!==JSON.stringify(keys(attestation.reviewAuthors)))return {ok:false,reason:"library review attestation author set does not match item provenance"};
    const misses=(plan.items||[]).filter(row=>row.tier==="owned-library"&&row.outcome==="documented-miss").length,selections=(plan.items||[]).filter(row=>row.tier==="owned-library"&&row.outcome==="owned-selected").length;
    if(attestation.verifiedMissCount!==misses||attestation.selectedCount!==selections)return {ok:false,reason:"library review attestation counts do not cover the current plan"};
    return {ok:true,reason:"current hash-bound library review contract, authors and verifier validate"};
  } catch(error) { return {ok:false,reason:`library review validation failed: ${error.message}`}; }
}
