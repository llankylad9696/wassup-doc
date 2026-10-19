#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {pathToFileURL} from "node:url";
import {GATE_FILES_AUTO,GATE_FILES_HARDCODED} from "./lib/gate_integrity.mjs";

const ROOT=process.cwd();
const read=relative=>fs.readFileSync(path.join(ROOT,relative),"utf8");
const packageJson=JSON.parse(read("package.json"));
const hardcoded=new Set(GATE_FILES_HARDCODED);
const auto=new Set(GATE_FILES_AUTO);
const tracked=new Set([...hardcoded,...auto]);
const findings=[];

function fail(id,message,evidence){
  findings.push({severity:"FAIL",id,message,evidence});
}

// Every source below is load-bearing for a specific check. A missing/corrupt one must be
// reported AS a finding in the normal JSON report -- the previous bare reads threw a raw stack
// trace, so a deleted or renamed gate file looked like a crashed audit in CI rather than the
// FAIL it actually is.
let gate,runner,autopilot,engineGate,engineGateConfig,context,handoff,acceptance,reset,productionMode,excerptPolicy,youtubePolicy;
try{
  gate=read("build/tools/lib/gate_integrity.mjs");
  runner=read("build/tools/stage_runner.mjs");
  autopilot=read("build/tools/autopilot.mjs");
  engineGate=read("build/tools/lib/engine_gate.mjs");
  engineGateConfig=JSON.parse(read("build/config/engine_gate.json"));
  context=read("build/tools/lib/stage_context.mjs");
  handoff=read("build/tools/lib/handoff_guard.mjs");
  acceptance=read("build/tools/final_acceptance.mjs");
  reset=read("build/tools/reset_episode.mjs");
  productionMode=read("build/tools/production_mode.mjs");
  excerptPolicy=JSON.parse(read("build/config/credited_excerpt_policy.json"));
  youtubePolicy=JSON.parse(read("build/config/youtube_transformative_policy.json"));
}catch(error){
  console.log(JSON.stringify({
    schemaVersion:1,
    status:"FAIL",
    checkedAt:new Date().toISOString(),
    findingCount:1,
    findings:[{severity:"FAIL",id:"GATE-SOURCE-UNREADABLE",message:"A file this audit must read is missing or unparseable, so the security posture cannot be evaluated.",evidence:error.message}],
  },null,2));
  process.exit(1);
}

if(!GATE_FILES_HARDCODED.includes("build/tools/lib/engine_gate.mjs")||!GATE_FILES_HARDCODED.includes("build/tools/test_engine_gate.mjs")){
  fail("ENGINE-GATE-NOT-HARDCODED","The production gate evaluator or its regression proof is not protected by the hardcoded integrity tier.","build/tools/lib/engine_gate.mjs and build/tools/test_engine_gate.mjs must both be HARDCODED.");
}
if(engineGateConfig?.schemaVersion!==1||engineGateConfig?.mode!=="enforce"||Object.keys(engineGateConfig||{}).sort().join(",")!=="mode,schemaVersion"||/ENGINE_GATE_MODE|process\.env|\b(?:observe|off)\b/.test(engineGate)){
  fail("ENGINE-GATE-DOWNGRADE","The production engine gate can be downgraded by policy, environment, or fallback behavior.",JSON.stringify({config:engineGateConfig,environmentOverride:/ENGINE_GATE_MODE|process\.env/.test(engineGate)}));
}
if(/function\s+autoRepin\s*\(/.test(gate)||/autoRepin\s*\(/.test(gate)||!/driftedHardcoded\.length\s*\|\|\s*driftedAuto\.length/.test(gate)){
  fail("AUTO-TIER-SELF-REPIN","AUTO-tier drift can still change gate identity without explicit adoption.","Both integrity tiers must block until explicit release adoption or user/delegated reapproval.");
}
if(/autoOnly|autoDriftPendingRepin|self-repin/.test(autopilot)||/mode\s*!==\s*["']off["']/.test(runner)){
  fail("SUPERVISOR-GATE-BYPASS","Ordinary supervisor or stage-runner behavior can bypass a failed engine gate.","Production stages must not translate AUTO drift into readiness or accept a disabled gate mode.");
}

if(/export function pinGateManifest/.test(gate)&&!/requireStageContext\(["']pinGateManifest["']/.test(gate)){
  fail(
    "GATE-PIN-DIRECT",
    "pinGateManifest is directly callable by an untracked script without a machine-issued stage capability or valid direct-user/delegated reapproval proof.",
    "A temporary direct-import probe successfully wrote a 96-file reapproval manifest.",
  );
}
const autoJudges=[...auto].filter(relative=>/(?:^|\/)(?:audit_|verify_|validate_|final_acceptance|reset_episode|run_episode|stage_|gate_integrity)/.test(relative));
if(autoJudges.length){
  fail(
    "AUTO-SELF-REPIN",
    "Trust-bearing judges or orchestrators remain in the self-repinning AUTO tier.",
    autoJudges.join(", "),
  );
}
if(!/npm_lifecycle_event/.test(runner)||!/approvedInvocation/.test(runner)){
  fail(
    "ARBITRARY-STAGE-CHILD",
    "stage_runner accepts any stage name and any child command instead of an exact package-script allowlist.",
    "Adversarial probe executed an arbitrary Node child under an unauthorized stage.",
  );
}
if(!/PIPELINE_INTERNAL_TOKEN/.test(context)||!/internalTokenHash/.test(context)||!/timingSafeEqual/.test(context)){
  fail(
    "SPOOFABLE-STAGE-CONTEXT",
    "requireStageContext validates only a readable run ID and timestamp, not the runner's secret capability.",
    "A copied or forged STAGE_RUN_ID can satisfy the current check.",
  );
}
if(/grant\?\.token===token/.test(handoff)||!/tokenHash/.test(handoff)){
  fail(
    "PLAINTEXT-HANDOFF-TOKEN",
    "Classic assembly stores and compares its bearer token in plaintext in the workspace grant.",
    "Any process able to read the grant can replay it while the parent stage is active.",
  );
}
if(!/verifyGateIntegrity/.test(acceptance)){
  fail(
    "ACCEPTANCE-NO-INTEGRITY-CALL",
    "final_acceptance.mjs is HARDCODED but does not invoke gate integrity or stage-context verification.",
    "The first acceptance phase can be called directly outside the atomic wrapper.",
  );
}
if(!/process\.stdin\.isTTY/.test(acceptance)||!/\^EP\\d/.test(acceptance)){
  fail(
    "ACCEPTANCE-NOT-USER-TERMINAL-BOUND",
    "The destructive second acceptance is not bound to an interactive user terminal.",
    "A static confirmation string, readable pending token, and two-second delay do not prove a second user reply.",
  );
}
if(!/node build\/tools\/p12_delivery\.mjs/.test(String(packageJson.scripts?.p12||""))||packageJson.scripts?.["run:episode"]!==undefined){
  fail("P12-PACKAGE-BOUNDARY","P12 must be the only package selection for production assembly and delivery verification.",String(packageJson.scripts?.p12||"missing p12"));
}
if(auto.has("build/approved_designed_assets.json")||!hardcoded.has("build/approved_designed_assets.json")){
  fail(
    "USER-ASSET-ALLOWLIST-AUTO",
    "The user-only designed-asset allowlist is AUTO despite doctrine requiring it to be HARDCODED.",
    "build/approved_designed_assets.json",
  );
}
if(!hardcoded.has("build/tools/validate_credited_excerpts.mjs")||!hardcoded.has("build/config/credited_excerpt_policy.json")||excerptPolicy.discovery?.automatedYouTubeAudiovisualDownload!==false||Number(excerptPolicy.maximumClipSeconds)!==10){
  fail("EXCERPT-LANE-ESCAPE","The credited third-party excerpt lane is not hard-gated, ten-second capped (DECISIONS: caps raised, user 2026-10-16), and download-disabled.","Both the policy and verifier must remain HARDCODED.");
}
if(!hardcoded.has("build/config/youtube_transformative_policy.json")||!hardcoded.has("build/tools/lib/review.mjs")||Number(youtubePolicy.maximumClipSeconds)!==9||youtubePolicy.faceCheck?.mandatory!==true||typeof youtubePolicy.perSourceBudgetFormula!=="string"||!/max\(1,\s*distinctYoutubeSourcesPlannedThisEpisode\)/.test(youtubePolicy.perSourceBudgetFormula)){
  fail("YOUTUBE-TRANSFORMATIVE-LANE-ESCAPE","The youtube-transformative lane is not hard-gated, nine-second capped, face-check-mandatory, and dynamically per-source-budgeted.","The policy and its consuming review logic must remain HARDCODED, and the per-source budget must stay a formula, never a flat constant.");
}

// For each node/python invocation in a script command, find the first build/-prefixed path
// in the text that follows it — scanning past any interpreter flags in between, rather than
// only the immediately-next token. The old positional-capture approach failed open on
// `node --experimental-x build/foo.mjs`: the flag was captured as the "target" and skipped
// as non-"build/", so the real target was never checked against the tracked tiers.
const interpreterPattern=/(?:^|\s)(?:node|python)\b/g;
const untrackedTargets=new Map();
for(const [scriptName,command] of Object.entries(packageJson.scripts||{})){
  const cmd=String(command);
  for(const invocation of cmd.matchAll(interpreterPattern)){
    const rest=cmd.slice(invocation.index+invocation[0].length).trim();
    // Scan for the first build/-prefixed token, exactly as the comment above describes. Taking
    // the first NON-FLAG token instead still failed open on any flag that carries a value
    // (`node --config foo.json build/tools/x.mjs` captured "foo.json", found it non-build/, and
    // never checked the real target). Stop at a bare `--`: everything past it is the wrapped
    // child command, which the next interpreter match handles on its own.
    const tokens=rest.split(/\s+/);
    const separator=tokens.indexOf("--");
    const scanned=separator>=0?tokens.slice(0,separator):tokens;
    const target=scanned.map(t=>t.replaceAll('"',"").replaceAll("\\","/")).find(t=>t.startsWith("build/"));
    if(!target||target==="build/tools/stage_runner.mjs")continue;
    if(!tracked.has(target)){
      if(!untrackedTargets.has(target))untrackedTargets.set(target,[]);
      untrackedTargets.get(target).push(scriptName);
    }
  }
}

if(!/verifyGateIntegrityForMode/.test(productionMode)||/const gm\s*=\s*pinGateManifest\(\{\s*reason:\s*`mode declaration/.test(productionMode)){
  fail("MODE-REPINS-GATES","A normal mode declaration can still replace the gate baseline.","Mode changes must verify and preserve the user-approved manifest.");
}
if(!/tokenHash/.test(reset)||/grant\?\.token===/.test(reset)||/"gate_manifest\.json"/.test(reset.match(/const buildTargets=\[[^\]]+\]/s)?.[0]||"")){
  fail("RESET-AUTH-OR-BASELINE","Reset uses a plaintext grant or deletes the persistent gate baseline.","Reset must consume a hash-only stage grant and preserve gate_manifest.json across episodes.");
}
if(GATE_FILES_AUTO.length+GATE_FILES_HARDCODED.length!==tracked.size){
  fail("DUPLICATE-GATE-FILE","A file appears in both integrity tiers or twice in one tier.","Integrity classification must be exact and non-overlapping.");
}

const arbitrary=spawnSync(process.execPath,[path.join(ROOT,"build","tools","stage_runner.mjs"),"unauthorized-stage","--",process.execPath,"-e","process.exit(0)"],{cwd:ROOT,encoding:"utf8",windowsHide:true,shell:false,env:{...process.env,npm_lifecycle_event:""}});
if(arbitrary.error||arbitrary.status===null)fail("ARBITRARY-STAGE-PROBE-UNAVAILABLE","The live adversarial stage/child probe could not execute, so its refusal was not verified.",String(arbitrary.error?.message||"child process returned no exit status"));
else if(arbitrary.status===0)fail("ARBITRARY-STAGE-PROBE","The live adversarial stage/child probe unexpectedly executed.","stage_runner must reject direct calls before spawning a child.");
const pinProbe=spawnSync(process.execPath,["--input-type=module","--eval",`import(${JSON.stringify(pathToFileURL(path.join(ROOT,"build","tools","lib","gate_integrity.mjs")).href)}).then(m=>m.pinGateManifest({reason:"unauthorized direct probe",reapprove:true}))`],{cwd:ROOT,encoding:"utf8",windowsHide:true,shell:false,env:{...process.env,STAGE_RUN_ID:"",PIPELINE_INTERNAL_TOKEN:""}});
if(pinProbe.error||pinProbe.status===null)fail("DIRECT-PIN-PROBE-UNAVAILABLE","The direct-import gate pin probe could not execute, so its refusal was not verified.",String(pinProbe.error?.message||"child process returned no exit status"));
else if(pinProbe.status===0)fail("DIRECT-PIN-PROBE","The live direct-import gate pin probe unexpectedly succeeded.","pinGateManifest must require the machine-issued production-mode capability and interactive user.");
for(const [target,scripts] of [...untrackedTargets].sort((a,b)=>a[0].localeCompare(b[0]))){
  fail(
    "UNTRACKED-PRODUCTION-TARGET",
    `${target} is executable from package.json but absent from both integrity tiers.`,
    `scripts: ${scripts.sort().join(", ")}`,
  );
}

const result={
  schemaVersion:1,
  status:findings.length?"FAIL":"PASS",
  checkedAt:new Date().toISOString(),
  tracked:{hardcoded:hardcoded.size,auto:auto.size,total:tracked.size},
  findingCount:findings.length,
  findings,
};
console.log(JSON.stringify(result,null,2));
if(findings.length)process.exitCode=1;
