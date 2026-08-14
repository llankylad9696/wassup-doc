import assert from "node:assert/strict";
import { terminalRepairEligibility } from "./lib/autopilot_supervisor.mjs";

const job={state:{status:"failed-nonretryable",failure:{stage:"S09",classification:"nonretryable",message:"media:plan:author exit: exit 1",recordedAt:"2026-08-14T17:25:07.546Z",engineContract:{commit:"f32d2b3858dcf5d9b6198d20bba1aa3a787116d7"}}}};
const authority={ok:true,commit:"956fde98c9a1f939e9c399c08812de795af39bbc",pinnedAt:Date.parse("2026-08-14T22:00:00Z"),pinnedBy:"user",reason:"Approve S09 media-plan contract"};
const eligible=terminalRepairEligibility(job,authority);
assert.equal(eligible.eligible,true,"known S09 media-plan failure resumes under newer approved contract");
assert.match(eligible.reason,/S09 media-plan/);
assert.equal(terminalRepairEligibility({...job,state:{...job.state,failure:{...job.state.failure,message:"other failure"}}},authority).eligible,false,"unrelated terminal failure remains ineligible");
console.log("test_s09_terminal_recovery: PASS (known S09 media-plan failure eligibility is bounded)");
