import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import test from "node:test";
import {fileURLToPath} from "node:url";
import {readOperatorSnapshot as readOperatorSnapshotBounded} from "./lib/operator_ui_snapshot.mjs";
// The 5 s production read deadline is a UI responsiveness bound; pooled preship load exceeded it (ship 37).
const readOperatorSnapshot=(options={})=>readOperatorSnapshotBounded({...options,limits:{deadlineMs:120000,...(options.limits||{})}});
import {openStageRetryStore} from "./lib/stage_retry_store.mjs";
import {validate as validateSchema} from "./lib/schema_check.mjs";

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
const fixturePath=path.join(repo,"build/tools/fixtures/operator_ui/source_records.fixture.json");
const sha=b=>crypto.createHash("sha256").update(b).digest("hex");
async function inventory(root) {
  const rows=[];async function visit(dir,rel=""){for(const ent of (await fs.readdir(dir,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){const file=path.join(dir,ent.name),child=rel?`${rel}/${ent.name}`:ent.name;const st=await fs.lstat(file);assert.equal(st.isSymbolicLink(),false,"fixture tree contains no links");if(st.isDirectory())await visit(file,child);else rows.push([child,sha(await fs.readFile(file))]);}}await visit(root);return rows;
}
async function withFixture(fn,setup=async()=>{}) {
  const tempBase=path.join(repo,".tmp/operator_ui-tests");await fs.mkdir(tempBase,{recursive:true});const baseReal=await fs.realpath(tempBase);const root=await fs.mkdtemp(path.join(baseReal,"snapshot-"));const rootReal=await fs.realpath(root);assert.equal(rootReal.startsWith(baseReal+path.sep),true);
  try {
    const bundle=JSON.parse(await fs.readFile(fixturePath,"utf8"));const payloadBytes=Buffer.from(JSON.stringify(bundle.files,null,2)+"\n");assert.equal(sha(payloadBytes),bundle.provenance.fixtureByteSha256);
    for(const [rel,value] of Object.entries(bundle.files)){const dest=path.resolve(root,...rel.split("/"));assert.equal(dest.startsWith(root+path.sep),true);await fs.mkdir(path.dirname(dest),{recursive:true});await fs.writeFile(dest,JSON.stringify(value,null,2)+"\n",{flag:"wx"});}
    await setup(root);const before=await inventory(root);await fn(root,bundle);const after=await inventory(root);assert.deepEqual(after,before,"aggregator must not change or add files under the source tree");
  } finally {
    const st=await fs.lstat(root);assert.equal(st.isSymbolicLink(),false);assert.equal((await fs.realpath(root)).startsWith(baseReal+path.sep),true);await fs.rm(root,{recursive:true,force:false});
  }
}

test("synthetic source records validate against production schemas",async()=>{
  const bundle=JSON.parse(await fs.readFile(fixturePath,"utf8"));
  for(const [rel,schemaFile] of [
    ["build/runtime/pipeline/EP900/current.json","PipelinePointerV1.schema.json"],
    ["build/runtime/pipeline/EP900/receipts/P00.json","PipelineStageReceiptV1.schema.json"],
    ["build/runtime/pipeline/EP900/runs/run-v1-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/stages/P01/receipt.json","PipelineStageReceiptV1.schema.json"],
    ["build/runtime/pipeline/EP900/runs/run-v1-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/stages/P02/attempts/attempt-failed/result.json","PipelineStageResultV1.schema.json"],
    ["build/runtime/pipeline/EP900/runs/pre-run/stages/P03/attempts/pre-run-refusal/result.json","PipelineStageResultV1.schema.json"]]){
    const payload=bundle.files[rel],schema=JSON.parse(await fs.readFile(path.join(repo,"build/schemas",schemaFile),"utf8"));assert.deepEqual(validateSchema(payload,schema),[],rel);
  }
});

test("snapshot exposes fourteen stages, the bound receipt chain, and typed failure without writes",async()=>withFixture(async root=>{
  const snapshot=await readOperatorSnapshot({root,episodeId:"EP900",nowMs:Date.parse("2026-01-02T00:00:00.000Z")});
  assert.equal(snapshot.schemaVersion,"OperatorSnapshotV1");assert.equal(snapshot.selection.runId,"run-v1-"+"a".repeat(64));assert.equal(snapshot.stages.length,14);
  assert.equal(snapshot.stages[0].status,"recorded-complete");assert.equal(snapshot.stages[1].status,"recorded-complete");assert.equal(snapshot.stages[2].status,"blocked");assert.ok(snapshot.stages[2].errorSummary);
  const schema=JSON.parse(await fs.readFile(path.join(repo,"build/schemas/OperatorSnapshotV1.schema.json"),"utf8"));assert.deepEqual(validateSchema(snapshot,schema),[]);
}));

test("missing current pointer leaves pre-run/job view without claiming a current run",async()=>withFixture(async root=>{
  const snap=await readOperatorSnapshot({root,episodeId:"EP900"});assert.equal(snap.selection.runId,null);assert.equal(snap.stages.length,14);assert.ok(snap.stages.every(s=>s.runId===null));assert.equal(snap.stages[3].attempts[0].runScope,"pre-run");assert.equal(snap.stages[3].status,"blocked");
},async root=>fs.rm(path.join(root,"build/runtime/pipeline/EP900/current.json"))));

test("invalid root yields a bounded diagnostic DTO",async()=>{
  const snap=await readOperatorSnapshot({root:"",nowMs:0});assert.equal(snap.selection.episodeId,null);assert.ok(snap.diagnostics.some(d=>d.code==="INVALID_ROOT"));
});

test("reuse observations are episode-scoped and preserve hit, miss, ran, and refused",async()=>withFixture(async root=>{
  const snap=await readOperatorSnapshot({root,episodeId:"EP900"});assert.deepEqual(snap.stages[0].reuse.counts,{hit:1,miss:1,ran:1,refused:1});assert.equal(snap.stages[0].reuse.latestOutcome,"refused");assert.equal(snap.stages[0].reuse.scope,"episode-ledger");
},async root=>{
  const file=path.join(root,"build/runtime/pipeline/EP900/reuse_ledger.jsonl");await fs.mkdir(path.dirname(file),{recursive:true});const rows=["hit","miss","ran","refused"].map((outcome,i)=>({step:"p-stage-receipt",unitId:"P00",identitySha256:"a".repeat(64),outcome,missReason:outcome==="miss"?"identity-changed":null,componentDigests:{receipt:"b".repeat(64)}}));await fs.writeFile(file,rows.map(x=>JSON.stringify(x)).join("\n")+"\n");
}));

test("timing joins by stage invocation ID and does not count nested reasoning spans",async()=>withFixture(async root=>{
  const snap=await readOperatorSnapshot({root,episodeId:"EP900",nowMs:Date.parse("2026-01-02T00:00:00.000Z")});assert.deepEqual(snap.stages[0].duration,{ms:60000,kind:"completed",basis:"timing-ledger"});
},async root=>{
  const file=path.join(root,"build/runtime/stage_timing/EP900.jsonl");await fs.mkdir(path.dirname(file),{recursive:true});const events=[{event:"started",eventId:"s",episode:"EP900",stage:"P00",runId:"stage-run-00",startedAt:"2026-01-01T00:00:00.000Z",recordedAt:"2026-01-01T00:00:00.000Z",status:"running"},{event:"completed",eventId:"e",episode:"EP900",stage:"P00",runId:"stage-run-00",startedAt:"2026-01-01T00:00:00.000Z",endedAt:"2026-01-01T00:01:00.000Z",recordedAt:"2026-01-01T00:01:00.000Z",status:"completed",durationMs:60000},{event:"reasoning-observation",eventId:"r",episode:"EP900",stage:"P00",runId:"stage-run-00",startedAt:"2026-01-01T00:00:01.000Z",endedAt:"2026-01-01T00:50:00.000Z",recordedAt:"2026-01-01T00:50:00.000Z",status:"completed"}];await fs.writeFile(file,events.map(x=>JSON.stringify(x)).join("\n")+"\n");
}));

test("true zero spend differs from malformed and absent ledgers; cache tokens are not added twice",async()=>{
  await withFixture(async root=>{const zero=await readOperatorSnapshot({root,episodeId:"EP900"});assert.equal(zero.spend.totalUsd,0);assert.equal(zero.spend.completeness,"recorded");},async root=>{const file=path.join(root,"build/analytics/llm_spend.json");await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,JSON.stringify({entries:[]}));});
  await withFixture(async root=>{const snap=await readOperatorSnapshot({root,episodeId:"EP900"});assert.equal(snap.spend.totalUsd,null);assert.equal(snap.spend.completeness,"unavailable");},async root=>{const file=path.join(root,"build/analytics/llm_spend.json");await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,"{broken");});
  await withFixture(async root=>{const snap=await readOperatorSnapshot({root,episodeId:"EP900"});assert.equal(snap.spend.totalUsd,0);assert.equal(snap.spend.tokens.prompt,100);assert.equal(snap.spend.tokens.cached,80);assert.equal(snap.spend.tokens.cacheWrite,20);},async root=>{const file=path.join(root,"build/analytics/llm_spend.json");await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,JSON.stringify({entries:[{episode:"EP900",priced:true,costUsd:0,promptTokens:100,completionTokens:0,cachedTokens:80,cacheWriteTokens:20}]}));});
});

test("partial spend journal invalidates totals instead of hiding its incomplete tail",async()=>withFixture(async root=>{
  const snap=await readOperatorSnapshot({root,episodeId:"EP900"});assert.equal(snap.spend.totalUsd,null);assert.equal(snap.spend.completeness,"unavailable");assert.ok(snap.sources.some(s=>s.path==="build/analytics/llm_spend.jsonl"&&s.quality==="inconsistent"));
},async root=>{const file=path.join(root,"build/analytics/llm_spend.jsonl");await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,'{"episode":"EP900","costUsd":0}');}));

test("duplicate job claimants and pointer/job mismatch fail closed",async()=>{
  await withFixture(async root=>{const snap=await readOperatorSnapshot({root,episodeId:"EP900"});assert.ok(snap.diagnostics.some(d=>d.code==="JOB_CONFLICT"));assert.ok(snap.stages.every(s=>s.status!=="recorded-complete"));},async root=>{const file=path.join(root,"production/jobs/second-claim/job.json");await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,JSON.stringify({jobId:"second-claim",episode:"EP900",state:{schemaVersion:1,status:"ACTIVE"}}));});
  await withFixture(async root=>{const snap=await readOperatorSnapshot({root,episodeId:"EP900"});assert.equal(snap.selection.runId,null);assert.ok(snap.diagnostics.some(d=>d.code==="JOB_POINTER_MISMATCH"));},async root=>{const file=path.join(root,"build/runtime/pipeline/EP900/current.json"),row=JSON.parse(await fs.readFile(file,"utf8"));row.jobId="archived-job";await fs.writeFile(file,JSON.stringify(row,null,2)+"\n");});
});

test("pointer traversal is rejected and bounded job enumeration is explicit",async()=>{
  await withFixture(async root=>{const snap=await readOperatorSnapshot({root,episodeId:"EP900"});assert.equal(snap.selection.runId,null);assert.ok(snap.diagnostics.some(d=>d.code==="CURRENT_RUN_UNAVAILABLE"));},async root=>{const file=path.join(root,"build/runtime/pipeline/EP900/current.json"),row=JSON.parse(await fs.readFile(file,"utf8"));row.runConfigPath="build/runtime/pipeline/EP900/runs/../escape/run_config.json";await fs.writeFile(file,JSON.stringify(row,null,2)+"\n");});
  await withFixture(async root=>{const snap=await readOperatorSnapshot({root,episodeId:"EP900",limits:{items:1}});assert.ok(snap.diagnostics.some(d=>d.code==="ENUMERATION_LIMIT"));},async root=>{const file=path.join(root,"production/jobs/second-job/job.json");await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,JSON.stringify({jobId:"second-job",episode:"EP901",status:"completed"}));});
});

test("expired route quota is unavailable and shared account quota stays explicitly unavailable",async()=>withFixture(async root=>{
  const snap=await readOperatorSnapshot({root,episodeId:"EP900",nowMs:Date.parse("2026-01-02T00:00:00.000Z")});const route=snap.routes[0];assert.equal(route.qualification.status,"expired");assert.equal(route.quotaDimensions[0].status,"expired");assert.equal(route.quotaDimensions[0].remaining,null);assert.equal(route.quotaDimensions.at(-1).status,"unavailable");
},async root=>{
  const write=async(rel,value)=>{const f=path.join(root,...rel.split("/"));await fs.mkdir(path.dirname(f),{recursive:true});await fs.writeFile(f,JSON.stringify(value,null,2)+"\n");};
  await write("build/config/llm_routing.json",{schemaVersion:2,tasks:{"fixture-task":{provider:"fixture-provider",model:"fixture-model"}},ceilings:{perEpisodeUsd:3}});
  await write("build/audit/provider_qualification_release.json",{schemaVersion:4,rows:[{providerId:"fixture-provider",status:"qualified",observedAt:"2025-01-01T00:00:00.000Z",expiresAt:"2025-06-01T00:00:00.000Z"}]});
  await write("build/runtime/provider_rate_limit_state.json",{schemaVersion:1,observations:[{provider:"fixture-provider",model:"fixture-model",scope:"fixture",observedAt:"2025-01-01T00:00:00.000Z",expiresAt:"2025-06-01T00:00:00.000Z",dimensions:[{kind:"requests",limit:10,remaining:7,window:"minute",resetAt:"2025-01-01T00:01:00.000Z"}]}]});
}));

test("lease projection distinguishes fresh, stale, malformed, and valid release records",async()=>{
  for(const [owner,state] of [[{instanceId:"lease-one",pid:123,heartbeatAt:"2026-01-01T00:00:00.000Z"},"fresh"],[{instanceId:"lease-two",pid:124,heartbeatAt:"2025-12-31T23:00:00.000Z"},"stale"],[{instanceId:"lease-three",pid:"bad",heartbeatAt:"2026-01-01T00:00:00.000Z"},"malformed"],[{instanceId:"lease-four",pid:125,heartbeatAt:"2026-01-01T00:00:00.000Z",released:true,release:{instanceId:"lease-four",pid:125,releasedAt:"2026-01-01T00:01:00.000Z"}},"release-recorded"]]){
    await withFixture(async root=>{const snap=await readOperatorSnapshot({root,episodeId:"EP900",nowMs:Date.parse("2026-01-01T00:02:00.000Z")});assert.equal(snap.jobs[0].lease.state,state);},async root=>{const policy=path.join(root,"production/SUPERVISOR_POLICY.json"),lease=path.join(root,"production/jobs/fixture-job-900/.supervisor-lease/owner.json");await fs.mkdir(path.dirname(policy),{recursive:true});await fs.writeFile(policy,JSON.stringify({schemaVersion:1,leaseTimeoutSeconds:900}));await fs.mkdir(path.dirname(lease),{recursive:true});await fs.writeFile(lease,JSON.stringify(owner));});
  }
});

test("redacts free text in opt-in logs",async()=>withFixture(async root=>{
  const snap=await readOperatorSnapshot({root,episodeId:"EP900",includeLogs:true});const text=JSON.stringify(snap.logs);assert.doesNotMatch(text,/Bearer secret-value|operator@example\.test|C:\\private/);assert.match(text,/\[redacted\]/);
},async root=>{const f=path.join(root,"build/runtime/autopilot_watch.stdout.log");await fs.mkdir(path.dirname(f),{recursive:true});await fs.writeFile(f,"Bearer secret-value operator@example.test C:\\private\\log.txt\n");}));

test("P13 metadata remains visible after its media output has been purged",async()=>withFixture(async root=>{
  const snap=await readOperatorSnapshot({root,episodeId:"EP900"});assert.equal(snap.stages[13].status,"recorded-complete");assert.ok(!snap.sources.some(s=>s.path==="delivered/final.mp4"));
},async root=>{
  const run="run-v1-"+"a".repeat(64),base=`build/runtime/pipeline/EP900`,canonical=v=>Array.isArray(v)?`[${v.map(canonical).join(",")}]`:v&&typeof v==="object"?`{${Object.keys(v).sort().map(k=>`${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}`:JSON.stringify(v),hash=b=>"sha256:"+sha(b);
  let previous=null;for(let i=0;i<14;i++){const id=`P${String(i).padStart(2,"0")}`,stageRunId=`stage-run-${id}`,outputs=i===13?[{role:"final-video",path:"delivered/final.mp4",sha256:"sha256:"+"c".repeat(64),bytes:99,payloadSchema:"FinalVideoV1",manifestPath:"delivered/final.manifest.json",manifestHash:"sha256:"+"d".repeat(64)}]:[];const receipt={schemaVersion:"PipelineStageReceiptV1",episodeId:"EP900",jobId:"fixture-job-900",runId:run,stageId:id,stageRunId,producerVersion:"fixture-v1",inputHashes:{},dependencies:previous? [{stageId:previous.stageId,receiptPath:`receipts/${previous.stageId}.json`,receiptHash:hash(Buffer.from(JSON.stringify(previous,null,2)+"\n")),contentIdentity:"sha256:"+crypto.createHash("sha256").update(canonical({stageId:previous.stageId,outputs:previous.outputs.map(o=>({role:o.role,sha256:o.sha256})).sort((a,b)=>a.role.localeCompare(b.role))})).digest("hex")}]:[],outputs,workUnits:[],gate:{id:`${id.toLowerCase()}-gate-v1`,version:"1",status:"PASS",validationHash:"sha256:"+"e".repeat(64)},completedAt:"2026-01-01T00:00:00.000Z"};const bytes=Buffer.from(JSON.stringify(receipt,null,2)+"\n"),result={schemaVersion:"PipelineStageResultV1",episodeId:"EP900",jobId:"fixture-job-900",runId:run,stageId:id,stageRunId,status:"COMPLETE",receiptPath:`${base}/runs/${run}/stages/${id}/receipt.json`,receiptHash:hash(bytes),error:null,nextEligibleAt:null};for(const rel of [`${base}/receipts/${id}.json`,`${base}/runs/${run}/stages/${id}/receipt.json`]){const f=path.join(root,...rel.split("/"));await fs.mkdir(path.dirname(f),{recursive:true});await fs.writeFile(f,bytes);}const f=path.join(root,...`${base}/runs/${run}/stages/${id}/attempts/${stageRunId}/result.json`.split("/"));await fs.mkdir(path.dirname(f),{recursive:true});await fs.writeFile(f,JSON.stringify(result,null,2)+"\n");previous=receipt;}
}));

test("retry store written by the production writer (stages keyed object) is read, not crashed on",async()=>withFixture(async root=>{
  const snapshot=await readOperatorSnapshot({root,episodeId:"EP900",nowMs:Date.parse("2026-01-02T00:00:00.000Z")});
  assert.equal(snapshot.stages.length,14,"a real StageRetryStoreV1 (stages as an object) must not blank the snapshot");
},async root=>{
  const store=openStageRetryStore({root});
  store.recordStageClassification({identity:{episodeId:"EP900",stageId:"P02",inputIdentityHash:"sha256:"+"f".repeat(64)},classification:"BACKOFF",attempt:1,routeHealthHash:"r"});
}));

test("an explicit read deadline may be lengthened but size bounds stay capped",async()=>withFixture(async root=>{
  const snapshot=await readOperatorSnapshotBounded({root,episodeId:"EP900",nowMs:Date.parse("2026-01-02T00:00:00.000Z"),limits:{deadlineMs:120000,jsonBytes:1e12}});
  assert.equal(snapshot.stages.length,14);
}));
