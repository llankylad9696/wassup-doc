#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {AutopilotSupervisor} from "./lib/autopilot_supervisor.mjs";
import {validateScriptPackage, writeScriptAuthoringManifest, scriptAuthoringIdentityStatus} from "./validate_script_package.mjs";

  const sourceChannel=path.resolve(process.cwd(),"..","channels","titanic-works"),
  sourceResearch=path.join(sourceChannel,"research","channels","engineering-megaprojects"),
  sourceVideo1=path.join(sourceResearch,"video1"),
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
  assert(fs.existsSync(sourceChannel),`Video 1 source channel missing at ${sourceChannel}`);
  const scriptFile=copy(path.join(sourceChannel,"scripts",sourceEpisode,"script.md"),`scripts/${episode}/script.md`);
  copy(path.join(sourceVideo1,"script","final_v7_engine.md"),`${researchRel}/script/final_v7_engine.md`);
  const transcriptFile=copy(path.join(sourceChannel,"videos",sourceEpisode,"build","transcript","audio.json"),`videos/${episode}/build/transcript/audio.json`);
  copy(path.join(sourceVideo1,"claims.json"),`${researchRel}/claims.json`);
  copy(path.join(sourceVideo1,"sources.json"),`${researchRel}/sources.json`);
  const standardsFile=copy(path.join(sourceResearch,"channel_standards.json"),"research/channels/engineering-megaprojects/channel_standards.json");
  const sourceProfile=JSON.parse(fs.readFileSync(path.join(sourceChannel,"build","intelligence","channel_profile.json"),"utf8"));
  sourceProfile.channel_id="s06-video1-fixture";
  sourceProfile.channel_name="S06 Video 1 fixture";
  sourceProfile.channel_standards_file=path.relative(tempRoot,standardsFile).replaceAll("\\","/");
  sourceProfile.research={claimsFile:`${researchRel}/claims.json`,sourcesFile:`${researchRel}/sources.json`};
  put("build/intelligence/channel_profile.json",sourceProfile);
  copy(path.join(process.cwd(),"build","config","domain_strategies.json"),"build/config/domain_strategies.json");
  copy(path.join(process.cwd(),"build","tools","lib","domain_strategy.mjs"),"build/tools/lib/domain_strategy.mjs");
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
  const emptyEpisode=`EP${"7".repeat(2)}6`;
  put(`research/${emptyEpisode}/evidence_queries.json`,{schemaVersion:1,episode:emptyEpisode,items:[]});
  const emptyResearchRun=spawnSync(process.execPath,[researcherFile,"--input",`research/${emptyEpisode}/evidence_queries.json`],{cwd:tempRoot,encoding:"utf8",timeout:30000,windowsHide:true});
  assert.equal(emptyResearchRun.status,0,`empty S06 query-plan fixture: ${emptyResearchRun.stderr||emptyResearchRun.stdout}`);
  assert.equal(JSON.parse(fs.readFileSync(path.join(tempRoot,"research",emptyEpisode,"evidence_research.json"),"utf8")).requiresLiveWebResearch,false,"no unmatched factual query does not require network research");
  put(`scripts/${episode}/narration.txt`,rows.map(row=>row.narration).join("\n\n")+"\n");
  put(`scripts/${episode}/beats.json`,{schemaVersion:1,episode,beats:beatRows,channelStandards:{hook:{physicalContradictionPhrase:"The concrete still holds",stakePhrase:"the lake that drives its power has retreated",promisePhrase:"Hoover Dam and water"},promisePhrase:"Hoover Dam and water",firstMechanismPayoffBeatId:beatRows[mechanismIndex]?.id,openLoops,rehooks,ending:{nextEpisodeTeaseBeatId:beatRows.at(-1)?.id}}});
  put(`scripts/${episode}/sources.json`,{schemaVersion:1,episode,sources,claims,claimBindings,unmatchedFactualSentences:unmatched});
  put(`scripts/${episode}/pronunciations.json`,{schemaVersion:1,locale:"en-GB",entries:[{term:"Hoover Dam",pronunciation:"HOO-ver dam",locale:"en-GB"},{term:"Hualapai",pronunciation:"wah-lah-pie",locale:"en-GB"},{term:"Atchafalaya",pronunciation:"uh-CHAFF-uh-LIE-uh",locale:"en-GB"},{term:"NASA",pronunciation:"NASS-uh",locale:"en-GB"},{term:"USGS",pronunciation:"U S G S",locale:"en-GB"}]});
  const title=(scriptText.match(/^#\s+(.+)$/m)||[])[1]||"How America Built Hoover Dam";
  put(`metadata/${episode}/youtube.md`,`# ${title}\n\nA sourced history of Hoover Dam, Lake Mead, and the Colorado River.\n`);
  const manifest=writeScriptAuthoringManifest({root:tempRoot,episode});
  assert.equal(scriptAuthoringIdentityStatus({root:tempRoot,episode}).current,true,"fixture manifest binds the copied script, transcript, profile, channel research, standards, and authored files");
  put("build/config/llm_routing.json",{ceilings:{productionCeiling:"cheap"}});
  const routeCalls=[],policy={costPolicy:"build/config/llm_routing.json",reasoning:{tier:"cheap",codexModel:"fixture-luna",allowHeavyEscalation:false}},
    jobDir=path.join(tempRoot,"production","jobs","fixture-s06-job"),job={episode,jobId:"fixture-s06-job"},
    routeStage={id:"S06",persistentSupervisor:{workflow:[
      {id:"author-evidence-queries",kind:"deterministic-producer",packageScript:"fixture:queries",args:[]},
      {id:"research-evidence",kind:"deterministic-producer",packageScript:"research:evidence",args:["--input",`research/${episode}/evidence_queries.json`]},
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
  assert.deepEqual(routeCalls,["fixture:queries","research:evidence","fixture:author","script:bind","script:validate"],"stale S06 inputs dispatch every declared authoring and validation step");
  routeCalls.length=0;
  const retryPlan=JSON.parse(fs.readFileSync(queryPlanFile,"utf8"));retryPlan.fixtureInputRevision=2;fs.writeFileSync(queryPlanFile,JSON.stringify(retryPlan));
  const inputRetryJob={...job,state:{inputChangeRetryPending:{stage:"S06"},inputChangeRetry:{from:"a".repeat(64),to:"b".repeat(64),at:"2026-09-25T00:00:00.000Z"},inputChangeRetryCounts:{S06:1}}},
    inputRetry=routeSupervisor.executeWorkflow(routeStage,inputRetryJob,jobDir,policy);
  assert.equal(inputRetry.ok,true,"S06 input-change retry authors against the changed query input");
  assert.deepEqual(routeCalls,["fixture:queries","research:evidence","fixture:author","script:bind","script:validate"],"input-change retry invalidates and reruns the completed S06 workflow generation");
  writeScriptAuthoringManifest({root:tempRoot,episode});
  const result=validateScriptPackage({root:tempRoot,episode,locale:"en-GB"});
  assert(result.standardsAudit,"synthetic channel standards are evaluated for the Video 1 copy");
  assert.equal(result.authoringIdentity.current,true,"validated fixture still matches its authoring identity");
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
console.log("test_s06_authoring: PASS (Video 1 copied to temp, synthetic channel, bound manifest, no external sourcing)");
