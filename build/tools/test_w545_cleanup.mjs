#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";
import {purgeP13RunMedia} from "./lib/episode_media_retention.mjs";
import {writeClearAuthorization} from "./lib/episode_clear_gate.mjs";

const root=makeTestTempDir("w545-cleanup-");
const episode=["EP","742"].join(""),runId="fixture";
try {
  const outside=path.join(root,"outside");fs.mkdirSync(outside);
  const protectedFile=path.join(outside,"protected.mp4");fs.writeFileSync(protectedFile,"owned bytes");
  const escape=`videos/${episode}/_work/${runId}/../../../../outside/protected.mp4`;
  assert.throws(()=>purgeP13RunMedia({root,episode,runId,paths:[escape]}),/outside the run-owned media scope/,
    "W545 P13 cleanup refuses an outside-root traversal");
  const work=path.join(root,"videos",episode,"_work",runId);fs.mkdirSync(work,{recursive:true});
  const link=path.join(work,"linked");
  fs.symlinkSync(outside,link,process.platform==="win32"?"junction":"dir");
  assert.throws(()=>purgeP13RunMedia({root,episode,runId,paths:[`videos/${episode}/_work/${runId}/linked/protected.mp4`]}),
    /outside|unsafe|symbolic|link|escapes/i,"W545 P13 cleanup refuses a link to bytes outside the run scope");
  assert.equal(fs.readFileSync(protectedFile,"utf8"),"owned bytes","W545 rejected cleanup preserves outside bytes");
  const transient=path.join(work,"candidate.mp4");fs.writeFileSync(transient,"transient bytes");
  const final=path.join(root,"videos",episode,`${episode}_FINAL.mp4`);fs.writeFileSync(final,"delivered bytes");
  assert.throws(()=>purgeP13RunMedia({root,episode,runId,paths:[`videos/${episode}/_work/${runId}/candidate.mp4`]}),/NOT_AUTHORIZED/);
  assert.equal(fs.existsSync(transient),true,"unconfirmed media survives");
  writeClearAuthorization({root,episode,statement:`I confirm ${episode} is safe to clear`});
  const purged=purgeP13RunMedia({root,episode,runId,paths:[`videos/${episode}/_work/${runId}/candidate.mp4`]});
  assert.equal(purged.status,"PURGED");
  assert.equal(fs.existsSync(transient),false,"W545 P13 removes declared transient episode media");
  assert.equal(fs.readFileSync(final,"utf8"),"delivered bytes","W545 P13 retains the delivered final video");
  console.log("test_w545_cleanup: PASS");
} finally {removeTempDirSafe(root);}
