#!/usr/bin/env node
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {runEngineOnly} from "./lib/director_tooling.mjs";
import {planRouteRequalification,promoteQualification,ROUTES,routeArgs} from "./refresh_route_qualifications.mjs";

const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
const EXPECTED={
  "p12-actual-media":{
    record:"build/qualification/gemini_actual_media_v1.json",
    command:"node build/tools/qualify_gemini_actual_media.mjs --root <root> --manifest build/qualification/benchmarks/gemini_actual_media_v1/manifest.json --out <out> --max-usd 0 --live",
  },
  "p09-audio":{
    record:"build/qualification/gemini_p_audio_v1.json",
    command:"node build/tools/qualify_gemini_p_audio.mjs --root <root> --manifest build/qualification/benchmarks/gemini_p_audio_v1/manifest.json --max-requests 8 --max-usd 0 --live",
  },
  "p12-watchthrough-image":{
    record:"build/qualification/luna_image_watchthrough_v1.json",
    command:"node build/tools/qualify_luna_image_watchthrough.mjs",
  },
};

assert.deepEqual(planRouteRequalification([
  {route:"p12-actual-media",ok:true},
  {route:"p09-audio",ok:false},
  {route:"p12-watchthrough-image",ok:"PASS"},
]),["p09-audio","p12-watchthrough-image"]);
assert.deepEqual(Object.fromEntries(ROUTES.map(route=>[route.id,{record:route.record,command:route.command}])),EXPECTED);
for(const route of ROUTES.filter(item=>item.id!=="p12-watchthrough-image"))assert.match(route.command,/--max-usd 0/);
// Ship #9 (2026-10-19): the actual-media qualifier was started without --out and failed before any request; every run now gets
// a fresh evidence directory, and no argument is ever null.
const actual=ROUTES.find(route=>route.id==="p12-actual-media"),actualArgs=routeArgs(actual,"R",new Date("2026-10-19T12:00:00.123Z"));
assert.equal(actualArgs[actualArgs.indexOf("--out")+1],"build/qualification/gemini_actual_media_v1_live_20261019T120000Z");
for(const route of ROUTES)assert.ok(routeArgs(route,"R").every(arg=>typeof arg==="string"&&arg!=="<out>"&&arg!=="<root>"),route.id);
// A QUALIFIED evidence-dir result is promoted onto the record only when the record then validates; otherwise the old record stays.
{
  const temp=fs.mkdtempSync(path.join(ROOT,".tmp","route-promote-"));
  try{
    fs.mkdirSync(path.join(temp,"q/out1"),{recursive:true});fs.mkdirSync(path.join(temp,"q/out2"),{recursive:true});
    fs.writeFileSync(path.join(temp,"q/record.json"),'{"status":"OLD"}');
    fs.writeFileSync(path.join(temp,"q/out1/qualification.json"),'{"status":"QUALIFIED","good":true}');
    fs.writeFileSync(path.join(temp,"q/out2/qualification.json"),'{"status":"QUALIFIED","good":false}');
    const route={id:"fake",record:"q/record.json",outPrefix:"q/out",check:root=>JSON.parse(fs.readFileSync(path.join(root,"q/record.json"),"utf8")).good===true};
    const rejected=promoteQualification(route,temp,{exitCode:0,out:"q/out2"});
    assert.equal(rejected.promoteRejected,true);assert.equal(fs.readFileSync(path.join(temp,"q/record.json"),"utf8"),'{"status":"OLD"}');
    assert.equal(promoteQualification(route,temp,{exitCode:2,out:"q/out1"}).promoted,undefined,"a failed qualifier run is never promoted");
    assert.equal(promoteQualification(route,temp,{exitCode:0,out:"q/out1"}).promoted,true);
    assert.equal(JSON.parse(fs.readFileSync(path.join(temp,"q/record.json"),"utf8")).good,true);
  }finally{fs.rmSync(temp,{recursive:true,force:true});}
}

runEngineOnly(ROOT,"test_route_requalification.mjs ship hook assertions",()=>{
  const ship=fs.readFileSync(path.join(ROOT,"plan/tools/ship_release.sh"),"utf8");
  const hookStart=ship.indexOf('if [ "$genesis" != 1 ]; then\n  say "requalify stale P09/P12 route qualifications"');
  const hookEnd=ship.indexOf('head="$(git -C "$root" rev-parse HEAD)"');
  assert.ok(hookStart>ship.indexOf('echo "SHIP_PROFILE_BINDING current"')&&hookEnd>hookStart,"requalification hook follows profile binding and precedes HEAD capture");
  const hook=ship.slice(hookStart,hookEnd);
  assert.match(hook,/refresh_route_qualifications\.mjs/);
  // A promoted live evidence dir is gitignored but referenced by the record: only the requalifier-named paths are force-added.
  assert.match(hook,/git -C "\$root" add -f -- \$changed_records/);
  assert.match(hook,/git -C "\$root" commit[^\n]*-- \$changed_records/);
  assert.doesNotMatch(hook,/git -C "\$root" add -- \.(?: |$)/);
});

const dryRun=spawnSync(process.execPath,["build/tools/refresh_route_qualifications.mjs","--root",ROOT,"--dry-run"],{cwd:ROOT,encoding:"utf8",timeout:30000,shell:false,windowsHide:true});
assert.equal(dryRun.status,0,dryRun.stderr||"dry-run must exit successfully");
const plans=dryRun.stdout.trim().split(/\r?\n/).map(line=>JSON.parse(line));
assert.equal(plans.length,3,dryRun.stdout);
for(const id of Object.keys(EXPECTED))assert.ok(plans.some(line=>line.route===id&&typeof line.planned==="boolean"),`missing dry-run plan for ${id}`);
process.stdout.write("PASS route requalification plan, frozen routes, guarded ship hook, and offline dry-run\n");
