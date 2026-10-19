import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createClipUseDecision } from "./lib/clip_use_decision.mjs";
import { buildDisputePacket, buildSourcesCreditsSection, buildCreditsDocument, fitSourcesCreditsToDescription, formatClipCreditLine, writeCreditsDocuments, writeDisputePacket } from "./lib/clip_credits.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const base={id:"clip-credits-1",sourceProvider:"youtube",sourceUrl:"https://example.org/source",sourceTitle:"Civic hearing",sourceOwner:"City Council",sourceStartSec:15,sourceEndSec:23,sourceLengthSec:300,usedStartSec:40,usedEndSec:48,rightsBasis:"licensed",rightsEvidence:"Written license covers this excerpt.",creditText:"CREDIT: City Council",mediaType:"video",narrationQuote:"The city council approved the spillway plan."};
const licensed=createClipUseDecision(base);
assert.equal(formatClipCreditLine(licensed),"CREDIT: City Council");
const licensedSection=buildSourcesCreditsSection([licensed]);
assert.match(licensedSection,/Sources & credits/);
assert.match(licensedSection,/00:00:40\.000-00:00:48\.000 in this video/);
assert.match(licensedSection,/City Council.*Civic hearing/);
assert.match(licensedSection,/https:\/\/example\.org\/source/);
assert.match(licensedSection,/source 00:00:15\.000-00:00:23\.000/);
const creatorCredit=createClipUseDecision({...base,id:"clip-creator-credit",sourceOwner:"provider-id",creditText:"CREDIT: Photo: Jane Doe / CC BY 4.0"});
assert.match(buildSourcesCreditsSection([creatorCredit]),/Photo: Jane Doe \/ CC BY 4\.0/);
const fair=createClipUseDecision({...base,id:"clip-credits-2",rightsBasis:"fair-use-assessed",rightsEvidence:null,narrationQuote:"The chair dates the order.",fourFactors:{purpose:"The narration analyzes this exact chair statement against the record.",natureKind:"factual",nature:"This is a factual government meeting statement.",amount:"Eight seconds quote a date, not the source's heart.",heartOfWorkUsed:false,marketEffect:"This excerpt cannot substitute for the complete meeting.",substitutesForSource:false}});
assert.match(buildSourcesCreditsSection([fair]),/Rights basis: fair-use-assessed/);
const fixtureEpisode=["EP","999"].join("");
const packet=buildDisputePacket({episode:fixtureEpisode,records:[fair]});
assert.equal(packet.json.clips.length,1);
assert.equal(packet.json.clips[0].source.inSec,15);
assert.equal(packet.json.clips[0].source.outSec,23);
assert.equal(packet.json.clips[0].ourTimestamps.start,40);
assert.equal(packet.json.clips[0].creditShown,"CREDIT: City Council");
assert.equal(packet.json.clips[0].attributionIsPermission,false);
assert.equal(packet.json.clips[0].source.provider,"youtube");
assert.match(packet.markdown,/Market effect:/);
assert.match(packet.markdown,/does not grant permission/);
const later=createClipUseDecision({...base,id:"clip-credits-later",usedStartSec:90,usedEndSec:98});
const credits=buildCreditsDocument({episode:fixtureEpisode,records:[later,fair]});
assert.equal(credits.clips,2);
assert.match(credits.markdown,/Provider: youtube/);
assert.match(credits.markdown,/Source interval: 00:00:15\.000-00:00:23\.000/);
assert.match(credits.markdown,/Beat text: The city council approved the spillway plan/);
assert.equal(credits.docx.subarray(0,2).toString(),"PK","credits.docx is a zipped OOXML document");
assert.ok(credits.markdown.indexOf("00:00:40.000-00:00:48.000") < credits.markdown.indexOf("00:01:30.000-00:01:38.000"),"credits document rows sort by our in/out timestamp");
const overflow=fitSourcesCreditsToDescription({prefix:"Intro",records:[licensed,{...licensed,id:"clip-long",used:{startSec:90,endSec:100},source:{...licensed.source,owner:"Long named archive source",url:"https://example.org/very/long/source/path"}}],maxChars:90});
assert.ok(overflow.description.length<=90);
assert.match(overflow.pinnedComment,/https:\/\/example\.org\/very\/long\/source\/path/);

const root=makeTestTempDir("clip-dispute-packet-");
try{
  const rename=fs.renameSync;let attempts=0;
  fs.renameSync=(...args)=>{attempts++;if(attempts===1)throw Object.assign(new Error("transient Windows lock"),{code:"EPERM"});return rename(...args);};
  let written;try{written=writeDisputePacket({root,episode:fixtureEpisode,records:[licensed,fair]});}finally{fs.renameSync=rename;}
  assert.equal(attempts,3,"dispute packet publication retries a transient rename lock through the shared helper");
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(written.directory,"dispute_packet.json"),"utf8")).clips.map(row=>row.id),[licensed.id,fair.id]);
  const delivered=writeCreditsDocuments({root,episode:fixtureEpisode,records:[licensed,fair]});
  assert.ok(fs.existsSync(delivered.markdown));assert.ok(fs.existsSync(delivered.docx));
  assert.equal(fs.readFileSync(delivered.docx).subarray(0,2).toString(),"PK");
  assert.throws(()=>writeCreditsDocuments({root,episode:`../${fixtureEpisode}`,records:[]}),/valid episode id/);
}finally{removeTempDirSafe(root);}
console.log("clip credits, bounded metadata, and delivery document fixture tests passed");
