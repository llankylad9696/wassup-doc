#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import {nativeMediaReadPath} from "./lib/media_object_paths.mjs";

const syntheticWindowsLong=path.win32.join("C:\\qualification", "a".repeat(120), "b".repeat(120), "preview.jpg");
assert.ok(syntheticWindowsLong.length>=240);
assert.match(nativeMediaReadPath(syntheticWindowsLong,{platform:"win32"}), /^\\\\\?\\/);
assert.equal(nativeMediaReadPath("short.jpg",{platform:"linux"}), "short.jpg");

const root=fs.mkdtempSync(path.join(os.tmpdir(),"media-object-long-path-"));
try {
  let dir=root;
  while(path.join(dir,"preview.png").length<300)dir=path.join(dir,"segment-"+"x".repeat(48));
  fs.mkdirSync(dir,{recursive:true});
  const file=path.join(dir,"preview.png");
  const bytes=await sharp({create:{width:4,height:4,channels:3,background:{r:1,g:2,b:3}}}).png().toBuffer();
  fs.writeFileSync(file,bytes);
  const input=nativeMediaReadPath(file);
  const meta=await sharp(input).metadata();
  assert.equal(meta.width,4);
  assert.equal(meta.height,4);
  if(process.platform==="win32")assert.match(input,/^\\\\\?\\/,"long Windows native-media reads must use the extended path namespace");
  console.log("media object long-path tests: ok");
} finally {
  fs.rmSync(root,{recursive:true,force:true});
}
