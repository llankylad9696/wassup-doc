import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {FIXTURE_RANGE_LABEL,assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";
import {ai33ReuseIdentity,readAi33AudioReuse,writeAi33AudioReuse} from "./lib/ai33_client.mjs";
import {ai33PronunciationDictionaryHash} from "./lib/ai33_pronunciation_dictionary.mjs";

const episode=FIXTURE_RANGE_LABEL.split("-")[0];
assertFixtureEpisode(episode,"write AI33 reuse test data");
const args={episode,task:"tts",route:"/v3/text-to-speech",provider:"ai33",model:"elevenlabs-v3",producerIdentity:{adapter:"test-adapter",version:1},fields:{text:"Hello, world.",voice_id:"stable-voice",pronunciation_dictionary_id:"dictionary-hash"},outputFormat:"mp3",durationPolicy:{minSeconds:1,maxSeconds:10},postProcess:{normalization:"none"}};
const validAudio=bytes=>bytes.length>0;

test("AI33 identity binds narration, voice, pronunciation and processing without temp paths",()=>{
  const first=ai33ReuseIdentity(args),relocated=ai33ReuseIdentity({...args,fields:{...args.fields,tempPath:"/different/temp/path"}});
  assert.equal(first.identitySha256,relocated.identitySha256,"temporary paths do not affect reuse identity");
  for(const [key,value] of [["text","A changed narration."],["voice_id","another-voice"],["pronunciation_dictionary_id","another-dictionary"]]){
    const fields={...args.fields,[key]:value};assert.notEqual(ai33ReuseIdentity({...args,fields}).identitySha256,first.identitySha256,key);
  }
  assert.equal(ai33ReuseIdentity(args).identitySha256,first.identitySha256);
  assert.notEqual(ai33ReuseIdentity({...args,postProcess:{normalization:"loudness"}}).identitySha256,first.identitySha256);
  const rules=[{from:"Harare",to:"hah-RAH-ray",matchType:"SUBSTRING",caseSensitive:false}];
  assert.equal(ai33PronunciationDictionaryHash(rules),ai33PronunciationDictionaryHash([...rules].reverse()));
});

test("validated audio is reused by content hash and tampering becomes a miss",()=>{
  const root=makeTestTempDir("ai33-reuse-"),identity=ai33ReuseIdentity(args),bytes=Buffer.from("synthetic audio bytes");
  try{
    const meta=writeAi33AudioReuse({root,episode,identitySha256:identity.identitySha256,bytes,extension:".mp3",durationSeconds:2.5,validate:validAudio});
    const hit=readAi33AudioReuse({root,episode,identitySha256:identity.identitySha256,validate:validAudio});
    assert.equal(hit.hit,true);assert.equal(hit.meta.contentSha256,meta.contentSha256);assert.deepEqual(hit.bytes,bytes);
    const object=path.join(root,"videos",episode,"_work","ai33_reuse",meta.objectName);fs.writeFileSync(object,"tampered");
    assert.equal(readAi33AudioReuse({root,episode,identitySha256:identity.identitySha256,validate:validAudio}).hit,false);
  }finally{removeTempDirSafe(root);}
});

test("rejected audio and unknown duration validation cannot be persisted",()=>{
  const root=makeTestTempDir("ai33-reuse-reject-"),identity=ai33ReuseIdentity(args);
  try{
    assert.throws(()=>writeAi33AudioReuse({root,episode,identitySha256:identity.identitySha256,bytes:Buffer.from("bad"),validate:()=>false}));
    assert.equal(readAi33AudioReuse({root,episode,identitySha256:identity.identitySha256}).hit,false);
  }finally{removeTempDirSafe(root);}
});
