#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import sharp from "sharp";
import {nativeMediaReadPath} from "./lib/media_object_paths.mjs";
import {resolveMediaExecutable} from "./lib/platform_tool_resolver.mjs";

const syntheticWindowsLong=path.win32.join("C:\\qualification", "a".repeat(120), "b".repeat(120), "preview.jpg");
assert.ok(syntheticWindowsLong.length>=240);
assert.match(nativeMediaReadPath(syntheticWindowsLong,{platform:"win32"}), /^\\\\\?\\/);
assert.equal(nativeMediaReadPath("short.jpg",{platform:"linux"}), "short.jpg");
const fetchHistoryMedia=fs.readFileSync(new URL("./fetch_history_media.mjs",import.meta.url),"utf8");
assert.match(fetchHistoryMedia,/const stagedNative = nativeMediaReadPath\(staged\);/);
assert.match(fetchHistoryMedia,/sharp\(stagedNative\)\.metadata\(\)/);
assert.match(fetchHistoryMedia,/sharp\(stagedNative\)\.rotate\(\)/);
assert.match(fetchHistoryMedia,/\.toFile\(nativeMediaReadPath\(normalized\)\)/);
assert.match(fetchHistoryMedia,/spawnSync\(process\.env\.FFPROBE_PATH\s*\|\|\s*["']ffprobe["'],\s*\[[^\]]*nativeMediaReadPath\(file\)/s,
  "S14 kind/duration probes must use the injected project ffprobe and the Windows extended path for deep cache objects");
assert.match(fetchHistoryMedia,/spawnSync\(process\.env\.FFMPEG_PATH\s*\|\|\s*["']ffmpeg["'],\s*\[[^\]]*nativeMediaReadPath\(file\)[^\]]*nativeMediaReadPath\(dest\)/s,
  "S14 strip generation must use the injected project ffmpeg and extended source/destination paths");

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

  if(process.platform==="win32"){
    const ffmpeg=resolveMediaExecutable("ffmpeg",{root:path.resolve(new URL("../..",import.meta.url).pathname.replace(/^\/([A-Za-z]:)/,"$1"))}).executable;
    const ffprobe=resolveMediaExecutable("ffprobe",{root:path.resolve(new URL("../..",import.meta.url).pathname.replace(/^\/([A-Za-z]:)/,"$1"))}).executable;
    assert.ok(ffmpeg&&ffprobe,"project-pinned ffmpeg/ffprobe must resolve for the Windows long-path regression");
    const shortVideo=path.join(root,"short.mp4");
    const encoded=spawnSync(ffmpeg,["-y","-f","lavfi","-i","color=c=black:s=32x24:d=0.2","-an","-c:v","libx264",shortVideo],{encoding:"utf8",windowsHide:true});
    assert.equal(encoded.status,0,`test video encode failed: ${encoded.stderr||encoded.error?.message||"unknown"}`);
    const longVideo=path.join(dir,"source-"+"v".repeat(100)+".mp4");
    assert.ok(longVideo.length>300,"ffprobe regression must exercise a path beyond 300 characters");
    fs.copyFileSync(shortVideo,longVideo);
    const probed=spawnSync(ffprobe,["-v","error","-show_entries","stream=codec_type","-of","json",nativeMediaReadPath(longVideo)],{encoding:"utf8",windowsHide:true});
    assert.equal(probed.status,0,`project ffprobe could not read the extended long path: ${probed.stderr||probed.error?.message||"unknown"}`);
    assert.ok((JSON.parse(probed.stdout||"{}").streams||[]).some(stream=>stream.codec_type==="video"),"long-path ffprobe must still prove video kind");
  }
  console.log("media object long-path tests: ok");
} finally {
  fs.rmSync(root,{recursive:true,force:true});
}
