import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";

const fixtureEpisode=assertFixtureEpisode(`EP${9}00`,"exercise production-mode migration guard");

test("production adoption persists lineage before adoption manifest and success log",()=>{
  const source=fs.readFileSync(new URL("./production_mode.mjs",import.meta.url),"utf8"),commit=source.indexOf("commitQualificationAcceptance({root:ROOT"),manifest=source.indexOf("fs.writeFileSync(temp,`${JSON.stringify(next,null,2)}\\n`,{flag:\"wx\"})"),success=source.indexOf("finishInvocation({tool: \"production_mode.mjs --adopt-release\", args: argv, exitCode: 0",manifest);
  assert.match(fixtureEpisode,/^EP\d{3}$/);
  assert.ok(commit>=0);assert.ok(manifest>commit);assert.ok(success>manifest);
});
