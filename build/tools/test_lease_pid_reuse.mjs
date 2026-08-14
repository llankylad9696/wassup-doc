import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AutopilotSupervisor } from "./lib/autopilot_supervisor.mjs";

const root=fs.mkdtempSync(path.join(os.tmpdir(),"lease-pid-reuse-"));
fs.mkdirSync(path.join(root,"production"),{recursive:true});
fs.copyFileSync(path.join(process.cwd(),"production","SUPERVISOR_POLICY.json"),path.join(root,"production","SUPERVISOR_POLICY.json"));
const dir=path.join(root,"production","jobs","job-reclaimed"); fs.mkdirSync(path.join(dir,".supervisor-lease"),{recursive:true});
fs.writeFileSync(path.join(dir,"job.json"),JSON.stringify({jobId:"job-reclaimed",episode:"EP002",state:{status:"failed-nonretryable",failure:{stage:"S09"}}}));
fs.writeFileSync(path.join(dir,".supervisor-lease","owner.json"),JSON.stringify({instanceId:"old",pid:process.pid,heartbeatAt:new Date(0).toISOString(),reclaimed:true}));
const supervisor=new AutopilotSupervisor({root,instanceId:"new",processId:process.pid,isProcessAlive:()=>true,now:()=>Date.now()});
assert.equal(supervisor.acquireLease(dir,null,{leaseTimeoutSeconds:1}),true,"stale reclaimed lease survives PID reuse");
assert.equal(JSON.parse(fs.readFileSync(path.join(dir,".supervisor-lease","owner.json"))).instanceId,"new");
fs.rmSync(root,{recursive:true,force:true});
console.log("test_lease_pid_reuse: PASS (stale reclaimed lease is not blocked by reused PID)");
