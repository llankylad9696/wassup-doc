#!/usr/bin/env node
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";
import {createProductionMediaServices} from "./lib/p_production_media_services.mjs";
import {episodeMediaObjectPath,putEpisodeMedia} from "./lib/episode_media_cas.mjs";
import {purgeP13RunMedia,purgeSupersededRunMedia} from "./lib/episode_media_retention.mjs";
import {writeClearAuthorization} from "./lib/episode_clear_gate.mjs";
import {dedupeEpisodeMedia} from "./dedupe_episode_media.mjs";

const episode=assertFixtureEpisode("EP"+971,"W768b storage fixture episode");
const digest=value=>crypto.createHash("sha256").update(value).digest("hex");
const bytes=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/eioAAAAASUVORK5CYII=","base64");
const runId=letter=>`run-v1-${letter.repeat(64)}`;
const write=(root,relative,value)=>{const file=path.join(root,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,value);return file;};
const exists=(root,relative)=>fs.existsSync(path.join(root,relative));
function makeCandidate(id,content=bytes){
  return {candidateId:id,providerId:"owned-library",providerItemId:`assets/owned/${id}.png`,mediaType:"image",contentHash:digest(content),rights:{status:"KNOWN",license:"owned",statement:"User-owned fixture media",evidenceUri:`https://fixture.test/${id}.png`}};
}
function servicesFor(root,episodeId,id,content,linkEpisodeMedia=null){
  const candidate=makeCandidate(id,content),run=runId(id[0]);
  const context={root,episode:episodeId,runId:run,services:{readOwnedCandidate:async()=>content,...(linkEpisodeMedia?{linkEpisodeMedia}:{})}};
  return {candidate,run,materialize:createProductionMediaServices({context}).materializeCandidate};
}

test("identical candidate media shares one CAS object and run hard links without changing identity fields",async()=>{
  const root=makeTestTempDir("w768b-media-links-");
  try{
    const first=servicesFor(root,episode,"candidate-one",bytes),second=servicesFor(root,episode,"candidate-two",bytes);
    const a=await first.materialize({candidate:first.candidate,rightsReceipt:first.candidate.rights,expectedMediaKind:"image",runId:first.run});
    const b=await second.materialize({candidate:second.candidate,rightsReceipt:second.candidate.rights,expectedMediaKind:"image",runId:second.run});
    assert.equal(a.contentSha256,digest(bytes));assert.equal(b.contentSha256,a.contentSha256);
    assert.equal(a.probe.storage.mode,"hardlink");assert.equal(b.probe.storage.mode,"hardlink");
    const cas=episodeMediaObjectPath({root,episode,sha256:digest(bytes),extension:".png"});
    const casEntries=fs.readdirSync(path.dirname(cas)).filter(name=>name.startsWith(`${digest(bytes)}.`));
    assert.equal(casEntries.length,1,"only one extension-qualified object stores these bytes");
    for(const result of [a,b]){
      const file=path.join(root,result.relativePath),fileStat=fs.statSync(file),casStat=fs.statSync(cas);
      assert.equal(fileStat.dev,casStat.dev);assert.equal(fileStat.ino,casStat.ino,"run paths are hard links to the CAS object");
      assert.deepEqual(Object.keys(result).sort(),["candidateId","contentSha256","mediaKind","probe","recipeHash","relativePath","rightsReceiptHash","schemaVersion","transient"].sort());
    }
    const repeat=servicesFor(root,episode,"candidate-one",bytes),repeatResult=await repeat.materialize({candidate:repeat.candidate,rightsReceipt:repeat.candidate.rights,expectedMediaKind:"image",runId:repeat.run});
    for(const key of ["candidateId","contentSha256","rightsReceiptHash","recipeHash"])assert.equal(repeatResult[key],a[key],`${key} remains stable when bytes are served from CAS`);
  }finally{removeTempDirSafe(root);}
});

test("a refused hard link keeps a verified run copy and records the fallback",async()=>{
  const root=makeTestTempDir("w768b-media-link-fallback-");
  try{
    const refuseLink=()=>{throw Object.assign(new Error("fixture cross-volume refusal"),{code:"EXDEV"});};
    const fixture=servicesFor(root,episode,"candidate-fallback",bytes,refuseLink);
    const result=await fixture.materialize({candidate:fixture.candidate,rightsReceipt:fixture.candidate.rights,expectedMediaKind:"image",runId:fixture.run});
    assert.equal(result.probe.storage.mode,"copy");
    assert.equal(result.probe.storage.linkFallback.code,"EXDEV");
    assert.deepEqual(fs.readFileSync(path.join(root,result.relativePath)),bytes);
    const cas=episodeMediaObjectPath({root,episode,sha256:digest(bytes),extension:".png"});
    assert.deepEqual(fs.readFileSync(cas),bytes);
    assert.notEqual(fs.statSync(path.join(root,result.relativePath)).ino,fs.statSync(cas).ino);
  }finally{removeTempDirSafe(root);}
});

test("the stale sweep purges unreferenced superseded media before P05 and keeps referenced files",()=>{
  const root=makeTestTempDir("w768b-superseded-runs-");
  try{
    const current=runId("c"),old=runId("a"),pipeline=`build/runtime/pipeline/${episode}`,work=`videos/${episode}/_work`;
    write(root,`${pipeline}/current.json`,JSON.stringify({runId:current}));
    write(root,`${pipeline}/checks/live.json`,JSON.stringify({path:`${work}/${old}/kept.mp4`}));
    write(root,`${work}/${current}/current.mp4`,"current");
    write(root,`${work}/${old}/kept.mp4`,"referenced");
    write(root,`${work}/${old}/orphan.mp4`,"orphan");
    const [result]=purgeSupersededRunMedia({root,allowPreP05:true});
    assert.equal(result.currentRunId,current);assert.equal(result.filesRemoved,1);
    assert.equal(exists(root,`${work}/${old}/orphan.mp4`),false);
    assert.equal(exists(root,`${work}/${old}/kept.mp4`),true);
    assert.equal(exists(root,`${work}/${current}/current.mp4`),true);
  }finally{removeTempDirSafe(root);}
});

test("P13 GC removes unreferenced CAS data, keeps referenced data, and retains the delivered final video",()=>{
  const root=makeTestTempDir("w768b-p13-cas-gc-");
  try{
    const activeRun=runId("d"),pipeline=`build/runtime/pipeline/${episode}`,work=`videos/${episode}/_work`,final=`videos/${episode}/${episode}_FINAL.mp4`;
    const retainedBytes=Buffer.from("referenced CAS object"),orphanBytes=Buffer.from("orphan CAS object"),retainedHash=digest(retainedBytes),orphanHash=digest(orphanBytes);
    const finalBytes=Buffer.from("delivered final video");
    write(root,final,finalBytes);
    const currentMedia=`${work}/${activeRun}/intermediate.mp4`;
    const orphanMomentIndex=`${work}/cas/moments/${orphanHash}/index.json`;
    write(root,currentMedia,"temporary chapter source");
    const retained=putEpisodeMedia({root,episode,bytes:retainedBytes,extension:".jpg"});
    const orphan=putEpisodeMedia({root,episode,bytes:orphanBytes,extension:".mp4"});
    write(root,`${work}/cas/sources/${"1".repeat(64)}.json`,JSON.stringify({schemaVersion:1,key:"1".repeat(64),sha256:retainedHash,extension:".jpg"}));
    write(root,`${work}/cas/sources/${"2".repeat(64)}.json`,JSON.stringify({schemaVersion:1,key:"2".repeat(64),sha256:orphanHash,extension:".mp4"}));
    write(root,orphanMomentIndex,JSON.stringify({schemaVersion:1,sourceHash:orphanHash}));
    write(root,`${pipeline}/runs/${activeRun}/delivery/verification.json`,JSON.stringify({episode,status:"delivery-verified",asset:{path:retained.path,sha256:retainedHash}}));
    writeClearAuthorization({root,episode,statement:`I confirm ${episode} is safe to clear`});
    const result=purgeP13RunMedia({root,episode,runId:activeRun,paths:[currentMedia]});
    assert.equal(result.status,"PURGED");
    assert.equal(exists(root,`${work}/cas/${retainedHash}.jpg`),true,"record-referenced CAS bytes remain");
    assert.equal(exists(root,`${work}/cas/${orphanHash}.mp4`),false,"unreferenced CAS bytes are collected");
    assert.equal(exists(root,`${work}/cas/sources/${"1".repeat(64)}.json`),true);
    assert.equal(exists(root,`${work}/cas/sources/${"2".repeat(64)}.json`),false);
    assert.equal(exists(root,orphanMomentIndex),false,"unreferenced moment metadata is collected with the CAS bytes");
    assert.deepEqual(fs.readFileSync(path.join(root,final)),finalBytes,"the delivered final video is retained");
    assert.ok(result.artifacts.some(row=>row.path===path.relative(root,orphan.path).replaceAll("\\","/")));
  }finally{removeTempDirSafe(root);}
});

test("dedupe defaults to dry run, links duplicates on apply, and is idempotent",()=>{
  const root=makeTestTempDir("w768b-dedupe-");
  try{
    const activeRun=runId("e"),currentRelative=`build/runtime/pipeline/${episode}/current.json`,runDirectory=`videos/${episode}/_work/${activeRun}`;
    write(root,currentRelative,JSON.stringify({runId:activeRun}));
    const duplicateBytes=Buffer.from("same bytes for one-time dedupe");
    const first=`${runDirectory}/first.jpg`,second=`${runDirectory}/second.jpg`;
    write(root,first,duplicateBytes);write(root,second,duplicateBytes);
    const prelinkedBytes=Buffer.from("already hard linked but not in CAS"),prelinkedFirst=`${runDirectory}/prelinked-first.wav`,prelinkedSecond=`${runDirectory}/prelinked-second.wav`;
    write(root,prelinkedFirst,prelinkedBytes);fs.linkSync(path.join(root,prelinkedFirst),path.join(root,prelinkedSecond));
    const dry=dedupeEpisodeMedia({root,currentRelative});
    assert.equal(dry.mode,"DRY_RUN");assert.equal(dry.groupCount,2);assert.equal(dry.files,4);assert.equal(dry.bytesWouldReclaim,duplicateBytes.length);
    assert.equal(exists(root,`${runDirectory}/_storage_dedupe.receipt.json`),false,"dry run writes no receipt");
    assert.equal(fs.existsSync(path.join(root,`videos/${episode}/_work/cas`)),false,"dry run creates no CAS directory");
    const applied=dedupeEpisodeMedia({root,currentRelative,apply:true});
    assert.equal(applied.status,"APPLIED");assert.equal(applied.bytesReclaimed,duplicateBytes.length);
    const cas=path.join(root,`videos/${episode}/_work/cas/${digest(duplicateBytes)}.jpg`);
    assert.equal(fs.statSync(path.join(root,first)).ino,fs.statSync(cas).ino);
    assert.equal(fs.statSync(path.join(root,second)).ino,fs.statSync(cas).ino);
    const prelinkedCas=path.join(root,`videos/${episode}/_work/cas/${digest(prelinkedBytes)}.wav`);
    assert.equal(fs.statSync(path.join(root,prelinkedFirst)).ino,fs.statSync(prelinkedCas).ino,"zero-reclaim groups still acquire the CAS object");
    assert.equal(fs.statSync(path.join(root,prelinkedSecond)).ino,fs.statSync(prelinkedCas).ino);
    const repeated=dedupeEpisodeMedia({root,currentRelative,apply:true});
    assert.equal(repeated.alreadyApplied,true);assert.equal(repeated.bytesReclaimed,applied.bytesReclaimed);
  }finally{removeTempDirSafe(root);}
});

test("dedupe refuses a reparse point anywhere inside the run directory",t=>{
  const root=makeTestTempDir("w768b-dedupe-reparse-");
  let link=null;
  try{
    const activeRun=runId("f"),currentRelative=`build/runtime/pipeline/${episode}/current.json`,runDirectory=path.join(root,`videos/${episode}/_work/${activeRun}`),outside=path.join(root,`videos/${episode}/_work/outside`);
    write(root,currentRelative,JSON.stringify({runId:activeRun}));fs.mkdirSync(runDirectory,{recursive:true});fs.mkdirSync(outside,{recursive:true});
    link=path.join(runDirectory,"linked-directory");
    try{fs.symlinkSync(outside,link,process.platform==="win32"?"junction":"dir");}
    catch(error){if(["EPERM","EACCES","ENOTSUP"].includes(error.code))return t.skip(`junction creation unavailable: ${error.code}`);throw error;}
    assert.throws(()=>dedupeEpisodeMedia({root,currentRelative}),/reparse point/i);
  }finally{
    if(link&&fs.existsSync(link)){if(process.platform==="win32")fs.rmdirSync(link);else fs.unlinkSync(link);}
    removeTempDirSafe(root);
  }
});
