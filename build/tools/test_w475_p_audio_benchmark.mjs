import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {validateGeminiPAudioBenchmark} from './lib/gemini_p_audio_qualification.mjs';
import {GEMINI_P_AUDIO_RESPONSE_SCHEMAS} from './lib/gemini_p_audio_audition.mjs';
const root=process.cwd();
for(const role of ['OBSERVER','REVIEWER']){const answers=GEMINI_P_AUDIO_RESPONSE_SCHEMAS[role].properties.answers;assert.equal(answers.type,'object');assert.equal(answers.additionalProperties,false);}
const dir='build/qualification/benchmarks/gemini_p_audio_v1';
const source=path.join(root,dir,'manifest.unapproved.json');
const temp=path.join(root,'.tmp','w475-p-audio-manifest-test.json');
fs.mkdirSync(path.dirname(temp),{recursive:true});
const manifest=JSON.parse(fs.readFileSync(source,'utf8'));
manifest.approvedAt=new Date(Date.now()-60_000).toISOString();
manifest.expiresAt=new Date(Date.now()+24*60*60*1000).toISOString();
fs.writeFileSync(temp,JSON.stringify(manifest,null,2)+'\n');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const validated=validateGeminiPAudioBenchmark({root,manifestPath:'.tmp/w475-p-audio-manifest-test.json'});
assert.equal(validated.cases.length,6);
for(const c of validated.cases){
 const audio=fs.readFileSync(path.join(root,c.audio.path));
 const ref=fs.readFileSync(path.join(root,c.sourceRef.path));
 assert.equal(sha(audio),c.audio.sha256,`${c.caseId}: WAV hash`);
 assert.equal(sha(ref),c.sourceRef.sha256,`${c.caseId}: sourceRef hash`);
}
fs.rmSync(temp,{force:true});
console.log(JSON.stringify({status:'PASS',cases:validated.cases.length,hashes:'verified',manifest:'manifest.unapproved.json'}));
