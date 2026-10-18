import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {audioRouteApproval} from "./lib/p_production_media_services.mjs";
import {captureGeneratedAudio} from "./lib/p_audio_sourcing.mjs";
import {getEpisodeMedia} from "./lib/episode_media_cas.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";

// p09-audio-routes-approved-by-audio-registry
// Audio candidates are materialized under the audio source-class registry + P00-frozen audio policy, never under the zero-cost
// visual provider qualification (2026-10-18 rehearsal: Freesound/AI33 audio was refused there, which would block the live P09).
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
const relative="build/config/titanic_works_audio_policy.json",bytes=fs.readFileSync(path.join(root,relative));
const context={root,policy:{audioPolicyRef:{path:relative,sha256:crypto.createHash("sha256").update(bytes).digest("hex")}}};
const policy=JSON.parse(bytes.toString("utf8")),registry=JSON.parse(fs.readFileSync(path.join(root,"build/config/audio_source_classes.json"),"utf8"));
for(const cls of registry.classes.filter(row=>policy.sourceClasses.includes(row.id)&&row.useStatus==="APPROVED_USE")){
  for(const kind of cls.kinds)assert.equal(audioRouteApproval({context,providerId:cls.providerIds[0],kind}).ok,true,`${cls.id} (${cls.providerIds[0]}) is approved for ${kind}`);
}
assert.equal(audioRouteApproval({context,providerId:"ai33",kind:"music"}).ok,policy.sourceClasses.includes("suno-ai33-ambience"),"the paid Suno bed route follows the audio policy");
assert.equal(audioRouteApproval({context,providerId:"pexels",kind:"music"}).ok,false,"a visual provider is not an audio route");
assert.equal(audioRouteApproval({context:{...context,policy:{audioPolicyRef:{path:relative,sha256:"0".repeat(64)}}},providerId:"freesound",kind:"sfx"}).code,"AUDIO_POLICY_UNAVAILABLE","changed policy bytes fail closed");
const source=fs.readFileSync(path.join(root,"build/tools/lib/p_production_media_services.mjs"),"utf8");
assert.match(source,/if\(\["music","sfx"\]\.includes\(candidate\.mediaType\)\)\{\s*const verdict=audioRouteApproval/,"materialize routes audio candidates through the audio registry");
// Searched audio downloads directly under its own audio adapter contract; the visual transfer (contract hash + adopted qualification) is visual-only.
const audioBranch=source.slice(source.indexOf('if(["music","sfx"].includes(candidate.mediaType)){'),source.indexOf("}else{",source.indexOf('if(["music","sfx"].includes(candidate.mediaType)){')));
assert.match(audioBranch,/-audio-v1/,"audio branch checks the audio adapter contract");assert.doesNotMatch(audioBranch,/materializePProviderTransfer|readAdoptedProviderQualification/,"audio never uses the visual transfer path");
// p09-generated-audio-captured-at-generation: a Suno bed's bytes are stored once at generation and bound by content hash.
const temp=makeTestTempDir("p09-generated-audio-");
try{
  const audio=Buffer.from("ID3 synthetic generated bed bytes"),context={root:temp,episode:"EP901",runId:`run-v1-${"a".repeat(64)}`};
  const candidate={candidateId:"ai33-suno-fixture",directUrl:"https://cdn.example/clip.mp3?sig=1",technical:{bytes:null},fieldStates:{contentHash:"UNKNOWN",bytes:"UNKNOWN"},contentHash:null};
  const captured=await captureGeneratedAudio({context,candidate,download:async(url,dest)=>{fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,audio);}});
  assert.equal(captured.contentHash,crypto.createHash("sha256").update(audio).digest("hex"));assert.equal(captured.fieldStates.contentHash,"VALUE");
  assert.deepEqual(getEpisodeMedia({root:temp,episode:"EP901",sha256:captured.contentHash,extension:".mp3"}),audio,"materialization finds the captured bytes by hash");
  await assert.rejects(captureGeneratedAudio({context,candidate:{...candidate,directUrl:"http://insecure"}}),{code:"PROVIDER_SHAPE_ERROR"});
  await assert.rejects(captureGeneratedAudio({context,candidate,download:async()=>{throw Object.assign(new Error("reset"),{code:"ECONNRESET"});}}),{code:"ECONNRESET"});
}finally{removeTempDirSafe(temp);}
console.log("P09 audio route materialization passed");
