import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createReasoningAdapter } from "./autopilot.mjs";

const root=fs.mkdtempSync(path.join(os.tmpdir(),"opencode-bridge-sidecar-")),jobDir=path.join(root,"production","jobs","test-job");
fs.mkdirSync(jobDir,{recursive:true});
const adapter=createReasoningAdapter({root,spawn:()=>({status:null,error:{code:"EPERM",message:"spawn EPERM"},stdout:"",stderr:""})});
const result=adapter.run({runId:"reasoning-test",jobDir,model:{adapter:"opencode-go"},webSearch:"none"});
assert.equal(result.ok,false,"failed bridge launch is not successful");
assert.equal(result.classification,"engine-not-ready","failed bridge launch is infrastructure, not provenance drift");
const sidecar=JSON.parse(fs.readFileSync(path.join(jobDir,"reasoning-runs","reasoning-test.result.json"),"utf8"));
assert.equal(sidecar.classification,"engine-not-ready","failed bridge launch writes its required result sidecar");
assert.deepEqual(sidecar,result,"result sidecar is the exact adapter result the supervisor validates");
fs.rmSync(root,{recursive:true,force:true});
console.log("test_opencode_bridge_sidecar: PASS (bridge launch failures retain a truthful result sidecar)");
