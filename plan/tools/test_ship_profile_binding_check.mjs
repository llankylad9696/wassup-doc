#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {runEngineOnly} from "../../build/tools/lib/director_tooling.mjs";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
const ship=fs.readFileSync(path.join(root,"plan/tools/ship_release.sh"),"utf8");
runEngineOnly(root,"ship-preflight-profile-binding-current engine-only source and dry-run assertions",()=>{
  const checkAt=ship.indexOf('refresh_profile_binding.mjs" --profile "$slug" --statement "ship-preflight-dry-run"');
  const preflightAt=ship.indexOf('node "$root/build/tools/ship_preflight.mjs"');
  const preshipAt=ship.indexOf('say "preship check"');
  const releaseAt=ship.indexOf('say "engine:release at');
  assert.ok(checkAt>preflightAt&&checkAt<preshipAt&&checkAt<releaseAt,"profile check runs after ship_preflight and before preship or engine:release");
  assert.ok(ship.includes("SHIP_PROFILE_BINDING_STALE")&&ship.includes("SHIP_PROFILE_UNQUALIFIED")&&ship.includes("SHIP_PROFILE_BINDING_CHECK_FAILED"),"all fail-closed profile binding messages exist");
  assert.ok(ship.includes("profile_binding_status=0")&&ship.indexOf('if [ "$unqualified_rule_treatments" != "-" ]')<ship.indexOf('if [ "$profile_binding_status" -ne 0 ]'),"valid unqualified-rule JSON is reported before the tool's nonzero exit is classified as a check failure");
  const invocation=ship.slice(checkAt,ship.indexOf("\n",checkAt));
  assert(!invocation.includes("--write"),"ship profile binding check is a dry run");
  assert.ok(ship.includes("SHIP_PROFILE_BINDING current"),"current profile binding is reported");

  const result=spawnSync(process.execPath,["plan/tools/refresh_profile_binding.mjs","--profile","titanic-works","--statement","ship-preflight-test"],{
    cwd:root,encoding:"utf8",windowsHide:true,shell:false,
  });
  assert.equal(result.status,0,result.stderr||result.stdout);
  const lines=result.stdout.trim().split(/\r?\n/);
  const summary=JSON.parse(lines.at(-1));
  assert.ok(Array.isArray(summary.changedFields),"dry-run JSON exposes changedFields");
  assert.ok(Array.isArray(summary.unqualifiedRuleTreatments),"dry-run JSON exposes unqualifiedRuleTreatments");
});
console.log("test_ship_profile_binding_check: PASS");
