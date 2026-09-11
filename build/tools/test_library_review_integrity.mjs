#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {libraryReviewContractSha256,reviewProvenance,validateLibraryReviewEvidence,validateReviewProvenance} from "./lib/library_review_integrity.mjs";

const identity={episode:"EP777",planSha256:"a".repeat(64),inventorySha256:"b".repeat(64),inventoryBatchHash:"c".repeat(64)};
const contract=libraryReviewContractSha256(identity);
assert.match(contract,/^[a-f0-9]{64}$/);
assert.notEqual(contract,libraryReviewContractSha256({...identity,inventorySha256:"d".repeat(64)}),"changed inventory bytes change the review contract");
assert.notEqual(contract,libraryReviewContractSha256({...identity,planSha256:"e".repeat(64)}),"changed plan bytes change the review contract");
assert.throws(()=>libraryReviewContractSha256({...identity,inventoryBatchHash:"bad"}),/malformed/);

const deterministic=reviewProvenance({kind:"deterministic-zero-candidate",agent:"Codex-Worker",runId:"review-run-1"});
assert.equal(deterministic.agent,"codex-worker");
assert.equal(validateReviewProvenance(deterministic,{inventoryProducerRunId:"inventory-run",verifierRunId:"verify-run"}).ok,true);
assert.match(validateReviewProvenance(deterministic,{semanticRequired:true}).reason,/semantic/);
const semantic=reviewProvenance({kind:"independent-semantic-review",agent:"luna-reviewer",runId:"review-run-2"});
assert.equal(validateReviewProvenance(semantic,{semanticRequired:true,inventoryProducerRunId:"inventory-run",verifierRunId:"verify-run"}).ok,true);
assert.match(validateReviewProvenance(semantic,{inventoryProducerRunId:"review-run-2"}).reason,/inventory producer/);
assert.match(validateReviewProvenance(semantic,{verifierRunId:"review-run-2"}).reason,/distinct/);
assert.throws(()=>reviewProvenance({kind:"independent-semantic-review",agent:"unknown",runId:"review-run"}),/malformed/);

const root=fs.mkdtempSync(path.join(os.tmpdir(),"wassup-library-review-")),write=(relative,value)=>{const target=path.join(root,relative);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,`${JSON.stringify(value,null,2)}\n`);return target;},fileSha=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
try {
  const plan={schemaVersion:3,episode:"EP777",items:[{name:"owned-miss",tier:"owned-library",outcome:"documented-miss"}]},planFile=write("build/media_plan.json",plan),planHash=fileSha(planFile);
  const inventory={schemaVersion:1,episode:"EP777",planSha256:planHash,batchHash:"c".repeat(64),producerRunId:"inventory-run",items:{"owned-miss":{candidateIds:[]}}},inventoryFile=write("assets/history/_review/library_inventory.json",inventory),inventoryHash=fileSha(inventoryFile);
  const itemProvenance=reviewProvenance({kind:"deterministic-zero-candidate",agent:"codex-worker",runId:"draft-run"}),reviewContractSha256=libraryReviewContractSha256({episode:"EP777",planSha256:planHash,inventorySha256:inventoryHash,inventoryBatchHash:inventory.batchHash});
  const review={schemaVersion:2,episode:"EP777",planSha256:planHash,inventorySha256:inventoryHash,batchHash:inventory.batchHash,reviewContractSha256,authorAgent:"codex-worker",authorRunId:"draft-run",authorRole:"review-draft-author",items:{"owned-miss":{outcome:"documented-miss",reason:"No role-compatible local candidate exists in the current inventory.",reviewedCandidates:[],reviewProvenance:itemProvenance}}},reviewFile=write("assets/history/_review/library_review.json",review);
  const attestation={schemaVersion:2,episode:"EP777",planSha256:planHash,inventorySha256:inventoryHash,inventoryBatchHash:inventory.batchHash,inventoryProducerRunId:"inventory-run",reviewSha256:fileSha(reviewFile),reviewContractSha256,reviewAuthorAgent:"codex-worker",reviewAuthorRunId:"draft-run",reviewAuthors:[itemProvenance],verifierAgent:"terra-verifier",verifierRunId:"verify-run",verifiedMissCount:1,selectedCount:0};
  write("assets/history/_review/library_review_attestation.json",attestation);
  assert.equal(validateLibraryReviewEvidence(root,"EP777").ok,true);
  write("assets/history/_review/library_review.json",{...review,items:{...review.items,"owned-miss":{...review.items["owned-miss"],reason:"mutated after attestation"}}});
  assert.match(validateLibraryReviewEvidence(root,"EP777").reason,/attestation/);
} finally { fs.rmSync(root,{recursive:true,force:true}); }
console.log("LIBRARY REVIEW INTEGRITY PASS");
