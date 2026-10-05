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
test("pinned resolver supports only unambiguous version-matched npm optional packages", t=>{
 assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-")[0]);
 const targetMap={"win32-x64":["codex-win32-x64","x86_64-pc-windows-msvc","codex.exe"],"win32-arm64":["codex-win32-arm64","aarch64-pc-windows-msvc","codex.exe"],"linux-x64":["codex-linux-x64","x86_64-unknown-linux-musl","codex"],"linux-arm64":["codex-linux-arm64","aarch64-unknown-linux-musl","codex"],"darwin-x64":["codex-darwin-x64","x86_64-apple-darwin","codex"],"darwin-arm64":["codex-darwin-arm64","aarch64-apple-darwin","codex"]};
 const key=`${process.platform}-${process.arch}`,[name,triple,exe]=targetMap[key];
 function createNpm(root, placement="nested"){
  const base=path.join(root,"build/runtime/tools/codex-cli"),pkg=path.join(base,"node_modules/@openai/codex"),wrapper=path.join(pkg,"bin/codex.js"),platformRoot=placement==="nested"?path.join(pkg,"node_modules/@openai",name):path.join(base,"node_modules/@openai",name),native=path.join(platformRoot,"vendor",triple,"bin",exe);
  fs.mkdirSync(path.dirname(wrapper),{recursive:true});fs.mkdirSync(path.dirname(native),{recursive:true});fs.writeFileSync(path.join(pkg,"package.json"),JSON.stringify({name:"@openai/codex",version:"fixture-version",bin:{codex:"bin/codex.js"},optionalDependencies:{[`@openai/${name}`]:"fixture-version"}}));fs.writeFileSync(wrapper,"wrapper-v1");fs.writeFileSync(path.join(platformRoot,"package.json"),JSON.stringify({name:`@openai/${name}`,version:"fixture-version"}));fs.writeFileSync(native,"native-v1");return{base,pkg,platformRoot,native,wrapper};
 }
 const root=tempRoot("codex-npm-layout-");
 try{
  const fixture=createNpm(root),first=resolvePinnedCodexLauncher({root});assert.equal(first.native,fixture.native);assert.ok(first.manifest.files.some(file=>file.path.endsWith("package.json")&&file.path.includes(name)));assert.ok(first.manifest.files.some(file=>file.path.endsWith("bin/codex.js")));
  fs.writeFileSync(fixture.native,"native-v2");const afterNative=resolvePinnedCodexLauncher({root});assert.notEqual(first.launcherHash,afterNative.launcherHash);const pkgFile=path.join(fixture.platformRoot,"package.json"),pkgValue=JSON.parse(fs.readFileSync(pkgFile,"utf8"));fs.writeFileSync(pkgFile,JSON.stringify({...pkgValue,fixtureMetadata:"changed"}));assert.notEqual(afterNative.launcherHash,resolvePinnedCodexLauncher({root}).launcherHash);
  fs.writeFileSync(path.join(fixture.platformRoot,"package.json"),JSON.stringify({name:`@openai/${name}`,version:"different"}));assert.throws(()=>resolvePinnedCodexLauncher({root}),e=>e.admissionReason==="CLI_IDENTITY_CHANGED");
 }finally{removeTemp(root);}
 const hoisted=tempRoot("codex-hoisted-layout-");try{createNpm(hoisted,"hoisted");assert.equal(resolvePinnedCodexLauncher({root:hoisted}).native.includes(name),true);}finally{removeTemp(hoisted);}
 const conflict=tempRoot("codex-conflicting-layout-");try{createNpm(conflict,"nested");createNpm(conflict,"hoisted");assert.throws(()=>resolvePinnedCodexLauncher({root:conflict}),e=>e.admissionReason==="CLI_IDENTITY_CHANGED");}finally{removeTemp(conflict);}
 const legacyConflict=tempRoot("codex-legacy-npm-conflict-");try{const f=createNpm(legacyConflict),legacyDir=path.join(f.pkg,"vendor",key);fs.mkdirSync(legacyDir,{recursive:true});fs.writeFileSync(path.join(legacyDir,exe),"legacy");assert.throws(()=>resolvePinnedCodexLauncher({root:legacyConflict}),e=>e.admissionReason==="CLI_IDENTITY_CHANGED");}finally{removeTemp(legacyConflict);}
 const targetMismatch=tempRoot("codex-target-mismatch-");try{const f=createNpm(targetMismatch);const wrong=path.join(f.platformRoot,"vendor","wrong-target","bin",exe);fs.mkdirSync(path.dirname(wrong),{recursive:true});fs.writeFileSync(wrong,"native");fs.unlinkSync(f.native);assert.throws(()=>resolvePinnedCodexLauncher({root:targetMismatch}),e=>e.admissionReason==="CLI_INSTALLATION_MISSING");}finally{removeTemp(targetMismatch);}
 const escape=tempRoot("codex-outside-root-");try{const f=createNpm(escape);const real=f.native;fs.unlinkSync(real);const outside=path.join(escape,"outside-native");fs.writeFileSync(outside,"outside");try{fs.symlinkSync(outside,real,"file");assert.throws(()=>resolvePinnedCodexLauncher({root:escape}),e=>e.admissionReason==="CLI_IDENTITY_CHANGED");}catch(error){if(error.code==="EPERM"||error.code==="EACCES")t.skip("symlink creation is unavailable");else throw error;}}finally{removeTemp(escape);}
});
function tempRoot(prefix){const base=path.join(process.cwd(),".tmp");fs.mkdirSync(base,{recursive:true});return fs.mkdtempSync(path.join(base,prefix));}
function removeTemp(root){const resolved=fs.realpathSync(root),base=fs.realpathSync(path.join(process.cwd(),".tmp"));if(!resolved.startsWith(`${base}${path.sep}`)||fs.lstatSync(root).isSymbolicLink())throw new Error("unsafe fixture cleanup");fs.rmSync(resolved,{recursive:true,force:true});}
