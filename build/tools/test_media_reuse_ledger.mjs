import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {FIXTURE_RANGE_LABEL,assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";
import {getEpisodeMedia,putEpisodeMedia,episodePreviewPath} from "./lib/episode_media_cas.mjs";
import {buildPPreview} from "./lib/p_candidate_evidence.mjs";

const episode=FIXTURE_RANGE_LABEL.split("-")[0];
assertFixtureEpisode(episode,"write media reuse test data");
const sha=bytes=>crypto.createHash("sha256").update(bytes).digest("hex");

test("episode media CAS verifies bytes on every read and stays under episode work",()=>{
  const root=makeTestTempDir("media-reuse-");
  try{
    const bytes=Buffer.from("synthetic candidate bytes"),stored=putEpisodeMedia({root,episode,bytes,extension:".bin"});
    assert.equal(getEpisodeMedia({root,episode,sha256:stored.sha256,extension:".bin"}).toString(),bytes.toString());
    assert.ok(stored.path.startsWith(path.join(root,"videos",episode,"_work")));
    fs.writeFileSync(stored.path,"tampered");
    assert.equal(getEpisodeMedia({root,episode,sha256:stored.sha256,extension:".bin"}),null);
  }finally{removeTempDirSafe(root);}
});

test("preview address binds source bytes, window, and transform; receipt repairs corrupt cache entries",async()=>{
  const root=makeTestTempDir("preview-reuse-"),runId="run-fixture",source=path.join(root,"source.mp4");
  try{
    fs.writeFileSync(source,"synthetic source one");let extracts=0;
    const measure={async extract({output}){extracts++;fs.writeFileSync(output,`preview-${extracts}`);},async probe(file){return {status:"PASS",sha256:sha(fs.readFileSync(file))};}};
    const request={file:source,root,episode,runId,window:{startMs:1000,endMs:3000},recipe:{scale:320,codec:"h264"},measure};
    const first=await buildPPreview(request),second=await buildPPreview(request);
    assert.equal(first.previewSha256,second.previewSha256);assert.equal(extracts,1);
    fs.writeFileSync(first.relativePath?path.join(root,first.relativePath):episodePreviewPath({root,episode,sourceSha256:first.sourceContentSha256,startMs:1000,endMs:3000,recipe:request.recipe}),"corrupt");
    const repaired=await buildPPreview(request);assert.equal(extracts,2);assert.notEqual(repaired.previewSha256,first.previewSha256);
    fs.writeFileSync(source,"synthetic source two");
    const changed=await buildPPreview(request);assert.notEqual(changed.sourceContentSha256,first.sourceContentSha256);assert.equal(extracts,3);
  }finally{removeTempDirSafe(root);}
});
