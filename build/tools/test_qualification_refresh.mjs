import {test} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {planQualificationRefresh} from "./refresh_provider_qualifications.mjs";
import {ineligibleReasonsForRows} from "./lib/provider_qualification_release.mjs";
import {runEngineOnly} from "./lib/director_tooling.mjs";

const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
const DAY=86400000;
function writeJson(root,relative,value){const file=path.join(root,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,`${JSON.stringify(value,null,2)}\n`);}

test("qualification refresh plans expired PASS receipts and skips ineligible inputs",()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"qualification-refresh-")),now=Date.parse("2026-10-19T00:00:00.000Z");
  try{
    const providers=["a","b","c","d","e"].map(id=>({id,enabled:true,tier:"historical-api"}));
    writeJson(root,"build/config/provider_registry.json",{providers});
    writeJson(root,"build/config/provider_contracts.json",{providers:Object.fromEntries(providers.map(({id})=>[id,{contract:{routeState:id==="e"?"INELIGIBLE":"QUALIFIED"}}]))});
    const receipts=path.join(root,"plan/orders/W287/receipts");fs.mkdirSync(receipts,{recursive:true});
    for(const [id,ageDays] of [["a",8],["b",2],["c",2],["e",8]])writeJson(root,`plan/orders/W287/receipts/${id}.live.receipt.json`,{verdict:"PASS",recordedAt:new Date(now-ageDays*DAY).toISOString()});
    const base=planQualificationRefresh({root,now});
    assert.deepEqual(base.planned.map(row=>[row.providerId,row.reason]),[["a","expired"]]);
    assert.ok(base.skipped.some(row=>row.providerId==="d"&&row.reason==="no-receipt"));
    assert.ok(!base.planned.some(row=>row.providerId==="e"));
    assert.deepEqual(planQualificationRefresh({root,now,withinHours:200}).planned.map(row=>row.providerId),["a","b","c"]);
    // A FAIL receipt is retried once it is an hour old, never skipped forever; a fresh FAIL waits.
    writeJson(root,"plan/orders/W287/receipts/b.live.receipt.json",{verdict:"FAIL",recordedAt:new Date(now-2*3600000).toISOString()});
    writeJson(root,"plan/orders/W287/receipts/c.live.receipt.json",{verdict:"FAIL",recordedAt:new Date(now-10*60000).toISOString()});
    const retry=planQualificationRefresh({root,now});
    assert.deepEqual(retry.planned.map(row=>[row.providerId,row.reason]),[["a","expired"],["b","failed-retry"]]);
    assert.ok(retry.skipped.some(row=>row.providerId==="c"&&row.reason==="recent-fail"));
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test("qualification refresh uses the provider-route tier set once",()=>{
  const adapters=fs.readFileSync(path.join(ROOT,"build/tools/lib/p_media_adapters.mjs"),"utf8");
  assert.equal((adapters.match(/historical-api/g)||[]).length,1);
  assert.match(adapters,/MEDIA_PROVIDER_TIERS\.has\(row\.tier\)/);
});

test("ship refresh hook precedes qualification export",()=>{
  runEngineOnly(ROOT,"test_qualification_refresh.mjs ship hook assertions",()=>{
    const ship=fs.readFileSync(path.join(ROOT,"plan/tools/ship_release.sh"),"utf8");
    const refresh=ship.indexOf("refresh_provider_qualifications.mjs"),exportLine=ship.indexOf("genesis_export=(--genesis)");
    assert.ok(refresh>=0&&exportLine>refresh,"ship refresh runs before W287 export");
    assert.ok(ship.includes('if [ "$genesis" != 1 ]; then say "refresh expired provider qualifications";'));
  });
});

test("non-qualified snapshot rows report their actual preflight reasons",()=>{
  const rows=[{providerId:"a",status:"qualified"},{providerId:"b",status:"stale",reason:"expired"},{providerId:"c",status:"invalid",reason:"source-incomplete"}];
  assert.deepEqual(ineligibleReasonsForRows(rows,row=>({usable:row.providerId==="a",reason:"credential-changed"})),{
    b:"qualification-stale:expired",c:"qualification-invalid:source-incomplete",
  });
});
