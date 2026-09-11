#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {chapterFingerprint,renderContractFingerprint} from "./lib/render_fingerprint.mjs";

const root=fs.mkdtempSync(path.join(os.tmpdir(),"render-fingerprint-"));
try{
  const chapter=path.join(root,"videos","EP999","chapters","ch0_intro");
  fs.mkdirSync(chapter,{recursive:true});
  fs.mkdirSync(path.join(root,"assets"),{recursive:true});
  fs.mkdirSync(path.join(root,"build","tools"),{recursive:true});
  fs.writeFileSync(path.join(root,"assets","TH_Converted.mp3"),"episode-audio");
  fs.writeFileSync(path.join(chapter,"input-audio.mp3"),"chapter-audio");
  fs.writeFileSync(path.join(chapter,"index.html"),'<main data-fps="25">chapter</main>');
  fs.writeFileSync(path.join(root,"package.json"),'{"dependencies":{"hyperframes":"1.0.0"}}');
  fs.writeFileSync(path.join(root,"package-lock.json"),'{"lockfileVersion":3}');
  fs.writeFileSync(path.join(root,"build","tools","render_chapter.mjs"),"// render policy v1\n");

  const base={schemaVersion:1,format:"mp4",quality:"high",fps:25,accelerator:"gpu",ffmpegVersionSha256:"a".repeat(64)};
  const baseContractHash=renderContractFingerprint(base);
  assert.match(baseContractHash,/^[a-f0-9]{64}$/);
  const baseFingerprint=chapterFingerprint(root,chapter,base);
  assert.match(baseFingerprint,/^[a-f0-9]{64}$/);

  for(const changed of [
    {...base,quality:"standard"},
    {...base,fps:30},
    {...base,ffmpegVersionSha256:"b".repeat(64)},
  ]) assert.notEqual(chapterFingerprint(root,chapter,changed),baseFingerprint,"render contract mutation must invalidate cache identity");

  fs.writeFileSync(path.join(root,"package-lock.json"),'{"lockfileVersion":3,"packages":{"node_modules/hyperframes":{"version":"2.0.0"}}}');
  assert.notEqual(chapterFingerprint(root,chapter,base),baseFingerprint,"dependency lock mutation must invalidate cache identity");
  fs.writeFileSync(path.join(root,"package-lock.json"),'{"lockfileVersion":3}');
  fs.writeFileSync(path.join(root,"build","tools","render_chapter.mjs"),"// render policy v2\n");
  assert.notEqual(chapterFingerprint(root,chapter,base),baseFingerprint,"renderer policy mutation must invalidate cache identity");

  fs.unlinkSync(path.join(root,"package-lock.json"));
  assert.throws(()=>chapterFingerprint(root,chapter,base),/render cache identity requires package-lock\.json/);

  assert.throws(()=>renderContractFingerprint({...base,quality:"medium"}),/invalid render quality/);
  assert.throws(()=>renderContractFingerprint({...base,ffmpegVersionSha256:"unknown"}),/valid FFmpeg version SHA-256/);
  assert.throws(()=>chapterFingerprint(root,chapter),/render contract schemaVersion/);
  console.log("render fingerprint regression tests passed");
}finally{
  fs.rmSync(root,{recursive:true,force:true});
}
