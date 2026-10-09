import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {renderChunkIdentity} from "./lib/render_fingerprint.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";

const digest="a".repeat(64);
function fixture(){
  const root=makeTestTempDir("w456e-render-reuse-");
  fs.mkdirSync(path.join(root,"assets"),{recursive:true});fs.writeFileSync(path.join(root,"assets","TH_Converted.mp3"),"audio");
  const chapterDir=path.join(root,"videos","fixture","chapters","one");fs.mkdirSync(chapterDir,{recursive:true});
  fs.writeFileSync(path.join(chapterDir,"index.html"),'<html><link rel="stylesheet" href="theme.css"><img src="frame.png"></html>');
  fs.writeFileSync(path.join(chapterDir,"theme.css"),'@font-face{src:url("font.woff2")}');
  fs.writeFileSync(path.join(chapterDir,"font.woff2"),"font");fs.writeFileSync(path.join(chapterDir,"frame.png"),"frame");fs.writeFileSync(path.join(chapterDir,"input-audio.mp3"),"slice");
  return {root,chapterDir};
}

test("render chunk identity binds full asset closure, graph, profile, renderer, GPU and frame bounds",()=>{
  const {root,chapterDir}=fixture();
  try{
    const base={root,chapterDir,chapterId:"chapter-one",chapterInputHash:digest,graphHash:"b".repeat(64),deliveryProfileHash:"c".repeat(64),rendererHash:"d".repeat(64),gpu:true,frameStart:0,frameEnd:89};
    const identity=renderChunkIdentity(base);
    for(const change of [{graphHash:"e".repeat(64)},{deliveryProfileHash:"f".repeat(64)},{rendererHash:"1".repeat(64)},{frameEnd:90},{chapterInputHash:"2".repeat(64)}])assert.notEqual(renderChunkIdentity({...base,...change}).identitySha256,identity.identitySha256);
    fs.writeFileSync(path.join(chapterDir,"font.woff2"),"changed-font");
    assert.notEqual(renderChunkIdentity(base).identitySha256,identity.identitySha256);
    assert.throws(()=>renderChunkIdentity({...base,gpu:false}),/GPU/);
  }finally{removeTempDirSafe(root);}
});
