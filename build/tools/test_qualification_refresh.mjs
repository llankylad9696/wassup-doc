import {test} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {planQualificationRefresh} from "./refresh_provider_qualifications.mjs";
import {ineligibleReasonsForRows,receiptIdentityFor} from "./lib/provider_qualification_release.mjs";
import {runEngineOnly} from "./lib/director_tooling.mjs";

const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
const DAY=86400000;
const FP="f".repeat(64);
// A probed receipt plus the identity record binding it to the credential it was probed with (what the export trusts for 7 days).
function writeReceipt(root,id,receipt,credentialFingerprint=FP){
  writeJson(root,`plan/orders/W287/receipts/${id}.live.receipt.json`,receipt);
  const receiptBytes=fs.readFileSync(path.join(root,`plan/orders/W287/receipts/${id}.live.receipt.json`));
  writeJson(root,`plan/orders/W287/receipts/${id}.live.identity.json`,receiptIdentityFor({providerId:id,receiptBytes,receipt,credentialFingerprint}));
}
function writeJson(root,relative,value){const file=path.join(root,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,`${JSON.stringify(value,null,2)}\n`);}

test("qualification refresh plans expired PASS receipts and skips ineligible inputs",()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"qualification-refresh-")),now=Date.parse("2026-10-19T00:00:00.000Z");
  try{
    const providers=["a","b","c","d","e"].map(id=>({id,enabled:true,tier:"historical-api"}));
    writeJson(root,"build/config/provider_registry.json",{providers});
    writeJson(root,"build/config/provider_contracts.json",{providers:Object.fromEntries(providers.map(({id})=>[id,{contract:{routeState:id==="e"?"INELIGIBLE":"QUALIFIED"}}]))});
    const receipts=path.join(root,"plan/orders/W287/receipts");fs.mkdirSync(receipts,{recursive:true});
    for(const [id,ageDays] of [["a",8],["b",2],["c",2],["e",8]])writeReceipt(root,id,{verdict:"PASS",recordedAt:new Date(now-ageDays*DAY).toISOString()});
    const fingerprints=new Map(providers.map(({id})=>[id,FP]));
    const base=planQualificationRefresh({root,now,fingerprints});
    assert.deepEqual(base.planned.map(row=>[row.providerId,row.reason]),[["a","expired"]]);
    assert.ok(base.skipped.some(row=>row.providerId==="d"&&row.reason==="no-receipt"));
    assert.ok(!base.planned.some(row=>row.providerId==="e"));
    assert.deepEqual(planQualificationRefresh({root,now,withinHours:200,fingerprints}).planned.map(row=>row.providerId),["a","b","c"]);
    // The export's reuse window decides, not age alone (EP001 2026-10-22): a changed credential re-probes now, and a receipt
    // without its identity record is a 4-hour legacy receipt.
    assert.deepEqual(planQualificationRefresh({root,now,fingerprints:new Map([...fingerprints,["b","0".repeat(64)]])}).planned.map(row=>[row.providerId,row.reason]),[["a","expired"],["b","credential-changed"]]);
    fs.rmSync(path.join(root,"plan/orders/W287/receipts/c.live.identity.json"));
    assert.deepEqual(planQualificationRefresh({root,now,fingerprints}).planned.map(row=>[row.providerId,row.reason]),[["a","expired"],["c","identity-absent"]]);
    // A FAIL receipt is retried once it is an hour old, never skipped forever; a fresh FAIL waits.
    writeReceipt(root,"b",{verdict:"FAIL",recordedAt:new Date(now-2*3600000).toISOString()});
    writeReceipt(root,"c",{verdict:"FAIL",recordedAt:new Date(now-10*60000).toISOString()});
    const retry=planQualificationRefresh({root,now,fingerprints});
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
    assert.ok(ship.includes('if [ "$genesis" != 1 ]; then say "refresh expired and expiring provider qualifications";')&&ship.includes("--within-hours 48"));
  });
});

test("non-qualified snapshot rows report their actual preflight reasons",()=>{
  const rows=[{providerId:"a",status:"qualified"},{providerId:"b",status:"stale",reason:"expired"},{providerId:"c",status:"invalid",reason:"source-incomplete"}];
  assert.deepEqual(ineligibleReasonsForRows(rows,row=>({usable:row.providerId==="a",reason:"credential-changed"})),{
    b:"qualification-stale:expired",c:"qualification-invalid:source-incomplete",
  });
});
