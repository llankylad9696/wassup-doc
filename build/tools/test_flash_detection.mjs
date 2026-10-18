import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import {spawnSync} from "node:child_process";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";
import {loadDeliveryProfile} from "./lib/delivery_profiles.mjs";
import {flashFilterChain,parseFlashes} from "./lib/render_oracle.mjs";
import {validateFinalMediaDiagnostics} from "./lib/final_media_audit.mjs";

const require=createRequire(import.meta.url),ffmpeg=require("ffmpeg-static");
const profile=loadDeliveryProfile(process.cwd()).profile;
const analysisChain=`blackdetect=d=${profile.quality.maximumBlackRunSeconds}:pix_th=0.10:pic_th=0.98,freezedetect=n=${profile.quality.freezeDetectionThresholdDb}dB:d=${profile.quality.freezeDetectionMinimumSeconds},vfrdet,${flashFilterChain()}`;
const run=(args,label)=>{
  const result=spawnSync(ffmpeg,args,{encoding:"utf8",shell:false,windowsHide:true,timeout:90000,maxBuffer:16*1024*1024});
  assert.equal(result.status,0,`${label}: ${result.stderr||result.error?.message||"ffmpeg failed"}`);
  return result;
};

test("P12 flash detector measures steady and flashing lavfi clips and fails closed without frames",{timeout:120000},()=>{
  assert.equal(typeof ffmpeg,"string");assert(fs.existsSync(ffmpeg),"ffmpeg-static binary is unavailable");
  const root=makeTestTempDir("w634-flash-detection-"),steady=path.join(root,"steady.mp4"),flashing=path.join(root,"flashing.mp4");
  try{
    run(["-hide_banner","-y","-f","lavfi","-i","color=c=gray:s=320x180:r=25:d=3","-an","-c:v","libx264","-pix_fmt","yuv420p",steady],"steady fixture encode");
    run(["-hide_banner","-y","-f","lavfi","-i","nullsrc=size=320x180:rate=25:duration=3,geq=lum='if(lt(mod(N,8),4),0,255)':cb=128:cr=128","-an","-c:v","libx264","-pix_fmt","yuv420p",flashing],"flashing fixture encode");
    const inspect=file=>run(["-hide_banner","-nostats","-i",file,"-vf",analysisChain,"-an","-f","null","-"],"fixture flash analysis").stderr;
    const steadyResult=parseFlashes(inspect(steady),profile.quality),flashingResult=parseFlashes(inspect(flashing),profile.quality);
    assert.equal(steadyResult.status,"measured");assert.equal(steadyResult.frameCount,75);assert.deepEqual(steadyResult.defects,[]);
    assert.equal(flashingResult.status,"measured");assert(flashingResult.flashes.length>=8);assert(flashingResult.defects.some(row=>row.class==="photosensitive-flash"&&row.windows.some(window=>window.count>profile.quality.maxFlashesPerSecond)));
    const accepted=validateFinalMediaDiagnostics({profile,probe:{streams:[],format:{}},flashDetection:steadyResult,audioMetrics:{clipping:false,truePeakDbtp:-2}});
    assert(!accepted.errors.some(error=>error.includes("photosensitive-flash")));
    const rejected=validateFinalMediaDiagnostics({profile,probe:{streams:[],format:{}},flashDetection:flashingResult,audioMetrics:{clipping:false,truePeakDbtp:-2}});
    assert(rejected.errors.some(error=>error.includes("photosensitive-flash defect")));
    const missing=parseFlashes("",profile.quality);assert.equal(missing.status,"measurement-failure");
    const failedClosed=validateFinalMediaDiagnostics({profile,probe:{streams:[],format:{}},flashDetection:missing,audioMetrics:{clipping:false,truePeakDbtp:-2}});
    assert(failedClosed.errors.includes("photosensitive flash measurement is missing or failed"));
  }finally{removeTempDirSafe(root);}
});
