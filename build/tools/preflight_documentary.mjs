#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {readJson} from "./lib/files.mjs";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {validateArchitecture} from "./validate_architecture.mjs";

const ROOT=process.cwd(),providersOnly=process.argv.includes("--providers-only"),diagnostic=process.argv.includes("--diagnostic");
if(!diagnostic)verifyGateIntegrity("preflight_documentary.mjs");
const architecture=validateArchitecture(ROOT);
if(diagnostic){console.error(`DIAGNOSTIC ONLY: architecture=${architecture.files}; connectivity and gate integrity were deliberately not proven. This mode can never authorize production.`);process.exitCode=2;}
else{
  const probe=spawnSync(process.execPath,[path.join(ROOT,"build","tools","preflight_media_sources.mjs")],{cwd:ROOT,stdio:"inherit",shell:false,env:process.env,windowsHide:true});
  if(probe.status!==0)throw new Error("Documentary provider preflight failed. No episode stage may descend the fallback ladder.");
  let failed=0;
  if(!providersOnly){
    let profile=null;
    try{profile=readJson(path.join(ROOT,"build","config","narration_profile.json"));}catch(error){console.error(`FAIL Narration profile: missing or unreadable (${error.message})`);failed++;}
    if(profile){if(profile.status!=="locked"||!profile.voiceId){console.error("FAIL Narration profile: select and lock the channel voice before episode production.");failed++;}else console.log(`PASS Narration profile: ${profile.voiceName||profile.voiceId} (${profile.language})`);}
    const modeFile=path.join(ROOT,"build","production_mode.json");
    if(!fs.existsSync(modeFile)){console.error("FAIL Production mode: not declared");failed++;}else{const mode=readJson(modeFile);console.log(`PASS Production mode: ${mode.mode} ${mode.episode}`);}
  }
  if(failed)throw new Error(`PREFLIGHT FAIL: ${failed} required documentary configuration failure(s).`);
  console.log(`PREFLIGHT PASS: architecture=${architecture.files}; every enabled required media route passed live authentication and response-shape validation${providersOnly?"":"; narration and mode are locked"}.`);
}
