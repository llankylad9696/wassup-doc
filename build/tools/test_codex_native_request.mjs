import assert from "node:assert/strict";
import test from "node:test";
import {FIXTURE_RANGE_LABEL,assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {buildCodexEnvelope,assembleCodexArgv,measurePreparedRequest,verifyMeasurementEvidence,resolvePinnedCodexLauncher} from "./lib/codex_native_request.mjs";
import fs from "node:fs";import path from "node:path";

const h=c=>`sha256:${c.repeat(64)}`;
test("synthetic CLI measurement binds exact Unicode, contract, schema, and full request",async()=>{
 assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-")[0]);
 const envelope=buildCodexEnvelope({model:"gpt-6-luna",reasoningEffort:"medium",accountId:"codex-a",transport:"codex-exec",systemText:"e\u0301 🌍",userText:"{\"x\":\"tiny !\"}",responseContract:{type:"object",required:["x"]},requestedOutputTokens:100,reservationTokens:135,requestManifest:{historyHash:h("a"),toolsHash:h("b")}});
 const launcher={launcherHash:h("a")},profile={measurement:{kind:"offline-cli",implementationHash:h("b")}},clock=()=>Date.parse("2026-10-05T00:00:00.000Z");
 const measured=await measurePreparedRequest({envelope,launcher,profile,clock,dependencies:{measure:async({exactRequest})=>{assert.equal(exactRequest,JSON.stringify(envelope));return {inputTokens:23,source:"codex-cli-offline-v1",coverage:"complete-model-request"};}}});
 assert.equal(measured.inputTokens,23);assert.equal(measured.coverage,"complete-model-request");assert.equal(verifyMeasurementEvidence(measured,envelope,launcher,clock),true);
 const changed=buildCodexEnvelope({model:"gpt-6-luna",reasoningEffort:"medium",accountId:"codex-a",transport:"codex-exec",systemText:"e\u0301 🌍",userText:"{\"x\":\"tiny !\"}",responseContract:{type:"object",required:["y"]},requestedOutputTokens:100,reservationTokens:135});
 assert.throws(()=>verifyMeasurementEvidence(measured,changed,launcher,clock),e=>e.admissionReason==="ADMISSION_EVIDENCE_INVALID");
});
test("measurement rejects missing, fractional, zero-source, and incomplete results",async()=>{
 const envelope=buildCodexEnvelope({model:"gpt-6-luna",reasoningEffort:"medium",accountId:"codex-a",transport:"codex-exec",systemText:"",userText:"!",requestedOutputTokens:1,reservationTokens:2}),launcher={launcherHash:h("a")},profile={measurement:{kind:"offline-cli",implementationHash:h("b")}};
 for(const result of [{inputTokens:1,coverage:"visible-prompt",source:"codex-cli-offline-v1"},{inputTokens:1.5,coverage:"complete-model-request",source:"codex-cli-offline-v1"},{inputTokens:1,coverage:"complete-model-request"}])await assert.rejects(measurePreparedRequest({envelope,launcher,profile,dependencies:{measure:async()=>result}}),e=>e.admissionReason==="ADMISSION_EVIDENCE_INVALID");
 await assert.rejects(measurePreparedRequest({envelope,launcher,profile:{},dependencies:{measure:async()=>({})}}),e=>e.admissionReason==="INPUT_MEASUREMENT_UNQUALIFIED");
});
test("reservation control is emitted exactly before stdin terminator",()=>{
 const args=assembleCodexArgv({launcher:{args:["node","codex.js"]},model:"gpt-6-luna",reasoningEffort:"medium",outputPath:"answer.json",reservation:{tokens:135,cliControl:{kind:"flag",name:"--verified-reservation"}}});
 assert.equal(args.filter(x=>x==="--verified-reservation").length,1);assert.equal(args[args.indexOf("--verified-reservation")+1],"135");assert.equal(args.at(-1),"-");
});
test("missing pinned CLI fails closed without PATH fallback",()=>{
 const root=tempRoot("codex-no-install-");try{assert.throws(()=>resolvePinnedCodexLauncher({root}),e=>e.admissionReason==="CLI_INSTALLATION_MISSING");}finally{removeTemp(root);}
});
test("launcher fingerprint binds wrapper and native bytes and rejects traversal",()=>{
 const root=tempRoot("codex-launcher-tree-"),base=path.join(root,"build/runtime/tools/codex-cli"),pkgDir=path.join(base,"node_modules/@openai/codex"),wrapper=path.join(pkgDir,"bin/codex.js"),nativeDir=path.join(pkgDir,"vendor",`${process.platform}-${process.arch}`),native=path.join(nativeDir,process.platform==="win32"?"codex.exe":"codex");
 try{fs.mkdirSync(path.dirname(wrapper),{recursive:true});fs.mkdirSync(nativeDir,{recursive:true});fs.writeFileSync(path.join(pkgDir,"package.json"),JSON.stringify({version:"fixture-version",bin:{codex:"bin/codex.js"}}));fs.writeFileSync(wrapper,"wrapper-v1");fs.writeFileSync(native,"native-v1");const first=resolvePinnedCodexLauncher({root});fs.writeFileSync(native,"native-v2");const second=resolvePinnedCodexLauncher({root});assert.notEqual(first.launcherHash,second.launcherHash);fs.writeFileSync(path.join(pkgDir,"package.json"),JSON.stringify({version:"fixture-version",bin:{codex:"../../../../outside.js"}}));assert.throws(()=>resolvePinnedCodexLauncher({root}),e=>e.admissionReason==="CLI_IDENTITY_CHANGED");}
 finally{removeTemp(root);}
});
function tempRoot(prefix){const base=path.join(process.cwd(),".tmp");fs.mkdirSync(base,{recursive:true});return fs.mkdtempSync(path.join(base,prefix));}
function removeTemp(root){const resolved=fs.realpathSync(root),base=fs.realpathSync(path.join(process.cwd(),".tmp"));if(!resolved.startsWith(`${base}${path.sep}`)||fs.lstatSync(root).isSymbolicLink())throw new Error("unsafe fixture cleanup");fs.rmSync(resolved,{recursive:true,force:true});}
