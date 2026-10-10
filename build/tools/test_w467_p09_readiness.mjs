import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {inspectP09AudioQualification,inspectP12PackagingSources,collectPReadiness,splitPReadinessBlockingRows} from "./lib/p_readiness.mjs";
import {writePArtifact} from "./lib/p_stage_runtime.mjs";
import {loadAudioSourceClassRegistry,classifyAudioSource} from "./lib/audio_source_classes.mjs";
import {GEMINI_P_AUDIO_RESPONSE_SCHEMAS} from "./lib/gemini_p_audio_audition.mjs";
const digest=x=>crypto.createHash("sha256").update(x).digest("hex");
for(const role of ["OBSERVER","REVIEWER"]){const answers=GEMINI_P_AUDIO_RESPONSE_SCHEMAS[role].properties.answers;assert.equal(answers.type,"object");assert.equal(answers.additionalProperties,false);}
const episode="EP900",jobId="w467-offline",runId=`run-v1-${"a".repeat(64)}`;
async function scratch(fn){const base=path.resolve(".tmp");fs.mkdirSync(base,{recursive:true});const root=fs.mkdtempSync(path.join(base,"w467-ready-"));const write=(rel,value)=>{const full=path.join(root,rel);fs.mkdirSync(path.dirname(full),{recursive:true});fs.writeFileSync(full,Buffer.isBuffer(value)||typeof value==="string"?value:JSON.stringify(value));};try{return await fn({root,write});}finally{const scan=p=>{if(fs.lstatSync(p).isSymbolicLink())throw Error("unsafe link cleanup");if(fs.statSync(p).isDirectory())for(const c of fs.readdirSync(p))scan(path.join(p,c));};assert(fs.realpathSync(root).startsWith(base+path.sep));scan(root);fs.rmSync(root,{recursive:true});}}

test("P09 qualification is required for audible candidates and an ahead UNKNOWN before sourcing",()=>scratch(({root})=>{
  const unknown=inspectP09AudioQualification({root,episode,jobId});assert.equal(unknown.status,"UNKNOWN");assert.equal(unknown.required,true);
  assert.deepEqual(splitPReadinessBlockingRows([unknown],"P02"),{blockingIds:[],aheadBlockingIds:[unknown.id]});
  assert.deepEqual(splitPReadinessBlockingRows([unknown],"P09"),{blockingIds:[unknown.id],aheadBlockingIds:[]});
  assert.equal(inspectP09AudioQualification({root,audibleCandidates:true}).status,"FAIL");
  assert.equal(inspectP09AudioQualification({root,audibleCandidates:false}).status,"NOT_APPLICABLE");
}));

test("P06 actual artifact writer hashes are read only after publication, and tampering fails closed",()=>scratch(async({root,write})=>{
  const base=`build/runtime/pipeline/${episode}`,context={root,episode,jobId,runId,stageId:"P06",stageRunId:"offline-p06",runConfig:{inputHashes:{}},paths:{receipts:path.join(root,base,"receipts")}};
  const h="a".repeat(64),uri="https://fixture.invalid/audio";
  const nullable=["mimeType","codec","bytes","width","height","frameRate","colorSpace","audioChannels"];
  const candidate={schemaVersion:"2.0.0",candidateId:"fixture-audio",providerId:"owned-library",providerItemId:"fixture-item",mediaType:"audio",sourceUrl:uri,directUrl:uri,thumbnailUrl:null,rights:{status:"KNOWN",license:"owned",statement:"Offline fixture",evidenceUri:uri},technical:{mimeType:null,codec:null,bytes:null,width:null,height:null,durationMs:1000,frameRate:null,colorSpace:null,audioChannels:null},relevance:{queryTerms:[],matchedTerms:[],coverage:null,score:null,warning:false},contentHash:h,requestHash:h,fieldStates:{mediaType:"VALUE",sourceUrl:"VALUE",directUrl:"VALUE",thumbnailUrl:"ABSENT",rights:"VALUE",durationMs:"VALUE",contentHash:"VALUE",...Object.fromEntries(nullable.map(k=>[k,"UNKNOWN"]))},provenance:{contractHash:h,requestHash:h,rawRecordHash:h,queryVariantId:"fixture-query",retrievedAt:new Date().toISOString()},transferRecipe:{providerId:"owned-library",providerItemId:"fixture-item",recordUri:uri,adapterHash:h,contractHash:h,sourceKind:"audio",renditionPolicy:"provider-default",providerMetadata:{}}};
  const output=await writePArtifact({context,role:"candidates",relativePath:`${base}/offline/candidates.json`,payload:{schemaVersion:"PipelineArtifactSetV1",episodeId:episode,runId,kind:"candidates",items:[candidate]},schema:"PipelineArtifactSetV1"});
  assert.match(output.manifestHash,/^sha256:[a-f0-9]{64}$/);
  write(`${base}/current.json`,{schemaVersion:"PipelinePointerV1",episodeId:episode,jobId,runId});
  assert.equal(inspectP09AudioQualification({root,episode,jobId}).status,"UNKNOWN","no unpublished artifact implies a completed stage");
  const {manifest,...plain}=output;
  // Offline reader envelope; the artifact bytes/manifest come from the real writer.
  write(`${base}/receipts/P06.json`,{schemaVersion:"PipelineStageReceiptV1",episodeId:episode,jobId,runId,stageId:"P06",stageRunId:"offline-p06",producerVersion:"test",inputHashes:{},dependencies:[],outputs:[plain],workUnits:[],gate:{id:"p06-gate-v1",version:"1",status:"PASS",validationHash:`sha256:${h}`},completedAt:new Date().toISOString()});
  assert.equal(inspectP09AudioQualification({root,episode,jobId}).status,"FAIL");
  fs.appendFileSync(path.join(root,output.manifestPath)," ");
  assert.equal(inspectP09AudioQualification({root,episode,jobId}).status,"UNKNOWN","stale receipt cannot establish applicability or PASS");
}));

test("packaging inspector checks measured source bytes, missing inputs, and distinct videos",()=>scratch(({root,write})=>{
  const relative="research/channels/engineering-megaprojects/packaging_patterns.json",doc=JSON.parse(fs.readFileSync(relative));
  for(const ref of doc.researchEvidence.sourceFiles){const b=fs.readFileSync(ref.path);write(ref.path,b);ref.sha256=digest(b);}
  write(relative,doc);const args={root,profile:{niche_id:"engineering-megaprojects"}};
  assert.equal(inspectP12PackagingSources(args).status,"PASS");
  fs.appendFileSync(path.join(root,doc.researchEvidence.sourceFiles[0].path),"changed");assert.equal(inspectP12PackagingSources(args).code,"PACKAGING_SOURCE_STALE");
  write(doc.researchEvidence.sourceFiles[0].path,fs.readFileSync(doc.researchEvidence.sourceFiles[0].path));
  doc.patterns[2].sourceVideos=doc.patterns[0].sourceVideos;write(relative,doc);assert.equal(inspectP12PackagingSources(args).status,"UNKNOWN");
  fs.unlinkSync(path.join(root,relative));assert.equal(inspectP12PackagingSources(args).status,"UNKNOWN");
}));

test("unavailable essential validation remains required and runtime proof remains pending",()=>scratch(({root,write})=>{
  // Reproduce W465: treatments exist, but the profile/snapshot cannot validate.
  // The old collector incorrectly marked every existing treatment optional.
  write("build/config/treatment_registry.json",fs.readFileSync("build/config/treatment_registry.json"));
  const jobDir=`production/jobs/${jobId}`;write(`${jobDir}/job.json`,{jobId,episode,pipelineId:"p00-p13-v1",state:{status:"claimed"}});write("production/EXECUTION_MAP.json",{});
  const frontier=id=>({pipeline:true,boundary:{id},recovery:{firstRequired:{id},runId,states:Array.from({length:14},(_,i)=>({id:`P${String(i).padStart(2,"0")}`,state:i<Number(id.slice(1))?"COMPLETED_VALID":"NOT_STARTED"}))}});
  const report=collectPReadiness({root,episode,jobDir},{resolveBoundary:()=>frontier("P02")});
  const essential=report.rows.find(r=>r.id==="treatment:essential");assert.equal(essential.required,true);assert.equal(essential.status,"UNKNOWN");assert(report.summary.aheadBlockingIds.includes(essential.id));
  assert(report.rows.some(r=>r.id==="route.audio:p09-qualification"));assert(report.rows.some(r=>r.id==="research.packaging:p12"));assert(report.runtimeProofPending.includes("runtime.gpu-render"));
  const closed=collectPReadiness({root,episode,jobDir},{resolveBoundary:()=>frontier("P13")});assert.equal(closed.rows.find(r=>r.id==="research.packaging:p12").status,"NOT_APPLICABLE");assert.equal(closed.rows.find(r=>r.id==="route.audio:p09-qualification").status,"NOT_APPLICABLE");
}));

test("music remains AI33 only with exact decision authority and existing episode ceiling",()=>{
  const {registry}=loadAudioSourceClassRegistry(),bed=registry.classes.find(c=>c.id==="suno-ai33-ambience");
  const row=fs.readFileSync("plan/ONE_SHOT_BUILD/DECISIONS.md","utf8").split(/\r?\n/).find(l=>l.startsWith("| W451 follow-ups (user statement) |"));
  assert.equal(bed.useAuthority.statement,row);assert.equal(bed.useAuthority.statementSha256,digest(row));assert.equal(bed.cost.budget.maxPerEpisode,60000);assert.equal(bed.useStatus,"APPROVED_USE");
  for(const cls of registry.classes){const result=classifyAudioSource({registry,audioPolicy:{sourceClasses:registry.classes.map(c=>c.id)},providerId:cls.providerIds[0],kind:"music",license:"cc0"});assert.equal(result.ok,cls.id===bed.id);}
});
