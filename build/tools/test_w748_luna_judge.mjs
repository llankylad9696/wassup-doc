#!/usr/bin/env node
// W748 (user 2026-10-25: "lets rather do luna judges first and then haiku can be the decider"): Luna judges first, Haiku decides
// Luna's near-miss rejects and unparsed rows, Luna's verdict stands without a Haiku answer, Gemini judges only when no Codex
// account can, cached Gemini accepts are judged again, and the transport parks a rate-limited account and moves on.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {EventEmitter} from "node:events";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";
import {createP05ClaudeBatchJudge,createP05JudgementCache,P05_LUNA_JUDGE_MODEL,P05_JUDGE_MODEL,P05_GEMINI_JUDGE_MODEL,P05_LUNA_ANSWER_SCHEMA,buildP05LunaJudgeRequest} from "./lib/p05_claude_judge.mjs";
import {p05LunaJudgeConfig,strictAnswerSchema,createP05LunaJudgeTransport} from "./lib/p05_luna_judge.mjs";
import {codexAccounts,codexCooldownMarker} from "./lib/codex_accounts.mjs";

const sha=value=>crypto.createHash("sha256").update(value).digest("hex");
const LUNA={enabled:true,model:"gpt-6-luna",reasoningEffort:"xhigh",accounts:["codex-b","codex-c"],perAccount:2,timeoutMs:300000,rateLimitCooldownMs:900000,quotaCooldownMs:3600000,secondOpinion:{minScore:35,maxScore:59,hardFlags:["wrong-place","must-avoid","ai-or-fabricated"]}};
const root=fs.realpathSync(makeTestTempDir("w748-luna-judge")),episode=`EP${"901"}`,runId=`run-v1-${sha("w748")}`;
try{
  // Strict structured output: every object closed, every property required, optional ones nullable.
  const strict=strictAnswerSchema({type:"object",properties:{a:{type:"string"},b:{type:"object",properties:{c:{type:"integer"}}}},required:["a"]});
  assert.deepEqual(strict.required,["a","b"]);assert.equal(strict.additionalProperties,false);
  assert.deepEqual(strict.properties.b.anyOf[1],{type:"null"},"an optional property becomes nullable-required");
  assert.equal(strict.properties.b.anyOf[0].additionalProperties,false);
  const walk=node=>{if(node&&typeof node==="object"){if(node.type==="object"&&node.properties){assert.equal(node.additionalProperties,false);assert.deepEqual([...node.required].sort(),Object.keys(node.properties).sort());}Object.values(node).forEach(walk);}};
  walk(P05_LUNA_ANSWER_SCHEMA);

  assert.equal(p05LunaJudgeConfig({}),null,"absent config: Gemini-first order (declared)");
  assert.equal(p05LunaJudgeConfig({lunaJudge:{enabled:false}}),null);
  assert.equal(p05LunaJudgeConfig({lunaJudge:LUNA}).reasoningEffort,"xhigh");
  assert.throws(()=>p05LunaJudgeConfig({lunaJudge:{...LUNA,reasoningEffort:"max"}}),{code:"SCHEMA_MISMATCH"});
  assert.throws(()=>p05LunaJudgeConfig({lunaJudge:{...LUNA,secondOpinion:{...LUNA.secondOpinion,maxScore:70}}}),{code:"SCHEMA_MISMATCH"},"the band never reaches an accept score");

  fs.mkdirSync(path.join(root,"build/config"),{recursive:true});
  fs.writeFileSync(path.join(root,"build/config/llm_routing.json"),JSON.stringify({claudeDesktop:{maxInputTokensPerRequest:90000}}));
  fs.writeFileSync(path.join(root,"build/config/p05_demand.json"),JSON.stringify({metadataBands:{strongCoverage:0.67},metadataTiebreak:{cap:60},lunaJudge:LUNA}));
  const sheetFile=path.join(root,"sheet.jpg");fs.writeFileSync(sheetFile,Buffer.from([0xff,0xd8,0xff,0xd9]));
  const row=(id,subject)=>{const candidate={candidateId:`fixture:${id}`,providerId:"fixture",title:id},requirement={opportunityId:`opp-${id}`,purpose:"show the subject",visualPlan:{visualRole:"evidence",idealShot:subject,subject,place:"Black Canyon",era:null,mustShow:[],mustAvoid:[]}};
    return {candidate,requirement,sheet:{path:sheetFile,sha256:sha(id),width:640,height:360,layout:"still"},judgementKey:sha(`key-${id}`)};};
  const rows=[row("a","dam crest"),row("b","river at the dam"),row("c","powerhouse")];
  const lunaAnswer=verdicts=>async request=>{assert.equal(request.imageAttachments.length,request.userText.match(/"candidateId"/g).length-1,"one image per candidate");return {text:JSON.stringify({verdicts}),accountId:"codex-b",sessionId:"thread-1",responseHash:"h",durationMs:5};};
  const v=(index,grade,score,flags=[])=>({index,candidateId:rows[index-1].candidate.candidateId,grade,score,graphic:"none",nonFocal:true,flags,reason:`${grade} fixture`,bestScenes:null,protectedContextAssessment:null});
  const luna=lunaAnswer([v(1,"IDEAL",90),v(2,"REJECT",45,["wrong-subject"]),v(3,"REJECT",10,["wrong-place"])]);
  const context={root,episode,runId,services:{}};

  // Haiku decides the near miss only (row b); Luna decides a and c alone.
  let haikuAsked=[];
  const haiku=async input=>{const ids=[...input.userText.matchAll(/"candidateId":"([^"]+)"/g)].map(m=>m[1]).filter(id=>id.startsWith("fixture:"));haikuAsked.push(...ids);return {text:JSON.stringify({verdicts:ids.map((id,i)=>({index:i+1,candidateId:id,grade:"SUBSTITUTE",score:75,graphic:"none",nonFocal:true,flags:[],reason:"right place, river out of frame"}))}),requestId:"haiku-1"};};
  let judged=await createP05ClaudeBatchJudge({context,cache:createP05JudgementCache({root,episode}),transport:haiku,lunaTransport:luna,geminiTransport:null,estimate:()=>1000})(rows);
  assert.deepEqual(haikuAsked,["fixture:b"],"only the near-miss reject goes to the Haiku decider (a hard flag never does)");
  assert.deepEqual(judged.map(row=>[row.model,row.grade]),[[P05_LUNA_JUDGE_MODEL,"IDEAL"],[P05_JUDGE_MODEL,"SUBSTITUTE"],[P05_LUNA_JUDGE_MODEL,"REJECT"]]);
  const stored=createP05JudgementCache({root,episode}).read(rows[1].judgementKey);
  assert.equal(stored.receipt.firstPass.model,P05_LUNA_JUDGE_MODEL);assert.equal(stored.receipt.confirmation,"haiku-decided");
  assert.equal(createP05JudgementCache({root,episode}).read(rows[0].judgementKey).receipt.provider,"codex-subscription");

  // No desktop answerer: Luna's verdict stands, recorded as decider unavailable (never a deferral).
  fs.rmSync(path.join(root,"build/runtime"),{recursive:true,force:true});
  const down=async()=>{throw Object.assign(new Error("no answerer"),{code:"claude-desktop-unavailable"});};
  judged=await createP05ClaudeBatchJudge({context,cache:createP05JudgementCache({root,episode}),transport:down,lunaTransport:luna,geminiTransport:null,estimate:()=>1000})(rows);
  assert.deepEqual(judged.map(row=>row.grade),["IDEAL","REJECT","REJECT"]);
  assert.equal(createP05JudgementCache({root,episode}).read(rows[1].judgementKey).receipt.decider,"unavailable");

  // No Codex account: the declared Gemini path judges and the receipt names why.
  fs.rmSync(path.join(root,"build/runtime"),{recursive:true,force:true});
  let geminiCalls=0;
  const gemini=async input=>{geminiCalls++;const ids=[...input.userText.matchAll(/"candidateId":"([^"]+)"/g)].map(m=>m[1]).filter(id=>id.startsWith("fixture:"));return {text:JSON.stringify({verdicts:ids.map((id,i)=>({index:i+1,candidateId:id,grade:"REJECT",score:20,graphic:"none",nonFocal:true,flags:[],reason:"gemini fixture"}))})};};
  const unavailable=async()=>{throw Object.assign(new Error("none eligible"),{code:"LUNA_UNAVAILABLE"});};
  judged=await createP05ClaudeBatchJudge({context,cache:createP05JudgementCache({root,episode}),transport:down,lunaTransport:unavailable,geminiTransport:gemini,estimate:()=>1000})(rows);
  assert.equal(geminiCalls,1);assert.deepEqual(judged.map(row=>row.model),Array(3).fill(P05_GEMINI_JUDGE_MODEL));
  assert.equal(createP05JudgementCache({root,episode}).read(rows[0].judgementKey).receipt.lunaFallback,"LUNA_UNAVAILABLE");

  // The Luna request carries the Haiku candidate rows without per-candidate hash schemas.
  const request=buildP05LunaJudgeRequest({items:rows.map(row=>({candidateId:row.candidate.candidateId,candidateHash:sha(row.candidate.candidateId),sheet:row.sheet,requirement:row.requirement}))});
  assert.equal(request.imageAttachments.length,3);assert.equal(/protectedContextAssessmentSchema/.test(request.userText),false);

  // Transport: a rate-limited account is parked (shared cooldown marker) and the batch moves to the next account.
  const accounts=codexAccounts().map(row=>row.id);
  const launches=[];
  const spawnImpl=(command,argv,options)=>{
    const child=new EventEmitter();child.stdout=new EventEmitter();child.stderr=new EventEmitter();child.stdin={end(){}};child.kill=()=>{};
    const home=options.env.CODEX_HOME,out=argv[argv.indexOf("-o")+1];launches.push({home,effort:argv.find(arg=>arg.startsWith("model_reasoning_effort")),image:argv.includes("--image")?argv[argv.indexOf("--image")+1]:null});
    setImmediate(()=>{
      if(launches.length===1){child.stdout.emit("data",JSON.stringify({type:"error",message:"429 rate limit reached"})+"\n");child.emit("close",1);return;}
      fs.writeFileSync(out,JSON.stringify({verdicts:[]}));child.stdout.emit("data",JSON.stringify({type:"thread.started",thread_id:"t-2"})+"\n"+JSON.stringify({type:"turn.completed"})+"\n");child.emit("close",0);
    });
    return child;
  };
  const transport=createP05LunaJudgeTransport({root,config:LUNA,spawnImpl,launcher:{command:"node",args:["codex.js"]}});
  const answer=await transport({systemText:"s",userText:"u",imageAttachments:[{path:sheetFile}],schema:P05_LUNA_ANSWER_SCHEMA});
  assert.equal(launches.length,2,"the batch is re-sent once, to another account");
  assert.notEqual(launches[0].home,launches[1].home);assert.equal(launches[0].effort,'model_reasoning_effort="xhigh"');assert.equal(launches[0].image,sheetFile);
  assert.equal(answer.sessionId,"t-2");assert.ok(LUNA.accounts.includes(answer.accountId),"only the configured accounts are used");
  assert.throws(()=>p05LunaJudgeConfig({lunaJudge:{...LUNA,accounts:["codex-z"]}}),{code:"SCHEMA_MISMATCH"});
  await transport({systemText:"s",userText:"u",imageAttachments:[],schema:P05_LUNA_ANSWER_SCHEMA,reasoningEffort:"high"});
  assert.equal(launches.at(-1).effort,'model_reasoning_effort="high"',"a pool task may run at its own declared effort");
  assert.equal(launches.at(-1).image,null,"a text-only call attaches no images");
  assert.throws(()=>p05LunaJudgeConfig({lunaJudge:{...LUNA,poolReasoningEffort:"max"}}),{code:"SCHEMA_MISMATCH"});
  const parked=accounts.find(id=>fs.existsSync(codexCooldownMarker(root,id)));
  assert.ok(parked&&Date.parse(fs.readFileSync(codexCooldownMarker(root,parked),"utf8"))>Date.now(),"the rate-limited account carries a future cooldown marker");
  const source=fs.readFileSync(new URL("./lib/p05_luna_judge.mjs",import.meta.url),"utf8");
  assert.equal(/^import[^\n]*(codex_text_client|autopilot_supervisor)/m.test(source),false,"the Codex client loads lazily: a static import drags the supervisor graph into every P05 judge importer (ship 20261025b)");
  // Adaptive concurrency: one account starting at 1 slot grows while latency stays flat, and a rate limit halves it.
  {
    let inFlight=0,peak=0,rateLimitNext=false;const peaks=[];
    const fakeSpawn=(command,argv)=>{
      const child=new EventEmitter();child.stdout=new EventEmitter();child.stderr=new EventEmitter();child.stdin={end(){}};child.kill=()=>{};
      const out=argv[argv.indexOf("-o")+1];inFlight++;peak=Math.max(peak,inFlight);const limited=rateLimitNext;rateLimitNext=false;
      setTimeout(()=>{inFlight--;if(limited){child.stdout.emit("data",JSON.stringify({type:"error",message:"429 rate limit"})+"\n");child.emit("close",1);return;}
        fs.writeFileSync(out,"{\"verdicts\":[]}");child.stdout.emit("data",JSON.stringify({type:"turn.completed"})+"\n");child.emit("close",0);},20);
      return child;
    };
    const adaptiveRoot=fs.realpathSync(makeTestTempDir("w748-aimd"));
    try{
      const config={...LUNA,accounts:["codex-b"],perAccount:1,adaptive:{maxPerAccount:6,latencyInflation:1.5,increasePerSuccess:1,minFreeMemoryMb:256}};
      const aimd=createP05LunaJudgeTransport({root:adaptiveRoot,config,spawnImpl:fakeSpawn,launcher:{command:"node",args:["codex.js"]}});
      const call=()=>aimd({systemText:"s",userText:"u",imageAttachments:[],schema:P05_LUNA_ANSWER_SCHEMA});
      for(let round=0;round<4;round++){peak=0;await Promise.all(Array.from({length:12},call));peaks.push(peak);}
      assert.ok(peaks.at(-1)>1&&peaks.at(-1)<=6,`slots grow from 1 under flat latency up to the cap (peaks ${peaks})`);
      rateLimitNext=true;await call().catch(()=>{});
      assert.ok(fs.existsSync(codexCooldownMarker(adaptiveRoot,"codex-b")),"a rate limit parks the account");
    }finally{removeTempDirSafe(adaptiveRoot);}
  }
  // EP001 2026-10-25 lost wakeup: a waiter that already tried the released account went back to sleep and the waiter that could use
  // it was never woken; with nothing in flight the event loop drained and P05 exited without a result. Every call must settle.
  {
    let launchesSeen=0;
    const flakySpawn=(command,argv)=>{
      const child=new EventEmitter();child.stdout=new EventEmitter();child.stderr=new EventEmitter();child.stdin={end(){}};child.kill=()=>{};
      const out=argv[argv.indexOf("-o")+1],failNow=launchesSeen++%3===0;
      setTimeout(()=>{if(failNow){child.stdout.emit("data",JSON.stringify({type:"error",message:"stream disconnected"})+"\n");child.emit("close",1);return;}
        fs.writeFileSync(out,"{\"verdicts\":[]}");child.stdout.emit("data",JSON.stringify({type:"turn.completed"})+"\n");child.emit("close",0);},5+launchesSeen%7);
      return child;
    };
    const wakeRoot=fs.realpathSync(makeTestTempDir("w748-wake"));
    try{
      const config={...LUNA,accounts:["codex-b","codex-c"],perAccount:1,adaptive:{maxPerAccount:1,latencyInflation:1.5,increasePerSuccess:1,minFreeMemoryMb:256}};
      const queue=createP05LunaJudgeTransport({root:wakeRoot,config,spawnImpl:flakySpawn,launcher:{command:"node",args:["codex.js"]}});
      let timer;const settled=Promise.allSettled(Array.from({length:24},()=>queue({systemText:"s",userText:"u",imageAttachments:[],schema:P05_LUNA_ANSWER_SCHEMA})));
      const outcome=await Promise.race([settled,new Promise(resolve=>{timer=setTimeout(()=>resolve("hung"),20000);})]);clearTimeout(timer);
      assert.notEqual(outcome,"hung","every queued Luna call settles: no waiter sleeps through a free slot");
      const source=fs.readFileSync(new URL("./lib/p05_luna_judge.mjs",import.meta.url),"utf8");
      assert.equal(/waiting\.push\(resolve\)/.test(source),false,"every slot wait is timer-backed");
    }finally{removeTempDirSafe(wakeRoot);}
  }
  // A stage producer that awaits a promise nothing can settle gets a typed result instead of a silent exit 0.
  assert.ok(/process\.once\("beforeExit",onDrain\)/.test(fs.readFileSync(new URL("./lib/p_stage_runtime.mjs",import.meta.url),"utf8")),"the P stage runtime turns a drained event loop into a typed failure");
  console.log("test_w748_luna_judge: PASS");
}finally{removeTempDirSafe(root);}
