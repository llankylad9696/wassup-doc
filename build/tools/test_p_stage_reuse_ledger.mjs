import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";
import {pStageReceiptContentIdentity as runtimeContentIdentity,pStageReuseIdentity,recordPStageReuseBoundary} from "./lib/p_stage_runtime.mjs";
import {compareReuseComponents,readReuseLedger,summarizeReuseLedger} from "./lib/reuse_ledger.mjs";

const episode=assertFixtureEpisode(`EP9${String(process.pid%100).padStart(2,"0")}`);
const sha=value=>`sha256:${crypto.createHash("sha256").update(value).digest("hex")}`;
test("receipt identity ignores volatile launcher metadata and records component misses",()=>{
  const root=makeTestTempDir("p-stage-reuse-ledger-");
  try{
    const paths=["build/tools/p01_script_evidence.mjs","build/tools/lib/p_stage_runtime.mjs","build/tools/lib/p_stage_gates.mjs","build/tools/lib/p00_context.mjs"];
    for(const relative of paths){const file=path.join(root,...relative.split("/"));fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,"fixture-code-v1\n");}
    const outputPath=`build/runtime/pipeline/${episode}/stage.json`,file=path.join(root,...outputPath.split("/"));fs.mkdirSync(path.dirname(file),{recursive:true});
    const writePayload=value=>{const bytes=`${JSON.stringify(value)}\n`;fs.writeFileSync(file,bytes);return {role:"script-package",path:outputPath,sha256:sha(bytes),payloadSchema:"FixtureV1",manifestPath:`${outputPath}.manifest.json`,manifestHash:sha("manifest")};};
    const row=writePayload({runId:"run-a",stageRunId:"launch-a",completedAt:"first",sourcePath:path.join(root,"temp-a"),meaning:"same"});
    const route="build/config/llm_routing.json#task/p01-context-extract";
    const receipt={episodeId:episode,stageId:"P01",inputHashes:{[route]:sha("registry")},dependencies:[{contentIdentity:sha("upstream")}],outputs:[row]};
    const first=pStageReuseIdentity({root,receipt});assert.equal(first.complete,true);
    const volatileRow=writePayload({runId:"run-b",stageRunId:"launch-b",completedAt:"later",sourcePath:path.join(root,"temp-b"),meaning:"same"});
    const volatile={...receipt,outputs:[volatileRow]};assert.equal(pStageReuseIdentity({root,receipt:volatile}).identitySha256,first.identitySha256);
    recordPStageReuseBoundary({root,receipt});recordPStageReuseBoundary({root,receipt:volatile});
    const changed={...volatile,inputHashes:{...volatile.inputHashes,[route]:sha("changed")}};
    recordPStageReuseBoundary({root,receipt:changed});
    const rows=readReuseLedger({ledgerPath:path.join(root,"build/runtime/pipeline",episode,"reuse_ledger.jsonl")});
    assert.deepEqual(rows.map(value=>value.outcome),["ran","hit","miss"]);
    assert.equal(rows.at(-1).missReason,"identity-changed:configReadSet");
    assert.equal(summarizeReuseLedger(rows).steps["p-stage-receipt"].hit,1);
    const providerChanged={...volatile,inputHashes:{...volatile.inputHashes,[route]:sha("qualification-two")}};
    assert.ok(compareReuseComponents(pStageReuseIdentity({root,receipt:volatile}).componentDigests,pStageReuseIdentity({root,receipt:providerChanged}).componentDigests).includes("identity-changed:routePolicy"));
    const codeBefore=pStageReuseIdentity({root,receipt:volatile});fs.writeFileSync(path.join(root,"build/tools/p01_script_evidence.mjs"),"fixture-code-v3\n");
    assert.ok(compareReuseComponents(codeBefore.componentDigests,pStageReuseIdentity({root,receipt:volatile}).componentDigests).includes("identity-changed:stageCodeReadSet"));
    const artifactBefore=pStageReuseIdentity({root,receipt:volatile});const changedArtifactRow=writePayload({runId:"run-c",stageRunId:"launch-c",completedAt:"new",meaning:"changed"});
    assert.ok(compareReuseComponents(artifactBefore.componentDigests,pStageReuseIdentity({root,receipt:{...volatile,outputs:[changedArtifactRow]}}).componentDigests).includes("identity-changed:outputContent"));
  }finally{removeTestRoot(root);}
});
test("a complete P00-P13 prefix hits again across launcher and temporary paths",()=>{
  const root=makeTestTempDir("p-stage-prefix-reuse-");
  try{
    const codeFiles=["build/tools/p00_bind_qualify.mjs","build/tools/p01_script_evidence.mjs","build/tools/p02_narration_alignment.mjs","build/tools/p03_requirements.mjs","build/tools/p04_discovery.mjs","build/tools/p05_checks.mjs","build/tools/p06_inventory_gate.mjs","build/tools/p07_allocate.mjs","build/tools/p07_base_allocation.mjs","build/tools/p07_overlay_resolution.mjs","build/tools/p08_gap_resolution.mjs","build/tools/p09_audio_plan.mjs","build/tools/p10_lock_compile.mjs","build/tools/p11_render_chapters.mjs","build/tools/p12_delivery.mjs","build/tools/p13_finalize.mjs","build/tools/lib/p_stage_runtime.mjs","build/tools/lib/p_stage_gates.mjs","build/tools/lib/p00_context.mjs"];
    for(const relative of codeFiles){const file=path.join(root,...relative.split("/"));fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,"same-stage-code\n");}
    const run=(launcher,tmp,p05Route="route-one")=>{
      let previous=null;
      for(let index=0;index<=13;index+=1){
        const stageId=`P${String(index).padStart(2,"0")}`,roles=index===0?["run-config","policy","capability-snapshot","retained-boundary","input-set"]:["stage-output"],outputs=[];
        for(const role of roles){const relative=`build/runtime/pipeline/${episode}/runs/current/${stageId}-${role}.json`,file=path.join(root,...relative.split("/"));fs.mkdirSync(path.dirname(file),{recursive:true});const payload={role,runId:`run-${launcher}`,stageRunId:`${stageId}-${launcher}`,completedAt:launcher,launcherPath:path.join(tmp,launcher),meaning:role};const bytes=`${JSON.stringify(payload)}\n`;fs.writeFileSync(file,bytes);outputs.push({role,path:relative,sha256:sha(bytes),payloadSchema:"FixtureV1",manifestPath:`${relative}.manifest.json`,manifestHash:sha("manifest")});}
        const receipt={episodeId:episode,jobId:"fixture-job",runId:`run-${launcher}`,stageId,stageRunId:`${stageId}-${launcher}`,inputHashes:{"build/config/provider_registry.json":sha("same-config"),"build/config/llm_routing.json#task/p05-gemini-judge":sha(p05Route)},dependencies:previous?[{contentIdentity:runtimeContentIdentity(previous),receiptHash:sha("receipt"),stageId:previous.stageId}]:[],outputs};
        recordPStageReuseBoundary({root,receipt,previousReceipt:previous});previous=receipt;
      }
    };
    run("launch-one",path.join(root,"tmp-one"));run("launch-two",path.join(root,"tmp-two"));
    const rows=readReuseLedger({ledgerPath:path.join(root,"build/runtime/pipeline",episode,"reuse_ledger.jsonl")}).filter(row=>row.step==="p-stage-receipt");
    assert.equal(rows.length,28);assert.ok(rows.slice(14).every(row=>row.outcome==="hit"));
    run("launch-three",path.join(root,"tmp-three"),"route-two");
    const changed=readReuseLedger({ledgerPath:path.join(root,"build/runtime/pipeline",episode,"reuse_ledger.jsonl")}).filter(row=>row.step==="p-stage-receipt").slice(28);
    assert.ok(changed.slice(0,5).every(row=>row.outcome==="hit"),"P00-P04 must reuse after a P05 route change");
    assert.equal(changed[5].outcome,"miss");
    assert.equal(changed[5].missReason,"identity-changed:configReadSet");
  }finally{removeTestRoot(root);}
});
function removeTestRoot(root){removeTempDirSafe(root);}
