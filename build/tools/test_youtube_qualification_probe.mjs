import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {EventEmitter} from "node:events";
import {PassThrough} from "node:stream";
import {createRequire} from "node:module";
import {syncBuiltinESMExports} from "node:module";
import {fileURLToPath} from "node:url";
import {loadProviderContract} from "./lib/provider_contracts.mjs";
import {FAIR_USE_RIGHTS_BASIS} from "./lib/rights_licenses.mjs";

const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../.."),temp=fs.mkdtempSync(path.join(os.tmpdir(),"youtube-probe-w437-")),executable=path.join(temp,"yt-dlp.exe");fs.writeFileSync(executable,"fixture executable");process.env.YT_DLP_PATH=executable;
const require=createRequire(import.meta.url),childProcess=require("node:child_process"),originalSpawn=childProcess.spawn,originalFetch=globalThis.fetch;
let mode="success",lastCall=null;
const item={id:"fixtureVid01",webpage_url:"https://www.youtube.com/watch?v=fixtureVid01",title:"Hoover Dam construction",license:null,duration:120,uploader:"Fixture Archive",uploader_id:"@fixturearchive",channel:"Fixture Archive",channel_id:"UCfixture",thumbnail:"https://i.ytimg.com/vi/fixtureVid01/default.jpg",width:1280,height:720,vcodec:"avc1.64001F",ext:"mp4"};
childProcess.spawn=(file,args,options)=>{
  lastCall={file,args:[...args],options};const child=new EventEmitter();child.stdout=new PassThrough();child.stderr=new PassThrough();child.kill=()=>true;
  process.nextTick(()=>{if(mode==="missing"){const error=Object.assign(new Error("missing"),{code:"ENOENT"});child.emit("error",error);return;}if(mode==="fail"){child.stderr.write("ERROR: unable to extract https://private.example/watch\n");setImmediate(()=>child.emit("close",1));return;}if(mode==="large"){child.stdout.write("x".repeat(300000));setImmediate(()=>child.emit("close",0));return;}child.stdout.write(`${JSON.stringify(item)}\n`);setImmediate(()=>child.emit("close",0));});return child;
};
syncBuiltinESMExports();globalThis.fetch=async()=>{throw new Error("global fetch must not be used by the YouTube qualification adapter");};
const {runLiveProbe}=await import("./provider_probe.mjs"),{searchProviderQualificationProbe,YOUTUBE_QUALIFICATION_FIELDS}=await import("./lib/provider_clients.mjs"),contract=loadProviderContract(ROOT,"youtube");

test("bounded print probe passes",async()=>{
  mode="success";const receipt=await runLiveProbe({providerId:"youtube",contract,env:{}});assert.equal(receipt.verdict,"PASS");assert.equal(receipt.error,null);assert.ok(receipt.rightsEvidencePaths.length);assert.ok(receipt.technicalEvidencePaths.length);assert.equal(lastCall.file,executable);assert.ok(lastCall.args.includes("--print"));assert.ok(lastCall.args.includes(YOUTUBE_QUALIFICATION_FIELDS));assert.ok(lastCall.args.includes("ytsearch1:Hoover Dam"));assert.ok(!lastCall.args.includes("--dump-single-json"));
});

test("normalized probe candidate is a fair-use fallback with measured technical fields",async()=>{
  mode="success";const result=await searchProviderQualificationProbe({providerId:"youtube",contract,env:{}}),candidate=result.candidates[0].candidateV2;assert.equal(candidate.rights.status,"KNOWN");assert.equal(candidate.rights.license,FAIR_USE_RIGHTS_BASIS);assert.equal(candidate.rights.evidenceUri,item.webpage_url);assert.equal(candidate.technical.durationMs,120000);assert.equal(candidate.technical.mimeType,"video/mp4");assert.equal(candidate.technical.codec,"avc1.64001F");
  mode="success";item.license="Creative Commons Attribution license (reuse allowed)";const cc=await searchProviderQualificationProbe({providerId:"youtube",contract,env:{}});assert.equal(cc.candidates[0].candidateV2.rights.license,"cc-by");item.license=null;
});

test("oversized output is a bounded capability failure",async()=>{mode="large";const receipt=await runLiveProbe({providerId:"youtube",contract,env:{}});assert.equal(receipt.verdict,"FAIL");assert.equal(receipt.error.code,"CAPABILITY_UNAVAILABLE");assert.match(receipt.error.message,/bounded capture/);});

test("missing executable is diagnosable",async()=>{mode="missing";const receipt=await runLiveProbe({providerId:"youtube",contract,env:{}});assert.equal(receipt.error.code,"CAPABILITY_UNAVAILABLE");assert.match(receipt.error.message,/yt-dlp executable unavailable \(ENOENT\)/);});

test("extraction failure is transient and URLs are redacted",async()=>{mode="fail";const receipt=await runLiveProbe({providerId:"youtube",contract,env:{}});assert.equal(receipt.verdict,"DEFERRED",JSON.stringify(receipt.error));assert.equal(receipt.error.code,"TRANSPORT_FAILURE");assert.match(receipt.error.message,/<url>/);assert.doesNotMatch(receipt.error.message,/https:\/\/private/);});

test.after(()=>{childProcess.spawn=originalSpawn;syncBuiltinESMExports();globalThis.fetch=originalFetch;delete process.env.YT_DLP_PATH;fs.rmSync(temp,{recursive:true,force:true});});
