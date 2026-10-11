import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {episodeMediaObjectPath,episodePreviewPath,getEpisodeMedia,getEpisodeMediaSource,putEpisodeMedia,putEpisodeMediaSource} from "./lib/episode_media_cas.mjs";

const episode=assertFixtureEpisode("EP"+"901");
function tempRoot(){return fs.mkdtempSync(path.join(os.tmpdir(),"episode-media-cas-"));}
function digest(bytes){return crypto.createHash("sha256").update(bytes).digest("hex");}

test("a second run reuses verified bytes without a fetch",()=>{
  const root=tempRoot();
  try{
    const bytes=Buffer.from("verified episode media"),sha256=digest(bytes);
    putEpisodeMedia({root,episode,bytes,extension:".mp4"});
    assert.deepEqual(getEpisodeMedia({root,episode,sha256,extension:".mp4"}),bytes);
    const source=fs.readFileSync(new URL("./lib/p_production_media_services.mjs",import.meta.url),"utf8");
    const read=source.indexOf("getEpisodeMedia({root,episode:context.episode,sha256:candidate.contentHash");
    const download=source.indexOf("downloadProviderCandidate",read);
    const write=source.indexOf("putEpisodeMedia(",source.indexOf("else fs.writeFileSync(file,bytes,{flag:\"wx\"});"));
    assert.ok(read>=0&&download>read,"CAS read must precede the fetch branch");
    assert.ok(write>download,"verified materialization must populate the CAS after writing its run copy");
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test("a tampered store entry is never served",()=>{
  const root=tempRoot();
  try{
    const bytes=Buffer.from("verified episode media"),sha256=digest(bytes);
    const file=putEpisodeMedia({root,episode,bytes,extension:".mp4"}).path;
    fs.writeFileSync(file,"tampered");
    assert.equal(getEpisodeMedia({root,episode,sha256,extension:".mp4"}),null);
    assert.equal(fs.existsSync(file),false);
    assert.ok(fs.readdirSync(path.dirname(file)).some(name=>name.includes(".corrupt-")&&name.endsWith(".mp4")));
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test("the store lives under the episode _work tree and is purged at P13",t=>{
  const root=tempRoot();
  try{
    const file=episodeMediaObjectPath({root,episode,sha256:"a".repeat(64),extension:".mp4"});
    assert.equal(path.relative(root,file).split(path.sep).slice(0,4).join(path.sep),path.join("videos",episode,"_work","cas"));
    const source=fs.readFileSync(new URL("./lib/p_delivery_adapters.mjs",import.meta.url),"utf8");
    assert.match(source,/visit\(casRoot\)/);
    const cas=path.dirname(file),outside=fs.mkdtempSync(path.join(os.tmpdir(),"episode-media-outside-"));
    fs.rmSync(cas,{recursive:true,force:true});
    try{
      let linked=false;
      try{fs.symlinkSync(outside,cas,process.platform==="win32"?"junction":"dir");linked=true;}
      catch(error){t.diagnostic(`symlink creation unavailable; reparse-point check skipped: ${error.code||error.message}`);}
      if(linked)assert.throws(()=>episodeMediaObjectPath({root,episode,sha256:"b".repeat(64),extension:".mp4"}),error=>error.code==="TECHNICAL_REJECT");
    }finally{fs.rmSync(outside,{recursive:true,force:true});}
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test("preview keys bind source, window and recipe",()=>{
  const root=tempRoot();
  try{
    const sourceSha256="c".repeat(64),base={root,episode,sourceSha256,startMs:1000,endMs:4000,recipe:{crop:"center"}};
    const first=episodePreviewPath(base);
    assert.equal(episodePreviewPath(base),first);
    assert.notEqual(episodePreviewPath({...base,recipe:{crop:"wide"}}),first);
    assert.notEqual(episodePreviewPath({...base,endMs:5000}),first);
    assert.notEqual(episodePreviewPath({...base,sourceSha256:"d".repeat(64)}),first);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test("a new run resolves an unadvertised source hash only after verifying CAS bytes",()=>{
  const root=tempRoot();
  try{
    const source={root,episode,providerId:"fixture-provider",providerItemId:"item-one",sourceUrl:"https://example.test/item-one.mp4",contractHash:"a".repeat(64),extension:".mp4"};
    const bytes=Buffer.from("downloaded in first run"),object=putEpisodeMediaSource({...source,bytes});
    assert.equal(getEpisodeMediaSource(source).sha256,object.sha256);
    assert.deepEqual(getEpisodeMediaSource(source).bytes,bytes);
    assert.equal(getEpisodeMediaSource({...source,contractHash:"b".repeat(64)}),null,"changed provider contract misses");
    assert.equal(getEpisodeMediaSource({...source,transferHash:"c".repeat(64)}),null,"changed transfer configuration misses");
    assert.equal(getEpisodeMediaSource({...source,sourceUrl:"https://example.test/other.mp4"}),null,"changed source URL misses");
    fs.writeFileSync(object.path,"changed bytes");
    assert.equal(getEpisodeMediaSource(source),null,"tampered bytes cannot serve a second run");
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
