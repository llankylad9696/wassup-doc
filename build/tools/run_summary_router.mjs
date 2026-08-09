#!/usr/bin/env node
// S26 is deterministic routing only. It refuses a filename-only or stale S25 summary.
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {requireStageContext} from "./lib/stage_context.mjs";
import {DELIVERY_FILES,atomicJson,binding,validateRunSummaryIdentity} from "./lib/delivery_integrity.mjs";
verifyGateIntegrity("run_summary_router.mjs"); requireStageContext("run_summary_router.mjs");
const root=process.cwd(),ep=(process.argv.find(x=>/^EP\d{3}$/i.test(x))||"").toUpperCase();if(!ep)throw new Error("usage: npm run run-summary:route -- EP### ");
const current=validateRunSummaryIdentity(root,ep),doc={schemaVersion:2,episode:ep,classifiedAt:new Date().toISOString(),assemblyRunId:current.identity.assemblyRunId,assemblyStage:"S25",runSummary:binding(root,DELIVERY_FILES.summary),runSummaryIdentity:binding(root,DELIVERY_FILES.identity),classification:current.classified.classification,next:current.classified.next,producer:current.classified.producer||null};
atomicJson(root,DELIVERY_FILES.route,doc);console.log(`RUN SUMMARY ROUTE ${ep}: ${doc.classification} -> ${doc.next}`);
