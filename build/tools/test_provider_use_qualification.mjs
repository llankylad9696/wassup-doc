import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {invalidateProviderUseQualification,PROVIDER_USE_QUALIFICATION_DIR,readProviderUseQualification,requireProviderUseQualification} from "./lib/provider_use_qualification.mjs";

assertFixtureEpisode(["EP","9","00"].join(""));
const envOne={AI33_API_KEY:"fixture-key-one"},envTwo={AI33_API_KEY:"fixture-key-two"};
function fixture(){
  const root=makeTestTempDir("provider-use-qualification-");
  const write=(relative,value)=>{const file=path.join(root,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify(value,null,2));};
  write("build/config/provider_registry.json",{providers:[{id:"ai33",keys:["AI33_API_KEY"],enabled:true,tier:"generated-last"},{id:"off",keys:[],enabled:false}]});
  write("build/config/provider_contracts.json",{providers:{ai33:{endpoint:"https://example.invalid"}}});
  return {root,cleanup:()=>removeTempDirSafe(root)};
}

test("AI33 use qualification is validated once per identity",async()=>{
  const f=fixture();try{
    let probes=0;const probe=async()=>{probes++;return {voiceListed:true};};
    const first=await requireProviderUseQualification({root:f.root,providerId:"ai33",subject:{voiceId:"locked"},probe,now:1000,env:envOne});
    assert.equal(first.reused,false);assert.equal(probes,1);assert.equal(first.record.verdict,"PASS");
    assert.match(first.record.identity.credentialFingerprint,/^[a-f0-9]{64}$/);
    assert.equal(Date.parse(first.record.validUntil)-Date.parse(first.record.qualifiedAt),604800000);
    assert.equal((await requireProviderUseQualification({root:f.root,providerId:"ai33",subject:{voiceId:"locked"},probe,now:2000,env:envOne})).reused,true);assert.equal(probes,1);
    await requireProviderUseQualification({root:f.root,providerId:"ai33",subject:{voiceId:"locked"},probe,now:3000,env:envTwo});assert.equal(probes,2);
    await requireProviderUseQualification({root:f.root,providerId:"ai33",subject:{voiceId:"other"},probe,now:4000,env:envTwo});assert.equal(probes,3);
    const qualifiedAt=Date.parse(readProviderUseQualification({root:f.root,providerId:"ai33"}).qualifiedAt);
    await requireProviderUseQualification({root:f.root,providerId:"ai33",subject:{voiceId:"other"},probe,now:qualifiedAt+604800000,env:envTwo});assert.equal(probes,4);
    assert.equal(invalidateProviderUseQualification({root:f.root,providerId:"ai33",now:qualifiedAt+604800001}),true);
    await requireProviderUseQualification({root:f.root,providerId:"ai33",subject:{voiceId:"other"},probe,now:qualifiedAt+604800002,env:envTwo});assert.equal(probes,5);
    const recordText=fs.readFileSync(path.join(f.root,PROVIDER_USE_QUALIFICATION_DIR,"ai33.json"),"utf8");
    assert.equal(recordText.includes("fixture-key-one"),false);assert.equal(recordText.includes("fixture-key-two"),false);
  }finally{f.cleanup();}
});

test("a failing probe fails closed and is re-checked next time",async()=>{
  const f=fixture();try{
    let probes=0;const failProbe=async()=>{probes++;throw Object.assign(new Error("voice unavailable"),{code:"VOICE_UNAVAILABLE"});};
    await assert.rejects(requireProviderUseQualification({root:f.root,providerId:"ai33",probe:failProbe,now:1000,env:envOne}),{code:"PROVIDER_NOT_QUALIFIED"});
    const failed=readProviderUseQualification({root:f.root,providerId:"ai33"});assert.equal(failed.verdict,"FAIL");assert.equal(failed.errorCode,"VOICE_UNAVAILABLE");
    await assert.rejects(requireProviderUseQualification({root:f.root,providerId:"ai33",probe:failProbe,now:2000,env:envOne}),{code:"PROVIDER_NOT_QUALIFIED"});assert.equal(probes,2);
    let unexpected=0;const probe=async()=>{unexpected++;return {};};
    await assert.rejects(requireProviderUseQualification({root:f.root,providerId:"off",probe,env:envOne}),{code:"PROVIDER_NOT_QUALIFIED"});
    await assert.rejects(requireProviderUseQualification({root:f.root,providerId:"unknown",probe,env:envOne}),{code:"PROVIDER_NOT_QUALIFIED"});assert.equal(unexpected,0);
  }finally{f.cleanup();}
});

test("tts_ai33 uses the identity-bound qualification",()=>{
  const tts=fs.readFileSync(new URL("./tts_ai33.mjs",import.meta.url),"utf8"),adapters=fs.readFileSync(new URL("./lib/p_media_adapters.mjs",import.meta.url),"utf8");
  assert.equal(tts.includes("requireProductionReady"),false);
  assert.ok(tts.includes('requireProviderUseQualification({root:ROOT,providerId:"ai33"'));
  assert.ok(tts.includes("loadLockedAi33NarrationProfile(ROOT)"));
  assert.ok(tts.includes('invalidateProviderUseQualification({root:ROOT,providerId:"ai33"'));
  assert.ok(tts.includes("ffmpeg-static"));assert.ok(tts.includes("ffprobe-static"));assert.ok(tts.includes("voice_id:profile.voiceId"));
  assert.equal(adapters.includes("adaptS08ProviderPreflight"),false);assert.equal(adapters.includes("media_preflight_freshness"),false);
});
