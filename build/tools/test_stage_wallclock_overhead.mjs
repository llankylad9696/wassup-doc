#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {buildQueryVariant,loadProviderContract} from "./lib/provider_contracts.mjs";
import {runDiscoveryFrontier} from "./p04_discovery.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
const hash=value=>crypto.createHash("sha256").update(value).digest("hex");
{
  const fixture=makeTestTempDir("wallclock-overhead-stage-");
  try{
    fs.mkdirSync(path.join(fixture,"build/config"),{recursive:true});
    for(const name of ["maintenance_policy.json","provider_registry.json"])fs.copyFileSync(path.join(root,"build/config",name),path.join(fixture,"build/config",name));
    const contract=loadProviderContract(root,"fixture-local");
    const requirements=Array.from({length:350},(_,i)=>({requirementId:`requirement-${i}`,purpose:"fixture"}));
    const queries=requirements.map(row=>buildQueryVariant({contract,query:`fixture media ${row.requirementId}`,requirementId:row.requirementId}));
    const provider={adapterFingerprint:hash("adapter"),corpusFingerprint:hash("corpus"),searchPage:async()=>({rawResponseHash:hash("raw"),page:{cursor:null,nextCursor:null,rawResponseHash:hash("raw")},candidates:[]})};
    const started=performance.now();
    const result=await runDiscoveryFrontier({root:fixture,runId:`run-v1-${hash("benchmark")}`,reuseIdentity:hash("benchmark"),requirements,queries,providers:{"fixture-local":provider}});
    assert.equal(result.queryLedger.length,350,"stage-sized P04 fixture must process all pages");
    assert(["completed","terminal"].includes(result.status));
    console.log(`test_stage_wallclock_overhead: PASS (P04 350 pages, ${Math.round(performance.now()-started)}ms)`);
  }finally{removeTempDirSafe(fixture);}
}
