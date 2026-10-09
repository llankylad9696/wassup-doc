#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {readJson} from "./lib/files.mjs";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {validateArchitecture} from "./validate_architecture.mjs";
import {providerPreflightReuseIdentity,recordProviderReuse} from "./lib/provider_preflight_scope.mjs";

const ROOT=process.cwd(),providersOnly=process.argv.includes("--providers-only"),diagnostic=process.argv.includes("--diagnostic");
if(!diagnostic)verifyGateIntegrity("preflight_documentary.mjs");
// --diagnostic must always be able to SAY it is non-authoritative. validateArchitecture() throws on
// the first missing file, so in diagnostic mode it used to abort before the message below ever
// printed -- the operator got a bare architecture error and no statement that this mode proves
// nothing. Report the failure and still print the disclaimer (2026-08-06). Non-diagnostic mode is
// unchanged: the throw still propagates and blocks production.
let architecture;
if(diagnostic){
  try{architecture=validateArchitecture(ROOT);}
  catch(error){console.error(`DIAGNOSTIC ONLY: architecture check FAILED (${error.message}).`);architecture={files:"unverified"};}
}else architecture=validateArchitecture(ROOT);
if(diagnostic){console.error(`DIAGNOSTIC ONLY: architecture=${architecture.files}; connectivity and gate integrity were deliberately not proven. This mode can never authorize production.`);process.exitCode=2;}
else{
  const probe=spawnSync(process.execPath,[path.join(ROOT,"build","tools","preflight_media_sources.mjs")],{cwd:ROOT,stdio:"inherit",shell:false,env:process.env,windowsHide:true});
  const reuse=providerPreflightReuseIdentity({root:ROOT,step:"documentary-preflight",providerId:"all",route:"documentary-preflight-v1",adapter:"preflight-media-sources",validatorFiles:["build/tools/preflight_documentary.mjs","build/tools/validate_architecture.mjs"],inputs:{providersOnly,diagnostic,mediaResult:fs.existsSync(path.join(ROOT,"build/media_preflight_pass.json"))?fs.readFileSync(path.join(ROOT,"build/media_preflight_pass.json")):null,probeStatus:probe.status}});
  recordProviderReuse({root:ROOT,identity:reuse,outcome:probe.status===0?"ran":"miss",missReason:"provider-preflight-failed"});
  // Messages are niche-neutral (2026-08-06): this preflight is the generic production readiness
  // check every channel runs, so "Documentary provider preflight failed" was simply wrong text on a
  // true-crime or finance episode. (The FILE name is still niche-flavoured; renaming it touches the
  // gate manifest and npm scripts and is left as a separate, deliberate change.)
  if(probe.status!==0)throw new Error("Provider preflight failed. No episode stage may descend the fallback ladder.");
  let failed=0;
  if(!providersOnly){
    let profile=null;
    try{profile=readJson(path.join(ROOT,"build","config","narration_profile.json"));}catch(error){console.error(`FAIL Narration profile: missing or unreadable (${error.message})`);failed++;}
    if(profile){if(profile.status!=="locked"||!profile.voiceId){console.error("FAIL Narration profile: select and lock the channel voice before episode production.");failed++;}else console.log(`PASS Narration profile: ${profile.voiceName||profile.voiceId} (${profile.language})`);}
    const modeFile=path.join(ROOT,"build","production_mode.json");
    // Existence alone was the whole check: a production_mode.json of {"mode":"preview"} -- no
    // episode, no declaredAt -- printed "PASS Production mode: preview undefined" and let the run
    // proceed without an episode identity. Require the same three fields briefing.mjs requires.
    if(!fs.existsSync(modeFile)){console.error("FAIL Production mode: not declared");failed++;}
    else{
      let mode=null;
      try{mode=readJson(modeFile);}catch(error){console.error(`FAIL Production mode: build/production_mode.json unreadable (${error.message})`);failed++;}
      if(mode){
        const missing=["mode","episode","declaredAt"].filter(field=>!mode[field]);
        if(missing.length){console.error(`FAIL Production mode: build/production_mode.json is missing ${missing.join(", ")} -- re-declare with npm run mode`);failed++;}
        else console.log(`PASS Production mode: ${mode.mode} ${mode.episode}`);
      }
    }
  }
  if(failed)throw new Error(`PREFLIGHT FAIL: ${failed} required production configuration failure(s).`);
  console.log(`PREFLIGHT PASS: architecture=${architecture.files}; every enabled required media route passed live authentication and response-shape validation${providersOnly?"":"; narration and mode are locked"}.`);
}
