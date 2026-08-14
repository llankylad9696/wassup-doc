import assert from "node:assert/strict";
import { terminalRepairEligibility } from "./lib/autopilot_supervisor.mjs";

const job={state:{status:"failed-nonretryable",failure:{stage:"S11",classification:"nonretryable",message:"OpenCode worker bridge exited 1 without a result sidecar",recordedAt:"2026-08-14T20:36:06.022Z",engineContract:{commit:"c863a335196734e71001c8e03474bf1f7421f0f7"}}}};
const authority={ok:true,commit:"a6532a52a5ae27bf3505bf946d89a61a52129a42",pinnedAt:Date.parse("2026-08-14T20:42:15Z"),pinnedBy:"user"};
assert.equal(terminalRepairEligibility(job,authority).eligible,true,"known pre-fix S11 bridge failure resumes under newer user approval");
assert.equal(terminalRepairEligibility({...job,state:{...job.state,failure:{...job.state.failure,message:"other failure"}}},authority).eligible,false,"unrelated S11 failure remains ineligible");
console.log("test_s11_bridge_recovery: PASS (known S11 bridge recovery is bounded)");
