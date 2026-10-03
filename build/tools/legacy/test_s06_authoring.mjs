#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {AutopilotSupervisor} from "./lib/autopilot_supervisor.mjs";
import {validateScriptPackage, writeScriptAuthoringManifest, scriptAuthoringIdentityStatus, bindDirectorStructure, scriptAuthoringPaths} from "./validate_script_package.mjs";

  // Committed Video 1 fixture (build/fixtures/video1_s06): the test never reads a live channel.
  const fixtureDir=path.resolve(process.cwd(),"build","fixtures","video1_s06"),

  tempRoot=fs.mkdtempSync(path.join(os.tmpdir(),"s06-video1-authoring-")),
  episode=`EP${"7".repeat(3)}`, sourceEpisode=["EP","001"].join(""), researchRel="research/channels/engineering-megaprojects/video1",
  put=(relative,value)=>{const file=path.join(tempRoot,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,typeof value==="string"?value:JSON.stringify(value,null,2));return file;},
  copy=(source,relative)=>{const target=path.join(tempRoot,relative);fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(source,target);return target;},
  sha=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

function paragraphsFromScript(text){
  const rows=[];
  for(const block of String(text).split(/\r?\n\s*\r?\n/)){
    const lines=block.split(/\r?\n/).map(line=>line.trim()).filter(Boolean),
      annotations=lines.filter(line=>/^(?:VISUAL(?: INTENT)?|ON[ -]?SCREEN)\s*:/i.test(line)),
      spoken=lines.filter(line=>!/^#{1,6}\s/.test(line)&&!/^title\s*:/i.test(line)&&!/^(?:VISUAL(?: INTENT)?|ON[ -]?SCREEN)\s*:/i.test(line));
    if(spoken.length) rows.push({narration:spoken.join(" "),visualIntent:"",sectionStart:false,sectionRole:""});
    if(annotations.length&&rows.length){
      for(const annotation of annotations){const match=annotation.match(/^VISUAL(?: INTENT)?\s*:\s*(.*)$/i);if(match)rows.at(-1).visualIntent=match[1].trim();}
    }
    const heading=lines.find(line=>/^#{2,6}\s/.test(line));
    if(heading){rows._nextSection=heading.replace(/^#{2,6}\s*/,"").trim();}
    if(spoken.length&&rows._nextSection){rows.at(-1).sectionStart=true;rows.at(-1).sectionRole=rows._nextSection;rows._nextSection="";}
  }
  return rows;
}
function tokens(text){return new Set(String(text||"").toLowerCase().replace(/[’']/g," ").match(/[a-z]{3,}/g)||[]);}
function mapClaims(text,verified){
  const terms=tokens(text);
  return verified.map(claim=>{const claimTerms=tokens(`${claim.claim} ${claim.safe_wording||""}`),shared=[...claimTerms].filter(word=>terms.has(word));return{claim,score:shared.length/Math.max(1,claimTerms.size),shared:shared.length};})
    .filter(row=>row.shared>=3&&row.score>=0.22).sort((a,b)=>b.score-a.score||a.claim.id.localeCompare(b.claim.id)).slice(0,5).map(row=>row.claim);
}
function isFact(sentence){return sentence.length>25&&!/\?\s*$/.test(sentence);}
function splitAnchors(intent,narration){
  const pieces=String(intent||"").split(/[,;]|\bthen\b/i).map(value=>value.trim().replace(/[.]$/," ")).filter(Boolean),
    fallback=String(narration||"").split(/[.!?]/)[0].trim();
  const anchors=[...new Set([...pieces,fallback].filter(Boolean))].slice(0,2);
  while(anchors.length<2)anchors.push(`${anchors[0]||"Hoover Dam"} archival context`);
  return anchors;
}
function nearestTimes(rows,transcript){
  const words=(transcript.segments||[]).flatMap(segment=>(segment.words||[]).map(word=>({start:Number(word.start),end:Number(word.end)}))).filter(row=>Number.isFinite(row.start)&&Number.isFinite(row.end));
  if(!words.length)return rows.map(()=>8);
  const weights=rows.map(row=>(row.narration.match(/[\p{L}\p{N}]+/gu)||[]).length),total=weights.reduce((a,b)=>a+b,0)||1;
  let used=0;
  return rows.map((row,index)=>{const startIndex=Math.min(words.length-1,Math.floor(used/total*words.length));used+=weights[index];const endIndex=Math.min(words.length-1,Math.max(startIndex,Math.ceil(used/total*words.length)-1));return Math.max(0.2,words[endIndex].end-words[startIndex].start);});
}

try{
  assert(fs.existsSync(fixtureDir),`Video 1 S06 fixture missing at ${fixtureDir}`);
  const executionMap=JSON.parse(fs.readFileSync(path.resolve("production/EXECUTION_MAP.json"),"utf8")),
    scriptAuthor=executionMap.stages.find(row=>row.id==="S06").persistentSupervisor.workflow.find(row=>row.id==="author-script-evidence"),
    packageExampleInputs=["build/contracts/s06_script_package.schema.json","build/fixtures/s06_package_example/beats.json","build/fixtures/s06_package_example/sources.json","build/fixtures/s06_package_example/pronunciations.json"];
  for(const input of packageExampleInputs)assert(scriptAuthor.inputs.includes(input),`S06 script author inputs include ${input}`);
  assert(scriptAuthor.instruction.includes("Produce beats.json, sources.json and pronunciations.json exactly in the shape of build/contracts/s06_script_package.schema.json (see build/fixtures/s06_package_example)."),"S06 author receives the exact package-contract instruction");
  const scriptFile=copy(path.resolve("research/channels/engineering-megaprojects/video1/script/v9/final_v9_engine.md"),`scripts/${episode}/script.md`);
  copy(path.resolve("research/channels/engineering-megaprojects/video1/script/v9/final_v9_engine.md"),`${researchRel}/script/final_v9_engine.md`);
  const directorStructure=JSON.parse(fs.readFileSync(path.resolve("research/channels/engineering-megaprojects/video1/script/v9/structure.json"),"utf8"));
  directorStructure.hook.promisePhrase="The lake that drives its power has retreated";
  const directorStructureFile=put(`${researchRel}/script/structure.json`,directorStructure);
  const transcriptFile=copy(path.join(fixtureDir,"audio.json"),`videos/${episode}/build/transcript/audio.json`);
  copy(path.join(fixtureDir,"claims.json"),`${researchRel}/claims.json`);
  copy(path.join(fixtureDir,"sources.json"),`${researchRel}/sources.json`);
  const standardsFile=copy(path.join(fixtureDir,"channel_standards.json"),"research/channels/engineering-megaprojects/channel_standards.json");
  const sourceProfile=JSON.parse(fs.readFileSync(path.join(fixtureDir,"channel_profile.json"),"utf8"));
  sourceProfile.channel_id="s06-video1-fixture";
  sourceProfile.channel_name="S06 Video 1 fixture";
  sourceProfile.channel_standards_file=path.relative(tempRoot,standardsFile).replaceAll("\\","/");
  sourceProfile.research={claimsFile:`${researchRel}/claims.json`,sourcesFile:`${researchRel}/sources.json`,structureFile:`${researchRel}/script/structure.json`};
  put("build/intelligence/channel_profile.json",sourceProfile);
  copy(path.join(process.cwd(),"build","config","domain_strategies.json"),"build/config/domain_strategies.json");
  copy(path.join(process.cwd(),"build","tools","lib","domain_strategy.mjs"),"build/tools/lib/domain_strategy.mjs");
  copy(path.join(process.cwd(),"build","tools","lib","files.mjs"),"build/tools/lib/files.mjs");
  copy(path.join(process.cwd(),"build","tools","lib","streaming_json.mjs"),"build/tools/lib/streaming_json.mjs");
  copy(path.join(process.cwd(),"build","tools","lib","secret_redaction.mjs"),"build/tools/lib/secret_redaction.mjs");
  copy(path.join(process.cwd(),"build","tools","lib","env.mjs"),"build/tools/lib/env.mjs");
  const researcherFile=copy(path.join(process.cwd(),"build","tools","research_evidence_generic.mjs"),"build/tools/research_evidence_generic.mjs");
  const standards=JSON.parse(fs.readFileSync(standardsFile,"utf8"));
  standards.channel.channelId=sourceProfile.channel_id;
  standards.channel.name=sourceProfile.channel_name;
  put(path.relative(tempRoot,standardsFile).replaceAll("\\","/"),standards);
  const scriptText=fs.readFileSync(scriptFile,"utf8"), transcript=JSON.parse(fs.readFileSync(transcriptFile,"utf8")),
    rawClaims=JSON.parse(fs.readFileSync(path.join(tempRoot,researchRel,"claims.json"),"utf8")).claims,
    rawSources=JSON.parse(fs.readFileSync(path.join(tempRoot,researchRel,"sources.json"),"utf8")).sources,
    rows=paragraphsFromScript(scriptText), verified=rawClaims.filter(row=>row.status==="verified"), durations=nearestTimes(rows,transcript);
  assert(rows.length>20,"fixture retains Video 1 spoken paragraphs");
  const sourceById=new Map(rawSources.map(row=>[row.id,row])), usedClaims=new Map(), queries=[], unmatched=[], beatRows=[];
  for(let index=0;index<rows.length;index++){
    const row=rows[index], beatId=`b_${crypto.createHash("sha256").update(`${episode}:${index}:${row.narration}`).digest("hex").slice(0,12)}`,
      sentences=row.narration.match(/[^.!?]+[.!?]?/g)||[row.narration], supported=[];
    for(const sentence of sentences){
      const mapped=mapClaims(sentence,verified);
      for(const claim of mapped){usedClaims.set(claim.id,claim);supported.push(claim);}
      if(isFact(sentence)&&!mapped.length){const queryId=`q_${String(queries.length+1).padStart(4,"0")}`;queries.push({id:queryId,query:sentence.trim(),subject:"Hoover Dam, Lake Mead, and Colorado River claim",evidenceIntent:"Find direct primary-source evidence for the supplied factual sentence",preferredSourceTypes:["government record","primary project source"],sourceUrls:[]});unmatched.push({beatId,text:sentence.trim(),queryId});}
    }
    const claimIds=[...new Set(supported.map(claim=>claim.id))], sourceIds=[...new Set(supported.flatMap(claim=>claim.support.map(item=>item.source_id)))], anchors=splitAnchors(row.visualIntent,row.narration);
    beatRows.push({id:beatId,narration:row.narration,approxDurationSec:durations[index],sectionStart:row.sectionStart,sectionRole:row.sectionRole,visualIntent:row.visualIntent||`Illustrative view supporting: ${row.narration.split(/[.!?]/)[0]}`,visualAnchors:anchors,queryFamilies:[`${anchors[0]} historical source`,`${anchors[1]} primary evidence`],anchors:{orgs:[],people:[],places:[],dates:[],objects:anchors,documents:[],actions:[]},claimIds,sourceIds,claimType:claimIds.length?"factual":"transition"});
    row.beatId=beatId;
  }
  const sources=[...new Set([...usedClaims.values()].flatMap(claim=>claim.support.map(item=>item.source_id)))].map(id=>sourceById.get(id)).filter(Boolean).map(row=>({id:row.id,url:row.url,title:row.title,accessedAt:row.accessed,publisher:row.publisher,sourceTier:row.tier,locator:row.locator}));
  const claims=[...usedClaims.values()].map(row=>({id:row.id,status:row.status,claim:row.safe_wording||row.claim,sourceIds:[...new Set(row.support.map(item=>item.source_id))]}));
  const claimBindings=beatRows.map(beat=>({beatId:beat.id,claimIds:beat.claimIds,sourceIds:beat.sourceIds}));
  const timeAt=index=>beatRows.slice(0,index).reduce((sum,beat)=>sum+beat.approxDurationSec,0),
    rehooks=beatRows.map((beat,index)=>beat.narration.includes("?")?{beatId:beat.id,timeSec:timeAt(index)}:null).filter(Boolean),
    mechanismIndex=Math.max(0,rows.findIndex(row=>/that detour became the project's first great piece of engineering/i.test(row.narration))),
    riverQuestion=rows.findIndex(row=>/how did builders make the river obey/i.test(row.narration)),
    riverAnswer=rows.findIndex(row=>/the answer begins at the river's edge/i.test(row.narration)),
    waterQuestion=rows.findIndex(row=>/what happens when that waterline falls/i.test(row.narration)),
    waterAnswer=rows.findIndex(row=>/hoover has seventeen main turbine units/i.test(row.narration)),
    openLoops=[[riverQuestion,riverAnswer],[waterQuestion,waterAnswer]].filter(([from,to])=>from>=0&&to>from).map(([from,to])=>({openBeatId:beatRows[from].id,payoffBeatId:beatRows[to].id}));
  put(`research/${episode}/evidence_queries.json`,{schemaVersion:1,episode,items:queries});
  const researchRun=spawnSync(process.execPath,[researcherFile,"--input",`research/${episode}/evidence_queries.json`],{cwd:tempRoot,encoding:"utf8",timeout:30000,windowsHide:true});
  assert.equal(researchRun.status,0,`research:evidence fixture route: ${researchRun.stderr||researchRun.stdout}`);
  const researchOutput=JSON.parse(fs.readFileSync(path.join(tempRoot,"research",episode,"evidence_research.json"),"utf8"));
  assert.equal(researchOutput.mode,"query-plan-only","unmatched facts enter a research plan and do not acquire unsupported evidence");
  assert.equal(researchOutput.evidenceAuthority,"none","local fixture research cannot claim evidence retrieval");
  assert.equal(researchOutput.queryPlanSha256,sha(path.join(tempRoot,"research",episode,"evidence_queries.json")),"research plan binds the exact query-plan bytes for the live worker delta");
  const emptyEpisode=`EP${"7".repeat(2)}6`;
  put(`research/${emptyEpisode}/evidence_queries.json`,{schemaVersion:1,episode:emptyEpisode,items:[]});
  const emptyResearchRun=spawnSync(process.execPath,[researcherFile,"--input",`research/${emptyEpisode}/evidence_queries.json`],{cwd:tempRoot,encoding:"utf8",timeout:30000,windowsHide:true});
  assert.equal(emptyResearchRun.status,0,`empty S06 query-plan fixture: ${emptyResearchRun.stderr||emptyResearchRun.stdout}`);
  assert.equal(JSON.parse(fs.readFileSync(path.join(tempRoot,"research",emptyEpisode,"evidence_research.json"),"utf8")).requiresLiveWebResearch,false,"no unmatched factual query does not require network research");
  put(`scripts/${episode}/narration.txt`,rows.map(row=>row.narration).join("\n\n")+"\n");
  put(`scripts/${episode}/beats.json`,{schemaVersion:1,episode,beats:beatRows,channelStandards:{ending:{nextEpisodeTeaseBeatId:beatRows.at(-1)?.id}}});
  put(`scripts/${episode}/sources.json`,{schemaVersion:1,episode,sources,claims,claimBindings,unmatchedFactualSentences:unmatched});
  put(`scripts/${episode}/pronunciations.json`,{schemaVersion:1,locale:"en-GB",entries:[{term:"Hoover Dam",pronunciation:"HOO-ver dam",locale:"en-GB"},{term:"Hualapai",pronunciation:"wah-lah-pie",locale:"en-GB"},{term:"Atchafalaya",pronunciation:"uh-CHAFF-uh-LIE-uh",locale:"en-GB"},{term:"NASA",pronunciation:"NASS-uh",locale:"en-GB"},{term:"USGS",pronunciation:"U S G S",locale:"en-GB"}]});
  const title=(scriptText.match(/^#\s+(.+)$/m)||[])[1]||"How America Built Hoover Dam";
  put(`metadata/${episode}/youtube.md`,`# ${title}\n\nA sourced history of Hoover Dam, Lake Mead, and the Colorado River.\n`);
  const omittedSectionFlags=JSON.parse(JSON.stringify(beatRows));
  for(const beat of omittedSectionFlags){delete beat.sectionStart;delete beat.sectionTitle;delete beat.chapterStart;delete beat.isSectionStart;}
  const defaultFalseSections=JSON.parse(JSON.stringify(omittedSectionFlags));
  for(const beat of defaultFalseSections)beat.sectionStart=false;
  const falseDefaultsBinding=bindDirectorStructure({root:tempRoot,episode,beatsDoc:{schemaVersion:1,episode,beats:defaultFalseSections},profile:sourceProfile});
  assert.deepEqual(falseDefaultsBinding.beatsDoc.beats.filter(beat=>beat.sectionStart).map(beat=>beat.sectionTitle),rows.filter(row=>row.sectionStart).map(row=>row.sectionRole),"all-false author defaults are treated as omitted starts and derived from script headings");
  put(`scripts/${episode}/beats.json`,{schemaVersion:1,episode,beats:omittedSectionFlags,channelStandards:{ending:{nextEpisodeTeaseBeatId:omittedSectionFlags.at(-1)?.id}}});
  const manifest=writeScriptAuthoringManifest({root:tempRoot,episode});
  const boundBeats=JSON.parse(fs.readFileSync(path.join(tempRoot,"scripts",episode,"beats.json"),"utf8")), declared=JSON.parse(fs.readFileSync(directorStructureFile,"utf8"));
  const expectedSections=rows.flatMap((row,index)=>row.sectionStart?[{id:beatRows[index].id,title:row.sectionRole}]:[]);
  assert.deepEqual(boundBeats.beats.filter(beat=>beat.sectionStart).map(beat=>({id:beat.id,title:beat.sectionTitle})),expectedSections,"S06 bind derives heading section starts and titles when the author omitted them");
  assert.equal(boundBeats.beats.every(beat=>typeof beat.sectionStart==="boolean"),true,"S06 bind materializes sectionStart on every beat");
  assert.equal(boundBeats.directorStructure.path,`${researchRel}/script/structure.json`,"director declaration is hash-bound into S06 beat output");
  assert.equal(boundBeats.channelStandards.rehooks.length,declared.rehooks.length,"all director re-hooks bind exactly");
  assert.equal(boundBeats.channelStandards.openLoops.length,declared.openLoops.length,"all director open-loop pairs bind exactly");
  assert.equal(boundBeats.channelStandards.hook.promisePhrase,declared.hook.promisePhrase,"director promise phrase is copied without rewriting");
  assert.equal(boundBeats.channelStandards.promiseBeatId,boundBeats.beats[0].id,"director promise binds to its authored beat");
  assert.equal(boundBeats.channelStandards.firstMechanismPayoffAnchor,declared.firstMechanismPayoff.anchor,"director payoff anchor is retained");
  assert.deepEqual(boundBeats.channelStandards.rehooks.map(row=>row.anchor),declared.rehooks.map(row=>row.anchor),"director re-hook anchors are retained verbatim");
  assert.deepEqual(boundBeats.channelStandards.openLoops.map(({open,payoff})=>({open,payoff})),declared.openLoops,"director open-loop anchors are retained verbatim");
  const promiseConflict=JSON.parse(JSON.stringify(boundBeats));promiseConflict.channelStandards.promiseBeatId=boundBeats.beats.at(-1).id;
  assert.throws(()=>bindDirectorStructure({root:tempRoot,episode,beatsDoc:promiseConflict,profile:sourceProfile}),/promise beat contradicts/,"a conflicting authored promise beat fails closed");
  const payoffConflict=JSON.parse(JSON.stringify(boundBeats));payoffConflict.channelStandards.firstMechanismPayoffAnchor="another anchor";
  assert.throws(()=>bindDirectorStructure({root:tempRoot,episode,beatsDoc:payoffConflict,profile:sourceProfile}),/payoff anchor contradicts/,"a conflicting authored payoff anchor fails closed");
  const sectionConflict=JSON.parse(JSON.stringify(boundBeats)),sectionStartIndex=sectionConflict.beats.findIndex(beat=>beat.sectionStart),wrongSectionIndex=sectionConflict.beats.findIndex(beat=>!beat.sectionStart);
  sectionConflict.beats[sectionStartIndex].sectionStart=false;sectionConflict.beats[wrongSectionIndex].sectionStart=true;
  assert.throws(()=>bindDirectorStructure({root:tempRoot,episode,beatsDoc:sectionConflict,profile:sourceProfile}),/section binding contradicts authored beats/,"contradictory authored section starts still fail closed");
  const sectionTitleConflict=JSON.parse(JSON.stringify(boundBeats));sectionTitleConflict.beats[sectionStartIndex].sectionTitle="A different heading";
  assert.throws(()=>bindDirectorStructure({root:tempRoot,episode,beatsDoc:sectionTitleConflict,profile:sourceProfile}),/sectionTitle.*does not match script heading/,"contradictory authored section titles still fail closed");
  const broken=JSON.parse(JSON.stringify(boundBeats));broken.beats[0].narration="An unbound fixture sentence.";
  assert.throws(()=>bindDirectorStructure({root:tempRoot,episode,beatsDoc:broken,profile:sourceProfile}),/anchor must bind to exactly one authored narration span/,"an unbound director anchor fails closed");
  const missingPromise=JSON.parse(JSON.stringify(declared));missingPromise.hook.promisePhrase="A promise the script never speaks";
  fs.writeFileSync(directorStructureFile,JSON.stringify(missingPromise,null,2));
  assert.throws(()=>bindDirectorStructure({root:tempRoot,episode,beatsDoc:boundBeats,profile:sourceProfile}),/hook promise anchor must bind to exactly one authored narration span/,"an unbound director promise fails closed");
  const titlePromise=JSON.parse(JSON.stringify(declared));titlePromise.hook.promiseBindsTo="title";
  fs.writeFileSync(directorStructureFile,JSON.stringify(titlePromise,null,2));
  assert.equal(bindDirectorStructure({root:tempRoot,episode,beatsDoc:boundBeats,profile:sourceProfile}).beatsDoc.channelStandards.promiseBindsTo,"title","a director may bind the promise to the title instead of narration");
  fs.writeFileSync(directorStructureFile,JSON.stringify(declared,null,2));
  const contradictory=JSON.parse(JSON.stringify(boundBeats));contradictory.channelStandards.rehooks.reverse();
  assert.throws(()=>bindDirectorStructure({root:tempRoot,episode,beatsDoc:contradictory,profile:sourceProfile}),/re-hook anchors contradict/,"contradictory authored re-hook metadata fails closed");
  const loopConflict=JSON.parse(JSON.stringify(boundBeats));loopConflict.channelStandards.openLoops[0].payoff="a different payoff";
  assert.throws(()=>bindDirectorStructure({root:tempRoot,episode,beatsDoc:loopConflict,profile:sourceProfile}),/open-loop anchors contradict/,"contradictory authored open-loop anchor fails closed");
  const jobStructureEpisode="EP778",jobStructureDir=path.join(tempRoot,"production","jobs","structure-fixture");
  copy(directorStructureFile,"production/jobs/structure-fixture/structure.json");
  put("production/reservations/EP778/reservation.json",{jobId:"structure-fixture"});
  put("production/jobs/structure-fixture/job.json",{jobId:"structure-fixture",episode:jobStructureEpisode,inputs:{structure:"structure.json"}});
  put(`scripts/${jobStructureEpisode}/script.md`,fs.readFileSync(scriptFile,"utf8"));
  put("build/intelligence/channel_profile.json",{...sourceProfile,research:{claimsFile:`${researchRel}/claims.json`,sourcesFile:`${researchRel}/sources.json`}});
  assert.equal(scriptAuthoringPaths({root:tempRoot,episode:jobStructureEpisode}).inputs.includes("production/jobs/structure-fixture/structure.json"),true,"job-level director structure joins S06 identity inputs");
  assert.equal(bindDirectorStructure({root:tempRoot,episode:jobStructureEpisode,beatsDoc:boundBeats}).declarationPath,"production/jobs/structure-fixture/structure.json","job-level director structure binds when profile has no declaration");
  put("build/intelligence/channel_profile.json",sourceProfile);
  assert.equal(scriptAuthoringIdentityStatus({root:tempRoot,episode}).current,true,"fixture manifest binds the copied script, transcript, profile, channel research, standards, and authored files");
  put("build/config/llm_routing.json",{ceilings:{productionCeiling:"cheap"}});
  const routeCalls=[],policy={costPolicy:"build/config/llm_routing.json",reasoning:{tier:"cheap",codexModel:"fixture-luna",allowHeavyEscalation:false}},
    jobDir=path.join(tempRoot,"production","jobs","fixture-s06-job"),job={episode,jobId:"fixture-s06-job"},
    routeStage={id:"S06",persistentSupervisor:{workflow:[
      {id:"author-evidence-queries",kind:"deterministic-producer",packageScript:"fixture:queries",args:[]},
      {id:"research-evidence",kind:"deterministic-producer",packageScript:"research:evidence",args:["--input",`research/${episode}/evidence_queries.json`]},
      {id:"research-live-evidence",kind:"deterministic-producer",packageScript:"fixture:live-research",args:[]},
      {id:"merge-verify-research-evidence",kind:"deterministic-validator",packageScript:"research:evidence:merge",args:["--input",`research/${episode}/candidate_ledger_delta.json`]},
      {id:"author-script-evidence",kind:"deterministic-producer",packageScript:"fixture:author",args:[]},
      {id:"bind-script-authoring-identity",kind:"deterministic-producer",packageScript:"script:bind",args:[episode]},
      {id:"validate-script-evidence",kind:"deterministic-validator",packageScript:"script:validate",args:[episode]},
    ]}},
    routeSupervisor=new AutopilotSupervisor({root:tempRoot,executor:{runPackage:call=>{routeCalls.push(call.script);if(call.script==="script:bind")writeScriptAuthoringManifest({root:tempRoot,episode});return{ok:true};}},reasoningAdapter:{run:()=>{throw new Error("fixture path should not dispatch a worker")}}});
  fs.mkdirSync(jobDir,{recursive:true});
  const currentRoute=routeSupervisor.executeWorkflow(routeStage,job,jobDir,policy);
  assert.equal(currentRoute.validationOnly,true,"current hash-bound S06 artifacts take validation-only path");
  assert.deepEqual(routeCalls,["script:validate"],"matching authoring evidence skips query and authoring work");
  routeCalls.length=0;
  const queryPlanFile=path.join(tempRoot,"research",episode,"evidence_queries.json"),queryPlan=JSON.parse(fs.readFileSync(queryPlanFile,"utf8"));
  queryPlan.fixtureInputRevision=1;fs.writeFileSync(queryPlanFile,JSON.stringify(queryPlan));
  const staleRoute=routeSupervisor.executeWorkflow(routeStage,job,jobDir,policy);
  assert.equal(staleRoute.ok,true,"changed S06 query input runs the declared authoring workflow");
  assert.deepEqual(routeCalls,["fixture:queries","research:evidence","fixture:live-research","research:evidence:merge","fixture:author","script:bind","script:validate"],"stale S06 inputs dispatch query planning, bounded live research, deterministic merge, authoring and validation in order");
  routeCalls.length=0;
  const retryPlan=JSON.parse(fs.readFileSync(queryPlanFile,"utf8"));retryPlan.fixtureInputRevision=2;fs.writeFileSync(queryPlanFile,JSON.stringify(retryPlan));
  const inputRetryJob={...job,state:{inputChangeRetryPending:{stage:"S06"},inputChangeRetry:{from:"a".repeat(64),to:"b".repeat(64),at:"2026-09-25T00:00:00.000Z"},inputChangeRetryCounts:{S06:1}}},
    inputRetry=routeSupervisor.executeWorkflow(routeStage,inputRetryJob,jobDir,policy);
  assert.equal(inputRetry.ok,true,"S06 input-change retry authors against the changed query input");
  assert.deepEqual(routeCalls,["fixture:queries","research:evidence","fixture:live-research","research:evidence:merge","fixture:author","script:bind","script:validate"],"input-change retry invalidates and reruns the completed S06 workflow generation");
  writeScriptAuthoringManifest({root:tempRoot,episode});
  const result=validateScriptPackage({root:tempRoot,episode,locale:"en-GB"});
  assert.equal(result.classification,"unresolved-evidence","open factual claims stop S06 with a typed, bounded failure");
  assert(result.standardsAudit,"synthetic channel standards are evaluated for the Video 1 copy");
  assert.equal(result.authoringIdentity.current,true,"validated fixture still matches its authoring identity");
  const packageExampleRoot=path.join(tempRoot,"s06-package-example"),packageExampleEpisode="EP777",
    packageExampleDir=path.resolve("build/fixtures/s06_package_example"),
    putPackageExample=(relative,value)=>{const file=path.join(packageExampleRoot,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,typeof value==="string"?value:JSON.stringify(value,null,2));return file;},
    copyPackageExample=(name,target)=>{const file=path.join(packageExampleRoot,target);fs.mkdirSync(path.dirname(file),{recursive:true});fs.copyFileSync(path.join(packageExampleDir,name),file);return file;},
    packageExampleBeats=JSON.parse(fs.readFileSync(path.join(packageExampleDir,"beats.json"),"utf8")),
    packageExampleScript=`# Package shape example\n\n${packageExampleBeats.beats.map(beat=>`## ${beat.sectionTitle}\n\n${beat.narration}`).join("\n\n")}\n`;
  putPackageExample(`scripts/${packageExampleEpisode}/script.md`,packageExampleScript);
  putPackageExample(`scripts/${packageExampleEpisode}/narration.txt`,packageExampleBeats.beats.map(beat=>beat.narration).join("\n\n")+"\n");
  for(const name of ["beats.json","sources.json","pronunciations.json"])copyPackageExample(name,`scripts/${packageExampleEpisode}/${name}`);
  putPackageExample(`metadata/${packageExampleEpisode}/youtube.md`,"# Package shape example\n\nA synthetic fixture for the script package contract.\n");
  putPackageExample("build/intelligence/channel_profile.json",{});
  putPackageExample(`videos/${packageExampleEpisode}/build/transcript/audio.json`,{schemaVersion:1,episode:packageExampleEpisode,segments:[]});
  putPackageExample(`research/${packageExampleEpisode}/evidence_queries.json`,{schemaVersion:1,episode:packageExampleEpisode,items:[]});
  putPackageExample(`research/${packageExampleEpisode}/evidence_research.json`,{schemaVersion:1,episode:packageExampleEpisode,results:[]});
  writeScriptAuthoringManifest({root:packageExampleRoot,episode:packageExampleEpisode});
  const exampleResult=validateScriptPackage({root:packageExampleRoot,episode:packageExampleEpisode});
  assert.equal(exampleResult.ok,true,`the committed three-beat package example validates in a synthetic fixture: ${exampleResult.errors.join("; ")}`);
  const missingKeyBeats=JSON.parse(JSON.stringify(packageExampleBeats));delete missingKeyBeats.beats[1].visualIntent;
  putPackageExample(`scripts/${packageExampleEpisode}/beats.json`,missingKeyBeats);
  writeScriptAuthoringManifest({root:packageExampleRoot,episode:packageExampleEpisode});
  const missingKeyResult=validateScriptPackage({root:packageExampleRoot,episode:packageExampleEpisode});
  assert.equal(missingKeyResult.classification,"invalid-script-package","missing required beat fields receive a classified package failure");
  assert.match(missingKeyResult.errors.join("\n"),/beats\.json beats\[1\] requires non-empty string visualIntent/,"missing required beat fields name the exact path and key");
  const legacyIdBeats=JSON.parse(JSON.stringify(packageExampleBeats)),legacyId=legacyIdBeats.beats[0].id;
  delete legacyIdBeats.beats[0].id;legacyIdBeats.beats[0].beatId=legacyId;
  putPackageExample(`scripts/${packageExampleEpisode}/beats.json`,legacyIdBeats);
  writeScriptAuthoringManifest({root:packageExampleRoot,episode:packageExampleEpisode});
  const legacyIdResult=validateScriptPackage({root:packageExampleRoot,episode:packageExampleEpisode}),legacyIdErrors=legacyIdResult.errors.join("\n");
  assert.equal(legacyIdResult.classification,"invalid-script-package","a beatId-only row receives a classified package failure");
  assert.match(legacyIdErrors,/beats\.json beats\[0\] requires a non-empty string "id"; found "beatId" \(use "id"\)/,"a beatId-only row clearly explains the required id key");
  assert.doesNotMatch(legacyIdErrors,/TypeError|Cannot read properties/,"a missing beat id never reaches the narration-line TypeError path");
  const standardSummary=Object.fromEntries(Object.entries(result.standardsAudit.metrics||{}).map(([name,row])=>[name,row.status]));
  console.log(JSON.stringify({
    fixture:{episode,source:"Titanic Works Video 1 copied to temp",spokenParagraphs:rows.length,verifiedClaimsAvailable:verified.length,claimsBound:claims.length,sourceRecordsBound:sources.length,unmatchedFactualSentences:unmatched.length,queryPlanOnly:queries.length,manifestInputs:Object.keys(manifest.inputs).length,manifestOutputs:Object.keys(manifest.outputs).length},
    package:{ok:result.ok,errors:result.errors.slice(0,18),additionalErrorCount:Math.max(0,result.errors.length-18)},
    channelStandards:{status:result.standardsAudit.status,metrics:standardSummary,findings:result.standardsAudit.findings.map(row=>row.message),warnings:result.standardsAudit.warnings},
  },null,2));
}finally{
  const resolved=path.resolve(tempRoot),base=path.resolve(os.tmpdir())+path.sep;
  if(!resolved.startsWith(base))throw new Error(`refusing to remove fixture outside temp root: ${resolved}`);
  fs.rmSync(resolved,{recursive:true,force:true});
}
{
  // stage_runner substitutes EP### only in --evidence paths; a literal EP### in the command part became the episode
  // argument and S06 binding failed with "episode must match EP###" (Video 1, 2026-09-26). The workflow appends it.
  const scripts=JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)),"..","..","package.json"),"utf8")).scripts;
  const literal=Object.entries(scripts).filter(([,command])=>/EP###/.test(String(command).split(" -- ").slice(1).join(" -- "))).map(([name])=>name);
  assert.deepEqual(literal,[],"no package script passes a literal EP### into its command");
}
console.log("test_s06_authoring: PASS (Video 1 copied to temp, synthetic channel, bound manifest, no external sourcing)");
