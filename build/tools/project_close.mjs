#!/usr/bin/env node
// S30 retains all episode evidence. Destructive maintenance remains separately user-authorized.
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {requireStageContext} from "./lib/stage_context.mjs";
import {DELIVERY_FILES,atomicJson,binding,validateClose} from "./lib/delivery_integrity.mjs";
verifyGateIntegrity("project_close.mjs"); requireStageContext("project_close.mjs");
const root=process.cwd(),ep=(process.argv.find(x=>/^EP\d{3}$/i.test(x))||"").toUpperCase();if(!ep)throw new Error("usage: npm run project:close -- EP### ");
const complete=validateClose(root,ep);
const close={schemaVersion:2,episode:ep,status:"complete",closedAt:new Date().toISOString(),assemblyRunId:complete.assemblyRunId,deliveryComplete:binding(root,DELIVERY_FILES.complete),final:complete.final,metadata:complete.metadata,retainedWorkingEvidenceScope:"episode inputs, fetched/generated media, review evidence, logs, and final output retained",eligibleForLaterCleanup:true,cleanupAuthority:"separate user-only final_acceptance two-message flow"};
atomicJson(root,"build/project_close.json",close);console.log(`PROJECT CLOSE ${ep}: complete; no files deleted`);
