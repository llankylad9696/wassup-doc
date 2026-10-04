#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {FIXTURE_RANGE_LABEL,assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";
import {createProductionMediaServices} from "./lib/p_production_media_services.mjs";
import {createLunaTransportFixture,makeLunaReceipt} from "./fixtures/p_luna_transport_fixture.mjs";

const episode=assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-").at(-1),"W365 candidate recovery fixture");
const hash=value=>crypto.createHash("sha256").update(value).digest("hex");
const temp=makeTestTempDir("w365-services-"),lunaFixture=createLunaTransportFixture({taskName:"p05-relevance",base:process.cwd()});
try{
  const content=Buffer.from("synthetic tiny media");let calls=0,readCalls=0,lastReadArgs=null;
  const candidate={candidateId:"fixture-owned",providerId:"owned-library",providerItemId:"declared/source.bin",mediaType:"video",directUrl:"file:///owned/source.bin",contentHash:hash(content),rights:{status:"KNOWN",license:"cc-by",statement:"synthetic",evidenceUri:"fixture:rights"},provenance:{contractHash:hash("contract")}};
  const requirement={opportunityId:"fixture-requirement",relevanceRubric:{minimumScore:40,minimumCoverage:.2}};
  const context={...lunaFixture.context,root:temp,services:{
    readOwnedCandidate:async args=>{readCalls++;lastReadArgs=args;return content;},
    p05RelevanceTransport:async({evidence})=>{
      calls++;const value={candidateHash:evidence.candidateHash,requirementHash:evidence.requirementHash,score:78,coverage:.8,matchedTerms:["dam"],queryTerms:["dam","river"]},text=JSON.stringify(value);
      return {text,routeEvidence:makeLunaReceipt({context,taskName:"p05-relevance",accountId:"codex-b",transport:"codex-session",requestId:`fixture-response-${calls}`,responseId:`fixture-response-id-${calls}`,text,requestedOutputTokens:1500})};
    }
  }};
  const services=createProductionMediaServices({context});context.services=services;
  const score=await services.p05Relevance({candidate,requirement,rubric:requirement.relevanceRubric});assert.equal(score.status,"VALUE");assert.deepEqual(score.value.queryTerms,["dam","river"]);assert.equal(calls,1,"installed service must call only the frozen raw transport");
  const installed=await services.materializeCandidate({candidate,requirement,purpose:"editorial-check",rightsReceipt:candidate.rights});assert.equal(installed.candidateId,candidate.candidateId);assert.equal(installed.contentSha256,candidate.contentHash);assert.equal(lastReadArgs.recipe.ownedPath,candidate.providerItemId);assert.equal(readCalls,1,"materializer uses one raw source transfer");
  const rejected={...candidate,rights:{status:"UNKNOWN",evidenceUri:null}};await assert.rejects(()=>services.materializeCandidate({candidate:rejected}),error=>error.code==="UNKNOWN_RIGHTS");assert.equal(readCalls,1,"rights admission precedes the source transport");
  const unavailable=createProductionMediaServices({context:{...lunaFixture.context,root:temp,services:{}}});const deferred=await unavailable.p06GapRecovery({gaps:[requirement]});assert.equal(deferred[0].disposition,"DEFERRED");assert.match(deferred[0].error.message,/unavailable/);
}finally{removeTempDirSafe(temp);lunaFixture.cleanup();}
console.log("W365 candidate recovery PASS: installed wrappers avoid recursion, retain transport causes, materialize with frozen run context, and reject rights before transfer.");
