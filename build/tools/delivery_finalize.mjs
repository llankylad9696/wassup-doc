#!/usr/bin/env node
// S29 re-reads every S28 binding before writing a non-destructive completion artifact.
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {requireStageContext} from "./lib/stage_context.mjs";
import {DELIVERY_FILES,atomicJson,binding,validateFinalization} from "./lib/delivery_integrity.mjs";
verifyGateIntegrity("delivery_finalize.mjs"); requireStageContext("delivery_finalize.mjs");
const root=process.cwd(),ep=(process.argv.find(x=>/^EP\d{3}$/i.test(x))||"").toUpperCase();if(!ep)throw new Error("usage: npm run delivery:finalize -- EP### ");
const verify=validateFinalization(root,ep);
const complete={schemaVersion:3,episode:ep,status:"production-delivery-complete",completedAt:new Date().toISOString(),assemblyRunId:verify.assemblyRunId,deliveryVerification:binding(root,DELIVERY_FILES.verification),route:verify.route,runSummary:verify.runSummary,runSummaryIdentity:verify.runSummaryIdentity,finalMediaPass:verify.finalMediaPass,semanticQa:verify.semanticQa,visualQa:verify.visualQa,metadata:verify.metadata,packaging:verify.packaging,uploadMaster:verify.uploadMaster,finalWatchthrough:verify.finalWatchthrough,...(verify.standardsAudit?{standardsAudit:verify.standardsAudit}:{}),final:verify.final,executionMap:verify.executionMap};
atomicJson(root,DELIVERY_FILES.complete,complete);console.log(`DELIVERY COMPLETE ${ep}: non-destructive completion recorded`);
