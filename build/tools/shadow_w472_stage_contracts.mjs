// Shadow proof, not a hardening test: needs a private channel copy at .tmp/W472-shadow (see plan/orders/W472/W472_contract_reuse_audit.md).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {EventEmitter} from 'node:events';
import http from 'node:http';
import https from 'node:https';
import {syncBuiltinESMExports} from 'node:module';
import {pathToFileURL} from 'node:url';
import {loadBoundP00Context} from './lib/p00_context.mjs';
import {createProductionCodexAdmissionServices} from './lib/p_codex_admission_services.mjs';
import {hashCodexValue} from './lib/codex_admission_catalogue.mjs';
import {P_LUNA_TASKS,validateLunaReceipt} from './lib/p_luna_routes.mjs';
import {createPRouteClients} from './lib/p_route_clients.mjs';
import {produceP01} from './p01_script_evidence.mjs';
import {produceP02} from './p02_narration_alignment.mjs';
import {produceP03} from './p03_requirements.mjs';
import {produceP04} from './p04_discovery.mjs';
import {produceP05} from './p05_checks.mjs';
import {produceP06} from './p06_inventory_gate.mjs';
import {produceP07} from './p07_allocate.mjs';
import {produceP08} from './p08_gap_resolution.mjs';
import {produceP09} from './p09_audio_plan.mjs';
import {produceP10} from './p10_lock_compile.mjs';
import {produceP11} from './p11_render_chapters.mjs';
import {produceP12,produceP13} from './lib/p_delivery_adapters.mjs';
import {writePArtifact,commitPStage,readPArtifact} from './lib/p_stage_runtime.mjs';
import {validatePxx} from './lib/p_stage_gates.mjs';
import {openCheckpointStore} from './lib/checkpoint_store.mjs';

export function shadowContext(root=path.resolve('.tmp/W472-shadow')) {
  assert.ok(root.startsWith(`${process.cwd()}${path.sep}`),'shadow must be inside this worktree');
  const mode=JSON.parse(fs.readFileSync(path.join(root,'build/production_mode.json')));
  const episode=mode.episode;
  const base=path.join(root,'build/runtime/pipeline',episode);
  const pointer=JSON.parse(fs.readFileSync(path.join(base,'current.json')));
  const bound=loadBoundP00Context({root,episode,runId:pointer.runId});
  return {...bound,root,episode,jobId:pointer.jobId,runId:pointer.runId,stageId:'P01',stageRunId:'W472-offline',
    paths:{base,run:path.join(base,'runs',pointer.runId),receipts:path.join(base,'receipts'),attempt:path.join(root,'W472-attempt')},
    checkpointStore:openCheckpointStore({root,runId:pointer.runId}),services:{}};
}

function isolatedShadowContext() {
  const source=shadowContext(),root=fs.mkdtempSync(path.join(source.root,'w472-contract-'));
  const copy=relative=>{
    const from=path.resolve(source.root,relative),to=path.resolve(root,relative);
    assert.ok(from.startsWith(source.root+path.sep)&&to.startsWith(root+path.sep));
    if(!fs.existsSync(from))return;
    fs.cpSync(from,to,{recursive:true,filter:file=>{assert.equal(fs.lstatSync(file).isSymbolicLink(),false,'shadow refuses linked inputs');return true;}});
  };
  for(const relative of ['build/production_mode.json','build/config','build/schemas','build/tools','build/runtime/engine_release_adoption.json','production/jobs','production/reservations'])copy(relative);
  for(const relative of Object.keys(source.inputHashes))if(relative!=='job-input-descriptor')copy(relative);
  for(const row of source.retainedBoundary.artifacts)if(row.availability==='present')copy(row.path);
  const receiptRelative=`build/runtime/pipeline/${source.episode}/receipts/P00.json`;
  copy(receiptRelative);copy(`build/runtime/pipeline/${source.episode}/current.json`);
  const receipt=JSON.parse(fs.readFileSync(path.join(source.root,receiptRelative)));
  for(const row of receipt.outputs){copy(row.path);copy(row.manifestPath);}
  return shadowContext(root);
}

// Only the child CLI boundary is replaced. Production request preparation, routing,
// bounded wire decoding, completion validation, receipt construction and admission run.
export function offlineTransport(context,{respond}={}) {
  const deny=()=>{throw Object.assign(new Error('W472 refuses unstubbed network transport'),{code:'OFFLINE_NETWORK_DISABLED'});};
  globalThis.fetch=deny;http.request=deny;http.get=deny;https.request=deny;https.get=deny;syncBuiltinESMExports();
  const requests=[];
  const launcher={command:'W472-offline-only',args:[],launcherHash:hashCodexValue('W472 offline launcher'),version:'fixture',platform:process.platform,arch:process.arch};
  const spawnImpl=(_command,args,options)=>{
    assert.equal(options.shell,false);
    const child=new EventEmitter();child.stdout=new EventEmitter();child.stderr=new EventEmitter();child.kill=()=>true;
    child.stdin={end(stdin){
      const body=JSON.parse(stdin);requests.push(body);
      const schema=body.responseContract.jsonSchema||body.responseContract.schema||body.responseContract;
      const response=respond?respond(body,schema):chapterResponse(schema);
      const wire=JSON.stringify({payload:JSON.stringify(response)});
      fs.writeFileSync(args[args.indexOf('-o')+1],wire);
      setImmediate(()=>{child.stdout.emit('data',JSON.stringify({type:'item.completed',item:{role:'assistant',content:[{type:'output_text',text:wire}]}})+'\n'+JSON.stringify({type:'turn.completed',model:'gpt-6-luna',session_id:`W472-offline-${requests.length}`})+'\n');child.emit('close',0);});
    }};
    return child;
  };
  const services=createProductionCodexAdmissionServices({context,dependencies:{resolveLauncher:async()=>launcher,spawnImpl}});
  context.services={...context.services,...services,selectCodexAccounts:async()=>[{id:'codex-a',home:path.join(context.root,'W472-offline-home')}],subscriptionBillingEvidence:()=>{
    const body={accountId:'codex-a',source:'W472 offline boundary fixture',observedAt:new Date().toISOString(),incrementalChargeUsd:0};return {...body,recordHash:hashCodexValue(body).slice(7)};
  }};
  return requests;
}
function chapterResponse(schema) {
  const fields=Object.keys(schema.properties.beats.items.properties).filter(key=>key!=='beatId');
  return {chapterId:schema.properties.chapterId.const,beats:schema.properties.beats.items.properties.beatId.enum.map(beatId=>({beatId,...Object.fromEntries(fields.map(key=>[key,{status:'NOT_APPLICABLE',ids:[],reason:'Offline transport response; no added factual context.'}]))}))};
}

export async function runContracts({admissionsOnly=false}={}) {
  const context=isolatedShadowContext();
  const evidence={contextHash:context.contextHash,stages:[],admissions:[]};
  // Exercise every bounded Luna task using the actual P00 context producer's digest.
  // This is admission coverage, not a claim that all stage producers ran.
  for(const [taskName,rule] of Object.entries(P_LUNA_TASKS)) {
    context.stageId=rule.stageId;
    offlineTransport(context,{respond:()=>({ok:true})});
    const response=await createPRouteClients({context}).lunaClient.call(taskName,{systemText:'Offline contract test',userText:JSON.stringify({taskName}),jsonMode:true,responseJsonSchema:{type:'object',additionalProperties:false,required:['ok'],properties:{ok:{type:'boolean'}}},requestedOutputTokens:100});
    assert.equal(response.errorClass,undefined,response.reason);
    assert.equal(validateLunaReceipt(response.routeEvidence,{context,taskName,responseText:response.text}).ok,true);
    assert.equal(response.routeEvidence.outputBudget.boundedResponse.configurationManifestHash,context.contextHash);
    evidence.admissions.push(taskName);
  }
  const requests=offlineTransport(context);
  try {
    if(!admissionsOnly)for(const [stageId,producer] of [['P01',produceP01],['P02',produceP02],['P03',produceP03],['P04',produceP04],['P05',produceP05],['P06',produceP06],['P07',produceP07],['P08',produceP08],['P09',produceP09],['P10',produceP10],['P11',produceP11],['P12',produceP12],['P13',produceP13]]) {
      context.stageId=stageId;
      // Later network transports have not yet been recorded for this shadow.
      // Refuse before an unstubbed call rather than admitting synthetic gate evidence.
      if(Number(stageId.slice(1))>=4)throw Object.assign(new Error(`${stageId} boundary recordings are unavailable; no provider dispatch permitted`),{code:'OFFLINE_BOUNDARY_UNAVAILABLE'});
      const result=await producer(context);
      const outputs=[];
      for(const output of result.outputs)outputs.push({...await writePArtifact({context,...output}),payload:output.payload});
      const gate=await validatePxx[stageId]({context,outputs,phase:'post'});
      assert.equal(gate.ok,true,`${stageId}: ${gate.errors.join('; ')}`);
      await commitPStage({context,...result});
      for(const output of result.outputs)assert.deepEqual(readPArtifact({context,stageId,role:output.role,schema:output.schema}),output.payload);
      evidence.stages.push({stageId,roles:result.outputs.map(row=>row.role),gate:'PASS'});
    }
  } catch(error) {
    evidence.blocker={stageId:context.stageId,code:error.code||null,message:error.message};
    if(error.code!=='NARRATION_ALIGNMENT_ENGINE_UNAVAILABLE')throw error;
  } finally {
    evidence.transportCalls=requests.length;
    evidence.complete=evidence.stages.length===13;
    fs.mkdirSync('plan/orders/W472/evidence',{recursive:true});
    fs.writeFileSync(`plan/orders/W472/evidence/${admissionsOnly?'admissions':'stage-contracts'}.json`,JSON.stringify(evidence,null,2)+'\n');
    console.log(JSON.stringify(evidence));
  }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)await runContracts({admissionsOnly:process.argv.includes('--admissions-only')});
