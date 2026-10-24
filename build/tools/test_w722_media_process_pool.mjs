#!/usr/bin/env node
// W722 (EP001 P05 2026-10-24): P05 judged ~5 pairs/min with 19 Gemini keys idle because candidate preparation (ffmpeg sheets,
// ffprobe, whole-file hashes) ran synchronously on the stage's one main thread and materialization was capped at 4 in total.
// Media processes now run asynchronously in a CPU-sized pool, file hashes are streamed and remembered per file identity, and
// the materialization total lets the per-host caps govern.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {MEDIA_PROCESS_SLOTS,runMediaProcess,mediaProcessLoad,hashFileCached,hashFileCachedSync,rememberFileHash} from "./lib/media_process.mjs";
import {probeMediaTechnical,probeMediaTechnicalAsync} from "./lib/media_probe.mjs";
import {buildP05JudgeSheet} from "./lib/p05_claude_judge.mjs";
import {createP05Limiter,loadP05DemandConfig} from "./lib/p05_demand.mjs";
import {resolveHyperframesBinaries} from "./lib/hyperframes_binaries.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";

const here=path.dirname(fileURLToPath(import.meta.url)),root=path.resolve(here,"..","..");
const sha=bytes=>crypto.createHash("sha256").update(bytes).digest("hex");
const work=makeTestTempDir("w722-media");
try{
  // 1. The pool never blocks the event loop and never exceeds its slots.
  assert.ok(MEDIA_PROCESS_SLOTS>=2,"the pool keeps at least two slots");
  const count=MEDIA_PROCESS_SLOTS+3;let ticks=0,peak=0;
  const ticker=setInterval(()=>{ticks++;peak=Math.max(peak,mediaProcessLoad().active);},20);
  const started=Date.now();
  const results=await Promise.all(Array.from({length:count},(_,k)=>runMediaProcess(process.execPath,["-e",`setTimeout(()=>process.stdout.write("ok${k}"),400)`],{encoding:"utf8",timeout:20000})));
  clearInterval(ticker);
  results.forEach((row,k)=>{assert.equal(row.status,0);assert.equal(row.error,null);assert.equal(row.stdout,`ok${k}`);});
  assert.ok(peak<=MEDIA_PROCESS_SLOTS,`peak ${peak} within ${MEDIA_PROCESS_SLOTS} slots`);
  assert.ok(ticks>=Math.floor((Date.now()-started)/20/4),`the event loop kept ticking (${ticks} ticks) while processes ran`);
  assert.deepEqual(mediaProcessLoad(),{active:0,waiting:0,slots:MEDIA_PROCESS_SLOTS},"every slot is released");

  // 2. spawnSync-shaped failures: time-out, missing executable, output overflow.
  const slow=await runMediaProcess(process.execPath,["-e","setTimeout(()=>{},5000)"],{timeout:200});
  assert.equal(slow.status,null);assert.equal(slow.error?.code,"ETIMEDOUT");
  const missing=await runMediaProcess(path.join(work,"no-such-ffmpeg.exe"),[]);
  assert.equal(missing.status,null);assert.equal(missing.error?.code,"ENOENT");
  const flood=await runMediaProcess(process.execPath,["-e","process.stdout.write('x'.repeat(4096))"],{maxBuffer:1024});
  assert.equal(flood.error?.code,"ENOBUFS");
  assert.deepEqual(mediaProcessLoad(),{active:0,waiting:0,slots:MEDIA_PROCESS_SLOTS});

  // 3. Hashes are streamed, remembered per file identity, and recomputed when the file changes.
  const file=path.join(work,"media.bin"),bytes=crypto.randomBytes(3*1024*1024+17);fs.writeFileSync(file,bytes);
  assert.equal(await hashFileCached(file),sha(bytes));
  assert.equal(hashFileCachedSync(file),sha(bytes),"the sync lookup shares the memo");
  const seeded="a".repeat(64);rememberFileHash(file,seeded);
  assert.equal(await hashFileCached(file),seeded,"an unchanged file answers from the remembered digest (no re-read)");
  const changed=Buffer.from(bytes);changed[0]^=0xff;fs.writeFileSync(file,changed);
  assert.equal(await hashFileCached(file),sha(changed),"a rewritten file is hashed again");
  const [a,b]=await Promise.all([hashFileCached(file),hashFileCached(file)]);assert.equal(a,b,"concurrent requests share one read");

  // 4. The async probe and the async judge sheet match the synchronous results.
  const ffmpeg=resolveHyperframesBinaries().ffmpegPath,clip=path.join(work,"clip.mp4");
  const made=spawnSync(ffmpeg,["-hide_banner","-loglevel","error","-f","lavfi","-i","testsrc=s=320x180:r=10:d=4","-pix_fmt","yuv420p","-y",clip],{shell:false});
  assert.equal(made.status,0,String(made.stderr));
  const syncProbe=probeMediaTechnical({file:clip}),asyncProbe=await probeMediaTechnicalAsync({file:clip});
  assert.equal(syncProbe.status,"PASS");assert.deepEqual(asyncProbe,syncProbe,"the async probe measures exactly what the sync probe does");
  assert.equal(asyncProbe.measured.fileSha256,sha(fs.readFileSync(clip)));
  assert.equal((await probeMediaTechnicalAsync({file:path.join(work,"absent.mp4")})).status,"UNKNOWN");
  const sheets=await Promise.all([1,2,3].map(()=>buildP05JudgeSheet({root:work,episode:"EP722",file:clip,mediaKind:"video",durationMs:4000})));
  assert.ok(sheets.every(row=>row.sha256===sheets[0].sha256&&row.layout==="three-frames"),"concurrent sheet builds are deterministic");
}finally{removeTempDirSafe(work);}

// 5. No synchronous media process remains on the P05 preparation path.
const judge=fs.readFileSync(path.join(root,"build/tools/lib/p05_claude_judge.mjs"),"utf8");
assert.ok(!/spawnSync|readSync\(/.test(judge),"the P05 judge sheet path never blocks on a child process or a whole-file read");
const pairChecks=fs.readFileSync(path.join(root,"build/tools/lib/p05_pair_checks.mjs"),"utf8");
assert.match(pairChecks,/probe:resolved\.probe\|\|await probePSourceTechnicalAsync\(/,"materializePSource probes through the pool");
assert.match(pairChecks,/const sourceHash=await hashFileCached\(file\);/,"materializePSource hashes through the memo");
const services=fs.readFileSync(path.join(root,"build/tools/lib/p_production_media_services.mjs"),"utf8");
assert.match(services,/rememberFileHash\(file,contentSha256\);\n  const probe=await probePSourceTechnicalAsync\(/,"the production materializer seeds the memo and probes through the pool");

// 6. The materialization total no longer holds every host to 4 transfers in all; per-host caps govern.
const config=loadP05DemandConfig(root);
assert.ok(config.modelRouteConcurrency["media-triage-visual"]>=12,"the P05 materialization total lets host caps govern");
const limiter=createP05Limiter(config,{mode:"materialize"});let live=0,most=0;const gates=[];
const hosts=["https://images-assets.nasa.gov/a.jpg","https://archive.org/b.mp4","https://images.pexels.com/c.jpg"];
const tasks=hosts.flatMap(url=>Array.from({length:6},()=>limiter({directUrl:url},()=>new Promise(resolve=>{live++;most=Math.max(most,live);gates.push(()=>{live--;resolve();});}))));
await new Promise(resolve=>setTimeout(resolve,20));
assert.equal(most,12,"three hosts at their default cap of 4 run 12 transfers at once");
while(gates.length)gates.shift()();
await new Promise(resolve=>setTimeout(resolve,20));while(gates.length)gates.shift()();
await new Promise(resolve=>setTimeout(resolve,20));while(gates.length)gates.shift()();
await Promise.all(tasks);
console.log("test_w722_media_process_pool: PASS");
