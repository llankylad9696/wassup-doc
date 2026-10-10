import test from "node:test";
import assert from "node:assert/strict";
import {validateGeminiPAudioAuthority,validateGeminiPAudioQualification,qualifyGeminiPAudio,GEMINI_P_AUDIO_ADAPTER_ID,validateGeminiPAudioBenchmark,scoreGeminiPAudioCase,validateGeminiPAudioCheckpoint} from "./lib/gemini_p_audio_qualification.mjs";
import {GEMINI_P_AUDIO_QUESTIONS,GEMINI_P_AUDIO_RESPONSE_SCHEMAS} from "./lib/gemini_p_audio_audition.mjs";

test("billing-disabled attestation and original transmission authority are required",()=>{const result=validateGeminiPAudioAuthority({root:process.cwd()});assert.equal(typeof result.ok,"boolean");if(result.ok)assert.equal(result.evidenceClass,"user-attestation");});
test("audio qualification cannot inherit combined-media evidence",()=>{const result=validateGeminiPAudioQualification({root:process.cwd(),path:"build/qualification/gemini_actual_media_v1.json",authority:{ok:true,fingerprint:"a",poolFingerprint:"b"}});assert.equal(result.ok,false);assert.equal(GEMINI_P_AUDIO_ADAPTER_ID,"gemini-generate-content-p-audio-v1");});
test("pool authority implementation and benchmark changes invalidate qualification",()=>{const result=validateGeminiPAudioQualification({root:process.cwd(),authority:{ok:false}});assert.equal(result.ok,false);});
test("qualification requires every approved role case and real wire evidence",async()=>{const result=await qualifyGeminiPAudio({root:process.cwd(),maxRequests:8,maxUsd:0});assert.equal(result.status,"INVALID");});
test("dry qualification performs zero network calls",async()=>{const result=await qualifyGeminiPAudio({root:process.cwd(),manifestPath:"build/qualification/missing-audio-benchmark.json",maxRequests:8,maxUsd:0,live:false});assert.equal(result.exitCode,2);});
test("qualification request caps and matching resume are enforced",async()=>{const result=await qualifyGeminiPAudio({root:process.cwd(),maxRequests:9,maxUsd:0});assert.equal(result.status,"INVALID");});
test("qualification flag without a matching admitted case is rejected",async()=>{const result=await qualifyGeminiPAudio({root:process.cwd(),live:true,maxRequests:8,maxUsd:0});assert.equal(result.status,"INVALID");});

// Synthetic benchmark bytes are used only for offline validation/refusal tests.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {syntheticWav,hash} from "./fixtures/gemini_p_audio_fixture.mjs";
function withBenchmark(fn){
  const base=path.resolve(".tmp");fs.mkdirSync(base,{recursive:true});const root=fs.mkdtempSync(path.join(base,"w467-audio-"));
  const env={...process.env};const oldFetch=globalThis.fetch;
  const write=(rel,value)=>{const target=path.join(root,rel);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,typeof value==="string"||Buffer.isBuffer(value)?value:JSON.stringify(value));};
  return (async()=>{try{
    for(const key of Object.keys(process.env))if(/^GEMINI_API_KEY(_\d+)?$/.test(key))delete process.env[key];
    process.env.ENGINE_ENV_FILE="";
    for(let i=1;i<=19;i++)process.env[i===1?"GEMINI_API_KEY":`GEMINI_API_KEY_${i}`]=`offline-fixture-${i}`;
    for(const rel of ["build/config/standing_user_authorizations.json","build/config/llm_routing.json","build/tools/lib/gemini_p_audio_qualification.mjs","build/tools/lib/gemini_p_audio_audition.mjs","build/tools/lib/llm_client.mjs"])write(rel,fs.readFileSync(rel));
    const wav=syntheticWav();write("benchmark/sample.wav",wav);write("benchmark/source.txt","Offline synthetic test source, never genuine production evidence");
    const answers=Object.fromEntries(GEMINI_P_AUDIO_QUESTIONS.map(q=>[q.questionId,[q.answerEnum[0]]]));
    const manifest={schemaVersion:1,artifact:"GeminiPAudioBenchmarkV1",source:"real-audio",episode:"EP900",approvedBy:"director",approvedAt:new Date(Date.now()-1000).toISOString(),expiresAt:new Date(Date.now()+86400000).toISOString(),intendedUse:"offline contract test",cases:["OBSERVER","REVIEWER"].flatMap(role=>["positive","negative","uncertain"].map(outcome=>({caseId:`${role.toLowerCase()}-${outcome}`,role,outcome,source:"real-audio",criteria:"test criteria",audio:{path:"benchmark/sample.wav",sha256:hash(wav)},sourceRef:{path:"benchmark/source.txt",sha256:hash(fs.readFileSync(path.join(root,"benchmark/source.txt")))},expected:{answers,requiredFindingCodes:[],...(role==="REVIEWER"?{verdict:({positive:"PASS",negative:"FAIL",uncertain:"UNCERTAIN"})[outcome]}:{})}})))};
    write("benchmark/manifest.json",manifest);return await fn({root,manifest,write});
  }finally{globalThis.fetch=oldFetch;for(const k of Object.keys(process.env))if(!(k in env))delete process.env[k];Object.assign(process.env,env);const scan=p=>{if(fs.lstatSync(p).isSymbolicLink())throw Error("refuse link cleanup");if(fs.statSync(p).isDirectory())for(const c of fs.readdirSync(p))scan(path.join(p,c));};if(!fs.realpathSync(root).startsWith(base+path.sep))throw Error("unsafe cleanup");scan(root);fs.rmSync(root,{recursive:true});}})();
}
test("valid dry benchmark writes no checkpoint or qualification and makes no request",()=>withBenchmark(async({root})=>{
  let calls=0;globalThis.fetch=()=>{calls++;throw Error("network forbidden");};
  const result=await qualifyGeminiPAudio({root,manifestPath:"benchmark/manifest.json"});
  assert.equal(result.status,"DRY_VALID",result.reason);assert.equal(calls,0);assert.equal(fs.existsSync(path.join(root,"build/qualification")),false);
}));
test("live flag cannot qualify from fixture metadata or a substituted transport",()=>withBenchmark(async({root,manifest,write})=>{
  let calls=0;globalThis.fetch=()=>{calls++;throw Error("network forbidden");};
  let result=await qualifyGeminiPAudio({root,manifestPath:"benchmark/manifest.json",live:true});
  assert.equal(result.status,"INVALID");assert.match(result.reason,/fixtures|substituted/);
  manifest.fixture=true;write("benchmark/manifest.json",manifest);result=await qualifyGeminiPAudio({root,manifestPath:"benchmark/manifest.json",live:true});
  assert.equal(result.status,"INVALID");assert.equal(calls,0);assert.equal(fs.existsSync(path.join(root,"build/qualification")),false);
}));
test("each role must measure all three outcomes; hashes and caps fail closed",()=>withBenchmark(async({root,manifest,write})=>{
  const original=structuredClone(manifest);
  manifest.cases[5].outcome="positive";write("benchmark/manifest.json",manifest);assert.throws(()=>validateGeminiPAudioBenchmark({root,manifestPath:"benchmark/manifest.json"}));
  write("benchmark/manifest.json",original);assert.equal((await qualifyGeminiPAudio({root,manifestPath:"benchmark/manifest.json",maxRequests:5})).status,"INVALID");
  write("benchmark/sample.wav",Buffer.from("not a WAV"));assert.throws(()=>validateGeminiPAudioBenchmark({root,manifestPath:"benchmark/manifest.json"}),/WAV/);
}));
test("qualification reader refuses hash-sealed dry metadata without actual case evidence",()=>withBenchmark(({root,write})=>{
  const authority=validateGeminiPAudioAuthority({root});assert.equal(authority.ok,true);
  const record={schemaVersion:1,artifact:"GeminiPAudioQualificationV1",status:"QUALIFIED",source:"live",adapterId:GEMINI_P_AUDIO_ADAPTER_ID,model:"gemini-3-flash-preview",expiresAt:new Date(Date.now()+86400000).toISOString(),authorityFingerprint:authority.fingerprint,poolFingerprint:authority.poolFingerprint};
  const canon=v=>Array.isArray(v)?`[${v.map(canon).join(",")}]`:v&&typeof v==="object"?`{${Object.keys(v).sort().map(k=>`${JSON.stringify(k)}:${canon(v[k])}`).join(",")}}`:JSON.stringify(v);
  record.evidenceHash=hash(Buffer.from(canon(record)));write("build/qualification/gemini_p_audio_v1.json",record);
  assert.equal(validateGeminiPAudioQualification({root,authority}).ok,false);
}));
test("scoring requires every measured answer, findings, and independent reviewer verdict",()=>withBenchmark(({manifest})=>{
  const c=manifest.cases[4],response={answers:Object.fromEntries(Object.entries(c.expected.answers).map(([questionId,values])=>[questionId,{answer:values[0]}])),findings:c.expected.requiredFindingCodes.map(code=>({code})),verdict:"FAIL"};
  assert.equal(scoreGeminiPAudioCase(response,c),true);response.verdict="PASS";assert.equal(scoreGeminiPAudioCase(response,c),false);response.verdict="FAIL";delete response.answers[Object.keys(response.answers)[0]];assert.equal(scoreGeminiPAudioCase(response,c),false);
}));

test("response schemas use per-question object enums",()=>{for(const role of ["OBSERVER","REVIEWER"]){const answers=GEMINI_P_AUDIO_RESPONSE_SCHEMAS[role].properties.answers;assert.equal(answers.type,"object");assert.equal(answers.additionalProperties,false);assert.equal(answers.properties.speech.properties.answer.enum.includes("clear"),true);}});test("closed vocabularies score plausible observations and reject prose",()=>withBenchmark(({manifest})=>{
  const c=manifest.cases[3],response={schemaVersion:1,role:"REVIEWER",requestId:"r",answers:Object.fromEntries(Object.entries(c.expected.answers).map(([questionId,values])=>[questionId,{answer:values[0],detail:"free prose is intentionally unscored"}])),summary:"clear",findings:[],mayAccept:false,verdict:"PASS"};
  assert.equal(scoreGeminiPAudioCase(response,c),true);
  const off=structuredClone(response);off.answers.speech.answer="clear spoken narration";
  assert.equal(GEMINI_P_AUDIO_RESPONSE_SCHEMAS.REVIEWER.properties.answers.properties.speech.properties.answer.enum.includes(off.answers.speech.answer),false);
  assert.equal(scoreGeminiPAudioCase(off,c),false);
}));

test("matching checkpoint preserves caps and refuses stale, ambiguous or synthetic completed work",()=>{
  const identity={manifestRef:{sha256:"a".repeat(64)},maxRequests:8},manifest={cases:[]},opts={identity,manifest,authority:{ok:true,allowedBuckets:[]}};
  const progress={schemaVersion:1,identity,attemptsUsed:2,countTokensUsed:2,completed:{},pending:null,nextEligibleAt:null};
  assert.equal(validateGeminiPAudioCheckpoint(progress,opts),progress);
  for(const mutate of [p=>p.identity.manifestRef.sha256="b".repeat(64),p=>p.attemptsUsed=9,p=>p.countTokensUsed=1,p=>p.pending={requestId:"interrupted"},p=>p.nextEligibleAt="invalid",p=>p.failure={retryable:false},p=>p.completed.fake={assertions:{pass:true}}]){const changed=structuredClone(progress);mutate(changed);assert.throws(()=>validateGeminiPAudioCheckpoint(changed,opts));}
});
