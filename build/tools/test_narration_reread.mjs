import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {createRequire} from "node:module";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {mapBeatSpans, comparableWords} from "./p02_narration_alignment.mjs";
import {assignBeatsToParagraphs, buildRereadGroups, loadNarrationRereadAuthority, matchRereadLoudness, NARRATION_REREAD_AUTHORITY_FILE, NARRATION_REREAD_LIMITS, resolveRereadEligibility, REREAD_REVISION_REASON_PREFIX, spliceRereadAudio, rereadMismatchedParagraphs} from "./lib/narration_reread.mjs";
import {loadLockedAi33NarrationProfile} from "./lib/narration_profile.mjs";
import {loadVoMasterPolicy} from "./lib/vo_master.mjs";
import {probeDurationMs} from "./lib/media_duration.mjs";

const require = createRequire(import.meta.url), EP = assertFixtureEpisode(["EP", "9", "51"].join(""));
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const SCRIPT = "Para one first. Para one second.\n\nPara two only.\n\nPara three only.";
const SCRIPT4 = `${SCRIPT}\n\nPara four only.`;
const PKG = {scriptText: SCRIPT4, beats: [{beatId:"b1",narration:"Para one first."},{beatId:"b2",narration:"Para one second."},{beatId:"b3",narration:"Para two only."},{beatId:"b4",narration:"Para three only."},{beatId:"b5",narration:"Para four only."}]};
const spans = [{beatId:"b1",startWordId:"w-000001",endWordId:"w-000003",startMs:0,endMs:900},{beatId:"b2",startWordId:"w-000004",endWordId:"w-000006",startMs:1000,endMs:1900},{beatId:"b4",startWordId:"w-000010",endWordId:"w-000012",startMs:4000,endMs:4800},{beatId:"b5",startWordId:"w-000013",endWordId:"w-000015",startMs:5600,endMs:6400}];
const mismatches = [{beatId:"b3",expectedWord:"para",heardWord:"other"}];
const fixtureTranscript = (audioSha256, durationMs = 7000) => {
  const words = PKG.beats.flatMap(beat => beat.narration.replace(/[.]/g, "").split(/\s+/)).map((text, i) => ({text,startMs:i*350,endMs:i*350+250,confidence:0.99}));
  return {engine:"assemblyai-v2",language:"en",audioSha256,audioDurationMs:durationMs,sampleRateHz:44100,words};
};
const mkContext = root => {
  const jobDir = path.join(root, "production", "jobs", "job-fixture"); fs.mkdirSync(jobDir, {recursive:true});
  fs.writeFileSync(path.join(jobDir,"job.json"), JSON.stringify({revision:1,inputs:{script:"revisions/r1/script.md"}}));
  fs.mkdirSync(path.join(jobDir,"revisions","r1"), {recursive:true}); fs.writeFileSync(path.join(jobDir,"revisions","r1","script.md"), SCRIPT4);
  return {root,episode:EP,runId:"run-fixture",jobId:"job-fixture",jobDir,runConfig:{engineCommit:"a".repeat(40)}};
};
const makeServices = ({root, source, mode = "success", realSplice = true} = {}) => {
  let synthCalls = 0, publishCalls = 0, matchCalls = 0;
  const services = {
    eligibility: () => ({eligible:true,voiceId:"voice-user",currentAudio:source,sourceSha256:sha(fs.readFileSync(source))}),
    synth: ({outFile}) => { synthCalls++; fs.writeFileSync(outFile, Buffer.from("synthetic part")); return {voiceId: mode === "wrong-voice" ? "someone-else" : "voice-user",provider:"ai33-elevenlabs-v3"}; },
    ffmpegPath:"ffmpeg",
    spawn: (_bin,args) => { fs.copyFileSync(source,args.at(-1)); return {status:0,stderr:""}; },
    probeSampleRate: () => 44100, probeChannels: () => 1, probeDuration: () => 7000,
    matchLoudness: ({partFile,outFile}) => { matchCalls++; fs.copyFileSync(partFile,outFile); return {file:outFile,sha256:sha(fs.readFileSync(outFile)),referenceLufs:-16,partLufs:-18,gainDb:2,matchedLufs:-16}; },
    voMasterPolicy: () => ({filters:{limiter:{limitDbtp:-1,attackMs:5,releaseMs:50}}}),
    transcribe: async ({audioFile}) => { const doc = fixtureTranscript(sha(fs.readFileSync(audioFile))); const out = path.join(path.dirname(audioFile),"transcript","audio.json"); fs.mkdirSync(path.dirname(out),{recursive:true}); fs.writeFileSync(out,JSON.stringify(doc)); return {file:out,doc}; },
    publish: args => { publishCalls++; services.publish.lastArgs=args; return {directory:"production/inbox/job-fixture.rev-2",validation:{alignment:{score:1}},args}; },
  };
  if (!realSplice) services.spawn = (_bin,args) => { fs.copyFileSync(source,args.at(-1)); return {status:0}; };
  if (mode === "exhaust") services.transcribe = async ({audioFile}) => { const doc=fixtureTranscript(sha(fs.readFileSync(audioFile))); const out=path.join(path.dirname(audioFile),"transcript","audio.json"); fs.mkdirSync(path.dirname(out),{recursive:true}); fs.writeFileSync(out,JSON.stringify(doc)); return {file:out,doc}; };
  return {services,synthCount:()=>synthCalls,publishCount:()=>publishCalls,matchCount:()=>matchCalls};
};

test("beats tile paragraphs; groups and pause come from matched neighbours", {timeout:120000}, () => {
  const root=makeTestTempDir("narration-reread-groups-");
  try {
    const mapping=assignBeatsToParagraphs({scriptPackage:PKG,comparableWords});
    assert.equal(mapping.owner.get("b1"),0); assert.equal(mapping.owner.get("b2"),0); assert.equal(mapping.owner.get("b3"),1); assert.equal(mapping.owner.get("b4"),2);
    assert.throws(()=>buildRereadGroups({...mapping,mismatches:[{beatId:"b3"}],matchedBeatSpans:spans.slice(0,3),durationMs:5000}),e=>e.rereadReason==="no-measurable-paragraph-pause");
    assert.throws(()=>buildRereadGroups({...mapping,mismatches:[{beatId:"b3"}],matchedBeatSpans:spans.filter(s=>s.beatId!=="b5"),durationMs:5000}),e=>e.rereadReason==="no-measurable-paragraph-pause");
    const mapping4=assignBeatsToParagraphs({scriptPackage:PKG,comparableWords});
    const result=buildRereadGroups({...mapping4,mismatches:[{beatId:"b3"}],matchedBeatSpans:spans,durationMs:7000});
    assert.deepEqual(result.groups[0],{paragraphIndexes:[1],beatIds:["b3"],text:"Para two only.",regionStartMs:1900,regionEndMs:4000}); assert.equal(result.pauseMs,800);
    assert.throws(()=>assignBeatsToParagraphs({scriptPackage:{scriptText:SCRIPT,beats:[{beatId:"b1",narration:"Para one first and more."}]},comparableWords}),e=>e.rereadReason==="beat-paragraph-mapping-unavailable");
  } finally { removeTempDirSafe(root); }
});

test("eligibility keeps the block for supplied narration", {timeout:120000}, () => {
  const root=makeTestTempDir("narration-reread-eligibility-");
  try {
    const original=path.join(root,"narration.mp3"); fs.writeFileSync(original,"abc");
    fs.mkdirSync(path.join(root,"build","intake"),{recursive:true}); fs.writeFileSync(path.join(root,"build","intake",`${EP}.json`),JSON.stringify({inputs:{audio:{originalPath:original,sha256:sha("abc")}}}));
    const binding=()=>({episode:EP,audio:{path:"assets/TH_Converted.mp3",sha256:sha("abc")}});
    assert.equal(resolveRereadEligibility({root,episode:EP,readBinding:binding}).reason,"supplied-narration-reread-unauthorized");
    fs.writeFileSync(`${original}.manifest.json`,JSON.stringify({schemaVersion:3,provider:"ai33-elevenlabs-v3",dialogue:false,voiceId:"voice-user",file:`x/${path.basename(original)}`,duration:1}));
    const base={root,episode:EP,readBinding:binding,probeDuration:()=>1000};
    assert.equal(resolveRereadEligibility({...base,loadProfile:()=>({voiceId:"voice-user"})}).basis,"engine-tts");
    assert.equal(resolveRereadEligibility({...base,loadProfile:()=>({voiceId:"other"})}).reason,"narration-voice-mismatch");
    assert.equal(resolveRereadEligibility({...base,loadProfile:()=>{throw new Error("locked profile unavailable");}}).reason,"narration-profile-unavailable");
    assert.equal(resolveRereadEligibility({...base,readBinding:()=>({episode:EP,audio:{sha256:"0".repeat(64)}}),loadProfile:()=>({voiceId:"voice-user"})}).reason,"narration-provenance-mismatch");
  } finally { removeTempDirSafe(root); }
});

test("supplied narration re-reads only with the locked voice and recorded authority", {timeout:120000}, () => {
  const root=makeTestTempDir("narration-reread-authority-");
  try {
    const original=path.join(root,"narration.mp3");fs.writeFileSync(original,"abc");fs.mkdirSync(path.join(root,"build","intake"),{recursive:true});fs.writeFileSync(path.join(root,"build","intake",`${EP}.json`),JSON.stringify({inputs:{audio:{originalPath:original,sha256:sha("abc")}}}));
    const binding=()=>({episode:EP,audio:{path:"assets/TH_Converted.mp3",sha256:sha("abc")}}),base={root,episode:EP,readBinding:binding,probeDuration:()=>1000};
    assert.equal(resolveRereadEligibility(base).reason,"supplied-narration-reread-unauthorized");
    fs.mkdirSync(path.dirname(path.join(root,NARRATION_REREAD_AUTHORITY_FILE)),{recursive:true});const authority=JSON.parse(fs.readFileSync(path.join(process.cwd(),NARRATION_REREAD_AUTHORITY_FILE),"utf8"));fs.writeFileSync(path.join(root,NARRATION_REREAD_AUTHORITY_FILE),JSON.stringify(authority));
    const eligible=resolveRereadEligibility({...base,loadProfile:()=>({voiceId:"voice-user"})});assert.equal(eligible.eligible,true);assert.equal(eligible.basis,"supplied-locked-voice");assert.equal(eligible.authority.userStatementSha256,"d0f26c49e15709f4091ee2097b4d444eb3e356a88cd8ce362561c9671fd2a7cf");
    assert.equal(resolveRereadEligibility({...base,loadProfile:()=>{throw new Error("no locked voice");}}).reason,"narration-profile-unavailable");
    authority.userStatement+=" changed";fs.writeFileSync(path.join(root,NARRATION_REREAD_AUTHORITY_FILE),JSON.stringify(authority));assert.equal(resolveRereadEligibility({...base,loadProfile:()=>({voiceId:"voice-user"})}).reason,"supplied-narration-reread-unauthorized");
    const valid=JSON.parse(fs.readFileSync(path.join(process.cwd(),NARRATION_REREAD_AUTHORITY_FILE),"utf8"));valid.allowSuppliedNarration=false;fs.writeFileSync(path.join(root,NARRATION_REREAD_AUTHORITY_FILE),JSON.stringify(valid));assert.equal(resolveRereadEligibility({...base,loadProfile:()=>({voiceId:"voice-user"})}).reason,"supplied-narration-reread-unauthorized");
    assert.equal(loadNarrationRereadAuthority(process.cwd()).userStatementSha256,"d0f26c49e15709f4091ee2097b4d444eb3e356a88cd8ce362561c9671fd2a7cf");
  } finally { removeTempDirSafe(root); }
});

test("re-read parts are loudness matched to the narration", {timeout:120000}, t => {
  const ffmpeg=require("ffmpeg-static");if(!ffmpeg||!fs.existsSync(ffmpeg))return;
  const root=makeTestTempDir("narration-reread-loudness-"),reference=path.join(root,"reference.mp3"),part=path.join(root,"part.mp3"),out=path.join(root,"matched.mp3"),run=args=>require("node:child_process").spawnSync(ffmpeg,args,{encoding:"utf8",shell:false,windowsHide:true,timeout:90000});
  try{
    const a=run(["-hide_banner","-y","-f","lavfi","-i","sine=frequency=440:duration=4:sample_rate=44100","-af","volume=0.25","-ac","1","-c:a","libmp3lame",reference]),b=run(["-hide_banner","-y","-f","lavfi","-i","sine=frequency=660:duration=2:sample_rate=44100","-af","volume=0.1","-ac","1","-c:a","libmp3lame",part]);
    if(a.error?.code==="EPERM"||b.error?.code==="EPERM"){t.skip("ffmpeg child process is blocked by the runner");return;}assert.equal(a.status,0,a.stderr);assert.equal(b.status,0,b.stderr);
    const matched=matchRereadLoudness({ffmpegPath:ffmpeg,referenceFile:reference,partFile:part,outFile:out,sampleRateHz:44100,policy:loadVoMasterPolicy(process.cwd())});assert.ok(Math.abs(matched.matchedLufs-matched.referenceLufs)<=1);assert(matched.gainDb>0);assert(fs.existsSync(out));
    const quiet=run(["-hide_banner","-y","-f","lavfi","-i","sine=frequency=660:duration=2:sample_rate=44100","-af","volume=0.001","-ac","1","-c:a","libmp3lame",path.join(root,"quiet.mp3")]);assert.equal(quiet.status,0,quiet.stderr);assert.throws(()=>matchRereadLoudness({ffmpegPath:ffmpeg,referenceFile:reference,partFile:path.join(root,"quiet.mp3"),outFile:path.join(root,"quiet-matched.mp3"),sampleRateHz:44100,policy:loadVoMasterPolicy(process.cwd())}),error=>error.rereadReason==="loudness-match-failed");
  }finally{removeTempDirSafe(root);}
});

test("automatic re-read revisions are bounded per job", {timeout:120000}, async () => {
  const root=makeTestTempDir("narration-reread-revision-cap-");
  try{const context=mkContext(root),source=path.join(root,"source.mp3");fs.writeFileSync(source,"source");const reasons=Array.from({length:NARRATION_REREAD_LIMITS.maxAutomaticRevisions},(_,i)=>({revision:i+1,reason:`${REREAD_REVISION_REASON_PREFIX} ${i+1}`}));fs.writeFileSync(path.join(context.jobDir,"job.json"),JSON.stringify({revision:2,inputs:{script:"revisions/r1/script.md"},state:{revisionLedger:reasons}}));const mock=makeServices({root,source});const report=await rereadMismatchedParagraphs({context,scriptPackage:PKG,retained:{audio:{sha256:sha("retained"),durationMs:7000},transcript:{language:"en"}},error:{narrationMismatches:mismatches,matchedBeatSpans:spans},comparableWords,mapBeatSpans,services:mock.services});assert.equal(report.status,"BLOCKED");assert.equal(report.reason,"automatic-revision-limit");assert.equal(mock.synthCount(),0);}finally{removeTempDirSafe(root);}
});

test("legacy user-selected narration profiles load like P00", {timeout:120000}, () => {
  const root=makeTestTempDir("narration-profile-legacy-");try{const file=path.join(root,"build","config","narration_profile.json");fs.mkdirSync(path.dirname(file),{recursive:true});const profile={status:"locked",voiceId:"v",selectedBy:"user",language:"en-GB"};fs.writeFileSync(file,JSON.stringify(profile));assert.equal(loadLockedAi33NarrationProfile(root).selectionSource,"user");assert.equal(loadLockedAi33NarrationProfile(root).voiceId,"v");fs.writeFileSync(file,JSON.stringify({...profile,status:"unlocked"}));assert.throws(()=>loadLockedAi33NarrationProfile(root));fs.rmSync(file);assert.throws(()=>loadLockedAi33NarrationProfile(root));assert(fs.readFileSync(new URL("./lib/p_retained_adapters.mjs",import.meta.url),"utf8").includes("normalizeLegacyAi33Selection("));}finally{removeTempDirSafe(root);}
});

test("splice replaces only the region", {timeout:120000}, () => {
  const root=makeTestTempDir("narration-reread-splice-");
  try {
    const ffmpeg=require("ffmpeg-static"), source=path.join(root,"source.mp3"), part=path.join(root,"part.mp3"), out=path.join(root,"out.mp3");
    const run=args=>{const r=require("node:child_process").spawnSync(ffmpeg,args,{encoding:"utf8",windowsHide:true,shell:false});assert.equal(r.status,0,r.stderr);};
    run(["-hide_banner","-y","-f","lavfi","-i","sine=frequency=440:duration=6:sample_rate=44100","-c:a","libmp3lame","-q:a","2",source]);
    run(["-hide_banner","-y","-f","lavfi","-i","aevalsrc=0:d=0.5:s=44100","-f","lavfi","-i","sine=frequency=660:duration=1:sample_rate=44100","-filter_complex","[0:a][1:a]concat=n=2:v=0:a=1[out]","-map","[out]","-c:a","libmp3lame","-q:a","2",part]);
    const spliced=spliceRereadAudio({ffmpegPath:ffmpeg,sourceFile:source,durationMs:6000,groups:[{regionStartMs:2000,regionEndMs:4000,partFile:part}],pauseMs:300,sampleRateHz:44100,channels:1,outFile:out});
    assert.ok(Math.abs(probeDurationMs(out)-5600)<=150); const args=spliced.args;
    assert.ok(args.includes("-c:a")&&args.includes("libmp3lame")&&args.includes("-q:a")&&args.includes("2")); assert.equal(args.includes("shell"),false);
  } finally { removeTempDirSafe(root); }
});

test("verified re-read publishes the next job revision", {timeout:120000}, async () => {
  const root=makeTestTempDir("narration-reread-publish-");
  try {
    const context=mkContext(root), source=path.join(root,"source.mp3"); fs.writeFileSync(source,"synthetic source");
    fs.writeFileSync(path.join(context.jobDir,"job.json"),JSON.stringify({revision:1,inputs:{script:"revisions/r1/script.md",sot:"revisions/r1/sot.json"}}));
    const mock=makeServices({root,source});
    const report=await rereadMismatchedParagraphs({context,scriptPackage:PKG,retained:{audio:{sha256:sha("retained"),durationMs:7000},transcript:{language:"en"}},error:{narrationMismatches:mismatches,matchedBeatSpans:spans},comparableWords,mapBeatSpans,services:mock.services});
    assert.equal(report.status,"PUBLISHED"); assert.equal(report.revision.number,2); assert.equal(report.paragraphCount,1); assert.equal(mock.publishCount(),1); assert.equal(mock.synthCount(),1);
    assert.equal(report.basis,"engine-tts"); assert.equal(report.attempts[0].groups[0].loudness.gainDb,2); assert.equal(mock.matchCount(),1);
    assert.equal(mock.services.publish.lastArgs.revision,2); assert.match(mock.services.publish.lastArgs.script,/revisions[\\/]r1[\\/]script\.md$/); assert.match(mock.services.publish.lastArgs.reason,/W451/); assert.match(mock.services.publish.lastArgs.reason,/paragraph\(s\) 2/);
    assert.match(mock.services.publish.lastArgs.sot,/revisions[\\/]r1[\\/]sot\.json$/);
    const reportFile=path.join(root,"build","runtime","pipeline",EP,"runs","run-fixture","narration_reread.json"); assert.equal(JSON.parse(fs.readFileSync(reportFile,"utf8")).status,"PUBLISHED");
  } finally { removeTempDirSafe(root); }
});

test("bounded attempts then block", {timeout:120000}, async () => {
  const root=makeTestTempDir("narration-reread-exhaust-");
  try {
    const context=mkContext(root), source=path.join(root,"source.mp3"); fs.writeFileSync(source,"synthetic source"); const mock=makeServices({root,source});
    const alwaysMismatch=()=>{throw Object.assign(new Error("still mismatched"),{narrationMismatches:mismatches,matchedBeatSpans:spans});};
    const report=await rereadMismatchedParagraphs({context,scriptPackage:PKG,retained:{audio:{sha256:sha("retained"),durationMs:7000},transcript:{language:"en"}},error:{narrationMismatches:mismatches,matchedBeatSpans:spans},comparableWords,mapBeatSpans:alwaysMismatch,services:mock.services});
    assert.equal(report.status,"BLOCKED"); assert.equal(report.reason,"attempts-exhausted"); assert.equal(report.attempts.length,2); assert.equal(mock.synthCount(),2); assert.equal(mock.publishCount(),0);
  } finally { removeTempDirSafe(root); }
});

test("supplied narration is never re-read", {timeout:120000}, async () => {
  const root=makeTestTempDir("narration-reread-supplied-");
  try {
    const context=mkContext(root), source=path.join(root,"source.mp3"); fs.writeFileSync(source,"synthetic source"); const mock=makeServices({root,source});
    mock.services.eligibility=()=>({eligible:false,reason:"narration-not-engine-tts",message:"supplied"});
    const report=await rereadMismatchedParagraphs({context,scriptPackage:PKG,retained:{audio:{sha256:sha("retained"),durationMs:7000},transcript:{language:"en"}},error:{narrationMismatches:mismatches,matchedBeatSpans:spans},comparableWords,mapBeatSpans,services:mock.services});
    assert.equal(report.reason,"narration-not-engine-tts"); assert.equal(mock.synthCount(),0); assert.equal(mock.publishCount(),0);
  } finally { removeTempDirSafe(root); }
});

test("wrong voice blocks before splice", {timeout:120000}, async () => {
  const root=makeTestTempDir("narration-reread-voice-");
  try {
    const context=mkContext(root), source=path.join(root,"source.mp3"); fs.writeFileSync(source,"synthetic source"); const mock=makeServices({root,source,mode:"wrong-voice"}); let spliced=0;
    mock.services.spawn=()=>{spliced++;return {status:0};};
    const report=await rereadMismatchedParagraphs({context,scriptPackage:PKG,retained:{audio:{sha256:sha("retained"),durationMs:7000},transcript:{language:"en"}},error:{narrationMismatches:mismatches,matchedBeatSpans:spans},comparableWords,mapBeatSpans,services:mock.services});
    assert.equal(report.reason,"reread-voice-mismatch"); assert.equal(spliced,0); assert.equal(mock.publishCount(),0);
  } finally { removeTempDirSafe(root); }
});

test("memoised per run", {timeout:120000}, async () => {
  const root=makeTestTempDir("narration-reread-memo-");
  try {
    const context=mkContext(root), source=path.join(root,"source.mp3"); fs.writeFileSync(source,"synthetic source"); const mock=makeServices({root,source});
    const args={context,scriptPackage:PKG,retained:{audio:{sha256:sha("retained"),durationMs:7000},transcript:{language:"en"}},error:{narrationMismatches:mismatches,matchedBeatSpans:spans},comparableWords,mapBeatSpans,services:mock.services};
    const first=await rereadMismatchedParagraphs(args), before=mock.synthCount(), second=await rereadMismatchedParagraphs({...args,services:{eligibility:()=>{throw new Error("memo missed");}}});
    assert.deepEqual(second,first); assert.equal(mock.synthCount(),before);
  } finally { removeTempDirSafe(root); }
});

test("P02 exposes matched spans and wires the re-read", {timeout:120000}, () => {
  const pkg={beats:[{beatId:"b1",narration:"The dam rose."},{beatId:"b2",narration:"It held."}]}, alignment={words:[{wordId:"w-000001",text:"The",startMs:0,endMs:200},{wordId:"w-000002",text:"damn",startMs:200,endMs:400},{wordId:"w-000003",text:"rows",startMs:400,endMs:600},{wordId:"w-000004",text:"It",startMs:800,endMs:1000},{wordId:"w-000005",text:"held",startMs:1000,endMs:1200}]};
  assert.throws(()=>mapBeatSpans(pkg,alignment),error=>{assert.deepEqual(error.matchedBeatSpans,[{beatId:"b2",startWordId:"w-000004",endWordId:"w-000005",startMs:800,endMs:1200}]);return true;});
  const source=fs.readFileSync(new URL("./p02_narration_alignment.mjs",import.meta.url),"utf8"); assert.match(source,/rereadMismatchedParagraphs/); assert.match(source,/narrationReread/); assert.match(source,/published as job revision/);
});
