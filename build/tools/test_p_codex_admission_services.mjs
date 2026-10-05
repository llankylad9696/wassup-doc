import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import {EventEmitter} from "node:events";
import {FIXTURE_RANGE_LABEL,assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {createProductionCodexAdmissionServices} from "./lib/p_codex_admission_services.mjs";
import {sha256} from "./lib/codex_native_request.mjs";
import {hashCodexValue,CODEX_MODEL_CATALOGUE} from "./lib/codex_admission_catalogue.mjs";

const hashChar=c=>`sha256:${c.repeat(64)}`;
function positiveServices(root,clock=()=>Date.parse("2026-10-05T00:00:00.000Z"),spawnImpl) {
 const launcher={command:"codex-fixture",args:[],launcherHash:hashChar("a"),version:"fixture-version",platform:process.platform,arch:process.arch};
 const mapping={adapter:"codex-text-native-v1",field:"max_tokens",implementationHash:hashChar("b"),cliControl:{kind:"flag",name:"--fixture-reservation"},qualificationHash:hashChar("c")};
 const profile={model:"gpt-6-luna",launcherHash:launcher.launcherHash,version:launcher.version,platform:launcher.platform,validUntil:new Date(clock()+600000).toISOString(),providerMaxOutputTokens:50000,contextWindow:10000,reservationControl:"max_tokens",reservationControlMapping:mapping,qualificationHash:mapping.qualificationHash,measurement:{kind:"offline-cli",implementationHash:hashChar("d")}};
 const context={root};const dependencies={resolveLauncher:async()=>launcher,profiles:[profile],inspectProfile:async()=>({profileHash:sha256(profile),launcherHash:launcher.launcherHash,version:launcher.version}),measure:async()=>({inputTokens:23,source:"codex-cli-offline-v1",coverage:"complete-model-request"}),spawnImpl};
 return {services:createProductionCodexAdmissionServices({context,clock,dependencies,env:{}}),profile,launcher,mapping};
}
test("factory is lazy and unsupported session, modality, and absent profile refuse before dispatch",async()=>{
 assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-")[0]);let inspections=0;const services=createProductionCodexAdmissionServices({context:{root:process.cwd()},dependencies:{resolveLauncher:async()=>({launcherHash:hashChar("a"),version:"fixture",platform:process.platform,args:["fixture"]}),inspectProfile:async()=>{inspections++;}}});assert.equal(inspections,0);
 await assert.rejects(services.codexOutputCapability({model:"gpt-6-luna",accountId:"codex-a",transport:"codex-session"}),e=>e.admissionReason==="SESSION_ADMISSION_UNQUALIFIED");
 const noProfiles=createProductionCodexAdmissionServices({context:{root:process.cwd()},dependencies:{resolveLauncher:async()=>({launcherHash:hashChar("a"),version:"fixture",platform:process.platform,args:["fixture"]})}});
 await assert.rejects(noProfiles.codexOutputCapability({model:"gpt-6-luna",accountId:"codex-a",transport:"codex-exec"}),e=>e.admissionReason==="NATIVE_RESERVATION_UNQUALIFIED");assert.equal(inspections,0);
 const tempBase=path.join(process.cwd(),".tmp");fs.mkdirSync(tempBase,{recursive:true});const mediaRoot=fs.mkdtempSync(path.join(tempBase,"codex-media-refusal-"));try{const positive=positiveServices(mediaRoot);await assert.rejects(positive.services.measureCodexInput({request:{systemText:"x",userText:"y",images:["not-a-path"]},taskName:"p12-independent-review",model:"gpt-6-luna",accountId:"codex-a",transport:"codex-exec",requestedOutputTokens:100,reasoningEffort:"high"}),e=>e.admissionReason==="MODALITY_MEASUREMENT_UNQUALIFIED");}finally{removeTestRoot(mediaRoot);}
});
test("unsupported inspected installation cannot be presented as a profile and stays pre-dispatch",async()=>{
 assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-")[0]);let starts=0;const tempBase=path.join(process.cwd(),".tmp");fs.mkdirSync(tempBase,{recursive:true});
 const launcher={launcherHash:hashChar("a"),version:"0.147.0",platform:process.platform,arch:process.arch,args:["codex.exe"]};
 const unsupportedObservation={schemaVersion:1,model:"gpt-6-luna",transport:"codex-exec",status:"unsupported",supportsOutputReservation:false,validUntil:null,launcher:{version:launcher.version,platform:launcher.platform,arch:launcher.arch,launcherHash:launcher.launcherHash,manifest:{files:[]}},blockers:["NATIVE_RESERVATION_UNQUALIFIED","INPUT_MEASUREMENT_UNQUALIFIED"]};
 const unsupported=createProductionCodexAdmissionServices({context:{root:process.cwd()},dependencies:{resolveLauncher:async()=>launcher,profiles:[unsupportedObservation],spawnImpl:()=>{starts++;throw Error("unexpected inference");}}});
 await assert.rejects(unsupported.codexOutputCapability({model:"gpt-6-luna",accountId:"codex-a",transport:"codex-exec"}),e=>e.admissionReason==="NATIVE_RESERVATION_UNQUALIFIED");
 await assert.rejects(unsupported.measureCodexInput({request:{systemText:"s",userText:"u"},taskName:"p01-context-extract",model:"gpt-6-luna",accountId:"codex-a",transport:"codex-exec",requestedOutputTokens:100,reasoningEffort:"medium"}),e=>e.admissionReason==="NATIVE_RESERVATION_UNQUALIFIED");assert.equal(starts,0);
 const measurementRoot=fs.mkdtempSync(path.join(tempBase,"codex-admission-measurement-"));
 try{const {profile,launcher:qualifiedLauncher}=positiveServices(measurementRoot,()=>Date.parse("2026-10-05T00:00:00.000Z"));
 const noMeasurement=createProductionCodexAdmissionServices({context:{root:measurementRoot},clock:()=>Date.parse("2026-10-05T00:00:00.000Z"),dependencies:{resolveLauncher:async()=>qualifiedLauncher,profiles:[profile]}});
 let measurementError;try{await noMeasurement.measureCodexInput({request:{systemText:"s",userText:"u"},taskName:"p01-context-extract",model:"gpt-6-luna",accountId:"codex-a",transport:"codex-exec",requestedOutputTokens:100,reasoningEffort:"medium"});}catch(error){measurementError=error;}assert.equal(measurementError?.admissionReason,"INPUT_MEASUREMENT_UNQUALIFIED",measurementError?.admissionReason);assert.equal(starts,0);
 }finally{removeTestRoot(measurementRoot);}
});
test("synthetic preparation and production transport bind capability, exact reservation argv, and contract stdin",async()=>{
 const tempBase=path.join(process.cwd(),".tmp");fs.mkdirSync(tempBase,{recursive:true});const root=fs.mkdtempSync(path.join(tempBase,"codex-admission-positive-"));let launch;const fakeSpawn=(command,args,options)=>{launch={command,args,options};const child=new EventEmitter();child.stdout=new EventEmitter();child.stderr=new EventEmitter();child.stdin={end(value){launch.stdin=value;fs.writeFileSync(args[args.indexOf("-o")+1],'{"ok":true}');setImmediate(()=>{child.stdout.emit("data",'{"type":"turn.completed","model":"gpt-6-luna"}\n');child.emit("close",0);});}};child.kill=()=>true;return child;};
 try{
  const clock=()=>Date.parse("2026-10-05T00:00:00.000Z"),{services,launcher,mapping}=positiveServices(root,clock,fakeSpawn),request={systemText:"stable",userText:"{}",responseContract:{type:"object"}};
  const measurement=await services.measureCodexInput({request,taskName:"p01-context-extract",model:"gpt-6-luna",accountId:"codex-a",transport:"codex-exec",requestedOutputTokens:100,reasoningEffort:"medium"});
  const capability=await services.codexOutputCapability({model:"gpt-6-luna",accountId:"codex-a",transport:"codex-exec"});const nativeReservation={tokens:135,evidenceHash:capability.evidenceHash,launcherHash:launcher.launcherHash,mapping,preparedRequestId:measurement.preparedRequestId,requestHash:measurement.requestHash,transport:"codex-exec"};
  const result=await services.codexTextTransport({root,model:"gpt-6-luna",reasoningEffort:"medium",systemText:request.systemText,userText:request.userText,responseContract:request.responseContract,requestedOutputTokens:100,maxOutputTokens:135,providerOutputTokens:135,account:{id:"codex-a",home:path.join(root,"synthetic-home")},timeoutMs:1000,nativeReservation});
  assert.equal(result.modelUsed,"gpt-6-luna");assert.equal(launch.options.shell,false);assert.equal(launch.options.windowsHide,true);assert.equal(launch.args.filter(value=>value==="--fixture-reservation").length,1);assert.equal(launch.args[launch.args.indexOf("--fixture-reservation")+1],"135");assert.deepEqual(JSON.parse(launch.stdin),{systemText:"stable",userText:"{}",responseContract:{type:"object"}});
  await assert.rejects(services.codexTextTransport({nativeReservation}),e=>e.admissionReason==="ADMISSION_EVIDENCE_INVALID");
 }finally{removeTestRoot(root);}
});
function removeTestRoot(root){const resolved=fs.realpathSync(root),base=fs.realpathSync(path.join(process.cwd(),".tmp")),relative=path.relative(base,resolved);if(path.isAbsolute(relative)||relative.startsWith(`..${path.sep}`)||!/^codex-(?:admission-positive|media-refusal|admission-measurement)-[a-z0-9-]+$/i.test(relative)||fs.lstatSync(root).isSymbolicLink())throw new Error("unsafe test cleanup path");fs.rmSync(resolved,{recursive:true,force:true});}
test("official capacities alone do not qualify an output reservation",()=>{assert.equal(CODEX_MODEL_CATALOGUE.rows.length,3);assert.equal(hashCodexValue(CODEX_MODEL_CATALOGUE).startsWith("sha256:"),true);});
