#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {activeCodexDefer,codexPacketIdentity,deferCodexGeneration} from "./lib/codex_image_defer.mjs";

const root=fs.mkdtempSync(path.join(os.tmpdir(),"codex-image-defer-"));
try{
  const packet={episode:"EP999",beatId:"b1",generationRoute:"codex-in-house",prompt:"bound prompt",target:{width:1920,height:1080}},now=Date.parse("2026-08-31T07:00:00Z");
  const row=deferCodexGeneration({root,packet,reason:"quota",now});
  assert.equal(row.reason,"quota");
  assert.equal(row.packetSha256,codexPacketIdentity(packet));
  assert.equal(row.nextEligibleAt,"2026-08-31T07:15:00.000Z");
  assert.equal(activeCodexDefer({root,packet,now:now+1})?.reason,"quota");
  assert.equal(activeCodexDefer({root,packet,now:now+900001}),null);
  assert.equal(activeCodexDefer({root,packet:{...packet,prompt:"changed prompt"},now:now+1}),null);
  assert.throws(()=>deferCodexGeneration({root,packet,reason:"quota",now,policy:{cooldownSeconds:0,maxDefersPerWindow:3,windowSeconds:3600}}),/retry policy is invalid/);
  for(let i=1;i<4;i++)deferCodexGeneration({root,packet,reason:"quota",now:now+i*1000});
  const bounded=activeCodexDefer({root,packet,now:now+3001});
  assert.equal(bounded.attemptInWindow,4);
  assert.ok(Date.parse(bounded.nextEligibleAt)>=now+3600000,"burst limit must defer until the rolling window clears");
  console.log("Codex image defer regression tests passed");
}finally{fs.rmSync(root,{recursive:true,force:true});}
