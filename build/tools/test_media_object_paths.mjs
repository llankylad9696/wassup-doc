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
const fetchHistoryMedia=fs.readFileSync(new URL("./fetch_history_media.mjs",import.meta.url),"utf8");
assert.match(fetchHistoryMedia,/const stagedNative = nativeMediaReadPath\(staged\);/);
assert.match(fetchHistoryMedia,/sharp\(stagedNative\)\.metadata\(\)/);
assert.match(fetchHistoryMedia,/sharp\(stagedNative\)\.rotate\(\)/);
assert.match(fetchHistoryMedia,/\.toFile\(nativeMediaReadPath\(normalized\)\)/);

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

  const staged=path.join(dir,"apply-"+"n".repeat(120)+".jpg");
  assert.ok(staged.length>300,"final-apply regression must exercise a real path beyond 300 characters");
  const applyBytes=await sharp({create:{width:32,height:24,channels:3,background:{r:11,g:22,b:33}}}).jpeg().toBuffer();
  fs.writeFileSync(staged,applyBytes);
  const stagedNative=nativeMediaReadPath(staged);
  const applyMeta=await sharp(stagedNative).metadata();
  assert.equal(applyMeta.width,32);
  assert.equal(applyMeta.height,24);
  const normalized=`${staged}.normalized.jpg`;
  await sharp(stagedNative).rotate().jpeg({quality:94,mozjpeg:true}).toFile(nativeMediaReadPath(normalized));
  const normalizedMeta=await sharp(nativeMediaReadPath(normalized)).metadata();
  assert.equal(normalizedMeta.width,32);
  assert.equal(normalizedMeta.height,24);
  assert.ok(fs.statSync(normalized).size>0,"final-apply normalization must write real output bytes");

  const malformed=path.join(dir,"malformed-"+"m".repeat(120)+".jpg");
  fs.writeFileSync(malformed,Buffer.from("not-an-image"));
  await assert.rejects(()=>sharp(nativeMediaReadPath(malformed)).metadata(),/unsupported image format|Input buffer|image/i,"malformed long-path image bytes must still fail closed");
  console.log("media object long-path tests: ok");
} finally {
  fs.rmSync(root,{recursive:true,force:true});
}
