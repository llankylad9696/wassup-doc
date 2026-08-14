import assert from "node:assert/strict";
import crypto from "node:crypto";
import { terminalRepairEligibility } from "./lib/autopilot_supervisor.mjs";

const failure={stage:"S05",classification:"nonretryable",message:"transcribe exit: exit 1",recordedAt:"2026-08-14T19:29:52.537Z",engineContract:{commit:"0249945326ce903fdfdcafe00356a1fcdd9cc46f"}};
const job={state:{status:"failed-nonretryable",failure}};
const authority={ok:true,commit:"0249945326ce903fdfdcafe00356a1fcdd9cc46f",pinnedAt:Date.parse("2026-08-14T19:29:31.507Z"),pinnedBy:"user",reason:"approved"};
assert.equal(terminalRepairEligibility(job,authority).eligible,true,"S05 transcription failure receives one bounded retry");
const failureFingerprint=crypto.createHash("sha256").update(JSON.stringify(failure)).digest("hex");
const recovered={...job,state:{...job.state,terminalRecovery:{attemptedAt:"2026-08-14T19:30:00Z",failureFingerprint,authorityCommit:authority.commit}}};
assert.equal(terminalRepairEligibility(recovered,authority).eligible,false,"recovery remains one-shot for the same failure/authority pair");
console.log("test_s05_transcription_retry: PASS (bounded external transcription retry)");
