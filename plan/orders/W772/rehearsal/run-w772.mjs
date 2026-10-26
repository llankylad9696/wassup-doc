import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createContainedCopy,runOfflineRehearsal,runStageInProcess} from '../../../../plan/tools/offline_p00_p13_rehearsal.mjs';
import {collectPReadiness} from '../../../../build/tools/lib/p_readiness.mjs';
import {computeValidationScorecard} from '../../../../build/tools/lib/validation_scorecard.mjs';
import {loadExecutionMap} from '../../../../build/tools/execution_map.mjs';
import {resolvePipelineBoundary} from '../../../../build/tools/lib/p_pipeline_supervisor.mjs';
import {redactSecretText} from '../../../../build/tools/lib/secret_redaction.mjs';
const engine=process.cwd(),channel='C:/Users/munya/Desktop/TQP hyper/channels/titanic-works';
const out=path.join(engine,'plan/orders/W772/rehearsal'),scratch=path.join(out,'scratch'),episode='EP001',job='production/jobs/authoring-ep001';
fs.mkdirSync(out,{recursive:true});
const exact=new Set([
 'build/channel_project.json','build/production_mode.json','build/episode_cursor.json','build/gate_manifest.json','build/approved_designed_assets.json',
 'build/runtime/pipeline/EP001/current.json','build/runtime/pipeline/EP001/reuse_audit.jsonl','build/runtime/pipeline/EP001/reuse_ledger.jsonl',
 'production/EXECUTION_MAP.json','production/SUPERVISOR_POLICY.json','production/jobs/authoring-ep001/job.json','production/jobs/authoring-ep001/script.md','production/jobs/authoring-ep001/narration.mp3','production/reservations/EP001/reservation.json',
 'research/channels/engineering-megaprojects/channel_standards.json','research/channels/engineering-megaprojects/benchmark/benchmark.json'
 ,'build/intelligence/channel_profile.json','research/channels/engineering-megaprojects/packaging_patterns.json'
]);
const dirs=new Set(['build','build/config','build/schemas','build/runtime','build/runtime/pipeline','build/runtime/pipeline/EP001','build/runtime/pipeline/EP001/receipts','build/runtime/pipeline/EP001/runs','build/runtime/stage_wallclock_reviews','build/runtime/stage_wallclock_reviews/EP001','production','production/jobs','production/jobs/authoring-ep001','production/reservations','production/reservations/EP001','research','research/channels','research/channels/engineering-megaprojects','research/channels/engineering-megaprojects/benchmark']);
const prefixes=['build/config/','build/schemas/','build/qualification/','research/channels/engineering-megaprojects/'];
const textExt=/\.(json|jsonl|md|txt|mjs|cjs|js|ts|yaml|yml|csv|xml|html|css|svg|toml|sh|cmd|ps1|py)$/i;
const receipts=[];
for(let n=0;n<=4;n++){
 const id=`P${String(n).padStart(2,'0')}`,file=path.join(channel,'build/runtime/pipeline/EP001/receipts',`${id}.json`);
 if(!fs.existsSync(file))continue;
 const receipt=JSON.parse(fs.readFileSync(file,'utf8'));receipts.push(receipt);
 exact.add(`build/runtime/pipeline/EP001/receipts/${id}.json`);
 const run=receipt.runId,stageRun=receipt.stageRunId;
 for(const p of [`build/runtime/pipeline/EP001/runs/${run}/run_config.json`,`build/runtime/pipeline/EP001/runs/${run}/stages/${id}/attempts/${stageRun}/result.json`,`build/runtime/stage_wallclock_reviews/EP001/${id}/${stageRun}.json`])exact.add(p);
 for(const output of receipt.outputs||[])for(const p of [output.path,output.manifestPath])if(typeof p==='string'&&textExt.test(p))exact.add(p);
}
const neededParents=new Set();for(const p of exact){const parts=p.split('/');for(let i=1;i<parts.length;i++)neededParents.add(parts.slice(0,i).join('/'));}
for(const p of neededParents)dirs.add(p);
const snapshot=createContainedCopy({sourceRoot:channel,scratchRoot:path.join(scratch,'source'),engineRoot:engine,withCodexCli:false,shouldCopy:(relative,isDir)=>{
 const rel=relative.replaceAll('\\','/');
 if(isDir)return dirs.has(rel)||prefixes.some(p=>p.startsWith(rel+'/')||rel.startsWith(p));
  return exact.has(rel)||(prefixes.some(p=>rel.startsWith(p))&&textExt.test(rel));
}});
const root=snapshot.copyRoot;
const copyEngineTree=(relative,{skip=()=>false}={})=>{
 const source=path.join(engine,...relative.split('/')),dest=path.join(root,...relative.split('/'));
 fs.cpSync(source,dest,{recursive:true,force:true,dereference:false,filter:entry=>{
  const stat=fs.lstatSync(entry);if(stat.isSymbolicLink())return false;
  const rel=path.relative(source,entry).replaceAll('\\','/');
  if(!rel)return true;
  if(stat.isDirectory())return true;
  return !skip(rel)&&textExt.test(rel);
 }});
};
copyEngineTree('build/tools');
copyEngineTree('build/treatments');
copyEngineTree('build/schemas');
copyEngineTree('build/config',{skip:rel=>['channel_profiles.json','channel_project.json'].includes(rel)});
for(const rel of ['build/gate_manifest.json','production/EXECUTION_MAP.json','production/AUTHORING_MAP.json','production/SUPERVISOR_POLICY.json','hyperframes.lock.json','package-lock.json']){
 const source=path.join(engine,...rel.split('/')),dest=path.join(root,...rel.split('/'));
 fs.mkdirSync(path.dirname(dest),{recursive:true});fs.copyFileSync(source,dest);
}
const gate=JSON.parse(fs.readFileSync(path.join(engine,'build/gate_manifest.json'),'utf8'));
for(const rel of Object.keys(gate.files||{})){
 if(['build/config/channel_profiles.json','build/channel_project.json'].includes(rel))continue;
 const source=path.join(engine,...rel.split('/')),dest=path.join(root,...rel.split('/'));
 if(!fs.existsSync(source)||!fs.lstatSync(source).isFile())continue;
 fs.mkdirSync(path.dirname(dest),{recursive:true});fs.copyFileSync(source,dest);
}
const channelModules=fs.realpathSync(path.join(channel,'node_modules'));
for(const name of ['hyperframes','sharp','ffmpeg-static','ffprobe-static']){
 const source=path.join(channelModules,name,'package.json'),dest=path.join(root,'node_modules',name,'package.json');
 if(fs.existsSync(source)){fs.mkdirSync(path.dirname(dest),{recursive:true});fs.copyFileSync(source,dest);}
}
const responsesFile=path.join(out,'responses.synthetic.json');
fs.writeFileSync(responsesFile,JSON.stringify({schemaVersion:'OfflineRehearsalResponsesV1',label:'SYNTHETIC',episode,responses:{}},null,2)+'\n');
const gitDir=execFileSync('git',['rev-parse','--absolute-git-dir'],{cwd:engine,encoding:'utf8'}).trim();
const oldGitDir=process.env.GIT_DIR,oldWorkTree=process.env.GIT_WORK_TREE;
const restore=()=>{if(oldGitDir===undefined)delete process.env.GIT_DIR;else process.env.GIT_DIR=oldGitDir;if(oldWorkTree===undefined)delete process.env.GIT_WORK_TREE;else process.env.GIT_WORK_TREE=oldWorkTree;};
process.env.GIT_DIR=gitDir;
const logs=[];
try {
 const rehearsal=await runOfflineRehearsal({sourceRoot:snapshot.copyRoot,episode,jobPath:job,responsesFile,scratchRoot:path.join(scratch,'offline'),withCodexCli:false,runStage:async args=>{
  const start=process.hrtime.bigint();process.env.GIT_WORK_TREE=args.copyRoot;
  let result;try{result=await runStageInProcess(args);}catch(error){result={status:'FAILED',error:{code:error.code||'ERROR',message:String(error.message||error)}};}
  const wallClockMs=Number(process.hrtime.bigint()-start)/1e6;
  const row={stageId:args.stageId,status:result?.status||'FAILED',wallClockMs,receiptPath:result?.receiptPath||null,error:result?.error?{code:result.error.code||null,message:redactSecretText(String(result.error.message||'')).slice(0,1200)}:null};
  logs.push(row);fs.writeFileSync(path.join(out,`stage-${args.stageId}.json`),JSON.stringify(row,null,2)+'\n');return result;
 }});
 fs.writeFileSync(path.join(out,'offline-report.json'),JSON.stringify(rehearsal,null,2)+'\n');
 process.env.GIT_WORK_TREE=root;
 const map=loadExecutionMap(engine),currentJob=JSON.parse(fs.readFileSync(path.join(root,job,'job.json'),'utf8'));
 const base=resolvePipelineBoundary({root,episode,job:currentJob,map});
 const scorecard=computeValidationScorecard({root,episode,passId:'W772-draft'});
 fs.writeFileSync(path.join(out,'scorecard.json'),JSON.stringify(scorecard,null,2)+'\n');
 const readiness=[];
 for(let n=4;n<=13;n++){
  const id=`P${String(n).padStart(2,'0')}`,stage=map.stages.find(x=>x.id===id),frontier=structuredClone(base);
  if(frontier.recovery?.firstRequired)frontier.recovery.firstRequired={...frontier.recovery.firstRequired,id,state:frontier.recovery.firstRequired.state||'pending'};
  else frontier.recovery.firstRequired={id,state:'pending',errors:[]};
  frontier.boundary={...stage,state:frontier.recovery.firstRequired.state,reason:frontier.recovery.firstRequired.errors?.join('; ')||null};
  const report=collectPReadiness({root,episode,jobDir:job,boundary:frontier},{resolveBoundary:()=>frontier});
  readiness.push({stageId:id,report});fs.writeFileSync(path.join(out,`readiness-${id}.json`),JSON.stringify(report,null,2)+'\n');
 }
 fs.writeFileSync(path.join(out,'readiness-index.json'),JSON.stringify({schemaVersion:'W772ReadinessIndexV1',head:execFileSync('git',['rev-parse','HEAD'],{cwd:engine,encoding:'utf8'}).trim(),snapshot:{sourceRoot:channel,copiedFiles:snapshot.stats.copiedFiles,skippedFiles:snapshot.stats.skippedFiles,skippedDirectories:snapshot.stats.skippedDirectories,sourceReceipts:receipts.map(r=>r.stageId)},offline:{completed:rehearsal.completed,firstFailure:rehearsal.firstFailure,wallClockMs:logs},readiness:readiness.map(({stageId,report})=>({stageId,disposition:report.disposition,ready:report.ready,blockingIds:report.summary.blockingIds}))},null,2)+'\n');
 console.log(JSON.stringify({rehearsalReport:rehearsal.reportPath,completed:rehearsal.completed,firstFailure:rehearsal.firstFailure,attemptLogs:logs,readiness:readiness.map(({stageId,report})=>({stageId,disposition:report.disposition,blockingIds:report.summary.blockingIds}))},null,2));
} finally {restore();}
