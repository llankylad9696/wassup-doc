#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import sharp from "sharp";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";
import {deriveStillLayers,transformLayersForDerivative,groundStillTarget,episodeDerivationCapExceeded,episodeDerivationCapFailure} from "./lib/p_still_derivations.mjs";
import {renderGraphHash} from "./lib/render_graph.mjs";
import {validateStillDerivations} from "./lib/p_stage_gates/P10.mjs";
const sha=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
function png16(width,height,constant=false){const crc=buffer=>{let c=0xffffffff;for(const byte of buffer){c^=byte;for(let i=0;i<8;i++)c=(c&1)?0xedb88320^(c>>>1):c>>>1;}return (c^0xffffffff)>>>0;};const chunk=(name,data)=>{const type=Buffer.from(name),size=Buffer.alloc(4),sum=Buffer.alloc(4);size.writeUInt32BE(data.length);sum.writeUInt32BE(crc(Buffer.concat([type,data])));return Buffer.concat([size,type,data,sum]);};const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(width,0);ihdr.writeUInt32BE(height,4);ihdr[8]=16;ihdr[9]=0;const rows=Buffer.alloc(height*(1+width*2));for(let y=0;y<height;y++)for(let x=0;x<width;x++)rows[y*(1+width*2)+1+x*2+1]=constant?0:(x*255+y)%256;return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk("IHDR",ihdr),chunk("IDAT",zlib.deflateSync(rows)),chunk("IEND",Buffer.alloc(0))]);}
const root=makeTestTempDir("p-still-derivations-");
try{
  for(const dir of ["build/runtime/tools","build/runtime/venv-cv/Scripts","node_modules/hyperframes/bin","build/tools/lib","build/config","videos/EP901/selected"])fs.mkdirSync(path.join(root,dir),{recursive:true});
  for(const file of ["build/runtime/tools/depth-anything-v2-small.onnx","build/runtime/venv-cv/Scripts/python.exe","node_modules/hyperframes/bin/hyperframes.mjs","build/tools/lib/s15_s30_no_network_guard.cjs"])fs.writeFileSync(path.join(root,file),"fixture");
  fs.writeFileSync(path.join(root,"build/config/image_treatment_policy.json"),JSON.stringify({eligibility:{minWidth:32,minHeight:32}}));
  const sourceFile="videos/EP901/selected/source.png",sourcePath=path.join(root,sourceFile);await sharp({create:{width:80,height:60,channels:3,background:{r:90,g:110,b:130}}}).png().toFile(sourcePath);
  const asset={candidateId:"candidate",assetId:"asset",path:sourceFile,sourceHash:sha(sourcePath),kind:"image",rights:{license:"cc-by"}};
  let cuts=0,depths=0;
  const cutout=async({outputFile})=>{cuts++;const data=Buffer.alloc(80*60*4);for(let y=0;y<60;y++)for(let x=0;x<80;x++){const at=(y*80+x)*4;data[at]=180;data[at+1]=80;data[at+2]=40;data[at+3]=x>=15&&x<65&&y>=10&&y<50?255:0;}await sharp(data,{raw:{width:80,height:60,channels:4}}).png().toFile(path.resolve(root,outputFile));};
  const depthMap=async({outputFile,suggestionFile})=>{depths++;fs.writeFileSync(path.resolve(root,outputFile),png16(80,60));fs.writeFileSync(path.resolve(root,suggestionFile),"{}");return {record:{fixture:true}};};
  const opts={root,episodeId:"EP901",asset,policy:{eligibility:{minWidth:32,minHeight:32}},cutout,depthMap};
  assert.equal((await deriveStillLayers({...opts,runId:"evidence",asset:{...asset,item:{mustRemainUnaltered:true}}})).status,"INELIGIBLE");
  const first=await deriveStillLayers({...opts,runId:"run-fixture"});assert.equal(first.status,"DERIVED",JSON.stringify(first));assert.equal(first.depthMap.maskConfidence,0.9);
  const second=await deriveStillLayers({...opts,runId:"run-fixture"});assert.equal(second.status,"DERIVED");assert.equal(cuts,1);assert.equal(depths,1,"valid record reuse invokes no tools");
  const row={assetId:"asset",candidateId:"candidate",sourceHash:asset.sourceHash,status:"DERIVED",reasons:[],foregroundFile:first.foregroundFile,foregroundSha256:first.foregroundSha256,depthFile:first.depthMap.file,depthSha256:first.depthMap.sha256,maskConfidence:.9,target:{x:.1,y:.2,w:.3,h:.4}};
  const set={schemaVersion:"StillDerivationSetV1",episodeId:"EP901",runId:"run-fixture",rows:[row]};set.setHash=renderGraphHash(set);
  const graph={nodes:[{nodeId:"node",assetId:"asset",sourceHash:asset.sourceHash,treatmentParameters:{source:{sha256:asset.sourceHash},depthMap:first.depthMap,foregroundFile:first.foregroundFile,foregroundSha256:first.foregroundSha256,target:row.target}}]};
  assert.deepEqual(validateStillDerivations({context:{root,episode:"EP901",runId:"run-fixture"},graph,set}),[]);
  assert.ok(validateStillDerivations({context:{root,episode:"EP901",runId:"run-fixture"},graph:{nodes:[{...graph.nodes[0],sourceHash:"f".repeat(64)}]},set}).some(error=>error.includes("source hash is not bound")));
  const failedQa=await deriveStillLayers({...opts,runId:"qa-fail",cutout:async({outputFile})=>sharp({create:{width:80,height:60,channels:4,background:{r:120,g:70,b:20,alpha:1}}}).png().toFile(path.resolve(root,outputFile))});assert.equal(failedQa.status,"FAILED");assert.ok(failedQa.reasons.includes("cutout-quality-failed"));
  const constant=await deriveStillLayers({...opts,runId:"constant",depthMap:async({outputFile,suggestionFile})=>{fs.writeFileSync(path.resolve(root,outputFile),png16(80,60,true));fs.writeFileSync(path.resolve(root,suggestionFile),"{}");return {record:{}};}});assert.equal(constant.status,"FAILED");
  const transformed=await transformLayersForDerivative({root,layers:first,recipe:{crop:{left:5,top:5,width:60,height:40}},after:{width:120,height:80}});
  assert.deepEqual(await sharp(path.join(root,transformed.foregroundFile)).metadata().then(({width,height})=>({width,height})),{width:120,height:80});assert.deepEqual(await sharp(path.join(root,transformed.depthMap.file)).metadata().then(({width,height})=>({width,height})),{width:120,height:80});assert.notEqual(transformed.foregroundSha256,first.foregroundSha256);
  assert.deepEqual(await groundStillTarget({root,episodeId:"EP901",asset,subjectName:"Hoover Dam",services:{grounding:async()=>({status:"GROUNDED",bbox:{x:.1,y:.2,w:.3,h:.4}})}}),{x:.1,y:.2,w:.3,h:.4});assert.equal(await groundStillTarget({root,episodeId:"EP901",asset,subjectName:"Missing",services:{grounding:async()=>({status:"NOT_VISIBLE"})}}),null);
  assert.equal(episodeDerivationCapExceeded(8,8),true);assert.deepEqual(episodeDerivationCapFailure(),{status:"FAILED",reasons:["episode-derivation-cap"]});console.log("test_p_still_derivations: PASS");
}finally{removeTempDirSafe(root);}
