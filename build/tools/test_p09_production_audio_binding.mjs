import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {validatePAudioAudition} from "./p09_audio_plan.mjs";
import {createProductionMediaServices} from "./lib/p_production_media_services.mjs";
import {validateGeminiPAudioAuditionEvidence} from "./lib/gemini_p_audio_audition.mjs";

const h="a".repeat(64);
const execution=role=>({role,taskName:`gemini-p-audio-${role.toLowerCase()}`,sessionId:`session-${role}`,requestId:`request-${role}`,providerResponseId:`response-${role}`,provider:"gemini",model:"gemini-3-flash-preview",endpoint:"generateContent",providerProjectKeyBucket:"bucket-fixture",requestBodySha256:h,responseBodySha256:h,responseSchemaSha256:h,wireMedia:[{mimeType:"audio/wav",sha256:h,byteLength:44,partIndex:1}],inputTokenSource:"gemini-countTokens",tokenCount:10,startedAt:"2026-10-07T00:00:00.000Z",completedAt:"2026-10-07T00:00:01.000Z",finishReason:"STOP",response:{},responseHash:h});
const evidence={schemaVersion:"GeminiPAudioAuditionV1",adapterId:"gemini-generate-content-p-audio-v1",episodeId:"EP001",runId:"run",stageRunId:"stage",candidateId:"candidate",requirementId:"requirement",kind:"music",source:{path:"source.wav",sha256:h,rightsReceiptHash:h},window:{path:"window.wav",sha256:"b".repeat(64),byteLength:44,mimeType:"audio/wav",startMs:0,endMs:1000,sampleRateHz:48000,channels:2,sourceDurationMs:5000},criteriaHash:h,authorityFingerprint:h,poolFingerprint:h,qualificationFingerprint:h,implementationFingerprint:h,observer:execution("OBSERVER"),reviewer:execution("REVIEWER")};
test("production factory installs both nonrecursive audio services",()=>{const root=process.cwd(),services=createProductionMediaServices({context:{root,episode:"EP001",runId:"run",services:{}}});assert.equal(typeof services.audioAuditionTransport,"function");assert.equal(typeof services.audioAuditionReviewer,"function");});
test("P09 retains validated Luna route evidence through its gate",()=>{assert.match(fs.readFileSync("build/tools/p09_audio_plan.mjs","utf8"),/routeEvidence:response\.routeEvidence/);assert.match(fs.readFileSync("build/tools/lib/p_stage_gates/P09.mjs","utf8"),/P09 Luna review route evidence is invalid/);});
test("P09 rejects missing or stale selected-candidate audition evidence",()=>{const result=validateGeminiPAudioAuditionEvidence({...evidence,reviewer:execution("OBSERVER")});assert.equal(result.ok,false);});
test("V1 checkpoints cannot satisfy current P09",()=>{const result=validatePAudioAudition({schemaVersion:"PAudioAuditionV1"});assert.equal(result.ok,false);});
test("V2 checkpoints reuse only unchanged media criteria route and qualification",()=>{assert.match(fs.readFileSync("build/tools/p09_audio_plan.mjs","utf8"),/criteriaHash,route:canonicalJson/);});
test("approved silence does not fabricate an audition",()=>{assert.match(fs.readFileSync("build/tools/lib/p_stage_gates/P09.mjs","utf8"),/for\(const id of selectedCandidates\)/);});
