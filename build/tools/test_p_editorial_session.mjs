import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {FIXTURE_RANGE_LABEL,assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {registerEditorialSession,readEditorialSessionRegistration,requestEditorialSessionCompletion,listPendingEditorialSession,submitEditorialSessionResult,runRegisteredSessionCompletion} from "./lib/p_editorial_session.mjs";
import {runEditorialCompletion,policyHash} from "./lib/p_editorial_options.mjs";
import {createLunaTransportFixture} from "./fixtures/p_luna_transport_fixture.mjs";
import {runLunaCompletion} from "./lib/p_luna_routes.mjs";

const episode=assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-")[0]),hash="sha256:"+"a".repeat(64),contextFor=root=>({root,episode,runId:"run-v1-"+"b".repeat(64),stageId:"P07",policy:{editorialModelOptions:{policyHash:hash}},services:{}}),descriptor={schemaVersion:1,host:"codex",sessionId:"session-fixture",accountId:"codex-a",model:"gpt-6-astra",reasoningEffort:"high",identitySource:"provider",expiresAt:new Date(Date.now()+60000).toISOString()};
test("Codex session bridge persists, resumes and consumes a hash-bound host response",async()=>{const root=fs.mkdtempSync(path.join(os.tmpdir(),"w363-editorial-session-")),context=contextFor(root);try{
 const registered=registerEditorialSession({context,descriptor});assert.equal(readEditorialSessionRegistration({context}).registrationHash,registered.registrationHash);const prompt={systemText:"stable",userText:"{}"};let requestId;const pendingCompletion=requestEditorialSessionCompletion({context,taskName:"p07-base-allocation",input:prompt,model:"gpt-6-astra",reasoningEffort:"high",maxOutputTokens:100,deadline:Date.now()+5000,onRequest:id=>{requestId=id;}});
 for(let i=0;i<50&&!requestId;i++)await new Promise(resolve=>setTimeout(resolve,5));assert(requestId);const rows=listPendingEditorialSession({context});assert.equal(rows.length,1);assert.equal(rows[0].requestId,requestId);const response={sessionId:descriptor.sessionId,accountId:descriptor.accountId,model:descriptor.model,reasoningEffort:descriptor.reasoningEffort,text:"{\"ok\":true}",usage:{available:false}};const stored=submitEditorialSessionResult({context,requestId,response});assert.equal(stored.text,response.text);assert.deepEqual(listPendingEditorialSession({context}),[]);const consumed=await pendingCompletion;assert.equal(consumed.transport,"codex-session");assert.equal(consumed.identitySource,"engine");assert.equal(consumed.modelEvidence,"host-session");assert.equal(consumed.requestId,requestId);
 assert.throws(()=>submitEditorialSessionResult({context,requestId,response:{...response,text:"{\"other\":true}"}}),e=>e.code==="PROVIDER_SHAPE_ERROR");
 }finally{fs.rmSync(root,{recursive:true,force:true});}});
test("Codex session registration and responses fail closed on stale or fabricated identity",()=>{const root=fs.mkdtempSync(path.join(os.tmpdir(),"w363-editorial-session-invalid-")),context=contextFor(root);try{assert.throws(()=>registerEditorialSession({context,descriptor:{...descriptor,accountId:"codex-c"}}),e=>e.code==="AUTH_UNAVAILABLE");const registered=registerEditorialSession({context,descriptor});const expired={...descriptor,expiresAt:new Date(Date.now()-1).toISOString()};assert.throws(()=>registerEditorialSession({context,descriptor:expired}),e=>e.code==="AUTH_UNAVAILABLE");assert.equal(readEditorialSessionRegistration({context}).registrationHash,registered.registrationHash,"rejected registration cannot overwrite the active session");}finally{fs.rmSync(root,{recursive:true,force:true});}});
test("dispatcher resumes an accepted mailbox response without a second host request",async()=>{const root=fs.mkdtempSync(path.join(os.tmpdir(),"w363-editorial-session-resume-")),context=contextFor(root),config=JSON.parse(fs.readFileSync(path.resolve("build/config/llm_routing.json"),"utf8")),previousHost=process.env.P_EDITORIAL_HOST;try{config.editorialModelOptions.models=["gpt-6-astra"];fs.mkdirSync(path.join(root,"build/config"),{recursive:true});fs.writeFileSync(path.join(root,"build/config/llm_routing.json"),JSON.stringify(config));const taskSpecs=Object.fromEntries(config.editorialModelOptions.tasks.map(name=>[name,config.tasks[name]]));context.policy.editorialModelOptions={group:structuredClone(config.editorialModelOptions),taskSpecs,policyHash:policyHash(config)};registerEditorialSession({context,descriptor});process.env.P_EDITORIAL_HOST="codex";let requestId;const input={systemText:"stable",userText:"{\"run\":true}",jsonMode:true,requestedOutputTokens:100};const first=runEditorialCompletion({context,taskName:"p07-base-allocation",input});for(let i=0;i<100&&!requestId;i++){requestId=listPendingEditorialSession({context})[0]?.requestId;await new Promise(resolve=>setTimeout(resolve,5));}assert(requestId);submitEditorialSessionResult({context,requestId,response:{sessionId:descriptor.sessionId,accountId:descriptor.accountId,model:descriptor.model,reasoningEffort:descriptor.reasoningEffort,text:"{\"decision\":true}",responseId:"host-response",usage:{available:false}}});const resumed=await runEditorialCompletion({context,taskName:"p07-base-allocation",input});assert.equal(resumed.routeEvidence.transport,"codex-session");assert.equal(resumed.routeEvidence.requestId,requestId);assert.equal(listPendingEditorialSession({context}).length,0);assert.equal((await first).routeEvidence.executionHash,resumed.routeEvidence.executionHash);}finally{if(previousHost===undefined)delete process.env.P_EDITORIAL_HOST;else process.env.P_EDITORIAL_HOST=previousHost;fs.rmSync(root,{recursive:true,force:true});}});
test("P06 Codex session completion preserves task stage and reservation identity",async()=>{
 const fixture=createLunaTransportFixture({taskName:"p06-relevance",base:process.cwd()}),context=fixture.context,previousHost=process.env.P_EDITORIAL_HOST,session={schemaVersion:1,host:"codex",sessionId:"p06-session",accountId:"codex-a",model:"gpt-6-luna",reasoningEffort:"medium",identitySource:"provider",expiresAt:new Date(Date.now()+60000).toISOString()};let cliCalls=0;
 try{
  context.services.codexTextTransport=async()=>{cliCalls++;throw new Error("Codex session must not dispatch through CLI");};registerEditorialSession({context,descriptor:session});process.env.P_EDITORIAL_HOST="codex";
  const pending=runLunaCompletion({context,taskName:"p06-relevance",routing:fixture.config,input:{systemText:"review supplied candidate",userText:"{}",requestedOutputTokens:1500}});
  let packet;for(let i=0;i<100&&!packet;i++){packet=listPendingEditorialSession({context})[0];if(!packet)await new Promise(resolve=>setTimeout(resolve,5));}assert(packet);
  const response={sessionId:session.sessionId,accountId:session.accountId,model:session.model,reasoningEffort:session.reasoningEffort,text:"{}",responseId:"p06-host-response",taskName:"p06-relevance",stageId:"P06",runId:context.runId,episode:context.episode,promptHash:packet.promptHash,policyHash:packet.policyHash,requestedOutputTokens:packet.requestedOutputTokens,nativeReservationEvidenceHash:packet.nativeReservation.evidenceHash,outputBudget:packet.outputBudget,finishReason:"completed"};
  submitEditorialSessionResult({context,requestId:packet.requestId,response});const result=await pending;
  assert.equal(result.modelUsed,session.model);
  assert.equal(result.returnedModel,session.model);
  assert.equal(result.routeEvidence.returnedModel,session.model);
  assert.equal(result.routeEvidence.taskName,"p06-relevance");assert.equal(result.routeEvidence.stageId,"P06");assert.equal(result.routeEvidence.policyHash,context.policy.productionLunaTransport.policyHash);assert.equal(result.routeEvidence.accountId,"codex-a");assert.equal(result.routeEvidence.transport,"codex-session");assert.equal(result.routeEvidence.outputBudget.admitted,true);assert.equal(cliCalls,0);
 }finally{if(previousHost===undefined)delete process.env.P_EDITORIAL_HOST;else process.env.P_EDITORIAL_HOST=previousHost;fixture.cleanup();}
});
test("P06 Codex session refuses P05 context wrong model and missing registration",()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),"w402-editorial-session-")),runId="run-v1-"+"c".repeat(64),policy={productionLunaTransport:{policyHash:hash}},context={root,episode,runId,stageId:"P06",policy};
 const session={schemaVersion:1,host:"codex",sessionId:"p06-invalid-session",accountId:"codex-a",model:"gpt-6-luna",reasoningEffort:"medium",identitySource:"provider",expiresAt:new Date(Date.now()+60000).toISOString()},args={context,taskName:"p06-relevance",input:{systemText:"s",userText:"u"},model:"gpt-6-luna",reasoningEffort:"medium",maxOutputTokens:1500,policyHash:hash,outputBudget:{admitted:true,requestedOutputTokens:1500},nativeReservation:{tokens:1500,evidenceHash:hash}};
 try{
  assert.throws(()=>requestEditorialSessionCompletion(args),error=>error.code==="AUTH_UNAVAILABLE");registerEditorialSession({context,descriptor:session});
  assert.throws(()=>requestEditorialSessionCompletion({...args,context:{...context,stageId:"P05"}}),error=>error.code==="AUTH_UNAVAILABLE");
  assert.throws(()=>requestEditorialSessionCompletion({...args,taskName:"p05-relevance"}),error=>error.code==="AUTH_UNAVAILABLE");
  assert.throws(()=>requestEditorialSessionCompletion({...args,model:"gpt-6-astra",reasoningEffort:"high"}),error=>error.code==="AUTH_UNAVAILABLE");
  assert.throws(()=>requestEditorialSessionCompletion({...args,outputBudget:null,nativeReservation:null}),error=>error.code==="output-budget-rejected");
  assert.throws(()=>registerEditorialSession({context,descriptor:{...session,expiresAt:new Date(Date.now()-1).toISOString()}}),error=>error.code==="AUTH_UNAVAILABLE");
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test("direct Codex session normalizes only validated model identity", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "w402-direct-identity-"));
  const context = contextFor(root);
  let returnedModel = descriptor.model;
  try {
    registerEditorialSession({context, descriptor});
    context.services.currentCodexSession = {
      complete: async () => ({
        model: returnedModel,
        sessionId: descriptor.sessionId,
        accountId: descriptor.accountId,
        text: "{}",
      }),
    };
    const args = {
      context,
      taskName: "p07-base-allocation",
      input: {systemText: "synthetic", userText: "{}"},
      model: descriptor.model,
      reasoningEffort: descriptor.reasoningEffort,
      maxOutputTokens: 100,
      deadline: Date.now() + 5000,
    };
    const result = await runRegisteredSessionCompletion(args);
    assert.equal(result.modelUsed, descriptor.model);
    assert.equal(result.returnedModel, descriptor.model);
    assert.equal(result.provider, "codex-subscription");
    assert.equal(result.transport, "codex-session");
    returnedModel = "gpt-6-luna";
    await assert.rejects(
      () => runRegisteredSessionCompletion(args),
      error => error.code === "PROVIDER_SHAPE_ERROR"
    );
  } finally {
    fs.rmSync(root, {recursive: true, force: true});
  }
});
