#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {FIXTURE_RANGE_LABEL,assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";
import {buildPCheckedPair,validatePCheckedPair,buildPPreview} from "./lib/p_candidate_evidence.mjs";
import {validate as validateSchema} from "./lib/schema_check.mjs";

const episode=assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-").at(-1),"W365 candidate evidence fixture");
const hash=value=>crypto.createHash("sha256").update(value).digest("hex");
const candidate={candidateId:"fixture-source",providerId:"fixture-provider",providerItemId:"source-one",mediaType:"video",sourceUrl:"https://example.test/record",directUrl:"https://example.test/video.mp4",rights:{status:"KNOWN",license:"cc-by",evidenceUri:"https://example.test/rights"},contentHash:hash("original-bytes"),requestHash:hash("request"),fieldStates:{rights:"VALUE"},provenance:{contractHash:hash("contract"),rawRecordHash:hash("record")},relevance:{queryTerms:["dam","river"],matchedTerms:["dam"],score:82,coverage:.8,warning:false}};
function pair(requirementId,score,receipt){const requirement={opportunityId:requirementId,purpose:"narrative-b-roll"},checkContext={requirement,rubric:{minimumScore:50},adjudicationReceipt:receipt,contextHash:hash(requirementId+receipt.receiptId)},check={candidateId:candidate.candidateId,requirementId,checks:[],opusAdjudicationReceipt:receipt};return buildPCheckedPair({candidate:{...candidate,relevance:{...candidate.relevance,score}},requirement,check,checkContext,materialization:{sourceHash:hash("original-bytes")},routeVersion:"route-v1",rubricVersion:"rubric-v1"});}
const first=pair("requirement-a",82,{receiptId:"receipt-a",sha256:hash("a")}),second=pair("requirement-b",63,{receiptId:"receipt-b",sha256:hash("b")});
assert.equal(validatePCheckedPair(first).ok,true);assert.equal(validatePCheckedPair(second).ok,true);assert.notEqual(first.candidateHash,second.candidateHash,"requirement score and receipt remain pair-specific");assert.deepEqual(first.score.queryTerms,["dam","river"]);
const schema=JSON.parse(fs.readFileSync(new URL("../schemas/PCheckedPairV1.schema.json",import.meta.url),"utf8"));assert.deepEqual(validateSchema(first,schema),[]);
for(const mutate of [value=>{value.contentHash=hash("tampered")},value=>{value.source.rights.status="UNKNOWN"},value=>{value.versions.route="route-v2"},value=>{value.requirementHash=hash("other")},value=>{value.preview={previewSha256:hash("preview"),sourceContentSha256:hash("original-bytes")}}]){const changed=structuredClone(first);mutate(changed);assert.equal(validatePCheckedPair(changed).ok,false,"tampered evidence must be rejected");}
const temp=makeTestTempDir("w365-preview-");try{const source=path.join(temp,"source.bin");fs.writeFileSync(source,"synthetic-original");const preview=await buildPPreview({file:source,root:temp,episode,runId:"run-v1-fixture",window:{startMs:1000,endMs:2500},recipe:{extractor:"fixture"},measure:{extract:async({output})=>fs.writeFileSync(output,"synthetic-preview"),probe:async()=>({status:"PASS",width:64,height:36,durationMs:1500})}});assert.equal(preview.schemaVersion,"PPreviewReceiptV1");assert.notEqual(preview.previewSha256,preview.sourceContentSha256);assert.deepEqual(validateSchema(preview,JSON.parse(fs.readFileSync(new URL("../schemas/PPreviewReceiptV1.schema.json",import.meta.url),"utf8"))),[]);}finally{removeTempDirSafe(temp);}
console.log("W365 candidate evidence PASS: pair identity, score/query terms, tamper refusal, and measured preview binding verified.");
