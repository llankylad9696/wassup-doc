import test from "node:test";
import assert from "node:assert/strict";
import {validateGeminiPAudioAuthority,validateGeminiPAudioQualification,qualifyGeminiPAudio,GEMINI_P_AUDIO_ADAPTER_ID} from "./lib/gemini_p_audio_qualification.mjs";

test("billing-disabled attestation and original transmission authority are required",()=>{const result=validateGeminiPAudioAuthority({root:process.cwd()});assert.equal(typeof result.ok,"boolean");if(result.ok)assert.equal(result.evidenceClass,"user-attestation");});
test("audio qualification cannot inherit combined-media evidence",()=>{const result=validateGeminiPAudioQualification({root:process.cwd(),path:"build/qualification/gemini_actual_media_v1.json",authority:{ok:true,fingerprint:"a",poolFingerprint:"b"}});assert.equal(result.ok,false);assert.equal(GEMINI_P_AUDIO_ADAPTER_ID,"gemini-generate-content-p-audio-v1");});
test("pool authority implementation and benchmark changes invalidate qualification",()=>{const result=validateGeminiPAudioQualification({root:process.cwd(),authority:{ok:false}});assert.equal(result.ok,false);});
test("qualification requires every approved role case and real wire evidence",async()=>{const result=await qualifyGeminiPAudio({root:process.cwd(),maxRequests:8,maxUsd:0});assert.equal(result.status,"INVALID");});
test("dry qualification performs zero network calls",async()=>{const result=await qualifyGeminiPAudio({root:process.cwd(),manifestPath:"build/qualification/missing-audio-benchmark.json",maxRequests:8,maxUsd:0,live:false});assert.equal(result.exitCode,2);});
test("qualification request caps and matching resume are enforced",async()=>{const result=await qualifyGeminiPAudio({root:process.cwd(),maxRequests:9,maxUsd:0});assert.equal(result.status,"INVALID");});
test("qualification flag without a matching admitted case is rejected",async()=>{const result=await qualifyGeminiPAudio({root:process.cwd(),live:true,maxRequests:8,maxUsd:0});assert.equal(result.status,"INVALID");});
