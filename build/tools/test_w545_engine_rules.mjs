#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
import {resolveEpisodeMediaFlow, FLOW_IDS} from "./lib/media_flow_identity.mjs";
import {planExpansion, FRONTIER_STATUS, CANDIDATE_STATE, MAX_EXPANSION_ROUNDS} from "./lib/review_frontier.mjs";
import {isCreativeAuthorRouteAllowed} from "./lib/llm_client.mjs";
import {standingMediaReviewAuthority} from "./lib/build_delegation.mjs";
import {createGeminiAdmission,RpmExceededError} from "./lib/gemini_admission.mjs";
import {selectGeminiObserverModels} from "./lib/gemini_review_scheduler.mjs";
import {generateThumbnailBackground} from "./package_thumbnails.mjs";

const root = makeTestTempDir("w545-engine-rules-");
try {
  const configDir = path.join(root, "build", "config");
  fs.mkdirSync(configDir, {recursive:true});
  for (const file of ["media_flow.json", "media_flow_selection.json", "standing_user_authorizations.json", "provider_registry.json", "llm_routing.json"]) {
    fs.copyFileSync(path.join(process.cwd(), "build", "config", file), path.join(configDir, file));
  }
  const first = ["EP", "001"].join(""), later = ["EP", "042"].join("");
  const titanic = {channel_id:"titanic-works"}, other = {channel_id:"another-channel"};
  for (const episode of [first,later]) {
    const selected = resolveEpisodeMediaFlow({root,episode,channelProfile:titanic,offlineDryRun:true});
    assert.equal(selected.flowId,FLOW_IDS.POOL_FIRST,"W545 Titanic Works ordinal selects pool-first");
    assert.equal(selected.ok,true,"W545 valid W103 evidence admits the selected pool-first flow");
  }
  assert.equal(resolveEpisodeMediaFlow({root,episode:first,channelProfile:other,offlineDryRun:true}).flowId,FLOW_IDS.LEGACY,
    "W545 another channel retains the legacy default");
  const flowFile = path.join(configDir,"media_flow.json"), flow = JSON.parse(fs.readFileSync(flowFile,"utf8"));
  flow.poolFirst.cutoverGate.status = "pending";
  fs.writeFileSync(flowFile,JSON.stringify(flow));
  assert.equal(resolveEpisodeMediaFlow({root,episode:first,channelProfile:titanic,offlineDryRun:true}).ok,false,
    "W545 Titanic Works pool-first fails closed when W103 gate is missing");

  const pools = new Map([["beat",[{id:"candidate",state:CANDIDATE_STATE.UNREVIEWED_ELIGIBLE,relevance:10}]]]);
  assert.equal(planExpansion({bindingBeats:[],pools}).exposures.length,0,
    "W545 sufficient first-choice candidates do not widen acquisition without a solver gap");
  assert.equal(planExpansion({bindingBeats:[{beat:"beat"}],pools}).status,FRONTIER_STATUS.EXPANDABLE,
    "W545 a proven binding beat opens only its review frontier");
  assert.equal(planExpansion({bindingBeats:[{beat:"beat"}],pools,round:MAX_EXPANSION_ROUNDS}).status,FRONTIER_STATUS.BOUNDS_EXHAUSTED,
    "W545 a consumed review frontier cannot widen again");

  const routing = JSON.parse(fs.readFileSync(path.join(process.cwd(),"build/config/llm_routing.json"),"utf8"));
  assert.equal(isCreativeAuthorRouteAllowed(routing,{provider:"claude-local",model:"claude-opus-5-5"}),true,
    "W545 configured Opus creative route may author scripts");
  assert.equal(isCreativeAuthorRouteAllowed(routing,{provider:"codex",model:"gpt-6-sol"}),false,
    "W545 Sol review route cannot author final scripts");
  assert.equal(standingMediaReviewAuthority(root,{purpose:"candidate-review",provider:"gemini"})?.authority,"standing-user-authorization",
    "W545 recorded standing scope admits Gemini candidate review");
  assert.equal(standingMediaReviewAuthority(root,{purpose:"publish",provider:"gemini"}),null,
    "W545 recorded standing review scope refuses publication");
  assert.equal(standingMediaReviewAuthority(root,{purpose:"paid-spend",provider:"gemini"}),null,
    "W545 recorded standing review scope refuses unrelated paid spend");
  const keyA={projectId:"project-a",keyFingerprint:"aaaaaaaaaaaaaaaa",keyLabel:"fixture-a"};
  const keyB={projectId:"project-b",keyFingerprint:"bbbbbbbbbbbbbbbb",keyLabel:"fixture-b"};
  const admission=createGeminiAdmission({root,stateDir:path.join(root,"build/runtime/gemini-admission"),
    config:{publishedLimits:{"gemma-test":{rpm:1,tpm:100,rpd:2}},geminiAdmission:{tpmFactor:1,rpdFactor:1,finalReviewReservation:false,leaseTtlMs:1000}},
    clock:{now:()=>Date.parse("2026-10-13T10:00:00Z")}});
  const request={task:"frame-review",model:"gemma-test",inputTokens:5,maxOutputTokens:5};
  admission.reserve({...request,requestId:"first",candidates:[keyA]});
  assert.throws(()=>admission.reserve({...request,requestId:"blocked",candidates:[keyA]}),RpmExceededError,
    "W545 Gemini review refuses a key above its model RPM limit");
  assert(admission.reserve({...request,requestId:"second",candidates:[keyB]}).reservationId,
    "W545 Gemini review rotates to a qualified independent key with headroom");
  const reviewConfig={geminiObserverRoutes:{stills:{models:["gemma-4-26b-a4b-it"]},finalWatchThrough:{models:["gemini-3.8-flash"]}}};
  const reviewEvidence={cells:[{model:"gemma-4-26b-a4b-it",keyFingerprint:keyA.keyFingerprint,status:"QUALIFIED"},{model:"gemini-3.8-flash",keyFingerprint:keyA.keyFingerprint,status:"QUALIFIED"}]};
  assert.deepEqual(selectGeminiObserverModels({config:reviewConfig,evidence:reviewEvidence,job:{mediaKind:"still"},keyCandidates:[keyA]}),["gemma-4-26b-a4b-it"],
    "W545 Gemini review model selection follows the task kind");
  const imageProfile=JSON.parse(fs.readFileSync(path.join(process.cwd(),"build/config/generated_image_profile.json"),"utf8"));
  const background=await generateThumbnailBackground({root,episode:first,title:"A measured story",hook:"Evidence",look:{},
    profile:imageProfile,availability:{"agent-space-api":false,"codex-in-house":true},
    codexGenerate:async ({outputFile})=>{fs.writeFileSync(outputFile,Buffer.from("fixture image"));return {ok:true,modelUsed:"gpt-image-2",requestId:"fixture"};}});
  assert.equal(background.route,"codex-in-house","W545 optional generated thumbnail uses the registered Codex image route");
  console.log("test_w545_engine_rules: PASS");
} finally { removeTempDirSafe(root); }
